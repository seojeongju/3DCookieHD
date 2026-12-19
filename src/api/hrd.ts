import { Hono } from 'hono';
import { Bindings, JWTPayload, Variables } from '../types';
import { successResponse, errorResponse, forbiddenResponse } from '../utils/response';
import { authMiddleware, requireRole } from '../middleware/auth';
import { lmsCourseIdForSession, lmsCourseIdForSessionOrCreate, resolveSessionToLmsCourseId, resolveTrainingLogSession, isDateMatchingSessionDays, normalizeAllCourseSessions } from '../utils/sessionCourseResolution';
import { calcActualDailyMinutes, calcAttendedMinutes } from '../lib/attendance';
import { datesToTrainingDayLabels, getSessionTrainingDates, getSessionTrainingDatesForLogs, normalizeTrainingDate } from '../utils/session_training_dates';
import { getEffectiveSessionStatus } from '../utils/course_session_status';
import { syncStudentCompletionStatus } from '../utils/student_journey_status';
import { assignTrainingLogToSession, ensureTrainingLogSessionColumn, reviewLegacyTrainingLogs, trainingLogScopeSql } from '../utils/training_log_scope';
import { attendanceKindSql, upsertAttendanceLog } from '../utils/attendance_enrollment';
import { DROPPED_SUFFIX_SQL } from '../utils/enrollment_dropout';

const app = new Hono<{ Bindings: Bindings, Variables: Variables }>();

// 상담 일지·인력·출결 등 개인정보가 포함되므로 교직원만 접근
const requireStaff = requireRole('admin', 'teacher', 'instructor');
const requireCounselingStaff = requireStaff;

function timeToMinutesSinceMidnight(s: string | null | undefined): number | null {
    if (!s || typeof s !== 'string') return null;
    const parts = String(s).trim().substring(0, 8).split(':');
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1] || '0', 10);
    if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
}

function attendanceDurationMinutes(checkIn: string | null | undefined, checkOut: string | null | undefined): number {
    const inM = timeToMinutesSinceMidnight(checkIn);
    const outM = timeToMinutesSinceMidnight(checkOut);
    if (inM == null || outM == null) return 0;
    let diff = outM - inM;
    if (diff <= 0) diff += 24 * 60;
    return diff;
}

/** DB CHECK allows only '', 'card', 'transfer', 'cash'. Normalize to avoid SQLITE_CONSTRAINT. */
function normalizePaymentMethod(v: string | null | undefined): string | null {
    if (v == null || typeof v !== 'string') return null;
    const s = String(v).trim().toLowerCase();
    if (['', 'card', 'transfer', 'cash'].includes(s)) return s === '' ? null : s;
    return null;
}

/** 지원유형: DB CHECK allows only '', 'jobholder', 'unemployed', 'package2', 'package1', 'eitc', 'general'. */
function normalizePackageType(v: string | null | undefined): string | null {
    if (v == null || typeof v !== 'string') return null;
    const s = String(v).trim().toLowerCase();
    if (['', 'jobholder', 'unemployed', 'package2', 'package1', 'eitc', 'general'].includes(s)) return s === '' ? null : s;
    return null;
}

/** 훈련생 대상구분: 국비지원대상(gov) / 일반(general) */
function normalizeFundingCategory(v: string | null | undefined): 'gov' | 'general' {
    const s = String(v || '').trim().toLowerCase();
    if (s === 'general' || s === '일반') return 'general';
    return 'gov';
}

async function ensureFundingCategoryColumn(DB: D1Database): Promise<void> {
    try {
        await DB.prepare(
            `ALTER TABLE hrd_student_details ADD COLUMN funding_category TEXT DEFAULT 'gov'`
        ).run();
    } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (!/duplicate column|already exists/i.test(msg)) {
            // 컬럼이 이미 있으면 무시, 그 외는 로그만
            if (!/no such table/i.test(msg)) console.warn('ensureFundingCategoryColumn:', msg);
        }
    }
}

// 회차/과정 ID → LMS 과정 ID (과제·훈련일지·시험 등과 동일 로직: 풀네임·1:1)
async function resolveLmsCourseId(DB: any, id: any): Promise<number | null> {
    return resolveSessionToLmsCourseId(DB, id);
}

// ============================================
// 교강사 관리 API
// ============================================

// 교강사 목록 조회 (교강사 정보 + 유저명/사진 등)
app.get('/personnel', authMiddleware, requireStaff, async (c) => {
    try {
        const jsonFields = ['education', 'career', 'certifications', 'training_history', 'teaching_history'];
        const existingColumns: string[] = [];

        for (const col of jsonFields) {
            try {
                await c.env.DB.prepare(`SELECT ${col} FROM hrd_instructors LIMIT 1`).first();
                existingColumns.push(col);
            } catch (e) {
                try {
                    await c.env.DB.prepare(`ALTER TABLE hrd_instructors ADD COLUMN ${col} TEXT`).run();
                    existingColumns.push(col);
                } catch (alterError) {
                    console.warn(`Failed to add column ${col}:`, alterError);
                }
            }
        }

        const selectFields = [
            'u.id', 'u.name', 'u.email', 'u.phone', 'u.role', 'u.status as user_status', 'u.profile_image',
            'i.position', 'i.subject', 'i.type', 'i.status as instructor_status', 'i.joined_at', 'u.created_at'
        ];

        for (const col of existingColumns) {
            selectFields.push(`i.${col}`);
        }

        const query = `
            SELECT ${selectFields.join(', ')}
            FROM users u
            LEFT JOIN hrd_instructors i ON u.id = i.user_id
            WHERE u.role = 'teacher' OR i.user_id IS NOT NULL
            ORDER BY u.created_at DESC
        `;

        const { results } = await c.env.DB.prepare(query).all();

        const processedResults = (results || []).map((row: any) => {
            const processed: any = { ...row };
            for (const field of jsonFields) {
                if (processed[field] !== null && processed[field] !== undefined) {
                    try {
                        if (typeof processed[field] === 'string') {
                            const trimmed = processed[field].trim();
                            if (trimmed === '' || trimmed === 'null' || trimmed === 'undefined' || trimmed === '[]') {
                                processed[field] = null;
                            } else {
                                processed[field] = JSON.parse(trimmed);
                            }
                        }
                    } catch (e) {
                        processed[field] = null;
                    }
                } else {
                    processed[field] = null;
                }
            }
            return processed;
        });

        // R2에 없는 profile_image는 null로 내려서 프론트 404 방지
        const R2 = c.env.R2;
        if (R2 && processedResults.length > 0) {
            const withValidProfile = await Promise.all(
                processedResults.map(async (p: any) => {
                    const url = p.profile_image;
                    if (!url || typeof url !== 'string' || !url.includes('/api/upload/files/')) return p;
                    const path = url.replace(/^.*\/api\/upload\/files\//, '').split('?')[0];
                    if (!path) return p;
                    try {
                        const obj = await R2.head(path);
                        if (!obj) return { ...p, profile_image: null };
                        return p;
                    } catch (_) {
                        return { ...p, profile_image: null };
                    }
                })
            );
            return c.json({ success: true, data: withValidProfile });
        }

        return c.json({ success: true, data: processedResults });
    } catch (e) {
        console.error('Failed to fetch personnel:', e);
        return c.json({ success: false, error: '교강사 목록 조회 실패' }, 500);
    }
});

// 교강사 등록
app.post('/personnel', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const body = await c.req.json();
        const { email, name, phone, position, subject, type, joined_at, profile_image,
            education, career, certifications, training_history, teaching_history } = body;

        let user: any = await c.env.DB.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
        let userId: number;

        if (!user) {
            const result = await c.env.DB.prepare(
                "INSERT INTO users (email, password, name, phone, role, status, profile_image) VALUES (?, ?, ?, ?, 'teacher', 'active', ?)"
            ).bind(email, 'temp_password', name, phone, profile_image || null).run();
            userId = result.meta.last_row_id as number;
        } else {
            userId = user.id;
            await c.env.DB.prepare("UPDATE users SET role = 'teacher', profile_image = ? WHERE id = ?")
                .bind(profile_image || null, userId).run();
        }

        const processJson = (val: any) => (val && typeof val !== 'string') ? JSON.stringify(val) : (val || null);

        await c.env.DB.prepare(`
            INSERT OR REPLACE INTO hrd_instructors 
            (user_id, position, subject, type, status, joined_at, education, career, certifications, training_history, teaching_history)
            VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)
        `).bind(
            userId, position, subject, type, joined_at,
            processJson(education), processJson(career), processJson(certifications),
            processJson(training_history), processJson(teaching_history)
        ).run();

        return c.json({ success: true, message: '교강사가 등록되었습니다.' });
    } catch (e) {
        console.error('Failed to register personnel:', e);
        return c.json({ success: false, error: '교강사 등록 실패' }, 500);
    }
});

// 교강사 정보 수정
app.put('/personnel/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const rawId = c.req.param('id');
        const userId = parseInt(rawId.includes(':') ? rawId.split(':')[0] : rawId);
        const user = c.get('user');
        const body = await c.req.json();

        if (user.role !== 'admin' && user.userId !== userId) {
            return forbiddenResponse(c, '본인의 정보만 수정할 수 있습니다.');
        }

        const { name, phone, email, position, subject, type, joined_at, instructor_status, profile_image,
            education, career, certifications, training_history, teaching_history } = body;

        // 1. users 테이블 업데이트
        await c.env.DB.prepare(
            "UPDATE users SET name = ?, phone = ?, email = ?, profile_image = ? WHERE id = ?"
        ).bind(name, phone, email, profile_image || null, userId).run();

        // 2. hrd_instructors 테이블 업데이트
        const jsonFields = ['education', 'career', 'certifications', 'training_history', 'teaching_history'];
        for (const col of jsonFields) {
            try {
                await c.env.DB.prepare(`SELECT ${col} FROM hrd_instructors LIMIT 1`).first();
            } catch (e) {
                try {
                    await c.env.DB.prepare(`ALTER TABLE hrd_instructors ADD COLUMN ${col} TEXT`).run();
                } catch (alterError) { }
            }
        }

        const processJson = (val: any) => {
            if (val === null || val === undefined) return null;
            if (typeof val === 'string') {
                const trimmed = val.trim();
                return (trimmed === '' || trimmed === '[]' || trimmed === 'null' || trimmed === 'undefined') ? null : trimmed;
            }
            return JSON.stringify(val);
        };

        const updateFields = ['position = ?', 'subject = ?', 'type = ?', 'joined_at = ?', 'status = ?'];
        const params: any[] = [position, subject, type, joined_at, instructor_status || 'active'];

        const jsonValues = {
            education: processJson(education),
            career: processJson(career),
            certifications: processJson(certifications),
            training_history: processJson(training_history),
            teaching_history: processJson(teaching_history)
        };

        for (const [field, value] of Object.entries(jsonValues)) {
            updateFields.push(`${field} = ?`);
            params.push(value);
        }

        const query = `UPDATE hrd_instructors SET ${updateFields.join(', ')} WHERE user_id = ?`;
        params.push(userId);

        await c.env.DB.prepare(query).bind(...params).run();

        return c.json({ success: true, message: '정보가 수정되었습니다.' });
    } catch (e) {
        console.error('Failed to update personnel:', e);
        return c.json({ success: false, error: '수정 실패: ' + (e instanceof Error ? e.message : String(e)) }, 500);
    }
});

// 교강사 삭제 (퇴직 처리)
app.delete('/personnel/:id', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const userId = c.req.param('id');
        // soft delete: hrd_instructors.status = 'retired'
        await c.env.DB.prepare("UPDATE hrd_instructors SET status = 'retired' WHERE user_id = ?").bind(userId).run();
        return c.json({ success: true, message: '퇴직(삭제) 처리되었습니다.' });
    } catch (e) {
        console.error('Failed to delete personnel:', e);
        return c.json({ success: false, error: '삭제 실패' }, 500);
    }
});

// 교강사 승인 (가입 대기 -> 승인)
app.put('/personnel/:id/approve', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const id = c.req.param('id');

        // 1. 사용자 상태 active로 변경
        await c.env.DB.prepare("UPDATE users SET status = 'active' WHERE id = ?").bind(id).run();

        // 2. hrd_instructors가 없으면 기본 레코드 생성
        const instructor = await c.env.DB.prepare("SELECT id FROM hrd_instructors WHERE user_id = ?").bind(id).first();
        if (!instructor) {
            await c.env.DB.prepare(`
                INSERT INTO hrd_instructors (user_id, status, type)
                VALUES (?, 'active', 'part')
            `).bind(id).run();
        }

        return c.json({ success: true, message: '승인되었습니다.' });
    } catch (e) {
        console.error('Failed to approve teacher:', e);
        return c.json({ success: false, error: '승인 처리 실패' }, 500);
    }
});

// 교강사 승인 거절 (가입 대기 -> 이용 정지)
app.put('/personnel/:id/reject', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const id = c.req.param('id');
        // 사용자 상태 suspended로 변경
        await c.env.DB.prepare("UPDATE users SET status = 'suspended' WHERE id = ?").bind(id).run();
        return c.json({ success: true, message: '승인 거절(정지) 처리되었습니다.' });
    } catch (e) {
        console.error('Failed to reject teacher:', e);
        return c.json({ success: false, error: '거절 처리 실패' }, 500);
    }
});

// ============================================
// 물품 관리 API
// ============================================

// 물품 목록 조회
app.get('/items', authMiddleware, requireStaff, async (c) => {
    try {
        const category = c.req.query('category');
        const search = c.req.query('search');
        const page = parseInt(c.req.query('page') || '1');
        const limit = parseInt(c.req.query('limit') || '10');
        const offset = (page - 1) * limit;

        let whereClause = "WHERE 1=1";
        const params: any[] = [];

        if (category && category !== 'all') {
            whereClause += " AND category = ?";
            params.push(category);
        }

        if (search) {
            whereClause += " AND (name LIKE ? OR model LIKE ? OR location LIKE ?)";
            const searchParam = `%${search}%`;
            params.push(searchParam, searchParam, searchParam);
        }

        // Total count
        const countRes = await c.env.DB.prepare(`SELECT COUNT(*) as total FROM hrd_items ${whereClause}`).bind(...params).first();
        const total = countRes ? countRes.total : 0;

        // Data
        const query = `SELECT * FROM hrd_items ${whereClause} ORDER BY created_at DESC LIMIT ? OFFSET ?`;
        const { results } = await c.env.DB.prepare(query).bind(...params, limit, offset).all();

        return c.json({ success: true, data: results, total, page, limit });
    } catch (e) {
        console.error('Failed to fetch items:', e);
        return c.json({ success: false, error: '물품 목록 조회 실패' }, 500);
    }
});

// 전체 입/출고 이력 조회 (Items List보다 뒤, Item Detail보다 앞)
app.get('/items/transactions/all', authMiddleware, requireStaff, async (c) => {
    try {
        const page = parseInt(c.req.query('page') || '1');
        const limit = parseInt(c.req.query('limit') || '20');
        const offset = (page - 1) * limit;
        const search = c.req.query('search') || '';
        const type = c.req.query('type'); // 'IN' | 'OUT' | 'all'
        const category = c.req.query('category');

        // History 테이블 존재 여부 체크 (없으면 빈 배열 반환)
        try {
            await c.env.DB.prepare("SELECT id FROM hrd_item_history LIMIT 1").first();
        } catch (e) {
            return c.json({ success: true, data: [], total: 0 });
        }

        let whereClause = "WHERE 1=1";
        const params: any[] = [];

        if (search) {
            whereClause += " AND (i.name LIKE ? OR i.model LIKE ?)";
            const searchParam = `%${search}%`;
            params.push(searchParam, searchParam);
        }

        if (type && type !== 'all') {
            whereClause += " AND h.type = ?";
            params.push(type);
        }

        if (category && category !== 'all') {
            whereClause += " AND i.category = ?";
            params.push(category);
        }

        // 전체 카운트
        const countQuery = `
            SELECT COUNT(*) as total 
            FROM hrd_item_history h
            JOIN hrd_items i ON h.item_id = i.id
            ${whereClause}
        `;

        const countRes: any = await c.env.DB.prepare(countQuery).bind(...params).first();
        const total = countRes ? countRes.total : 0;

        // 데이터 조회
        const query = `
            SELECT h.*, i.name as item_name, i.model as item_model, i.category, i.image_url
            FROM hrd_item_history h
            JOIN hrd_items i ON h.item_id = i.id
            ${whereClause}
            ORDER BY h.created_at DESC
            LIMIT ? OFFSET ?
        `;

        const { results } = await c.env.DB.prepare(query).bind(...params, limit, offset).all();

        return c.json({ success: true, data: results, total, page, limit });

    } catch (e) {
        console.error('Failed to fetch all transactions:', e);
        return c.json({ success: false, error: '전체 이력 조회 실패' }, 500);
    }
});

// 물품 상세 조회
app.get('/items/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const item = await c.env.DB.prepare('SELECT * FROM hrd_items WHERE id = ?').bind(id).first();
        if (!item) return c.json({ success: false, error: '물품을 찾을 수 없습니다.' }, 404);
        return c.json({ success: true, data: item });
    } catch (e: any) {
        return c.json({ success: false, error: '물품 상세 조회 실패' }, 500);
    }
});

// 물품 등록
app.post('/items', authMiddleware, requireStaff, async (c) => {
    try {
        const body = await c.req.json();
        const { category, name, model, quantity, location, status, memo, image_url } = body;
        const qty = Number(quantity) || 0;

        const result = await c.env.DB.prepare(`
            INSERT INTO hrd_items (category, name, model, quantity, location, status, memo, image_url)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(category, name, model, qty, location, status || 'good', memo, image_url || null).run();

        const newItemId = result.meta.last_row_id;

        // Automatically add to facility items if location matches a facility name
        if (location) {
            const facility: any = await c.env.DB.prepare("SELECT id FROM hrd_facilities WHERE name = ?").bind(location).first();
            if (facility) {
                await c.env.DB.prepare("INSERT INTO hrd_facility_items (facility_id, item_id, quantity) VALUES (?, ?, ?)")
                    .bind(facility.id, newItemId, qty).run();
            }
        }

        return c.json({ success: true, data: { id: newItemId } });
    } catch (e) {
        console.error('Failed to create item:', e);
        return c.json({ success: false, error: '물품 등록 실패' }, 500);
    }
});

// 물품 수정
app.put('/items/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const body = await c.req.json();
        const { category, name, model, quantity, location, status, memo, image_url } = body;
        const qty = Number(quantity) || 0;

        await c.env.DB.prepare(`
            UPDATE hrd_items 
            SET category = ?, name = ?, model = ?, quantity = ?, location = ?, status = ?, memo = ?, image_url = ?
            WHERE id = ?
        `).bind(category, name, model, qty, location, status, memo, image_url || null, id).run();

        // Update facility items mapping
        // 1. Remove existing mapping for this item
        await c.env.DB.prepare("DELETE FROM hrd_facility_items WHERE item_id = ?").bind(id).run();

        // 2. Add new mapping if location matches a facility name
        if (location) {
            const facility: any = await c.env.DB.prepare("SELECT id FROM hrd_facilities WHERE name = ?").bind(location).first();
            if (facility) {
                await c.env.DB.prepare("INSERT INTO hrd_facility_items (facility_id, item_id, quantity) VALUES (?, ?, ?)")
                    .bind(facility.id, id, qty).run();
            }
        }

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to update item:', e);
        return c.json({ success: false, error: '물품 수정 실패' }, 500);
    }
});

// 대여 등록
app.post('/items/:id/rent', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const body = await c.req.json();
        const { user_name, phone, memo } = body;

        await c.env.DB.prepare(`
            INSERT INTO hrd_item_rentals (item_id, user_name, phone, memo, status)
            VALUES (?, ?, ?, ?, 'rented')
        `).bind(id, user_name, phone, memo).run();

        return c.json({ success: true });
    } catch (e) {
        console.error(e);
        return c.json({ success: false, error: '대여 처리 실패' }, 500);
    }
});

// 반납 처리
app.put('/rentals/:id/return', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        await c.env.DB.prepare(`
            UPDATE hrd_item_rentals SET status = 'returned', returned_at = CURRENT_TIMESTAMP WHERE id = ?
        `).bind(id).run();
        return c.json({ success: true });
    } catch (e) {
        console.error(e);
        return c.json({ success: false, error: '반납 처리 실패' }, 500);
    }
});

// 대여 이력 조회
app.get('/items/:id/rentals', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const { results } = await c.env.DB.prepare(`
            SELECT * FROM hrd_item_rentals WHERE item_id = ? ORDER BY rented_at DESC
        `).bind(id).all();
        return c.json({ success: true, data: results });
    } catch (e) {
        return c.json({ success: false, error: '이력 조회 실패' }, 500);
    }
});

// 특정 물품이 배정된 시설 목록
app.get('/items/:id/facilities', authMiddleware, requireStaff, async (c) => {
    try {
        const itemId = c.req.param('id');

        const { results } = await c.env.DB.prepare(`
            SELECT 
                f.id, f.name, f.status, f.manager_main,
                fi.quantity, fi.assigned_at
            FROM hrd_facility_items fi
            JOIN hrd_facilities f ON fi.facility_id = f.id
            WHERE fi.item_id = ?
            ORDER BY f.name
        `).bind(itemId).all();

        return c.json({ success: true, data: results });
    } catch (e: any) {
        return c.json({ success: false, error: '시설 목록 조회 실패' }, 500);
    }
});

// 물품 입/출고 처리 (재고 변동)
app.post('/items/:id/transaction', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const body = await c.req.json();
        const { type, quantity, reason, created_by } = body; // type: 'IN' | 'OUT'
        const qty = Number(quantity);

        if (isNaN(qty) || qty <= 0) {
            return c.json({ success: false, error: '유효하지 않은 수량입니다.' }, 400);
        }

        // 1. History 테이블 존재 확인 및 생성
        try {
            await c.env.DB.prepare("SELECT id FROM hrd_item_history LIMIT 1").first();
        } catch (e) {
            await c.env.DB.prepare(`
                CREATE TABLE IF NOT EXISTS hrd_item_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    item_id INTEGER NOT NULL,
                    type TEXT NOT NULL,
                    quantity INTEGER NOT NULL,
                    prev_quantity INTEGER,
                    new_quantity INTEGER,
                    reason TEXT,
                    created_by TEXT,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
                )
            `).run();
        }

        // 2. 현재 재고 조회
        const item: any = await c.env.DB.prepare("SELECT quantity FROM hrd_items WHERE id = ?").bind(id).first();
        if (!item) return c.json({ success: false, error: '물품을 찾을 수 없습니다.' }, 404);

        const currentQty = item.quantity || 0;
        let newQty = currentQty;

        if (type === 'IN') {
            newQty = currentQty + qty;
        } else if (type === 'OUT') {
            newQty = currentQty - qty;
            if (newQty < 0) {
                return c.json({ success: false, error: '재고가 부족합니다.' }, 400);
            }
        } else {
            return c.json({ success: false, error: '잘못된 구분입니다. (IN/OUT)' }, 400);
        }

        // 3. 트랜잭션 처리 (재고 업데이트 + 이력 기록)
        // D1은 트랜잭션을 배치로 처리
        const batch = [
            c.env.DB.prepare("UPDATE hrd_items SET quantity = ? WHERE id = ?").bind(newQty, id),
            c.env.DB.prepare(`
                INSERT INTO hrd_item_history (item_id, type, quantity, prev_quantity, new_quantity, reason, created_by)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `).bind(id, type, qty, currentQty, newQty, reason || '', created_by || 'system')
        ];

        // 추가: 시설과 연결된 비품인 경우 hrd_facility_items 수량도 함께 업데이트
        // (단, 1개 시설에만 연결되어 있다고 가정하거나, 가장 최근 연결된 시설만 업데이트 하는 등의 제약이 있을 수 있음.
        //  현재 로직상 hrd_items의 location이 시설명과 일치하면 자동으로 매핑됨.
        //  여기서는 단순화를 위해 hrd_items 수량만 메인으로 관리하고, 
        //  hrd_facility_items는 hrd_items.location에 따라 업데이트/동기화가 필요할 수 있으나,
        //  기존 put /items/:id 로직을 참고하여 location 기반 자동 동기화를 신뢰하거나,
        //  여기서도 명시적으로 업데이트 할 수 있음. 
        //  일단 hrd_items 메인 재고를 기준으로 함.)

        // 시설 아이템 매핑 업데이트 (옵션)
        // const itemInfo = await c.env.DB.prepare("SELECT location FROM hrd_items WHERE id = ?").bind(id).first();
        // if (itemInfo && itemInfo.location) {
        //    batch.push(c.env.DB.prepare("UPDATE hrd_facility_items SET quantity = ? WHERE item_id = ?").bind(newQty, id));
        // }

        await c.env.DB.batch(batch);

        return c.json({ success: true, new_quantity: newQty });
    } catch (e) {
        console.error('Stock transaction failed:', e);
        return c.json({ success: false, error: '입출고 처리 실패' }, 500);
    }
});

// 물품 입/출고 이력 조회
app.get('/items/:id/transaction', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');

        // 테이블 존재 여부 체크 (없으면 빈 배열 반환)
        try {
            await c.env.DB.prepare("SELECT id FROM hrd_item_history LIMIT 1").first();
        } catch (e) {
            return c.json({ success: true, data: [] });
        }

        const { results } = await c.env.DB.prepare(`
            SELECT * FROM hrd_item_history WHERE item_id = ? ORDER BY created_at DESC
        `).bind(id).all();

        return c.json({ success: true, data: results });
    } catch (e) {
        console.error(e);
        return c.json({ success: false, error: '이력 조회 실패' }, 500);
    }
});

// 물품 삭제
app.delete('/items/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        await c.env.DB.prepare("DELETE FROM hrd_items WHERE id = ?").bind(id).run();
        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to delete item:', e);
        return c.json({ success: false, error: '물품 삭제 실패' }, 500);
    }
});

// ============================================
// 훈련생 관리 API
// ============================================

// 훈련생 목록 조회 (페이지네이션 지원)
app.get('/students', authMiddleware, requireCounselingStaff, async (c) => {
    try {
        // 목록·상태 필터가 최신 여정 상태를 보도록 조회 전에 수료 전환을 반영
        await syncStudentCompletionStatus(c.env.DB);

        await ensureFundingCategoryColumn(c.env.DB);

        const search = (c.req.query('search') || '').trim();
        const status = c.req.query('status');
        const type = c.req.query('type');
        const fundingCategory = (c.req.query('funding_category') || '').trim().toLowerCase();
        const sort = ['created_asc', 'name_asc'].includes(c.req.query('sort') || '') ? c.req.query('sort') : 'created_desc';
        const page = Math.max(1, parseInt(c.req.query('page') || '1', 10));
        const limit = Math.min(50, Math.max(10, parseInt(c.req.query('limit') || '15', 10)));
        const offset = (page - 1) * limit;

        const whereClause: string[] = ["u.role = 'student'"];
        const params: any[] = [];

        if (search) {
            whereClause.push("(u.name LIKE ? OR u.phone LIKE ? OR EXISTS (SELECT 1 FROM course_session_enrollments cse JOIN course_sessions cs ON cse.session_id = cs.id JOIN approved_courses a ON cs.approved_course_id = a.id WHERE cse.user_id = u.id AND cse.status IN ('enrolled','approved','completed') AND a.name LIKE ?))");
            const searchParam = `%${search}%`;
            params.push(searchParam, searchParam, searchParam);
        }
        if (status) {
            whereClause.push("d.status = ?");
            params.push(status);
        }
        if (type) {
            whereClause.push("d.type = ?");
            params.push(type);
        }
        if (fundingCategory === 'gov' || fundingCategory === 'general') {
            if (fundingCategory === 'general') {
                whereClause.push("LOWER(COALESCE(d.funding_category, 'gov')) = 'general'");
            } else {
                whereClause.push("LOWER(COALESCE(d.funding_category, 'gov')) != 'general'");
            }
        }

        const whereSql = ' WHERE ' + whereClause.join(' AND ');
        const orderSql = sort === 'name_asc' ? ' ORDER BY u.name ASC, u.id ASC' : sort === 'created_asc' ? ' ORDER BY u.created_at ASC, u.id ASC' : ' ORDER BY u.created_at DESC, u.id DESC';

        // 총 개수 조회
        const countQuery = `SELECT COUNT(*) as total FROM users u LEFT JOIN hrd_student_details d ON u.id = d.user_id ${whereSql}`;
        const countRow = await (params.length > 0
            ? c.env.DB.prepare(countQuery).bind(...params).first()
            : c.env.DB.prepare(countQuery).first()) as { total: number };
        const total = countRow?.total ?? 0;

        const dataQuery = `
            SELECT 
                u.id, u.name, u.phone, u.email, u.created_at,
                u.address, u.birthdate, u.gender, u.education, u.certifications, u.profile_image,
                d.course_id, d.status, d.type, d.last_consult, d.funding_category,
                d.package_type, d.payment_method, d.payment_method_note, d.payment_date, d.self_pay_amount,
                d.has_application, d.has_card, d.is_hrd_net_registered, d.status_memo,
                (SELECT (a.name || ' (' || cs.session_number || '회차' || CASE WHEN cs.session_name IS NOT NULL AND TRIM(cs.session_name) <> '' THEN ' - ' || cs.session_name ELSE '' END || ')' || ${DROPPED_SUFFIX_SQL})
                 FROM course_session_enrollments cse
                 JOIN course_sessions cs ON cse.session_id = cs.id
                 JOIN approved_courses a ON cs.approved_course_id = a.id
                 WHERE cse.user_id = u.id
                 ORDER BY (cse.status = 'dropped'), cs.training_start_date DESC LIMIT 1) as current_course_name
            FROM users u
            LEFT JOIN hrd_student_details d ON u.id = d.user_id
            ${whereSql}
            ${orderSql}
            LIMIT ? OFFSET ?
        `;
        const dataParams = [...params, limit, offset];
        const { results } = await c.env.DB.prepare(dataQuery).bind(...dataParams).all();

        const rawList = results || [];
        const userIds = rawList.map((r: any) => r.id).filter(Boolean);
        const currentCoursesByUser: Record<number, { name: string; session_number: number; session_name: string | null; session_status: string; training_end_date: string | null }[]> = {};

        if (userIds.length > 0) {
            const placeholders = userIds.map(() => '?').join(',');
            const coursesQuery = `
                SELECT cse.user_id, ac.name as course_name, cs.session_number, cs.session_name, cs.status,
                       cs.training_start_date, cs.training_end_date, cs.recruitment_status
                FROM course_session_enrollments cse
                JOIN course_sessions cs ON cse.session_id = cs.id
                JOIN approved_courses ac ON cs.approved_course_id = ac.id
                WHERE cse.user_id IN (${placeholders}) AND cse.status IN ('enrolled', 'approved', 'completed')
                ORDER BY cse.user_id, cs.training_start_date DESC
            `;
            const { results: courseRows } = await c.env.DB.prepare(coursesQuery).bind(...userIds).all() as { results: any[] };
            (courseRows || []).forEach((row: any) => {
                const uid = row.user_id;
                if (!currentCoursesByUser[uid]) currentCoursesByUser[uid] = [];
                currentCoursesByUser[uid].push({
                    name: row.course_name,
                    session_number: row.session_number,
                    session_name: row.session_name || null,
                    session_status: getEffectiveSessionStatus(row),
                    training_end_date: row.training_end_date || null
                });
            });
        }

        const safeResults = rawList.map((r: any) => ({
            ...r,
            course_id: r.course_id || null,
            current_course_name: r.current_course_name || null,
            current_courses: currentCoursesByUser[r.id] || [],
            status: r.status || 'consulting',
            type: r.type || 'jobseeker',
            funding_category: normalizeFundingCategory(r.funding_category),
            last_consult: r.last_consult || null,
            has_application: !!r.has_application,
            has_card: !!r.has_card,
            is_hrd_net_registered: !!r.is_hrd_net_registered
        }));

        const totalPages = Math.ceil(total / limit);
        return c.json({
            success: true,
            data: safeResults,
            pagination: { total, page, limit, totalPages }
        });

    } catch (e: any) {
        console.error('Failed to fetch students:', e);
        // 이제는 진짜 서버 에러(500)를 반환해도 됨 (원인을 다 잡았으므로)
        return c.json({ success: false, error: e.message }, 500);
    }
});

// 훈련생 단건 조회 (여정관리 페이지용) — 배정 과정명·상담횟수·출석률 포함
app.get('/students/:id', authMiddleware, requireCounselingStaff, async (c) => {
    try {
        const id = c.req.param('id');
        await ensureFundingCategoryColumn(c.env.DB);
        await syncStudentCompletionStatus(c.env.DB, [id]);
        const query = `
            SELECT 
                u.id, u.name, u.phone, u.email, u.created_at,
                u.address, u.birthdate, u.gender, u.education, u.certifications, u.profile_image,
                d.course_id, d.status, d.type, d.last_consult, d.funding_category,
                d.package_type, d.payment_method, d.payment_method_note, d.payment_date, d.self_pay_amount,
                d.has_application, d.has_card, d.is_hrd_net_registered, d.status_memo,
                (SELECT (a.name || ' (' || cs.session_number || '회차' || CASE WHEN cs.session_name IS NOT NULL AND TRIM(cs.session_name) <> '' THEN ' - ' || cs.session_name ELSE '' END || ')' || ${DROPPED_SUFFIX_SQL})
                 FROM course_session_enrollments cse
                 JOIN course_sessions cs ON cse.session_id = cs.id
                 JOIN approved_courses a ON cs.approved_course_id = a.id
                 WHERE cse.user_id = u.id
                 ORDER BY (cse.status = 'dropped'), cs.training_start_date DESC LIMIT 1) as current_course_name
            FROM users u
            LEFT JOIN hrd_student_details d ON u.id = d.user_id
            WHERE u.role = 'student' AND u.id = ?
        `;
        const row = await c.env.DB.prepare(query).bind(id).first() as any;
        if (!row) return c.json({ success: false, error: '훈련생을 찾을 수 없습니다.' }, 404);
        const r = row;

        // 상담 횟수 (hrd_counseling_logs에서 student_id = user_id)
        const consultRow = await c.env.DB.prepare(
            'SELECT COUNT(*) as cnt FROM hrd_counseling_logs WHERE student_id = ?'
        ).bind(id).first() as { cnt: number };
        const consultation_count = consultRow?.cnt ?? 0;

        // 출석 정보 고도화 계산 (현재 수강중인 최신 회차 기준)
        const activeCourseInfo = await c.env.DB.prepare(`
            SELECT 
                cs.id as session_id,
                cs.status as session_status,
                cs.training_start_date,
                cs.training_end_date,
                cs.training_time_start,
                cs.training_time_end,
                ac.total_days,
                ac.total_hours,
                ac.daily_hours
            FROM course_session_enrollments cse
            JOIN course_sessions cs ON cse.session_id = cs.id
            JOIN approved_courses ac ON cs.approved_course_id = ac.id
            WHERE cse.user_id = ?
            ORDER BY (cse.status = 'dropped'), cs.training_start_date DESC LIMIT 1
        `).bind(id).first() as { session_id: number; session_status: string; training_start_date: string; training_end_date: string; training_time_start: string; training_time_end: string; total_days: number; total_hours: number; daily_hours: number } | undefined;

        let attendance_rate = 0;
        let advanced_attendance = null;

        if (activeCourseInfo) {
            const { session_id, session_status, training_start_date, training_end_date, training_time_start, training_time_end, total_days, total_hours, daily_hours } = activeCourseInfo;
            // daily_hours가 명시된 경우 시간 기반(단기) 처리
            // daily_hours가 없을 때만 total_days/total_hours 기준으로 장기 판별
            const isLongTerm = !daily_hours && (total_days >= 10 && total_hours >= 40);

            // 실제 일일 수업 분: training_time start~end 차이
            // daily_hours 설정값이 잘못되어도 실제 시간 반영
            function calcDailyMinutesH(start: string, end: string): number {
                if (!start || !end) return 0;
                const [sh, sm] = start.split(':').map(Number);
                const [eh, em] = end.split(':').map(Number);
                const diff = (eh * 60 + em) - (sh * 60 + sm);
                return diff > 0 ? diff : 0;
            }
            const actualDailyMinutes = training_time_start && training_time_end
                ? calcDailyMinutesH(training_time_start, training_time_end)
                : (daily_hours || 0) * 60;

            const { results: logs } = await c.env.DB.prepare(`
                SELECT al.date, al.check_in_time as check_in, al.check_out_time as check_out, al.status
                FROM attendance_logs al
                JOIN course_session_enrollments cse ON al.enrollment_id = cse.id
                WHERE cse.session_id = ? AND cse.user_id = ? AND ${attendanceKindSql('al', 'session')}
            `).bind(session_id, id).all() as { results: any[] };

            let presentCount = 0;
            let absentCount = 0;
            let lateCount = 0;
            let earlyCount = 0;
            let outCount = 0;
            let accumulatedMinutes = 0;

            // byDate: 날짜별 단일 merge (courses.ts와 동일 구조)
            const byDate = new Map<string, { check_in?: string; check_out?: string; status?: string }>();
            (logs || []).forEach((log: any) => {
                const d = (log.date || '').toString().split('T')[0];
                if (!d) return;
                if (byDate.has(d)) {
                    const existing = byDate.get(d)!;
                    if (log.status === 'absent' || log.status === 'absent_under_50') {
                        existing.status = log.status;
                    } else if (
                        (existing.status === 'late' && log.status === 'early_leave') ||
                        (existing.status === 'early_leave' && log.status === 'late')
                    ) {
                        const lateCheckIn = existing.status === 'late' ? existing.check_in : log.check_in;
                        const earlyCheckOut = existing.status === 'late' ? log.check_out : existing.check_out;
                        existing.status = 'late_and_early';
                        existing.check_in = lateCheckIn;
                        existing.check_out = earlyCheckOut;
                    }
                } else {
                    byDate.set(d, { check_in: log.check_in, check_out: log.check_out, status: log.status });
                }
            });
            const daysProgressed = byDate.size;

            byDate.forEach((day) => {
                const { status, check_in, check_out } = day;
                if (status === 'present') presentCount++;
                else if (status === 'absent' || status === 'absent_under_50') absentCount++;
                else if (status === 'late') lateCount++;
                else if (status === 'early_leave') earlyCount++;
                else if (status === 'public_leave') outCount++;
                else if (status === 'late_and_early') { lateCount++; earlyCount++; }

                if (!isLongTerm) {
                    accumulatedMinutes += calcAttendedMinutes(
                        status, check_in, check_out,
                        training_time_start || '00:00',
                        training_time_end || '23:59',
                        actualDailyMinutes
                    );
                }
            });


            if (isLongTerm) {
                // 환산 결석일: 순수 결석일수 + Math.floor((누적 지각 + 조퇴 + 외출) / 3)
                const penaltyDays = Math.floor((lateCount + earlyCount + outCount) / 3);
                const totalAbsentConverted = absentCount + penaltyDays;

                const currentAttendanceRate = daysProgressed > 0
                    ? Math.max(0, ((daysProgressed - totalAbsentConverted) / daysProgressed) * 100).toFixed(1)
                    : '0.0';
                const finalAttendanceRate = total_days > 0
                    ? Math.max(0, ((total_days - totalAbsentConverted) / total_days) * 100).toFixed(1)
                    : '0.0';

                attendance_rate = parseFloat(currentAttendanceRate);
                advanced_attendance = {
                    type: 'days',
                    isLongTerm: true,
                    daysProgressed,
                    totalDays: total_days,
                    absent: absentCount,
                    late: lateCount,
                    early: earlyCount,
                    outing: outCount,
                    totalAbsentConverted,
                    currentRate: currentAttendanceRate,
                    finalRate: finalAttendanceRate
                };
            } else {
                // 단기(시간 기반) 과정
                // timetable 기반으로 분모 계산 + actualDailyMinutes 사용
                const isClosed2 = (session_status || '') === 'closed';
                const today2 = new Date().toISOString().split('T')[0];
                const tblDates = await getSessionTrainingDates(
                    c.env.DB,
                    session_id,
                    training_start_date,
                    training_end_date
                );
                const tblTotalDays = tblDates.length;
                const tblProgressedDays = isClosed2 ? tblTotalDays : tblDates.filter(d => d <= today2).length;

                const expectedTotalMinutes = tblTotalDays > 0
                    ? Math.round(tblTotalDays * actualDailyMinutes)
                    : (total_hours > 0 ? Math.round(total_hours * 60) : 0);
                const expectedCurrentMinutes = tblProgressedDays > 0
                    ? Math.round(tblProgressedDays * actualDailyMinutes)
                    : (daysProgressed > 0 ? Math.round(daysProgressed * actualDailyMinutes) : 0);

                // 분자: 결석일 제외 누적분 (클램핑 없음)
                const rawAccumulated = Math.round(accumulatedMinutes);

                // currentRate: 현재 진행일 기준 출석률
                const currentAttendanceRate = expectedCurrentMinutes > 0
                    ? Math.min(100, (rawAccumulated / expectedCurrentMinutes * 100)).toFixed(1)
                    : '0.0';
                // finalRate: 전체 과정 기준 수료 예상 출석률
                const finalAttendanceRate = expectedTotalMinutes > 0
                    ? Math.min(100, (rawAccumulated / expectedTotalMinutes) * 100).toFixed(1)
                    : '0.0';

                attendance_rate = parseFloat(currentAttendanceRate);
                advanced_attendance = {
                    type: 'minutes',
                    isLongTerm: false,
                    accumulatedMinutes: rawAccumulated,
                    expectedCurrentMinutes,
                    expectedTotalMinutes,
                    currentRate: currentAttendanceRate,
                    finalRate: finalAttendanceRate,
                    absent: absentCount,
                    late: lateCount,
                    early: earlyCount,
                };
            }
        } else {
            // 레거시 폴백 혹은 수강이력 없는 경우
            const attRow = await c.env.DB.prepare(`
                SELECT
                            (SELECT COUNT(*) FROM attendance_logs al
                     JOIN course_session_enrollments cse ON al.enrollment_id = cse.id
                     WHERE cse.user_id = ? AND ${attendanceKindSql('al', 'session')} AND al.status NOT IN ('absent', 'absent_under_50')) as attended,
                        (SELECT COUNT(*) FROM attendance_logs al
                     JOIN course_session_enrollments cse ON al.enrollment_id = cse.id
                     WHERE cse.user_id = ? AND ${attendanceKindSql('al', 'session')}) as total
                    `).bind(id, id).first() as { attended: number; total: number };
            const totalLogs = attRow?.total ?? 0;
            const attended = attRow?.attended ?? 0;
            attendance_rate = totalLogs > 0 ? Math.round((attended / totalLogs) * 100) : 0;
        }

        // 동시 수강 과정 목록 (enrolled/approved, 진행중·모집중 포함) — 사이드바·수강관리에서 2개 이상 표시용
        const { results: currentCoursesRows } = await c.env.DB.prepare(`
            SELECT ac.name as course_name, cs.session_number, cs.session_name, cs.status as session_status
            FROM course_session_enrollments cse
            JOIN course_sessions cs ON cse.session_id = cs.id
            JOIN approved_courses ac ON cs.approved_course_id = ac.id
            WHERE cse.user_id = ? AND cse.status IN ('enrolled', 'approved', 'completed')
            ORDER BY cs.training_start_date DESC
        `).bind(id).all() as { results: { course_name: string; session_number: number; session_name: string | null; session_status: string }[] };
        const current_courses = (currentCoursesRows || []).map((row: any) => ({
            name: row.course_name,
            session_number: row.session_number,
            session_name: row.session_name || null,
            session_status: row.session_status || null
        }));

        const data = {
            ...r,
            course_id: r.course_id || null,
            current_course_name: r.current_course_name || null,
            current_courses: current_courses,
            status: r.status || 'consulting',
            type: r.type || 'jobseeker',
            funding_category: normalizeFundingCategory(r.funding_category),
            last_consult: r.last_consult || null,
            has_application: !!r.has_application,
            has_card: !!r.has_card,
            is_hrd_net_registered: !!r.is_hrd_net_registered,
            consultation_count,
            attendance_rate,
            advanced_attendance
        };
        return c.json({ success: true, data });
    } catch (e: any) {
        console.error('Failed to fetch student:', e);
        return c.json({ success: false, error: e.message }, 500);
    }
});

// DB 연결 테스트용 엔드포인트
app.get('/db-check', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const { results } = await c.env.DB.prepare("SELECT 1 as val").all();
        return c.json({ success: true, message: "DB Connection OK", val: results[0].val });
    } catch (e: any) {
        return c.json({ success: false, error: e.message, stack: e.stack }, 500);
    }
});

// 훈련생 등록
app.post('/students', authMiddleware, requireCounselingStaff, async (c) => {
    try {
        await ensureFundingCategoryColumn(c.env.DB);
        const body = await c.req.json();
        const {
            name, email, phone, birthdate, gender, address, education,
            certifications, type, status, course_id, package_type, payment_method, payment_method_note,
            payment_date, self_pay_amount, has_application, has_card,
            is_hrd_net_registered, status_memo, profile_image, funding_category
        } = body;

        if (!name || !phone) {
            return c.json({ success: false, error: '이름과 연락처는 필수항목입니다.' }, 400);
        }

        // 1. 사용자 확인/생성
        let user: any = await c.env.DB.prepare("SELECT id FROM users WHERE phone = ?").bind(phone).first();
        let userId: number;

        const valEmail = email || `${phone} @temp.com`;
        const valBirthdate = birthdate || null;
        const valGender = gender || 'M';
        const valAddress = address || null;
        const valEducation = education || null;
        const valCertifications = certifications || null;
        const valProfileImage = profile_image || null;

        if (!user) {
            // 신규 회원: 비밀번호는 학생이 첫 로그인에서 PIN으로 직접 설정 (관리자는 비번 미입력)
            let inserted: { meta: { last_row_id: number } };
            try {
                inserted = await c.env.DB.prepare(
                    "INSERT INTO users (email, password, name, phone, role, status, birthdate, gender, address, education, certifications, profile_image, is_initial_login) VALUES (?, ?, ?, ?, 'student', 'active', ?, ?, ?, ?, ?, ?, 1)"
                ).bind(valEmail, 'temp_password', name, phone, valBirthdate, valGender, valAddress, valEducation, valCertifications, valProfileImage).run();
            } catch (insertErr) {
                const msg = String((insertErr as Error)?.message ?? insertErr);
                if (!/no such column:\s*is_initial_login/i.test(msg)) throw insertErr;
                inserted = await c.env.DB.prepare(
                    "INSERT INTO users (email, password, name, phone, role, status, birthdate, gender, address, education, certifications, profile_image) VALUES (?, ?, ?, ?, 'student', 'active', ?, ?, ?, ?, ?, ?)"
                ).bind(valEmail, 'temp_password', name, phone, valBirthdate, valGender, valAddress, valEducation, valCertifications, valProfileImage).run();
            }
            userId = inserted.meta.last_row_id as number;
        } else {
            userId = user.id;
            // 기존 회원 정보 업데이트
            await c.env.DB.prepare("UPDATE users SET role = 'student', name = ?, phone = ?, email = ?, birthdate = ?, gender = ?, address = ?, education = ?, certifications = ?, profile_image = ? WHERE id = ?")
                .bind(name, phone, valEmail, valBirthdate, valGender, valAddress, valEducation, valCertifications, valProfileImage, userId).run();
        }

        const hrdCourseId = course_id ? parseInt(course_id) : null;

        // 기본값 처리
        const valStatus = status || 'consulting';
        const valType = type || 'jobseeker';
        const valFundingCategory = normalizeFundingCategory(funding_category);
        const valPackageType = normalizePackageType(package_type);
        const valPaymentMethod = normalizePaymentMethod(payment_method);
        const valPaymentMethodNote = (payment_method_note != null && String(payment_method_note).trim() !== '') ? String(payment_method_note).trim() : null;
        const valPaymentDate = payment_date || null;
        const valSelfPayAmount = parseInt(self_pay_amount || '0') || 0;
        const valStatusMemo = status_memo || null;

        // 2. HRD 상세 정보 등록/업데이트
        await c.env.DB.prepare(`
            INSERT INTO hrd_student_details(
                        user_id, course_id, status, type, funding_category, package_type, payment_method, payment_method_note, payment_date,
                        self_pay_amount, has_application, has_card, is_hrd_net_registered,
                        status_memo
                    ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                    course_id = ?, status = ?, type = ?, funding_category = ?, package_type = ?, payment_method = ?, payment_method_note = ?,
                        payment_date = ?, self_pay_amount = ?, has_application = ?, has_card = ?,
                        is_hrd_net_registered = ?, status_memo = ?,
                        updated_at = CURRENT_TIMESTAMP
                            `).bind(
            userId, hrdCourseId, valStatus, valType, valFundingCategory, (valPackageType ?? ''), (valPaymentMethod ?? ''), valPaymentMethodNote, valPaymentDate,
            valSelfPayAmount, has_application ? 1 : 0, has_card ? 1 : 0,
            is_hrd_net_registered ? 1 : 0, valStatusMemo,
            // UPDATE values
            hrdCourseId, valStatus, valType, valFundingCategory, (valPackageType ?? ''), (valPaymentMethod ?? ''), valPaymentMethodNote, valPaymentDate,
            valSelfPayAmount, has_application ? 1 : 0, has_card ? 1 : 0,
            is_hrd_net_registered ? 1 : 0, valStatusMemo
        ).run();

        return c.json({ success: true, data: { id: userId } });
    } catch (e: any) {
        console.error('Failed to register student:', e);
        return c.json({ success: false, error: '훈련생 등록 실패: ' + e.message }, 500);
    }
});

// 훈련생 수정
app.put('/students', authMiddleware, requireCounselingStaff, async (c) => {
    try {
        await ensureFundingCategoryColumn(c.env.DB);
        const body = await c.req.json();
        const {
            id, name, email, phone, birthdate, gender, address, education,
            certifications, type, status, course_id, package_type, payment_method, payment_method_note,
            payment_date, self_pay_amount, has_application, has_card,
            is_hrd_net_registered, status_memo, profile_image, funding_category
        } = body;

        if (!id) return c.json({ success: false, error: 'ID가 필요합니다.' }, 400);

        const valEmail = email || null;
        const valBirthdate = birthdate || null;
        const valGender = gender || 'M';
        const valAddress = address || null;
        const valEducation = education || null;
        const valCertifications = certifications || null;
        const valProfileImage = profile_image || null;
        const valFundingCategory = normalizeFundingCategory(funding_category);

        // 1. 사용자 기본 정보 업데이트 (profile_image 포함)
        await c.env.DB.prepare("UPDATE users SET name = ?, phone = ?, email = ?, birthdate = ?, gender = ?, address = ?, education = ?, certifications = ?, profile_image = ? WHERE id = ?")
            .bind(name, phone, valEmail, valBirthdate, valGender, valAddress, valEducation, valCertifications, valProfileImage, id).run();

        const hrdCourseId = course_id ? parseInt(course_id) : null;

        const valPaymentMethodNote = (payment_method_note != null && String(payment_method_note).trim() !== '') ? String(payment_method_note).trim() : null;
        // 2. HRD 상세 정보 업데이트 (레코드가 없을 경우를 대비해 UPSERT 수행)
        await c.env.DB.prepare(`
            INSERT INTO hrd_student_details(
                                user_id, course_id, status, type, funding_category, package_type, payment_method, payment_method_note,
                                payment_date, self_pay_amount, has_application, has_card,
                                is_hrd_net_registered, status_memo
                            ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
                    course_id = ?, status = ?, type = ?, funding_category = ?, package_type = ?, payment_method = ?, payment_method_note = ?,
                        payment_date = ?, self_pay_amount = ?, has_application = ?, has_card = ?,
                        is_hrd_net_registered = ?, status_memo = ?,
                        updated_at = CURRENT_TIMESTAMP
                            `).bind(
            id, hrdCourseId, status || 'consulting', type || 'jobseeker', valFundingCategory, (normalizePackageType(package_type) ?? ''), (normalizePaymentMethod(payment_method) ?? ''), valPaymentMethodNote, payment_date || null,
            parseInt(self_pay_amount || 0), has_application ? 1 : 0, has_card ? 1 : 0,
            is_hrd_net_registered ? 1 : 0, status_memo || null,
            hrdCourseId, status || 'consulting', type || 'jobseeker', valFundingCategory, (normalizePackageType(package_type) ?? ''), (normalizePaymentMethod(payment_method) ?? ''), valPaymentMethodNote, payment_date || null,
            parseInt(self_pay_amount || 0), has_application ? 1 : 0, has_card ? 1 : 0,
            is_hrd_net_registered ? 1 : 0, status_memo || null
        ).run();

        return c.json({ success: true });
    } catch (e: any) {
        console.error('Failed to update student:', e);
        return c.json({ success: false, error: '훈련생 수정 실패: ' + e.message }, 500);
    }
});

// 훈련생 결제 목록 조회 (다건)
app.get('/students/:id/payments', authMiddleware, async (c) => {
    try {
        const id = c.req.param('id');
        const userId = parseInt(id, 10);
        if (isNaN(userId)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const { results } = await c.env.DB.prepare(
            `SELECT id, user_id, payment_method, payment_method_note, payment_date, amount, created_at
             FROM hrd_student_payments WHERE user_id = ? ORDER BY payment_date DESC, created_at DESC`
        ).bind(userId).all();
        return c.json({ success: true, data: results || [] });
    } catch (e: any) {
        console.error('Failed to fetch payments:', e);
        return c.json({ success: false, error: e.message }, 500);
    }
});

// 훈련생 결제 1건 추가 (결재 저장)
app.post('/students/:id/payments', authMiddleware, async (c) => {
    try {
        const id = c.req.param('id');
        const userId = parseInt(id, 10);
        if (isNaN(userId)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const body = await c.req.json();
        const { payment_method, payment_method_note, payment_date, amount } = body;
        const method = normalizePaymentMethod(payment_method);
        if (!method || method === '') return c.json({ success: false, error: '결제 수단을 선택해 주세요. (카드/계좌이체/현금)' }, 400);
        const note = (payment_method_note != null && String(payment_method_note).trim() !== '') ? String(payment_method_note).trim() : null;
        const date = payment_date || null;
        const amt = parseInt(amount || '0', 10) || 0;
        await c.env.DB.prepare(
            `INSERT INTO hrd_student_payments (user_id, payment_method, payment_method_note, payment_date, amount)
             VALUES (?, ?, ?, ?, ?)`
        ).bind(userId, method, note, date, amt).run();
        return c.json({ success: true, message: '결재가 저장되었습니다.' });
    } catch (e: any) {
        console.error('Failed to add payment:', e);
        return c.json({ success: false, error: '결재 저장 실패: ' + e.message }, 500);
    }
});

// 상담자 목록 (관리자·강사 — 상담 수정 시 지정용)
app.get('/counselors', authMiddleware, async (c) => {
    try {
        const { results } = await c.env.DB.prepare(
            `SELECT id, name FROM users WHERE role IN('admin', 'teacher', 'instructor') AND status = 'active' ORDER BY name ASC`
        ).all();
        return c.json({ success: true, data: results || [] });
    } catch (e: any) {
        console.error('Failed to fetch counselors:', e);
        return c.json({ success: false, error: e.message }, 500);
    }
});

// 상담 이력 조회 (상담일지 통합 및 권한 필터링)
app.get('/students/:id/consultations', authMiddleware, requireCounselingStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const user = c.get('user'); // JWTPayload
        const allForTeacher = c.req.query('all') === '1';

        let query = `
                    SELECT
                    cl.id,
                        cl.counselor_id,
                        cl.content as message,
                        cl.counseling_date as consult_date,
                        u.name as memo,
                        u.role as counselor_role,
                        cl.category,
                        cl.method,
                        cl.created_at
            FROM hrd_counseling_logs cl
            LEFT JOIN users u ON cl.counselor_id = u.id
            WHERE cl.student_id = ?
                        `;

        const params: any[] = [id];

        // 권한: admin은 전체, teacher는 기본 본인만 / ?all=1 이면 해당 수강생 전체 상담 (강사 상담 페이지용)
        if (user.role === 'teacher' && !allForTeacher) {
            query += " AND cl.counselor_id = ? ";
            params.push(user.userId);
        }

        query += " ORDER BY cl.counseling_date DESC, cl.created_at DESC";

        const { results } = await c.env.DB.prepare(query).bind(...params).all();

        return c.json({ success: true, data: results });
    } catch (e: any) {
        console.error('Failed to fetch consultations:', e);
        return c.json({ success: false, error: '상담 이력 조회 실패: ' + e.message }, 500);
    }
});

// 상담 이력 추가 (상담일지 통합) — 로그인한 사용자를 상담자로 사용
app.post('/students/:id/consultations', authMiddleware, requireCounselingStaff, async (c) => {
    try {
        const studentId = c.req.param('id');
        const body = await c.req.json();
        const content = body.content != null ? String(body.content) : '';
        const date = body.date || new Date().toISOString().split('T')[0];
        const category = body.category || 'academic';
        const method = body.method || 'face_to_face';
        let courseId = body.course_id != null ? (typeof body.course_id === 'number' ? body.course_id : parseInt(String(body.course_id), 10) || null) : null;
        const user = c.get('user') as JWTPayload;
        const counselorId = user.userId;

        // course_id는 courses(id) FK — 강사 페이지에서 오는 값은 회차(session) ID일 수 있으므로, 회차면 동일 해석 로직으로 LMS 과정 ID로 저장
        if (courseId != null) {
            const resolved = await resolveSessionToLmsCourseId(c.env.DB, courseId, body.session_id);
            courseId = resolved;
        }

        // hrd_counseling_logs 에 저장
        await c.env.DB.prepare(`
            INSERT INTO hrd_counseling_logs(
                student_id, counselor_id, course_id, counseling_date,
                category, method, content, created_at, updated_at
            ) VALUES(?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        `).bind(studentId, counselorId, courseId, date, category, method, content).run();

        // last_consult 업데이트 (hrd_student_details 행이 없어도 상담 저장은 성공 처리)
        try {
            await c.env.DB.prepare(`
                UPDATE hrd_student_details SET last_consult = ? WHERE user_id = ?
            `).bind(date, studentId).run();
        } catch (_) {
            // 테이블/컬럼 없거나 행 없음 시 무시
        }

        return c.json({ success: true });
    } catch (e: any) {
        console.error('Failed to add consultation:', e);
        return c.json({ success: false, error: '상담 이력 추가 실패: ' + (e?.message || String(e)) }, 500);
    }
});

// 훈련생 수강 이력 조회 (회차별)
app.get('/students/:id/enrollments', authMiddleware, async (c) => {
    try {
        const id = c.req.param('id');
        const { DB } = c.env;

        const { results } = await DB.prepare(`
            SELECT
                    cs.id as session_id,
                        cs.session_number,
                        cs.session_name,
                        cs.training_start_date,
                        cs.training_end_date,
                        cs.status as session_status,
                        ac.name as course_name,
                        cse.status as enrollment_status,
                        cse.enrolled_at,
                        cse.dropped_at,
                        cse.drop_reason,
                        cse.drop_memo
            FROM course_session_enrollments cse
            JOIN course_sessions cs ON cse.session_id = cs.id
            JOIN approved_courses ac ON cs.approved_course_id = ac.id
            WHERE cse.user_id = ?
                        ORDER BY cs.training_start_date DESC
                            `).bind(id).all();

        return c.json({ success: true, data: results || [] });
    } catch (e: any) {
        console.error('Failed to fetch student enrollments:', e);
        return c.json({ success: false, error: '수강 이력 조회 실패: ' + e.message }, 500);
    }
});

// ============================================
// 훈련시설 관리 API
// ============================================

// 훈련시설 목록 조회
app.get('/facilities', authMiddleware, requireStaff, async (c) => {
    try {
        const search = c.req.query('search');
        let query = `
            SELECT f.*,
                        (SELECT url FROM hrd_facility_images WHERE facility_id = f.id ORDER BY created_at DESC LIMIT 1) as image_url
            FROM hrd_facilities f 
            WHERE 1 = 1
                `;
        const params: any[] = [];

        if (search) {
            query += " AND name LIKE ?";
            params.push(`%${search}%`);
        }

        query += " ORDER BY name ASC";
        const { results } = await c.env.DB.prepare(query).bind(...params).all();

        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to fetch facilities:', e);
        return c.json({ success: false, error: '훈련시설 목록 조회 실패' }, 500);
    }
});

// 훈련시설 등록
app.post('/facilities', authMiddleware, requireStaff, async (c) => {
    try {
        const body = await c.req.json();
        const { name, area, managerMain, managerSub, description, image_url } = body;

        const result = await c.env.DB.prepare(`
            INSERT INTO hrd_facilities(name, area, manager_main, manager_sub, description, status)
            VALUES(?, ?, ?, ?, ?, '양호')
                `).bind(name, area ? parseFloat(area) : null, managerMain || null, managerSub || null, description || null).run();

        const facilityId = result.meta.last_row_id;

        // 초기 이미지가 있는 경우 이미지 테이블에도 등록
        if (image_url) {
            await c.env.DB.prepare(`
                INSERT INTO hrd_facility_images(facility_id, name, size, url)
            VALUES(?, ?, ?, ?)
                `).bind(facilityId, 'initial_photo.jpg', Math.round(image_url.length * 0.75), image_url).run();
        }

        return c.json({ success: true, data: { id: facilityId } });
    } catch (e) {
        console.error('Failed to create facility:', e);
        return c.json({ success: false, error: '훈련시설 등록 실패' }, 500);
    }
});

// 훈련시설 수정
app.put('/facilities', authMiddleware, requireStaff, async (c) => {
    try {
        const body = await c.req.json();
        const { id, name, area, managerMain, managerSub, description, status, image_url } = body;

        await c.env.DB.prepare(`
            UPDATE hrd_facilities 
            SET name = ?, area = ?, manager_main = ?, manager_sub = ?, description = ?, status = ?
                WHERE id = ?
                    `).bind(name, area ? parseFloat(area) : null, managerMain || null, managerSub || null, description || null, status, id).run();

        if (image_url) {
            await c.env.DB.prepare(`
                INSERT INTO hrd_facility_images(facility_id, name, size, url)
            VALUES(?, ?, ?, ?)
            `).bind(id, 'manual_update.jpg', Math.round(image_url.length * 0.75), image_url).run();
        }

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to update facility:', e);
        return c.json({ success: false, error: '훈련시설 수정 실패' }, 500);
    }
});

// 훈련시설 삭제
app.delete('/facilities/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');

        // 외래 키 제약 조건 오류 방지를 위해 관련 데이터를 먼저 수동으로 삭제
        await c.env.DB.batch([
            c.env.DB.prepare("DELETE FROM hrd_facility_maintenance WHERE facility_id = ?").bind(id),
            c.env.DB.prepare("DELETE FROM hrd_facility_images WHERE facility_id = ?").bind(id),
            c.env.DB.prepare("DELETE FROM hrd_facility_items WHERE facility_id = ?").bind(id),
            c.env.DB.prepare("DELETE FROM hrd_facility_reservations WHERE facility_id = ?").bind(id),
            c.env.DB.prepare("DELETE FROM hrd_facilities WHERE id = ?").bind(id)
        ]);

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to delete facility:', e);
        return c.json({ success: false, error: '훈련시설 삭제 실패: ' + (e instanceof Error ? e.message : String(e)) }, 500);
    }
});

// 시설 관리 대장 조회
app.get('/facilities/:id/maintenance', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');

        const fId = parseInt(id);
        if (isNaN(fId)) return c.json({ success: false, error: `유효하지 않은 시설 ID: ${id} ` }, 400);

        try {
            // 안전 장치: 테이블이 없으면 생성
            await c.env.DB.prepare(`
                CREATE TABLE IF NOT EXISTS hrd_facility_maintenance(
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                facility_id INTEGER,
                status TEXT,
                title TEXT,
                price INTEGER DEFAULT 0,
                vendor TEXT,
                manager TEXT,
                memo TEXT,
                date TEXT,
                progress TEXT DEFAULT 'pending',
                created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
            )
                `).run();

            // 기존 테이블 컬럼 마이그레이션 (개별 try-catch로 독립 실행)
            try {
                await c.env.DB.prepare("ALTER TABLE hrd_facility_maintenance ADD COLUMN progress TEXT DEFAULT 'pending'").run();
            } catch (ignore) { }

            try {
                await c.env.DB.prepare("ALTER TABLE hrd_facility_maintenance ADD COLUMN updated_at DATETIME DEFAULT CURRENT_TIMESTAMP").run();
            } catch (ignore) { }

            const { results } = await c.env.DB.prepare(`
            SELECT * FROM hrd_facility_maintenance 
                WHERE facility_id = ?
                ORDER BY date DESC, created_at DESC
            `).bind(fId).all();

            return c.json({ success: true, data: results || [] });
        } catch (dbError) {
            console.error('DB Error fetching maintenance logs:', dbError);
            return c.json({
                success: false,
                error: '[v4-GET] 데이터베이스 오류: ' + (dbError instanceof Error ? dbError.message : String(dbError))
            }, 500);
        }
    } catch (e) {
        console.error('General Error in fetching maintenance logs:', e);
        return c.json({ success: false, error: '[v4-GET] 알 수 없는 오류: ' + (e instanceof Error ? e.message : String(e)) }, 500);
    }
});

// 시설 관리 대장 항목 수정 (점검/수리 내용 수정)
app.put('/facilities/maintenance/:logId', authMiddleware, requireStaff, async (c) => {
    try {
        const logId = c.req.param('logId');
        const body = await c.req.json();
        const { progress, title, price, vendor, manager, memo, date } = body;

        // 동적 업데이트 쿼리 (SET 구문을 동적으로 생성)
        const updates: string[] = [];
        const params: any[] = [];

        if (progress) { updates.push("progress = ?"); params.push(progress); }
        if (title !== undefined) { updates.push("title = ?"); params.push(title); }
        if (price !== undefined) { updates.push("price = ?"); params.push(parseInt(price || 0)); }
        if (vendor !== undefined) { updates.push("vendor = ?"); params.push(vendor); }
        if (manager !== undefined) { updates.push("manager = ?"); params.push(manager); }
        if (memo !== undefined) { updates.push("memo = ?"); params.push(memo); }
        if (date) { updates.push("date = ?"); params.push(date); }

        if (updates.length === 0) {
            return c.json({ success: true, message: '변경 내용 없음' });
        }

        const query = `UPDATE hrd_facility_maintenance SET ${updates.join(", ")}, updated_at = CURRENT_TIMESTAMP WHERE id = ? `;
        params.push(logId);

        try {
            await c.env.DB.prepare(query).bind(...params).run();
        } catch (dbError) {
            // updated_at 컬럼이 없을 경우를 대비한 폴백 (과도기적 조치)
            const fallbackQuery = `UPDATE hrd_facility_maintenance SET ${updates.join(", ")} WHERE id = ? `;
            await c.env.DB.prepare(fallbackQuery).bind(...params).run();
        }

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to update maintenance log:', e);
        return c.json({
            success: false,
            error: '수정 실패: ' + (e instanceof Error ? e.message : String(e))
        }, 500);
    }
});

// 시설 관리 대장 항목 삭제 (점검기록/수리요청 삭제)
app.delete('/facilities/maintenance/:logId', authMiddleware, requireStaff, async (c) => {
    try {
        const logId = c.req.param('logId');
        const id = parseInt(logId);
        if (isNaN(id)) return c.json({ success: false, error: '유효하지 않은 기록 ID입니다.' }, 400);
        await c.env.DB.prepare('DELETE FROM hrd_facility_maintenance WHERE id = ?').bind(id).run();
        return c.json({ success: true, message: '삭제되었습니다.' });
    } catch (e) {
        console.error('Failed to delete maintenance log:', e);
        return c.json({ success: false, error: '삭제 실패: ' + (e instanceof Error ? e.message : String(e)) }, 500);
    }
});

// 시설 관리 대장 등록
app.post('/facilities/:id/maintenance', authMiddleware, requireStaff, async (c) => {
    try {
        const facilityId = c.req.param('id');
        const body = await c.req.json();
        const { status, title, price, vendor, manager, memo, date } = body;

        // Check의 경우 기본 progress는 'completed', Repair는 'pending'
        // const progress = status === 'check' ? 'completed' : 'pending'; (DB 컬럼 없음)

        if (!facilityId) return c.json({ success: false, error: '시설 ID가 필요합니다.' }, 400);

        const fId = parseInt(facilityId);
        if (isNaN(fId)) return c.json({ success: false, error: `유효하지 않은 시설 ID: ${facilityId} ` }, 400);

        // 상세 로그 로깅 (서버 콘솔용)
        console.log(`Adding maintenance log: facilityId = ${fId}, status = ${status}, title = ${title} `);

        try {
            await c.env.DB.prepare(`
                INSERT INTO hrd_facility_maintenance(facility_id, status, title, price, vendor, manager, memo, date)
            VALUES(?, ?, ?, ?, ?, ?, ?, ?)
                `).bind(
                fId,
                status || null,
                title || null,
                parseInt(price || 0),
                vendor || null,
                manager || '관리자',
                memo || null,
                date || new Date().toISOString()
            ).run();

            // 시설의 최종 점검일 및 상태 업데이트
            await c.env.DB.prepare(`
                UPDATE hrd_facilities SET last_check = ?, status = ? WHERE id = ?
                `).bind(date || new Date().toISOString(), status === 'repair' ? '점검필요' : '양호', fId).run();

            return c.json({ success: true });
        } catch (dbError) {
            console.error('DB Error adding maintenance log:', dbError);
            return c.json({
                success: false,
                error: '[v3] 데이터베이스 오류: ' + (dbError instanceof Error ? dbError.message : String(dbError))
            }, 500);
        }
    } catch (e) {
        console.error('General Error in maintenance log registration:', e);
        return c.json({ success: false, error: '[v3] 알 수 없는 오류: ' + (e instanceof Error ? e.message : String(e)) }, 500);
    }
});

// 시설 이미지 조회
app.get('/facilities/:id/images', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const { results } = await c.env.DB.prepare(`
            SELECT * FROM hrd_facility_images WHERE facility_id = ? ORDER BY created_at DESC
                `).bind(id).all();
        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to fetch facility images:', e);
        return c.json({ success: false, error: '시설 이미지 조회 실패' }, 500);
    }
});

// 시설 이미지 등록 (실제 파일 업로드는 별도 처리하거나 URL만 저장)
app.post('/facilities/:id/images', authMiddleware, requireStaff, async (c) => {
    try {
        const facilityId = c.req.param('id');
        const body = await c.req.json();
        const { name, size, url } = body;

        const result = await c.env.DB.prepare(`
            INSERT INTO hrd_facility_images(facility_id, name, size, url)
            VALUES(?, ?, ?, ?)
                `).bind(facilityId, name, size, url).run();

        return c.json({ success: true, data: { id: result.meta.last_row_id } });
    } catch (e) {
        console.error('Failed to add facility image:', e);
        return c.json({ success: false, error: '시설 이미지 등록 실패' }, 500);
    }
});

// 개별 이미지 삭제
app.delete('/facilities/images/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        await c.env.DB.prepare("DELETE FROM hrd_facility_images WHERE id = ?").bind(id).run();
        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to delete image:', e);
        return c.json({ success: false, error: '이미지 삭제 실패' }, 500);
    }
});

// 시설 내 물품 목록 조회
app.get('/facilities/:id/items', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        // 1. Get facility name
        const facility: any = await c.env.DB.prepare("SELECT name FROM hrd_facilities WHERE id = ?").bind(id).first();
        if (!facility) return c.json({ success: false, error: '시설을 찾을 수 없습니다.' }, 404);

        // 2. Search items where location contains facility name (simple matching)
        const { results } = await c.env.DB.prepare("SELECT * FROM hrd_items WHERE location LIKE ?").bind(`%${facility.name}%`).all();

        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to fetch facility items:', e);
        return c.json({ success: false, error: '시설 물품 조회 실패' }, 500);
    }
});

// ============================================
// 출석 관리 API
// ============================================

// HRD 회차 단건 조회 — LMS 헤더 전용 (session.id로 정확히 한 회차만 반환)
app.get('/sessions/:id', authMiddleware, async (c) => {
    try {
        const sid = parseInt(c.req.param('id'), 10);
        if (isNaN(sid) || sid < 1) return c.json({ success: false, error: '잘못된 회차 ID입니다.' }, 400);

        const DB = c.env.DB;
        const session: any = await DB.prepare(`
            SELECT s.*,
                   a.name as approved_course_name,
                   a.instructor_name as approved_instructor_name,
                   a.daily_hours, a.total_hours, a.total_days,
                   cat.name as category_name
            FROM course_sessions s
            LEFT JOIN approved_courses a ON s.approved_course_id = a.id
            LEFT JOIN course_categories cat ON a.category_id = cat.id
            WHERE s.id = ?
        `).bind(sid).first();

        if (!session) return c.json({ success: false, error: '회차를 찾을 수 없습니다.' }, 404);

        const courseName = session.approved_course_name || '미지정 과정';
        const sessionNum = session.session_number || '1';
        const sessionNameSuffix = session.session_name ? ` - ${session.session_name}` : '';
        const fullTitle = `${courseName} (${sessionNum}회차)${sessionNameSuffix}`;

        const studentCount = await DB.prepare(
            'SELECT COUNT(*) as cnt FROM course_session_enrollments WHERE session_id = ? AND status IN ("approved","enrolled","completed")'
        ).bind(sid).first<{ cnt: number }>();

        return c.json({
            success: true,
            data: {
                id: session.id,
                title: fullTitle,
                name: fullTitle,
                category: session.category_name || '국비지원',
                status: getEffectiveSessionStatus({
                    status: session.status || 'recruiting',
                    training_start_date: session.training_start_date,
                    training_end_date: session.training_end_date,
                    recruitment_status: session.recruitment_status,
                }),
                start_date: session.training_start_date,
                end_date: session.training_end_date,
                start_time: session.training_time_start,
                end_time: session.training_time_end,
                teacher_name: session.instructor_name || session.approved_instructor_name,
                current_students: studentCount?.cnt ?? 0,
            }
        });
    } catch (e: any) {
        console.error('HRD session detail error:', e);
        return c.json({ success: false, error: e.message }, 500);
    }
});

// 출석 현황 조회 (특정 날짜, 특정 과정)
/** HRD 출석부용 회차 ID 해석: 명시적 sessionId > lms_course_id 매칭 > course_sessions.id 매칭 */
async function resolveHrdSessionForAttendance(
    DB: D1Database,
    rawId: number,
    explicitSessionId?: string | number | null
): Promise<number | null> {
    const exp = explicitSessionId != null && String(explicitSessionId).trim() !== ''
        ? parseInt(String(explicitSessionId), 10)
        : NaN;
    if (Number.isFinite(exp) && exp > 0) {
        const byExp = await DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(exp).first<{ id: number }>();
        if (byExp) return Number(byExp.id);
    }
    if (!Number.isFinite(rawId) || rawId <= 0) return null;
    // courseId로 lms_course_id(예: 39 → session 40)가 넘어온 경우를 우선 매칭해 session.id=39 충돌 방지
    const byLms = await DB.prepare('SELECT id FROM course_sessions WHERE lms_course_id = ? ORDER BY id DESC LIMIT 1').bind(rawId).first<{ id: number }>();
    if (byLms) return Number(byLms.id);
    const byId = await DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(rawId).first<{ id: number }>();
    return byId ? Number(byId.id) : null;
}

/** 강사가 해당 HRD 회차 출석부에 접근 가능한지 확인 (시간표 + 강사명 + 연동 과정 담당강사 모두 허용) */
async function canTeacherAccessHrdSession(DB: D1Database, userId: number, sessionId: number): Promise<boolean> {
    const teacherRow: any = await DB.prepare('SELECT id, name FROM users WHERE id = ?').bind(userId).first();
    const teacherName = String(teacherRow?.name || '').trim();
    const ids = new Set<number>([userId]);
    if (teacherName) {
        const { results: sameUsers } = await DB.prepare('SELECT id FROM users WHERE TRIM(name) = ?').bind(teacherName).all();
        for (const u of (sameUsers || []) as any[]) {
            if (u.id != null) ids.add(Number(u.id));
        }
    }
    const idList = Array.from(ids);
    const placeholders = idList.map(() => '?').join(',');

    // 1. 시간표 배정 강사 확인
    const inTimetable = await DB.prepare(
        `SELECT 1 FROM session_timetable WHERE session_id = ? AND instructor_id IN (${placeholders}) LIMIT 1`
    ).bind(sessionId, ...idList).first();
    if (inTimetable) return true;

    // 2. 회차/승인과정 강사명 또는 연동 LMS 과정 teacher_id 확인
    const csRow: any = await DB.prepare(`
        SELECT cs.instructor_name, cs.lms_course_id, ac.instructor_name as approved_instructor_name, c.teacher_id
        FROM course_sessions cs
        LEFT JOIN approved_courses ac ON cs.approved_course_id = ac.id
        LEFT JOIN courses c ON cs.lms_course_id = c.id
        WHERE cs.id = ?
    `).bind(sessionId).first();
    if (!csRow) return false;
    if (csRow.teacher_id != null && ids.has(Number(csRow.teacher_id))) return true;
    if (teacherName) {
        if (String(csRow.instructor_name || '').includes(teacherName)) return true;
        if (String(csRow.approved_instructor_name || '').includes(teacherName)) return true;
    }
    return false;
}

app.get('/attendance', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const courseId = c.req.query('courseId');
        const sessionIdParam = c.req.query('sessionId') || c.req.query('session_id');
        const date = c.req.query('date');

        if ((!courseId && !sessionIdParam) || !date) {
            return c.json({ success: false, error: '과정과 날짜를 선택해주세요.' }, 400);
        }

        const rawId = courseId ? parseInt(courseId, 10) : NaN;
        const resolvedSessionId = await resolveHrdSessionForAttendance(c.env.DB, rawId, sessionIdParam);
        const isSession = resolvedSessionId != null;

        // 강사인 경우 권한 확인
        if (user.role === 'teacher') {
            if (isSession) {
                const allowed = await canTeacherAccessHrdSession(c.env.DB, user.userId, resolvedSessionId!);
                if (!allowed) {
                    return forbiddenResponse(c, '이 회차에 대한 권한이 없습니다.');
                }
            } else {
                // 일반 과정인 경우: 과정 담당 강사인지 확인
                const course: any = await c.env.DB.prepare("SELECT teacher_id FROM courses WHERE id = ?").bind(rawId).first();
                if (!course || course.teacher_id !== user.userId) {
                    return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');
                }
            }
        }

        // 2. 해당 과정의 수강생 목록 및 출석 정보 조회
        let query = '';
        if (isSession) {
            // HRD 회차용 쿼리
            query = `
                SELECT
                    u.id,
                    u.name || CASE WHEN cse.status = 'dropped' THEN ' (중도탈락)' ELSE '' END as name,
                    u.phone,
                    '' as package_type,
                    cse.id as enrollment_id,
                    al.status,
                    al.check_in_time as in_time,
                    al.check_out_time as out_time,
                    al.note as memo
                FROM users u
                JOIN course_session_enrollments cse ON u.id = cse.user_id
                LEFT JOIN hrd_student_details d ON u.id = d.user_id
                LEFT JOIN attendance_logs al ON cse.id = al.enrollment_id AND al.date = ? AND ${attendanceKindSql('al', 'session')}
                WHERE cse.session_id = ? AND u.role = 'student'
                  AND (cse.status <> 'dropped' OR cse.dropped_at > ?)
                ORDER BY u.name ASC
            `;
        } else {
            // 일반 과정용 쿼리
            query = `
                SELECT
                    u.id, u.name, u.phone,
                    d.package_type,
                    e.id as enrollment_id,
                    al.status,
                    al.check_in_time as in_time,
                    al.check_out_time as out_time,
                    al.note as memo
                FROM users u
                LEFT JOIN hrd_student_details d ON u.id = d.user_id
                JOIN enrollments e ON u.id = e.user_id
                LEFT JOIN attendance_logs al ON e.id = al.enrollment_id AND al.date = ? AND ${attendanceKindSql('al', 'course')}
                WHERE e.course_id = ? AND u.role = 'student'
                ORDER BY u.name ASC
            `;
        }

        const binds = isSession ? [date, resolvedSessionId, date] : [date, rawId];
        const { results } = await c.env.DB.prepare(query).bind(...binds).all();

        // 데이터 포맷팅
        const resultData = results.map((row: any) => ({
            id: row.id,
            name: row.name,
            phone: row.phone,
            package_type: row.package_type || '',
            status: row.status || 'pending', // 값이 없으면 미처리 상태
            in_time: row.in_time || '',
            out_time: row.out_time || '',
            memo: row.memo || ''
        }));

        return c.json({ success: true, data: resultData });
    } catch (e) {
        console.error('Failed to fetch attendance:', e);
        return c.json({ success: false, error: '출석 현황 조회 실패' }, 500);
    }
});

// 전체 과정 출석 요약 정보 조회 (페이지네이션, 검색, 과정 상태 필터 지원)
// stats=cumulative: 현재까지 누적 통계(출석/지각/결석), pending은 선택일 기준 | stats=today: 선택일만
app.get('/attendance/summary', authMiddleware, async (c) => {
    try {
        const date = c.req.query('date') || new Date().toISOString().split('T')[0];
        const statsScope = (c.req.query('stats') || 'cumulative').toLowerCase(); // cumulative | today
        const page = Math.max(1, parseInt(c.req.query('page') || '1'));
        const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '10')));
        const search = c.req.query('search') || '';
        const statusFilter = (c.req.query('status') || 'all').toLowerCase();
        const offset = (page - 1) * limit;

        let whereClause = "";
        const searchParams: (string | number)[] = [];
        if (search) {
            whereClause = " AND (a.name LIKE ? OR s.instructor_name LIKE ?)";
            searchParams.push(`%${search}%`, `%${search}%`);
        }
        if (statusFilter && statusFilter !== 'all' && ['recruiting', 'in_progress', 'completed', 'closed', 'always_open'].includes(statusFilter)) {
            whereClause += " AND s.status = ?";
            searchParams.push(statusFilter);
        }

        const coursesQuery = `
            SELECT s.id, s.status, s.lms_course_id,
                   (a.name || ' (' || s.session_number || '회차' || CASE WHEN s.session_name IS NOT NULL AND TRIM(s.session_name) <> '' THEN ' - ' || s.session_name ELSE '' END || ')') as title,
                   s.instructor_name as teacher_name, 'hrd' as type, s.created_at
            FROM course_sessions s
            JOIN approved_courses a ON s.approved_course_id = a.id
            WHERE 1=1
            ${whereClause}
            ORDER BY s.training_start_date DESC, s.id DESC
        `;

        const { results: allCourses } = await c.env.DB.prepare(coursesQuery).bind(...searchParams).all();
        const total = allCourses ? allCourses.length : 0;

        const dateCondition = statsScope === 'today' ? ' AND al.date = ?' : '';
        const dateParam = statsScope === 'today' ? [date] : [];
        const countStudents = statsScope === 'today' ? 'COUNT(e.id)' : 'COUNT(DISTINCT e.id)';

        // 1) 일반 과정 통계
        const generalStatsQuery = `
            SELECT 
                e.course_id as id, 
                ${countStudents} as total_students,
                SUM(CASE WHEN al.status = 'present' THEN 1 ELSE 0 END) as present,
                SUM(CASE WHEN al.status = 'late' THEN 1 ELSE 0 END) as late,
                SUM(CASE WHEN al.status = 'early_leave' THEN 1 ELSE 0 END) as early,
                SUM(CASE WHEN al.status = 'absent' THEN 1 ELSE 0 END) as absent,
                SUM(CASE WHEN al.status = 'public_leave' THEN 1 ELSE 0 END) as public_leave,
                SUM(CASE WHEN al.status = 'absent_under_50' THEN 1 ELSE 0 END) as absent_under_50,
                SUM(CASE WHEN al.status = 'late_and_early' THEN 1 ELSE 0 END) as late_and_early
            FROM enrollments e
            LEFT JOIN attendance_logs al ON e.id = al.enrollment_id ${dateCondition} AND ${attendanceKindSql('al', 'course')}
            WHERE e.status IN ('approved', 'enrolled', 'completed', 'active')
            GROUP BY e.course_id
        `;
        const { results: generalStatsResults } = await c.env.DB.prepare(generalStatsQuery).bind(...dateParam).all();
        const generalStatsMap = new Map((generalStatsResults || []).map((r: any) => [r.id, r]));

        // 2) HRD 회차 통계 (출석/지각/결석 = 누적 또는 당일)
        const hrdStatsQuery = `
            SELECT 
                e.session_id as id, 
                ${countStudents} as total_students,
                SUM(CASE WHEN al.status = 'present' THEN 1 ELSE 0 END) as present,
                SUM(CASE WHEN al.status = 'late' THEN 1 ELSE 0 END) as late,
                SUM(CASE WHEN al.status = 'early_leave' THEN 1 ELSE 0 END) as early,
                SUM(CASE WHEN al.status = 'absent' THEN 1 ELSE 0 END) as absent,
                SUM(CASE WHEN al.status = 'public_leave' THEN 1 ELSE 0 END) as public_leave,
                SUM(CASE WHEN al.status = 'absent_under_50' THEN 1 ELSE 0 END) as absent_under_50,
                SUM(CASE WHEN al.status = 'late_and_early' THEN 1 ELSE 0 END) as late_and_early
            FROM course_session_enrollments e
            LEFT JOIN attendance_logs al ON e.id = al.enrollment_id ${dateCondition} AND ${attendanceKindSql('al', 'session')}
            WHERE e.status IN ('approved', 'enrolled', 'completed', 'active')
            GROUP BY e.session_id
        `;
        const { results: hrdStatsResults } = await c.env.DB.prepare(hrdStatsQuery).bind(...dateParam).all();
        const hrdStatsMap = new Map((hrdStatsResults || []).map((r: any) => [r.id, r]));

        // 3) 미처리(선택일 기준): 해당 날짜에 기록이 없는 수강생 수
        const hrdPendingQuery = `
            SELECT e.session_id as id, COUNT(e.id) as total_students,
                SUM(CASE WHEN al.id IS NOT NULL THEN 1 ELSE 0 END) as handled
            FROM course_session_enrollments e
            LEFT JOIN attendance_logs al ON e.id = al.enrollment_id AND al.date = ? AND ${attendanceKindSql('al', 'session')}
            WHERE e.status IN ('approved', 'enrolled', 'completed', 'active')
            GROUP BY e.session_id
        `;
        const { results: hrdPendingResults } = await c.env.DB.prepare(hrdPendingQuery).bind(date).all();
        const hrdPendingMap = new Map((hrdPendingResults || []).map((r: any) => [r.id, { total: Number(r.total_students), handled: Number(r.handled) }]));
        const generalPendingQuery = `
            SELECT e.course_id as id, COUNT(e.id) as total_students,
                SUM(CASE WHEN al.id IS NOT NULL THEN 1 ELSE 0 END) as handled
            FROM enrollments e
            LEFT JOIN attendance_logs al ON e.id = al.enrollment_id AND al.date = ? AND ${attendanceKindSql('al', 'course')}
            WHERE e.status IN ('approved', 'enrolled', 'completed', 'active')
            GROUP BY e.course_id
        `;
        const { results: generalPendingResults } = await c.env.DB.prepare(generalPendingQuery).bind(date).all();
        const generalPendingMap = new Map((generalPendingResults || []).map((r: any) => [r.id, { total: Number(r.total_students), handled: Number(r.handled) }]));

        const statusLabels: Record<string, string> = { recruiting: '모집중', in_progress: '진행중', completed: '마감', closed: '종료', always_open: '상시모집' };

        // 4) 결합 및 상세 데이터 구성 (출석/지각/결석 = 누적 또는 당일, 미처리 = 선택일 기준)
        const allSummaryData = (allCourses || []).map((course: any) => {
            const stats = (course.type === 'general' ? generalStatsMap.get(course.id) : hrdStatsMap.get(course.id)) || {
                total_students: 0,
                present: 0,
                late: 0,
                early: 0,
                absent: 0,
                public_leave: 0,
                absent_under_50: 0,
                late_and_early: 0
            };
            const pendingInfo = (course.type === 'general' ? generalPendingMap.get(course.id) : hrdPendingMap.get(course.id)) || { total: 0, handled: 0 };

            const totalStudents = Number(stats.total_students) || 0;
            const present = Number(stats.present) || 0;
            const late = Number(stats.late) || 0;
            const early = Number(stats.early) || 0;
            const absent = Number(stats.absent) || 0;
            const public_leave = Number(stats.public_leave) || 0;
            const absent_under_50 = Number(stats.absent_under_50) || 0;
            const late_and_early = Number(stats.late_and_early) || 0;

            const handledAbsents = absent + absent_under_50;
            const handledLates = late + early + late_and_early;
            const pending = Math.max(0, (pendingInfo.total || totalStudents) - (pendingInfo.handled ?? 0));
            const totalHandled = present + handledLates + handledAbsents + public_leave;
            const rate = totalHandled > 0 ? Math.round(((present + handledLates + public_leave) / totalHandled) * 100) : (totalStudents > 0 ? Math.round(((totalStudents - handledAbsents) / totalStudents) * 100) : 0);

            return {
                id: course.id,
                session_id: course.type === 'hrd' ? course.id : null,
                lms_course_id: course.type === 'hrd' ? (course.lms_course_id ?? null) : course.id,
                title: course.title,
                status: course.status,
                status_label: statusLabels[course.status] || course.status || '-',
                teacher_name: course.teacher_name || '-',
                total_students: totalStudents,
                present,
                late: handledLates,
                absent: handledAbsents,
                pending,
                rate,
                type: course.type
            };
        });

        // 3. 글로벌 통계 산출
        const globalStats = {
            totalCourses: total,
            totalPresent: allSummaryData.reduce((acc, c) => acc + c.present, 0),
            totalAbsent: allSummaryData.reduce((acc, c) => acc + c.absent, 0),
            avgRate: total > 0 ? Math.round(allSummaryData.reduce((acc, c) => acc + c.rate, 0) / total) : 0
        };

        // 4. 페이지네이션 적용
        const paginatedData = allSummaryData.slice(offset, offset + limit);

        return c.json({
            success: true,
            data: paginatedData,
            pagination: {
                total,
                page,
                limit,
                totalPages: Math.ceil(total / limit)
            },
            stats: globalStats
        });
    } catch (e) {
        console.error('Failed to fetch attendance summary:', e);
        return c.json({ success: false, error: '출석 요약 조회 실패' }, 500);
    }
});

// 미처리 출석 항목 삭제 (해당 날짜·회차의 status NULL/빈값/pending 기록 삭제)
app.delete('/attendance/unprocessed', authMiddleware, async (c) => {
    try {
        const sessionId = c.req.query('sessionId');
        const date = c.req.query('date');
        if (!sessionId || !date) {
            return c.json({ success: false, error: 'sessionId와 date가 필요합니다.' }, 400);
        }
        const sid = Number(sessionId);
        if (isNaN(sid)) return c.json({ success: false, error: '유효하지 않은 sessionId입니다.' }, 400);

        const result = await c.env.DB.prepare(`
            DELETE FROM attendance_logs
            WHERE enrollment_id IN (SELECT id FROM course_session_enrollments WHERE session_id = ?)
            AND date = ? AND ${attendanceKindSql('', 'session')}
            AND (status IS NULL OR status = '' OR status = 'pending')
        `).bind(sid, date).run();
        const deleted = result.meta.changes ?? 0;
        return c.json({ success: true, deleted });
    } catch (e: any) {
        console.error('Failed to delete unprocessed attendance:', e);
        return c.json({ success: false, error: e.message || '미처리 항목 삭제 실패' }, 500);
    }
});

// 훈련생 출결사항 출력용: 회차 정보 + 훈련일정 + 수강생 + 출결 데이터
app.get('/attendance/print-form', authMiddleware, requireStaff, async (c) => {
    try {
        const rawSessionId = c.req.query('sessionId') || c.req.query('session_id');
        if (!rawSessionId) {
            return c.json({ success: false, error: 'sessionId가 필요합니다.' }, 400);
        }

        const DB = c.env.DB;
        const rawNum = parseInt(rawSessionId, 10);
        let sessionId = rawSessionId;
        if (Number.isFinite(rawNum) && rawNum > 0) {
            const directRow = await DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(rawNum).first<{ id: number }>();
            if (!directRow) {
                const byLms = await DB.prepare('SELECT id FROM course_sessions WHERE lms_course_id = ? ORDER BY id DESC LIMIT 1').bind(rawNum).first<{ id: number }>();
                if (byLms) sessionId = String(byLms.id);
            }
        }

        // 1. 회차 정보 (과정명, 기간, 강사, 시간, 강의실)
        const sessionRow = await DB.prepare(`
            SELECT s.id, s.session_number, s.session_name, s.training_start_date, s.training_end_date, s.days_of_week,
                s.instructor_name, s.training_time_start, s.training_time_end, s.location as session_location,
                a.name as course_name, a.total_days, a.total_hours, a.daily_hours
            FROM course_sessions s
            JOIN approved_courses a ON s.approved_course_id = a.id
            WHERE s.id = ?
                `).bind(sessionId).first() as any;

        if (!sessionRow) {
            return c.json({ success: false, error: '회차를 찾을 수 없습니다.' }, 404);
        }

        const courseTitle = (sessionRow.course_name || '') + (sessionRow.session_number != null ? ` + ${sessionRow.session_number} 차` : '') + (sessionRow.session_name ? ' ' + sessionRow.session_name : '');
        const trainingPeriod = [sessionRow.training_start_date, sessionRow.training_end_date].filter(Boolean).map((d: string) => d.replace(/-/g, '.')).join('~');
        const trainingTime = [sessionRow.training_time_start, sessionRow.training_time_end].filter(Boolean).join('~').replace(/:00$/, '');

        // 강의실: session_timetable 첫 행의 location 또는 회차 location
        let classroom = sessionRow.session_location || '';
        if (!classroom) {
            const locRow = await DB.prepare('SELECT location FROM session_timetable WHERE session_id = ? AND location IS NOT NULL AND TRIM(location) != "" LIMIT 1').bind(sessionId).first() as any;
            classroom = locRow?.location || '제1강의실';
        }

        const instructors = (sessionRow.instructor_name || '').split(/[,/]/).map((n: string) => n.trim()).filter(Boolean).join('/') || '-';

        const settingRow = await DB.prepare('SELECT value FROM site_settings WHERE key = ?').bind('institution_name').first() as any;
        const institutionName = settingRow?.value || '와우쓰리디(WOW3D) 홍대센터';

        const info = {
            institution: institutionName,
            courseTitle,
            classroom,
            trainingTime: trainingTime || '-',
            instructors,
            trainingPeriod: trainingPeriod || '-',
        };

        // 2. 훈련일(일차) 목록: session_timetable (운영기간 내), 없으면 start~end 평일
        const trainingDays = datesToTrainingDayLabels(
            await getSessionTrainingDates(
                DB,
                Number(sessionId),
                sessionRow.training_start_date,
                sessionRow.training_end_date,
                sessionRow.days_of_week
            )
        );

        // 3. 수강생 (배정된 학생 + 중도탈락자 — 출석부에는 탈락 전 기록이 남아야 함)
        const studentsRows = await DB.prepare(`
            SELECT e.id as enrollment_id, u.id as user_id,
                   u.name || CASE WHEN e.status = 'dropped' THEN ' (중도탈락)' ELSE '' END as name,
                   u.phone
            FROM course_session_enrollments e
            JOIN users u ON e.user_id = u.id
            WHERE e.session_id = ? AND e.status IN ('approved', 'enrolled', 'completed', 'dropped')
            ORDER BY (e.status = 'dropped'), u.name ASC
        `).bind(sessionId).all();

        const students = (studentsRows.results || []).map((s: any, i: number) => ({
            no: i + 1,
            enrollment_id: s.enrollment_id,
            name: s.name || '-',
            phone: (s.phone || '').replace(/-/g, '-') || '-',
            classification: '훈련생', // 구분: DB에 없으면 기본값
        }));

        const enrollmentIds = students.map((s: any) => s.enrollment_id);
        const dates = trainingDays.map(t => t.date);
        let attendance: any[] = [];

        if (enrollmentIds.length > 0 && dates.length > 0) {
            const placeholders = enrollmentIds.map(() => '?').join(',');
            const datePlaceholders = dates.map(() => '?').join(',');

            const logsRows = await DB.prepare(`
                SELECT enrollment_id, date, status, check_in_time, check_out_time
                FROM attendance_logs
                WHERE enrollment_id IN (${placeholders}) AND date IN (${datePlaceholders})
                  AND ${attendanceKindSql('', 'session')}
            `).bind(...enrollmentIds, ...dates).all();

            attendance = (logsRows.results || []).map((l: any) => ({
                enrollment_id: l.enrollment_id,
                date: l.date,
                status: l.status,
                check_in_time: l.check_in_time,
                check_out_time: l.check_out_time,
            }));
        }

        // 출석률 계산을 위한 정보 준비
        const actualDailyMinutes = calcActualDailyMinutes(
            sessionRow.training_time_start,
            sessionRow.training_time_end,
            sessionRow.daily_hours || 0
        );

        const logsByEnrollment: Record<number, any[]> = {};
        attendance.forEach(l => {
            if (!logsByEnrollment[l.enrollment_id]) logsByEnrollment[l.enrollment_id] = [];
            logsByEnrollment[l.enrollment_id].push(l);
        });

        const todayStr = new Date().toISOString().split('T')[0];
        const progressedTrainingDays = trainingDays.filter(d => d.date <= todayStr).length;

        const studentsWithRates = students.map((s: any) => {
            const studentLogs = logsByEnrollment[s.enrollment_id] || [];

            let presentCount = 0;
            let absentCount = 0;
            let lateCount = 0;
            let earlyCount = 0;
            let outCount = 0;
            let accumulatedMinutes = 0;

            studentLogs.forEach(l => {
                const status = l.status;
                if (status === 'present') presentCount++;
                else if (status === 'absent' || status === 'absent_under_50') absentCount++;
                else if (status === 'late') lateCount++;
                else if (status === 'early_leave') earlyCount++;
                else if (status === 'public_leave') outCount++;
                else if (status === 'late_and_early') { lateCount++; earlyCount++; }

                accumulatedMinutes += calcAttendedMinutes(
                    status, l.check_in_time, l.check_out_time,
                    sessionRow.training_time_start || '09:00',
                    sessionRow.training_time_end || '18:00',
                    actualDailyMinutes
                );
            });

            // 1. 일 단위 출석률 (Long term style)
            const penaltyDays = Math.floor((lateCount + earlyCount + outCount) / 3);
            const totalAbsentConverted = absentCount + penaltyDays;

            const rateDay = progressedTrainingDays > 0
                ? Math.max(0, ((progressedTrainingDays - totalAbsentConverted) / progressedTrainingDays) * 100).toFixed(1)
                : '0.0';

            // 2. 시간 단위 출석률 (Short term style)
            const expectedCurrentMinutes = progressedTrainingDays * actualDailyMinutes;
            const rateMin = expectedCurrentMinutes > 0
                ? Math.min(100, (accumulatedMinutes / expectedCurrentMinutes) * 100).toFixed(1)
                : '0.0';

            return {
                ...s,
                rateDay,
                rateMin
            };
        });

        return c.json({
            success: true,
            data: {
                info,
                trainingDays,
                students: studentsWithRates,
                attendance,
            },
        });
    } catch (e) {
        console.error('Print-form attendance error:', e);
        return c.json({ success: false, error: '출결사항 출력 데이터 조회 실패' }, 500);
    }
});

// 월간 출석부 조회 (출력용). courseId + type=hrd 이면 회차(session) 기준으로 조회
app.get('/attendance/monthly', authMiddleware, requireStaff, async (c) => {
    try {
        const courseId = c.req.query('courseId');
        const year = c.req.query('year');
        const month = c.req.query('month'); // 1-12
        const type = (c.req.query('type') || '').trim().toLowerCase();

        if (!courseId || !year || !month) {
            return c.json({ success: false, error: '필수 정보가 누락되었습니다.' }, 400);
        }

        const dateStr = `${year}-${month.toString().padStart(2, '0')}`; // YYYY-MM
        const isHrd = type === 'hrd';

        let students: any[];
        let logs: any[];

        if (isHrd) {
            const explicitSid = c.req.query('sessionId') || c.req.query('session_id');
            const targetSessionId = await resolveHrdSessionForAttendance(c.env.DB, parseInt(courseId, 10), explicitSid) ?? parseInt(courseId, 10);
            // HRD 회차: course_session_enrollments + attendance_logs (배정된 학생 포함: approved, enrolled)
            const studentsRes = await c.env.DB.prepare(`
                SELECT u.id,
                       u.name || CASE WHEN e.status = 'dropped' THEN ' (중도탈락)' ELSE '' END as name,
                       u.phone, e.id as enrollment_id
                FROM course_session_enrollments e
                JOIN users u ON e.user_id = u.id
                WHERE e.session_id = ?
                  AND (e.status IN ('approved', 'enrolled', 'completed') OR (e.status = 'dropped' AND e.dropped_at >= ?))
                ORDER BY (e.status = 'dropped'), u.name ASC
            `).bind(targetSessionId, `${dateStr}-01`).all();
            students = studentsRes.results || [];

            const logsRes = await c.env.DB.prepare(`
                SELECT al.enrollment_id, al.date, al.status, al.check_in_time, al.check_out_time
                FROM attendance_logs al
                WHERE al.enrollment_id IN (SELECT id FROM course_session_enrollments WHERE session_id = ?)
                AND strftime('%Y-%m', al.date) = ? AND ${attendanceKindSql('al', 'session')}
            `).bind(targetSessionId, dateStr).all();
            logs = logsRes.results || [];
        } else {
            // legacy: enrollments + attendance_logs
            const studentsRes = await c.env.DB.prepare(`
                SELECT u.id, u.name, u.phone, e.id as enrollment_id
                FROM users u
                JOIN enrollments e ON u.id = e.user_id
                WHERE e.course_id = ? AND u.role = 'student'
                ORDER BY u.name ASC
            `).bind(courseId).all();
            students = studentsRes.results || [];

            const logsRes = await c.env.DB.prepare(`
                SELECT al.enrollment_id, al.date, al.status, al.check_in_time, al.check_out_time
                FROM attendance_logs al
                JOIN enrollments e ON al.enrollment_id = e.id
                WHERE e.course_id = ? AND strftime('%Y-%m', al.date) = ? AND ${attendanceKindSql('al', 'course')}
            `).bind(courseId, dateStr).all();
            logs = logsRes.results || [];
        }

        // 3. 데이터 병합
        const data = students.map((s: any) => {
            const studentLogs = logs.filter((l: any) => l.enrollment_id === s.enrollment_id);
            // 날짜별 상태 + 시간 맵 생성 (지각/조퇴 시간 표시용)
            const attendanceMap: Record<number, { status: string; checkIn?: string; checkOut?: string }> = {};
            studentLogs.forEach((l: any) => {
                const day = parseInt(l.date.split('-')[2]);
                attendanceMap[day] = {
                    status: l.status,
                    checkIn: l.check_in_time || '',
                    checkOut: l.check_out_time || ''
                };
            });
            return {
                id: s.id,
                name: s.name,
                phone: s.phone,
                attendance: attendanceMap
            };
        });

        return c.json({ success: true, data });
    } catch (e) {
        console.error('Failed to fetch monthly attendance:', e);
        return c.json({ success: false, error: '월간 출석부 조회 실패' }, 500);
    }
});

// 출석 기록 저장 (일괄 처리 — 일반 과정 및 HRD 회차 모두 지원)
app.post('/attendance', authMiddleware, requireStaff, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const body = await c.req.json();
        const { courseId, sessionId: bodySessionId, session_id: bodySessionIdAlt, date, attendances } = body;

        if ((!courseId && !bodySessionId && !bodySessionIdAlt) || !date || !attendances) {
            return c.json({ success: false, error: '필수 정보가 누락되었습니다.' }, 400);
        }

        const rawId = courseId != null ? parseInt(String(courseId), 10) : NaN;
        const resolvedSessionId = await resolveHrdSessionForAttendance(c.env.DB, rawId, bodySessionId ?? bodySessionIdAlt);
        const isSession = resolvedSessionId != null;

        // 강사인 경우 권한 확인
        if (user.role === 'teacher') {
            if (isSession) {
                const allowed = await canTeacherAccessHrdSession(c.env.DB, user.userId, resolvedSessionId!);
                if (!allowed) {
                    return forbiddenResponse(c, '이 회차에 대한 권한이 없습니다.');
                }
            } else {
                const course: any = await c.env.DB.prepare("SELECT teacher_id FROM courses WHERE id = ?").bind(rawId).first();
                if (!course || course.teacher_id !== user.userId) {
                    return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');
                }
            }
        }

        for (const att of attendances) {
            if (isSession) {
                const enrollment = await c.env.DB.prepare(
                    "SELECT id FROM course_session_enrollments WHERE user_id = ? AND session_id = ?"
                ).bind(att.studentId, resolvedSessionId).first();
                if (!enrollment) continue;
                await upsertAttendanceLog(c.env.DB, 'session', Number(enrollment.id), date, {
                    status: att.status,
                    check_in: att.inTime ?? null,
                    check_out: att.outTime ?? null,
                    note: att.memo ?? null,
                });
            } else {
                const enrollment = await c.env.DB.prepare(
                    "SELECT id FROM enrollments WHERE user_id = ? AND course_id = ?"
                ).bind(att.studentId, rawId).first();
                if (!enrollment) continue;
                await upsertAttendanceLog(c.env.DB, 'course', Number(enrollment.id), date, {
                    status: att.status,
                    check_in: att.inTime ?? null,
                    check_out: att.outTime ?? null,
                    note: att.memo ?? null,
                });
            }
        }

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to save attendance:', e);
        return c.json({ success: false, error: '출석 저장 실패' }, 500);
    }
});

// 대시보드 통계 조회 (기존 코드 유지)
app.get('/stats', authMiddleware, requireStaff, async (c) => {
    try {
        const studentCountResult = await c.env.DB.prepare("SELECT COUNT(*) as count FROM users WHERE role = 'student'").first();
        const studentCount = studentCountResult ? (studentCountResult as any).count : 0;

        // 운영 중인 과정 수 (일반 과정 + HRD 회차 통합)
        const coursesCountResult = await c.env.DB.prepare(`
            SELECT (
                SELECT COUNT(*) FROM courses WHERE status IN ('active', 'open', 'in_progress')
            ) + (
                SELECT COUNT(*) FROM course_sessions WHERE status IN ('active', 'open', 'in_progress', 'recruiting')
            ) as count
        `).first();
        const activeCourseCount = coursesCountResult ? (coursesCountResult as any).count : 0;

        const itemCount = await c.env.DB.prepare("SELECT COUNT(*) as count FROM hrd_items").first('count');
        const facilityCount = await c.env.DB.prepare("SELECT COUNT(*) as count FROM hrd_facilities").first('count');

        return c.json({
            success: true,
            data: {
                students: studentCount || 0,
                activeCourses: activeCourseCount || 0,
                items: itemCount || 0,
                facilities: facilityCount || 0,
                attendanceRate: await (async () => {
                    // 전체 출석 기록 수
                    const totalLogs: any = await c.env.DB.prepare("SELECT COUNT(*) as count FROM attendance_logs").first();
                    if (!totalLogs || totalLogs.count === 0) return 0;

                    // 결석(absent, absent_under_50)이 아닌 모든 상태를 출석으로 인정 (통일 로직)
                    const attendedLogs: any = await c.env.DB.prepare(
                        "SELECT COUNT(*) as count FROM attendance_logs WHERE status NOT IN ('absent', 'absent_under_50')"
                    ).first();

                    const rate = (attendedLogs.count / totalLogs.count) * 100;
                    return Math.round(rate * 10) / 10; // 소수점 첫째 자리까지 반올림
                })(),
                notifications: 3
            }
        });
    } catch (e) {
        console.error('Failed to fetch stats:', e);
        return c.json({ success: false, error: '통계 조회 실패' }, 500);
    }
});

// ==========================================
// 훈련생 상담 관리 API
// ==========================================

// GET /api/hrd/counseling - 상담 일지 목록 조회 (session_id: 회차별 담당학생 상담이력 연동)
app.get('/counseling', authMiddleware, requireCounselingStaff, async (c) => {
    try {
        const studentId = c.req.query('student_id');
        const courseId = c.req.query('course_id');
        const sessionId = c.req.query('session_id'); // 회차 ID - 해당 회차 수강생 상담만 조회
        const search = c.req.query('search');
        const type = c.req.query('type'); // 'admission' or 'academic'
        const consultationId = c.req.query('consultation_id');
        const date = c.req.query('date'); // YYYY-MM-DD

        let query = `
            SELECT 
                cl.*,
                u_student.name as student_name,
                u_student.profile_image as student_image,
                u_counselor.name as counselor_name,
                c.title as course_title,
                cons.name as consultation_name
            FROM hrd_counseling_logs cl
            LEFT JOIN users u_student ON cl.student_id = u_student.id
            LEFT JOIN users u_counselor ON cl.counselor_id = u_counselor.id
            LEFT JOIN courses c ON cl.course_id = c.id
            LEFT JOIN consultations cons ON cl.consultation_id = cons.id
            WHERE 1=1
        `;

        const params: any[] = [];

        if (studentId) {
            query += ' AND cl.student_id = ?';
            params.push(studentId);
        }

        if (courseId) {
            query += ' AND cl.course_id = ?';
            params.push(courseId);
        }

        if (sessionId) {
            query += ` AND cl.student_id IN (SELECT user_id FROM course_session_enrollments WHERE session_id = ? AND status IN ('approved', 'enrolled', 'completed'))`;
            params.push(sessionId);
        }

        if (search) {
            query += ' AND (u_student.name LIKE ? OR cl.content LIKE ? OR cons.name LIKE ?)';
            params.push(`%${search}%`, `%${search}%`, `%${search}%`);
        }

        if (type) {
            query += ' AND cl.counseling_type = ?';
            params.push(type);
        }

        if (consultationId) {
            query += ' AND cl.consultation_id = ?';
            params.push(consultationId);
        }

        if (date) {
            query += ' AND date(cl.counseling_date) = ?';
            params.push(date);
        }

        query += ' ORDER BY cl.counseling_date DESC';

        const { results } = await c.env.DB.prepare(query).bind(...params).all();
        return successResponse(c, results);
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// POST /api/hrd/counseling - 상담 일지 등록 (로그인한 사용자를 상담자로 저장)
app.post('/counseling', authMiddleware, requireCounselingStaff, async (c) => {
    try {
        const body = await c.req.json();
        const user = c.get('user') as JWTPayload;
        const counselorId = user.userId;

        const studentId = (body.student_id && body.student_id !== 0 && body.student_id !== '0') ? body.student_id : null;

        // course_id는 courses.id FK — 강사/LMS에서 넘기는 값이 회차(session) ID일 수 있으므로, courses에 없으면 null로 저장
        let courseId = body.course_id != null ? (typeof body.course_id === 'number' ? body.course_id : parseInt(String(body.course_id), 10) || null) : null;
        if (courseId != null) {
            try {
                const row = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?').bind(courseId).first();
                if (!row) courseId = null;
            } catch (_) {
                courseId = null;
            }
        }

        await c.env.DB.prepare(`
            INSERT INTO hrd_counseling_logs (
                student_id, counselor_id, course_id, counseling_date, 
                category, method, content, result, next_counseling_date,
                counseling_type, consultation_id
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
            studentId, counselorId, courseId,
            body.counseling_date || new Date().toISOString(),
            body.category, body.method, body.content, body.result, body.next_counseling_date,
            body.counseling_type || 'academic', body.consultation_id
        ).run();

        return successResponse(c, { success: true }, '상담 일지가 등록되었습니다.');
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// PUT /api/hrd/counseling/:id - 상담 일지 수정
app.put('/counseling/:id', authMiddleware, requireCounselingStaff, async (c) => {
    const id = c.req.param('id');
    try {
        const body = await c.req.json();
        const studentId = (body.student_id && body.student_id !== 0 && body.student_id !== '0') ? body.student_id : null;
        const counselorId = (body.counselor_id != null && body.counselor_id !== '' && body.counselor_id !== '0') ? body.counselor_id : null;

        let courseId = body.course_id != null ? (typeof body.course_id === 'number' ? body.course_id : parseInt(String(body.course_id), 10) || null) : null;
        if (courseId != null) {
            try {
                const row = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?').bind(courseId).first();
                if (!row) courseId = null;
            } catch (_) {
                courseId = null;
            }
        }

        await c.env.DB.prepare(`
            UPDATE hrd_counseling_logs 
            SET student_id = ?, counselor_id = ?, course_id = ?, counseling_date = ?, category = ?, method = ?, content = ?,
                result = ?, next_counseling_date = ?, counseling_type = ?, consultation_id = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ?
        `).bind(
            studentId, counselorId, courseId, body.counseling_date, body.category, body.method,
            body.content, body.result, body.next_counseling_date,
            body.counseling_type, body.consultation_id, id
        ).run();

        return successResponse(c, { success: true }, '상담 일지가 수정되었습니다.');
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// DELETE /api/hrd/counseling/:id - 상담 일지 삭제
app.delete('/counseling/:id', authMiddleware, requireCounselingStaff, async (c) => {
    const id = c.req.param('id');
    try {
        await c.env.DB.prepare('DELETE FROM hrd_counseling_logs WHERE id = ?').bind(id).run();
        return successResponse(c, { success: true }, '상담 일지가 삭제되었습니다.');
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// ============================================
// 훈련 일지 (Training Logs) API - NCS 연동
// ============================================

// 훈련 일지 목록 조회

// 훈련 일지용 일일 시간표 조회 (자동완성용, 강의 후 설문지 과목/강사 로드)
app.get('/training-logs/daily-schedule', authMiddleware, async (c) => {
    try {
        const courseIdParam = c.req.query('courseId');
        const sessionIdParam = c.req.query('session_id');
        const date = normalizeTrainingDate(c.req.query('date'));

        if (!courseIdParam || !date) return errorResponse(c, 'courseId and date are required', 400);

        const session = await resolveTrainingLogSession(c.env.DB, courseIdParam, sessionIdParam);
        if (!session) return errorResponse(c, '회차를 찾을 수 없습니다.', 404);
        const sessionId = Number(session.id);

        const scheduleQuery = `
            SELECT 
                st.period_number,
                st.subject_id,
                c.name as subject_name,
                c.type as subject_type,
                st.instructor_id,
                u.name as instructor_name,
                st.location,
                st.is_excluded
            FROM session_timetable st
            LEFT JOIN ncs_approved_curriculum c ON st.subject_id = c.id
            LEFT JOIN users u ON st.instructor_id = u.id
            WHERE st.session_id = ? AND st.training_date = ?
              AND (st.is_excluded IS NULL OR st.is_excluded = 0)
            ORDER BY st.period_number ASC
        `;

        let { results } = await c.env.DB.prepare(scheduleQuery).bind(sessionId, date).all();

        if (!results || (results as unknown[]).length === 0) {
            const findFallbackDate = async (sameWeekday: boolean): Promise<string | null> => {
                const row = await c.env.DB.prepare(`
                    SELECT training_date FROM session_timetable
                    WHERE session_id = ?
                      AND training_date <= ?
                      AND (is_excluded IS NULL OR is_excluded = 0)
                      ${sameWeekday ? "AND CAST(strftime('%w', training_date) AS INTEGER) = CAST(strftime('%w', ?) AS INTEGER)" : ''}
                    GROUP BY training_date
                    ORDER BY training_date DESC
                    LIMIT 1
                `).bind(...(sameWeekday ? [sessionId, date, date] : [sessionId, date])).first() as { training_date?: string } | null;
                return normalizeTrainingDate(row?.training_date) || null;
            };

            let fallbackDate = await findFallbackDate(true);
            if (!fallbackDate) fallbackDate = await findFallbackDate(false);

            if (fallbackDate) {
                const fallback = await c.env.DB.prepare(scheduleQuery).bind(sessionId, fallbackDate).all();
                results = fallback.results;
            }
        }

        return c.json({ success: true, data: results || [] });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

/**
 * 해당 회차(session)의 교과목 전체 리스트 (날짜 무관, 시간표에 등록된 교과목+담당강사 distinct)
 * 강의 후 설문지 등에서 "해당 과정의 교과목 전체" 선택용
 */
app.get('/training-logs/session-subjects', authMiddleware, async (c) => {
    try {
        const courseId = c.req.query('courseId'); // session_id
        if (!courseId) return errorResponse(c, 'courseId(session_id) is required', 400);

        const query = `
            SELECT DISTINCT
                c.name as subject_name,
                u.name as instructor_name
            FROM session_timetable st
            LEFT JOIN ncs_approved_curriculum c ON st.subject_id = c.id
            LEFT JOIN users u ON st.instructor_id = u.id
            WHERE st.session_id = ? AND (st.is_excluded IS NULL OR st.is_excluded = 0)
            ORDER BY c.name ASC, u.name ASC
        `;
        const { results } = await c.env.DB.prepare(query).bind(courseId).all();
        return c.json({ success: true, data: results || [] });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 훈련 일지 요약 정보 조회 — 교육운영관리 회차(course_sessions) 전체 목록 + 상태 필터
app.get('/training-logs/summary', authMiddleware, async (c) => {
    try {
        await ensureTrainingLogSessionColumn(c.env.DB);
        const month = c.req.query('month') || new Date().toISOString().substring(0, 7); // YYYY-MM
        const statusFilter = (c.req.query('status') || 'all').toLowerCase(); // all | recruiting | in_progress | completed | closed

        let statusCondition = '';
        const params: (string | number)[] = [];
        if (statusFilter && statusFilter !== 'all') {
            if (['recruiting', 'in_progress', 'completed', 'closed', 'always_open'].includes(statusFilter)) {
                statusCondition = ' AND s.status = ?';
                params.push(statusFilter);
            }
        }

        let sessions: any[] = [];
        try {
            const sessionsQuery = c.env.DB.prepare(`
                SELECT s.id, s.session_number, s.session_name, s.status, s.training_start_date, s.training_end_date,
                    s.days_of_week, s.instructor_name, a.name as course_name, s.lms_course_id,
                    a.total_hours as assigned_hours
                FROM course_sessions s
                JOIN approved_courses a ON s.approved_course_id = a.id
                WHERE 1=1 ${statusCondition}
                ORDER BY s.training_start_date DESC, s.id DESC
            `);
            const bound = params.length > 0 ? sessionsQuery.bind(...params) : sessionsQuery;
            const out = await bound.all();
            sessions = out?.results ?? [];
        } catch (queryErr: any) {
            console.error('[training-logs/summary] sessions query failed:', queryErr?.message || queryErr);
            return c.json({ success: true, data: [], _warning: 'course_sessions/approved_courses 조회 실패. 마이그레이션 적용 여부를 확인하세요.' });
        }

        const summaryData = await Promise.all((sessions || []).map(async (session: any) => {
            try {
                const courseName = (session.course_name || '과정').trim();
                const sessionNum = session.session_number != null ? String(session.session_number) : '';
                const sessionNamePart = session.session_name ? ' - ' + session.session_name : '';
                const title = `${courseName} (${sessionNum ? sessionNum + '회차' : ''}${sessionNamePart})`.trim();
                // 조회 화면이므로 기존 연결을 끊거나 바꾸지 않는다
                let courseId: number | null = null;
                try {
                    courseId = await lmsCourseIdForSession(c.env.DB, session.id);
                } catch (_) { }

                let log_count = 0, logged_hours = 0, last_log_date: string | null = null, ncs_rate = 0;
                try {
                    const scope = await trainingLogScopeSql(c.env.DB, { ...session, lms_course_id: courseId });
                    const logStats: any = await c.env.DB.prepare(`
                        SELECT COUNT(*) as log_count, COALESCE(SUM(t.training_hours), 0) as total_hours, MAX(t.date) as last_log_date
                        FROM training_logs t WHERE ${scope.where}
                    `).bind(...scope.binds).first();
                    log_count = logStats?.log_count ?? 0;
                    logged_hours = logStats?.total_hours ?? 0;
                    last_log_date = logStats?.last_log_date ?? null;
                } catch (_) {
                    // training_logs 조회 실패 시 0 유지
                }
                if (courseId) {
                    try {
                        const ncsStats: any = await c.env.DB.prepare(`
                            SELECT COALESCE(SUM(cnu.training_hours), 0) as target_total
                            FROM course_ncs_units cnu WHERE cnu.course_id = ?
                        `).bind(courseId).first();
                        const target = ncsStats?.target_total ?? 0;
                        ncs_rate = target > 0 ? Math.round((logged_hours / target) * 100) : 0;
                    } catch (_) {
                        // course_ncs_units 없거나 조회 실패 시 0 유지
                    }
                }

                const statusMap: Record<string, string> = {
                    recruiting: '모집중',
                    in_progress: '진행중',
                    completed: '마감',
                    closed: '종료',
                    always_open: '상시모집',
                };
                const statusLabel = statusMap[String(session.status || '')] || session.status;
                const assigned_hours = session.assigned_hours != null ? Number(session.assigned_hours) : 0;

                return {
                    id: session.id,
                    session_id: session.id,
                    title,
                    status: session.status,
                    status_label: statusLabel,
                    teacher_name: session.instructor_name || null,
                    log_count,
                    total_hours: assigned_hours,
                    logged_hours,
                    last_log_date,
                    ncs_rate,
                    training_start_date: session.training_start_date,
                    training_end_date: session.training_end_date,
                    lms_course_id: courseId
                };
            } catch (rowErr: any) {
                console.error('[training-logs/summary] row error session.id=' + session?.id, rowErr?.message || rowErr);
                const assigned_hours = session?.assigned_hours != null ? Number(session.assigned_hours) : 0;
                return {
                    id: session?.id,
                    title: (session?.course_name || '과정') + ' (오류)',
                    status: session?.status,
                    status_label: session?.status || '-',
                    teacher_name: session?.instructor_name || null,
                    log_count: 0,
                    total_hours: assigned_hours,
                    logged_hours: 0,
                    last_log_date: null,
                    ncs_rate: 0,
                    training_start_date: session?.training_start_date,
                    training_end_date: session?.training_end_date,
                    lms_course_id: null
                };
            }
        }));

        return c.json({ success: true, data: summaryData });
    } catch (e: any) {
        console.error('[training-logs/summary]', e?.message || e);
        return errorResponse(c, e?.message || '훈련일지 요약 조회 실패', 500);
    }
});

// 훈련 일지 목록 조회 (courseId는 courses.id 또는 course_sessions.id 가능)
app.get('/training-logs', authMiddleware, requireStaff, async (c) => {
    try {
        const courseIdParam = c.req.query('courseId');
        const sessionIdParam = c.req.query('session_id');
        const startDate = c.req.query('startDate');
        const endDate = c.req.query('endDate');

        const page = parseInt(c.req.query('page') || '1', 10);
        let limit = parseInt(c.req.query('limit') || '10', 10);
        if (limit === 0) limit = 1000;
        const offset = (page - 1) * limit;

        if (!courseIdParam) {
            return c.json({ success: true, data: [] });
        }
        const rawId = Number(courseIdParam);
        if (isNaN(rawId)) {
            return c.json({ success: true, data: [] });
        }

        let resolvedCourseId: number | null = null;
        let sessionPk: number | null = null;
        let assignedDailyHours: number | null = null;
        let sessionStart: string | null = null;
        let sessionEnd: string | null = null;

        // 저장 API와 동일: session_id + LMS courseId로 회차·과정 해석
        const session = await resolveTrainingLogSession(c.env.DB, courseIdParam, sessionIdParam);
        if (session) {
            sessionPk = Number(session.id);
            const sessionDetail: any = await c.env.DB.prepare(`
                SELECT s.id, s.session_number, s.session_name, s.lms_course_id,
                       s.training_start_date, s.training_end_date, s.days_of_week,
                       a.name as course_name, a.daily_hours, a.total_hours, a.total_days
                FROM course_sessions s
                LEFT JOIN approved_courses a ON s.approved_course_id = a.id
                WHERE s.id = ?
            `).bind(sessionPk).first();

            if (sessionDetail) {
                if (sessionDetail.daily_hours != null && sessionDetail.daily_hours > 0) {
                    assignedDailyHours = Number(sessionDetail.daily_hours);
                } else if (sessionDetail.total_hours != null && sessionDetail.total_days != null && Number(sessionDetail.total_days) > 0) {
                    const th = Number(sessionDetail.total_hours);
                    const td = Number(sessionDetail.total_days);
                    if (th > 0) assignedDailyHours = Math.round((th / td) * 10) / 10;
                }

                const ts = sessionDetail.training_start_date ? String(sessionDetail.training_start_date).substring(0, 10) : '';
                const te = sessionDetail.training_end_date ? String(sessionDetail.training_end_date).substring(0, 10) : '';
                if (/^\d{4}-\d{2}-\d{2}$/.test(ts)) sessionStart = ts;
                if (/^\d{4}-\d{2}-\d{2}$/.test(te)) sessionEnd = te;
                // 조회에서는 LMS 과정을 만들거나 연결을 바꾸지 않음 (저장 시에만 전용 LMS 보장)
                const lms = Number(sessionDetail.lms_course_id);
                if (Number.isFinite(lms) && lms > 0) resolvedCourseId = lms;
            }
        } else {
            const existsInCourses = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?').bind(rawId).first();
            if (existsInCourses) resolvedCourseId = rawId;
        }

        if (sessionPk == null && resolvedCourseId == null) {
            return c.json({ success: true, data: [], assignedDailyHours: assignedDailyHours ?? undefined });
        }

        await ensureTrainingLogSessionColumn(c.env.DB);
        const scope = sessionPk != null
            ? await trainingLogScopeSql(c.env.DB, {
                id: sessionPk,
                lms_course_id: resolvedCourseId,
                training_start_date: sessionStart,
                training_end_date: sessionEnd,
                days_of_week: session?.days_of_week,
                session_name: session?.session_name,
            })
            : { where: 't.course_id = ?', binds: [resolvedCourseId] as unknown[] };

        let filterSql = '';
        const filterParams: unknown[] = [];
        if (startDate && endDate) {
            filterSql = ' AND substr(t.date, 1, 10) BETWEEN ? AND ?';
            filterParams.push(startDate, endDate);
        }

        const countRow: any = await c.env.DB.prepare(
            `SELECT COUNT(*) as total FROM training_logs t WHERE ${scope.where}${filterSql}`
        ).bind(...scope.binds, ...filterParams).first();
        const total = countRow?.total || 0;

        const { results } = await c.env.DB.prepare(`
            SELECT t.*, u.name as ncs_unit_name, u.code as ncs_unit_code, usr.name as instructor_name
            FROM training_logs t
            LEFT JOIN ncs_units u ON t.ncs_unit_id = u.id
            LEFT JOIN users usr ON t.instructor_id = usr.id
            WHERE ${scope.where}${filterSql}
            ORDER BY t.date DESC, t.id DESC LIMIT ? OFFSET ?
        `).bind(...scope.binds, ...filterParams, limit, offset).all();
        const finalLogs = results || [];

        const out: { success: boolean; data: any; pagination?: any; assignedDailyHours?: number; resolved_course_id?: number; session_id?: number } = {
            success: true,
            data: finalLogs,
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.ceil(total / limit)
            },
            resolved_course_id: resolvedCourseId ?? undefined
        };
        if (sessionPk != null) out.session_id = sessionPk;
        if (assignedDailyHours != null) out.assignedDailyHours = assignedDailyHours;
        return c.json(out);
    } catch (e: any) {
        console.error('[Training Logs GET] Error:', e);
        return errorResponse(c, '훈련일지 조회 실패: ' + e.message, 500);
    }
});

// 전체 회차 및 훈련일지 무결성 일괄 정비 (관리자용)
app.post('/sessions/normalize-all', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const result = await normalizeAllCourseSessions(c.env.DB);
        const review = await reviewLegacyTrainingLogs(c.env.DB, true);
        return c.json({
            success: true,
            message: `전체 ${result.totalSessions}개 회차 중 ${result.fixedSessions}개 회차 LMS 매핑 보정. `
                + `회차 미지정 일지 ${review.total}건 중 시간표로 확인된 ${review.assigned}건 회차 지정, `
                + `${review.needsReview.length}건은 관리자 확인이 필요합니다 (일지 내용·과정은 변경하지 않음).`,
            data: { ...result, legacyLogs: { total: review.total, assigned: review.assigned, needsReview: review.needsReview.length } }
        });
    } catch (e: any) {
        console.error('[normalize-all-sessions]', e);
        return errorResponse(c, '전체 정비 실패: ' + (e?.message || String(e)), 500);
    }
});

// 회차 미지정(레거시) 훈련일지 점검 (조회 전용)
app.get('/training-logs/legacy-review', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const review = await reviewLegacyTrainingLogs(c.env.DB, false);
        return c.json({ success: true, data: review });
    } catch (e: any) {
        console.error('[training-logs legacy-review]', e);
        return errorResponse(c, '일지 점검 실패: ' + (e?.message || String(e)), 500);
    }
});

// 시간표로 소속이 확정되는 레거시 일지만 회차 지정
app.post('/training-logs/legacy-review/apply', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const review = await reviewLegacyTrainingLogs(c.env.DB, true);
        return c.json({
            success: true,
            message: `시간표로 확인된 ${review.assigned}건의 회차를 지정했습니다.`,
            data: review,
        });
    } catch (e: any) {
        console.error('[training-logs legacy-review apply]', e);
        return errorResponse(c, '회차 지정 실패: ' + (e?.message || String(e)), 500);
    }
});

// 관리자 확인 후 일지를 특정 회차로 지정
app.post('/training-logs/:id/assign-session', authMiddleware, requireRole('admin'), async (c) => {
    try {
        const logId = Number(c.req.param('id'));
        const body = await c.req.json().catch(() => ({}));
        const sessionId = Number(body.session_id);
        if (!Number.isFinite(logId) || !Number.isFinite(sessionId) || sessionId < 1) {
            return errorResponse(c, '일지 ID와 회차 ID가 필요합니다.', 400);
        }
        const ok = await assignTrainingLogToSession(c.env.DB, logId, sessionId);
        if (!ok) return errorResponse(c, '일지 또는 회차를 찾을 수 없습니다.', 404);
        return c.json({ success: true, message: '일지의 회차가 지정되었습니다.' });
    } catch (e: any) {
        console.error('[training-logs assign-session]', e);
        return errorResponse(c, '회차 지정 실패: ' + (e?.message || String(e)), 500);
    }
});

// 훈련일지 회차 연동 해제: 이 회차 전용 LMS 과정을 만들어서 다른 과정과 일지가 겹치지 않게 함 (관리자 한 번 호출)
app.post('/training-logs/ensure-dedicated-course', authMiddleware, requireStaff, async (c) => {
    try {
        const body = await c.req.json().catch(() => ({}));
        const courseIdParam = c.req.query('courseId') ?? body.courseId ?? body.session_id ?? c.req.query('session_id');
        if (courseIdParam == null || courseIdParam === '') {
            return errorResponse(c, 'courseId(회차 ID)가 필요합니다.', 400);
        }
        const rawId = Number(courseIdParam);
        if (isNaN(rawId) || rawId < 1) {
            return errorResponse(c, '유효한 courseId를 입력해 주세요.', 400);
        }

        // courses.id와 회차 PK가 겹칠 수 있으므로 회차 테이블을 먼저 확인
        const sessionRow = await c.env.DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(rawId).first();
        if (sessionRow) {
            const resolvedCourseId = await lmsCourseIdForSessionOrCreate(c.env.DB, rawId);
            if (resolvedCourseId == null) {
                return errorResponse(c, '전용 과정 생성에 실패했습니다.', 500);
            }
            return c.json({
                success: true,
                message: '이 회차 전용 LMS 과정으로 연동되었습니다. 페이지를 새로고침하면 해당 회차 일지만 보입니다.',
                resolvedCourseId,
                session_id: rawId,
            });
        }

        const existsInCourses = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?').bind(rawId).first();
        if (existsInCourses) {
            return c.json({
                success: true,
                message: '이미 LMS 과정 ID입니다. 연동 해제가 필요하지 않습니다.',
                resolvedCourseId: rawId,
            });
        }

        return errorResponse(c, '해당 회차를 찾을 수 없습니다.', 404);
    } catch (e: any) {
        console.error('[ensure-dedicated-course]', e);
        return errorResponse(c, '연동 해제 실패: ' + (e?.message || String(e)), 500);
    }
});

// 지정된 훈련일 목록 조회 (모달에서 훈련일을 리스트로만 선택하기 위함)
app.get('/training-logs/training-dates', authMiddleware, async (c) => {
    try {
        const courseIdParam = c.req.query('courseId');
        if (!courseIdParam) return errorResponse(c, 'courseId가 필요합니다.', 400);
        const sessionIdParam = c.req.query('session_id');

        const session = await resolveTrainingLogSession(c.env.DB, courseIdParam, sessionIdParam);
        if (!session) return errorResponse(c, '회차를 찾을 수 없습니다.', 404);

        const sessionId = Number(session.id);
        const today = new Date().toISOString().substring(0, 10);
        const isClosed = ['completed', 'closed'].includes(String(session.status)) ||
            (session.training_end_date && String(session.training_end_date).substring(0, 10) < today);

        // 조회에서는 LMS 연결을 바꾸지 않음
        const lmsCourseId = Number(session.lms_course_id) > 0 ? Number(session.lms_course_id) : null;
        let dates = await getSessionTrainingDatesForLogs(
            c.env.DB,
            sessionId,
            session.training_start_date,
            session.training_end_date,
            session.days_of_week,
            lmsCourseId,
            session.session_name
        );

        // 회차 운영기간 밖 날짜(타 과정 일지 잔여)는 선택 목록에서 제외
        const sessStart = session.training_start_date ? String(session.training_start_date).substring(0, 10) : '';
        const sessEnd = session.training_end_date ? String(session.training_end_date).substring(0, 10) : '';
        if (/^\d{4}-\d{2}-\d{2}$/.test(sessStart) && /^\d{4}-\d{2}-\d{2}$/.test(sessEnd)) {
            dates = (dates || []).filter((d: string) => {
                const day = String(d).substring(0, 10);
                return day >= sessStart && day <= sessEnd;
            });
        }

        return c.json({
            success: true,
            data: {
                dates,
                session_id: sessionId,
                training_start_date: session.training_start_date,
                training_end_date: session.training_end_date,
                days_of_week: session.days_of_week,
                session_name: session.session_name,
                status: session.status,
                is_closed: isClosed
            }
        });
    } catch (e: any) {
        console.error('[training-dates]', e);
        return errorResponse(c, e?.message || '훈련일 목록 조회 실패', 500);
    }
});

// 훈련 일지 상세 조회
app.get('/training-logs/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const result = await c.env.DB.prepare(`
            SELECT t.*, u.name as ncs_unit_name, u.code as ncs_unit_code, usr.name as instructor_name
            FROM training_logs t
            LEFT JOIN ncs_units u ON t.ncs_unit_id = u.id
            LEFT JOIN users usr ON t.instructor_id = usr.id
            WHERE t.id = ?
        `).bind(id).first();
        return c.json({ success: true, data: result });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 훈련 일지 등록/수정
app.post('/training-logs', authMiddleware, requireStaff, async (c) => {
    try {
        const body = await c.req.json();
        console.log('[Training Log Save] Request body:', JSON.stringify(body));

        const { id, course_id, instructor_id, date, topic, content, teaching_method, ncs_unit_id, training_hours, ncs_elements_json, schedule_details_json } = body;

        // Validate required fields
        if (!course_id) {
            return errorResponse(c, '과정 ID가 필요합니다.', 400);
        }
        if (!date) {
            return errorResponse(c, '훈련 날짜가 필요합니다.', 400);
        }

        const safeTopic = (topic && topic.trim() !== '') ? topic.trim() : '-';

        let { attendance_summary_json } = body;
        if (attendance_summary_json === undefined) attendance_summary_json = null;

        await ensureTrainingLogSessionColumn(c.env.DB);

        if (id) {
            const target = await c.env.DB.prepare('SELECT id, session_id FROM training_logs WHERE id = ?')
                .bind(id).first<{ id: number; session_id: number | null }>();
            if (!target) return errorResponse(c, '수정할 일지를 찾을 수 없습니다.', 404);
            const reqSessionId = Number(body.session_id);
            if (target.session_id != null && Number.isFinite(reqSessionId) && reqSessionId > 0 && Number(target.session_id) !== reqSessionId) {
                return errorResponse(c, '다른 회차의 일지입니다. 해당 회차 화면에서 수정해 주세요.', 409);
            }

            // 수정 (instructor_id 포함 — 배정 해제 시 null 가능)
            const safeNcsUnitId = (ncs_unit_id === '' || ncs_unit_id === 0 || ncs_unit_id === '0') ? null : ncs_unit_id;

            const updates: string[] = ['topic = ?', 'content = ?', 'teaching_method = ?', 'ncs_unit_id = ?', 'training_hours = ?', 'ncs_elements_json = ?', 'schedule_details_json = ?', 'attendance_summary_json = ?', 'updated_at = CURRENT_TIMESTAMP'];
            const bindParams: any[] = [safeTopic, content || '', teaching_method || '주입식/실습', safeNcsUnitId, training_hours || 0, ncs_elements_json || null, schedule_details_json || null, attendance_summary_json];

            if (body.instructor_id !== undefined) {
                updates.push('instructor_id = ?');
                const safeUpdateInstructorId = (body.instructor_id === '' || body.instructor_id === null || body.instructor_id === 0 || body.instructor_id === '0') ? null : body.instructor_id;
                bindParams.push(safeUpdateInstructorId);
            }
            if (target.session_id == null && Number.isFinite(reqSessionId) && reqSessionId > 0) {
                const sess: any = await c.env.DB.prepare(
                    'SELECT id, lms_course_id, training_start_date, training_end_date, days_of_week, session_name FROM course_sessions WHERE id = ?'
                ).bind(reqSessionId).first();
                if (sess) {
                    const scope = await trainingLogScopeSql(c.env.DB, sess);
                    const inScope = await c.env.DB.prepare(`SELECT t.id FROM training_logs t WHERE t.id = ? AND ${scope.where}`)
                        .bind(id, ...scope.binds).first();
                    if (inScope) {
                        updates.push('session_id = ?');
                        bindParams.push(reqSessionId);
                    }
                }
            }
            bindParams.push(id); // Where clause param

            // Execute Update
            console.log('[Training Log Update] Query:', `UPDATE training_logs SET ${updates.join(', ')} WHERE id = ?`);
            console.log('[Training Log Update] Params:', bindParams);

            await c.env.DB.prepare(`
                UPDATE training_logs SET ${updates.join(', ')} WHERE id = ?
            `).bind(...bindParams).run();

        } else {
            // 등록: course_id가 회차(course_sessions.id)일 수 있으므로 courses.id로 해석
            // 클라이언트가 session_id / lms_course_id를 함께내면 PK 충돌을 피함
            const rawId = course_id == null ? null : Number(course_id);
            const bodySessionId = body.session_id != null && String(body.session_id).trim() !== ''
                ? Number(body.session_id) : NaN;
            const bodyLmsCourseId = body.lms_course_id != null && String(body.lms_course_id).trim() !== ''
                ? Number(body.lms_course_id) : NaN;

            if ((rawId == null || isNaN(rawId)) && !(Number.isFinite(bodySessionId) && bodySessionId >= 1)) {
                return errorResponse(c, '과정(회차)을 선택해 주세요.', 400);
            }

            let resolvedCourseId: number | null = null;
            let resolvedViaSession = false;
            let sessionPkForLink: number | null =
                Number.isFinite(bodySessionId) && bodySessionId >= 1 ? bodySessionId : null;

            try {
                // 회차 PK가 있으면 그 회차의 LMS 사용 (일지 소속은 session_id로 고정되므로 공유 LMS를 쪼개지 않음)
                if (sessionPkForLink != null) {
                    const linked = await lmsCourseIdForSessionOrCreate(c.env.DB, sessionPkForLink);
                    if (linked != null) {
                        resolvedCourseId = linked;
                        resolvedViaSession = true;
                    }
                }

                // 1) 회차 없이 LMS courses.id만 온 경우
                if (resolvedCourseId == null && Number.isFinite(bodyLmsCourseId) && bodyLmsCourseId >= 1) {
                    const lmsExists = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?').bind(bodyLmsCourseId).first();
                    if (lmsExists) {
                        resolvedCourseId = bodyLmsCourseId;
                    }
                }

                // 2) session_id로 회차의 lms_course_id 조회 (위에서 전용 과정 미확정 시)
                if (resolvedCourseId == null && sessionPkForLink != null) {
                    const sessionRow: any = await c.env.DB.prepare(
                        'SELECT id, lms_course_id FROM course_sessions WHERE id = ?'
                    ).bind(sessionPkForLink).first();
                    if (sessionRow && sessionRow.lms_course_id != null && Number(sessionRow.lms_course_id) > 0) {
                        const linkedCourse = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?')
                            .bind(sessionRow.lms_course_id).first();
                        if (linkedCourse) {
                            resolvedCourseId = Number(sessionRow.lms_course_id);
                            resolvedViaSession = true;
                        }
                    }
                }

                // 3) resolveTrainingLogSession으로 회차 확정 후 LMS 연결
                if (resolvedCourseId == null) {
                    const courseParam = Number.isFinite(bodyLmsCourseId) && bodyLmsCourseId >= 1
                        ? bodyLmsCourseId
                        : (rawId as number);
                    const session = await resolveTrainingLogSession(
                        c.env.DB,
                        courseParam,
                        Number.isFinite(bodySessionId) ? bodySessionId : (rawId as number)
                    );
                    if (session) {
                        sessionPkForLink = Number(session.id);
                        resolvedViaSession = true;
                        if (session.lms_course_id != null && Number(session.lms_course_id) > 0) {
                            const linkedOk = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?')
                                .bind(session.lms_course_id).first();
                            if (linkedOk) resolvedCourseId = Number(session.lms_course_id);
                        }
                    }
                }

                // 4) 레거시: course_id가 courses.id에 있으면 그대로 사용 (회차 PK와 충돌 주의)
                if (resolvedCourseId == null && rawId != null && !isNaN(rawId)) {
                    // rawId가 session PK이면 courses 직접 매칭보다 회차 해석 우선
                    const asSession: any = await c.env.DB.prepare(
                        'SELECT id, lms_course_id FROM course_sessions WHERE id = ?'
                    ).bind(rawId).first();
                    if (asSession) {
                        sessionPkForLink = Number(asSession.id);
                        resolvedViaSession = true;
                        if (asSession.lms_course_id != null && Number(asSession.lms_course_id) > 0) {
                            const linkedOk = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?')
                                .bind(asSession.lms_course_id).first();
                            if (linkedOk) resolvedCourseId = Number(asSession.lms_course_id);
                        }
                    }
                }

                if (resolvedCourseId == null && rawId != null && !isNaN(rawId)) {
                    const existsInCourses = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?').bind(rawId).first();
                    if (existsInCourses && !sessionPkForLink) {
                        resolvedCourseId = rawId;
                    } else if (sessionPkForLink != null && resolvedCourseId == null) {
                        resolvedViaSession = true;
                        resolvedCourseId = await lmsCourseIdForSessionOrCreate(c.env.DB, sessionPkForLink);
                    } else if (existsInCourses) {
                        resolvedCourseId = rawId;
                    }
                }
            } catch (queryErr) {
                console.error('[Training Log] Error resolving course ID:', queryErr);
                return errorResponse(c, '과정 정보 조회 중 오류가 발생했습니다: ' + (queryErr instanceof Error ? queryErr.message : String(queryErr)), 500);
            }

            // 회차가 확정되면 그 회차에 연결된 LMS 사용 (경로의 LMS id가 다른 회차 것이어도 이 회차 기준)
            if (sessionPkForLink != null) {
                const linked = await lmsCourseIdForSessionOrCreate(c.env.DB, sessionPkForLink);
                if (linked != null) {
                    resolvedCourseId = linked;
                    resolvedViaSession = true;
                }
            }

            if (resolvedCourseId == null) {
                return errorResponse(c, '선택한 과정(회차)을 찾을 수 없습니다. 유효한 과정 또는 회차를 선택해 주세요.', 400);
            }

            const safeInstructorId = (instructor_id === '' || instructor_id === 0 || instructor_id === '0') ? null : (instructor_id ?? null);
            const safeNcsUnitId = (ncs_unit_id === '' || ncs_unit_id === 0 || ncs_unit_id === '0') ? null : (ncs_unit_id ?? null);

            // 중복 방지: 같은 회차·같은 날짜 일지가 이미 있으면 INSERT 대신 UPDATE
            // 레거시(session_id 없음) 일지는 이 회차 목록에 보이는 범위(과정·기간·요일)일 때만 이어서 사용
            const day = String(date).substring(0, 10);
            let existingId: number | null = null;
            if (sessionPkForLink != null) {
                const sess: any = await c.env.DB.prepare(
                    'SELECT id, lms_course_id, training_start_date, training_end_date, days_of_week, session_name FROM course_sessions WHERE id = ?'
                ).bind(sessionPkForLink).first();
                const scope = await trainingLogScopeSql(c.env.DB, { ...(sess || { id: sessionPkForLink }), lms_course_id: resolvedCourseId });
                const hit = await c.env.DB.prepare(
                    `SELECT t.id FROM training_logs t WHERE ${scope.where} AND substr(t.date, 1, 10) = ? ORDER BY (t.session_id IS NULL), t.id LIMIT 1`
                ).bind(...scope.binds, day).first<{ id: number }>();
                existingId = hit?.id ?? null;
            } else {
                const hit = await c.env.DB.prepare(
                    'SELECT id FROM training_logs WHERE session_id IS NULL AND course_id = ? AND substr(date, 1, 10) = ? LIMIT 1'
                ).bind(resolvedCourseId, day).first<{ id: number }>();
                existingId = hit?.id ?? null;
            }

            if (existingId) {
                console.log('[Training Log Upsert] Existing log for same session+date, updating id:', existingId);
                const updates: string[] = ['topic = ?', 'content = ?', 'teaching_method = ?', 'ncs_unit_id = ?', 'training_hours = ?', 'ncs_elements_json = ?', 'schedule_details_json = ?', 'attendance_summary_json = ?', 'updated_at = CURRENT_TIMESTAMP'];
                const bindParams: any[] = [safeTopic, content || '', teaching_method || '주입식/실습', safeNcsUnitId, training_hours || 0, ncs_elements_json || null, schedule_details_json || null, attendance_summary_json];
                if (sessionPkForLink != null) {
                    updates.push('session_id = ?');
                    bindParams.push(sessionPkForLink);
                }
                if (body.instructor_id !== undefined) {
                    updates.push('instructor_id = ?');
                    const safeUpdateInstructorId = (body.instructor_id === '' || body.instructor_id === null || body.instructor_id === 0 || body.instructor_id === '0') ? null : body.instructor_id;
                    bindParams.push(safeUpdateInstructorId);
                }
                bindParams.push(existingId);
                await c.env.DB.prepare(`UPDATE training_logs SET ${updates.join(', ')} WHERE id = ?`).bind(...bindParams).run();
            } else {
                console.log('[Training Log Insert] Resolved Course ID:', resolvedCourseId);
                console.log('[Training Log Insert] Data:', {
                    resolvedCourseId,
                    safeInstructorId,
                    date,
                    topic,
                    content,
                    teaching_method,
                    safeNcsUnitId,
                    training_hours
                });

                await c.env.DB.prepare(`
                    INSERT INTO training_logs (course_id, session_id, instructor_id, date, topic, content, teaching_method, ncs_unit_id, training_hours, ncs_elements_json, schedule_details_json, attendance_summary_json)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                `).bind(
                    resolvedCourseId,
                    sessionPkForLink,
                    safeInstructorId,
                    date,
                    safeTopic,
                    content || '',
                    teaching_method || '주입식/실습',
                    safeNcsUnitId,
                    training_hours || 0,
                    ncs_elements_json || null,
                    schedule_details_json || null,
                    attendance_summary_json
                ).run();
            }
        }

        console.log('[Training Log Save] Success');
        return c.json({ success: true, message: id ? '일지가 수정되었습니다.' : '일지가 등록되었습니다.' });
    } catch (e: any) {
        console.error('[Training Log Save] Error:', e);
        console.error('[Training Log Save] Stack:', e.stack);
        return errorResponse(c, '일지 저장 실패: ' + (e.message || String(e)), 500);
    }
});

// 훈련 일지 강사 배정 해제 (instructor_id 만 변경)
app.patch('/training-logs/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const body = await c.req.json();
        const instructor_id = body.instructor_id === undefined ? undefined : (body.instructor_id === '' || body.instructor_id === null ? null : body.instructor_id);
        if (instructor_id === undefined) {
            return c.json({ success: false, error: 'instructor_id is required' }, 400);
        }
        await c.env.DB.prepare(`
            UPDATE training_logs SET instructor_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?
        `).bind(instructor_id, id).run();
        return c.json({ success: true, message: '강사 배정이 해제되었습니다.' });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 훈련 일지 삭제
app.delete('/training-logs/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        await c.env.DB.prepare('DELETE FROM training_logs WHERE id = ?').bind(id).run();
        return c.json({ success: true, message: '일지가 삭제되었습니다.' });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 과제 제출 현황 요약 조회 — 회차별 과정 개설(/admin/courses/sessions)과 동일한 course_sessions 목록 사용 후 각 LMS 연결
app.get('/assignments/summary', authMiddleware, async (c) => {
    try {
        const statusFilter = (c.req.query('status') || '').toString().toLowerCase().trim();
        let statusCondition = '';
        const params: (string | number)[] = [];
        if (statusFilter && ['recruiting', 'in_progress', 'completed', 'closed', 'always_open'].includes(statusFilter)) {
            statusCondition = ' AND s.status = ?';
            params.push(statusFilter);
        }
        // status=all 또는 비어있음 → 조건 없음 (회차별 과정 개설 페이지와 동일하게 전체 회차)
        let sessions: any[] = [];
        try {
            const q = c.env.DB.prepare(`
                SELECT s.id, s.session_number, s.session_name, s.status, s.instructor_name, a.name as course_name, s.lms_course_id
                FROM course_sessions s
                JOIN approved_courses a ON s.approved_course_id = a.id
                WHERE 1=1 ${statusCondition}
                ORDER BY s.training_start_date DESC, s.id DESC
            `);
            const out = params.length > 0 ? await q.bind(...params).all() : await q.all();
            sessions = out?.results ?? [];
        } catch (err: any) {
            console.error('assignments/summary sessions query:', err?.message);
            return c.json({ success: true, data: [] });
        }

        const statusLabels: Record<string, string> = {
            recruiting: '모집중', in_progress: '진행중', completed: '마감', closed: '종료', always_open: '상시모집'
        };

        const summaryData = await Promise.all(sessions.map(async (session: any) => {
            try {
                const courseName = (session.course_name || '과정').trim();
                const sessionNum = session.session_number != null ? String(session.session_number) : '';
                const sessionNamePart = (session.session_name || '').trim();
                const title = `${courseName} (${sessionNum ? sessionNum + '회차' : ''}${sessionNamePart ? ' - ' + sessionNamePart : ''})`.replace(/\s*\(\s*\)\s*$/, '').trim() || courseName;
                // 조회 화면이므로 기존 연결을 바꾸지 않는다 (제목 LIKE 매칭은 다른 회차 과정을 잡을 수 있어 사용하지 않음)
                let courseId: number | null = null;
                try {
                    courseId = await lmsCourseIdForSession(c.env.DB, session.id);
                } catch (_) { }

                let assignmentCount = 0, studentCount = 0, totalSubmissions = 0, pendingGrading = 0;
                if (courseId) {
                    try {
                        const aStat: any = await c.env.DB.prepare('SELECT COUNT(*) as assignment_count FROM assignments WHERE course_id = ?').bind(courseId).first();
                        assignmentCount = aStat?.assignment_count ?? 0;
                    } catch (_) { }
                    try {
                        const sStat: any = await c.env.DB.prepare(`
                            SELECT COUNT(*) as total_submissions, COUNT(CASE WHEN sub.status != 'graded' THEN 1 END) as pending_grading
                            FROM assignment_submissions sub JOIN assignments a ON sub.assignment_id = a.id WHERE a.course_id = ?
                        `).bind(courseId).first();
                        totalSubmissions = sStat?.total_submissions ?? 0;
                        pendingGrading = sStat?.pending_grading ?? 0;
                    } catch (_) { }
                    try {
                        const eStat: any = await c.env.DB.prepare("SELECT COUNT(*) as student_count FROM enrollments WHERE course_id = ? AND status = 'approved'").bind(courseId).first();
                        studentCount = eStat?.student_count ?? 0;
                    } catch (_) { }
                }
                const submissionRate = (assignmentCount > 0 && studentCount > 0)
                    ? Math.min(100, Math.round((totalSubmissions / (assignmentCount * studentCount)) * 100))
                    : 0;

                return {
                    id: courseId,
                    title,
                    status: session.status,
                    status_label: statusLabels[session.status] || session.status || '-',
                    teacher_name: session.instructor_name || null,
                    assignment_count: assignmentCount,
                    student_count: studentCount,
                    total_submissions: totalSubmissions,
                    pending_grading: pendingGrading,
                    submission_rate: submissionRate,
                    lms_course_id: courseId,
                    session_id: session.id
                };
            } catch (rowErr: any) {
                console.error('assignments/summary row err session.id=' + session?.id, rowErr?.message);
                return {
                    id: null,
                    title: (session?.course_name || '과정') + ' (오류)',
                    status: session?.status,
                    status_label: statusLabels[session?.status] || '-',
                    teacher_name: session?.instructor_name || null,
                    assignment_count: 0,
                    student_count: 0,
                    total_submissions: 0,
                    pending_grading: 0,
                    submission_rate: 0,
                    lms_course_id: null,
                    session_id: session?.id
                };
            }
        }));

        return c.json({ success: true, data: summaryData });
    } catch (e: any) {
        console.error('Failed to fetch assignment summary:', e);
        return errorResponse(c, e?.message || '과제 요약 조회 실패', 500);
    }
});

// 시험 및 CBT 참여 현황 요약 조회 — 회차별(course_sessions) 목록, 과제관리와 동일 구조 (강사 로그인 시 담당 과정만 필터링)
app.get('/exams/summary', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload | undefined;
        const statusFilter = (c.req.query('status') || '').toString().toLowerCase().trim();
        let statusCondition = '';
        const params: (string | number)[] = [];
        if (statusFilter && ['recruiting', 'in_progress', 'completed', 'closed', 'always_open'].includes(statusFilter)) {
            statusCondition = ' AND s.status = ?';
            params.push(statusFilter);
        }

        let teacherCondition = '';
        if (user && user.role === 'teacher' && user.userId != null) {
            const teacherId = Number(user.userId);
            const teacherUser = await c.env.DB.prepare('SELECT name FROM users WHERE id = ?')
                .bind(teacherId)
                .first<{ name: string | null }>();
            const teacherName = String(teacherUser?.name || '').trim();
            const jsonIdCond = `(
                nc.main_instructor_ids_json LIKE '%[' || ? || ']%'
                OR nc.main_instructor_ids_json LIKE '%[' || ? || ',%'
                OR nc.main_instructor_ids_json LIKE '%,' || ? || ',%'
                OR nc.main_instructor_ids_json LIKE '%,' || ? || ']%'
                OR nc.main_instructor_ids_json LIKE '%"' || ? || '"%'
            )`;
            params.push(
                teacherId,
                teacherId, teacherId, teacherId, teacherId, String(teacherId),
                teacherId,
                teacherId
            );
            let nameCond = '0';
            if (teacherName) {
                nameCond = `(
                    TRIM(COALESCE(s.instructor_name, '')) = ?
                    OR (',' || REPLACE(REPLACE(COALESCE(s.instructor_name, ''), ' ', ''), '/', ',') || ',') LIKE '%,' || ? || ',%'
                    OR TRIM(COALESCE(a.instructor_name, '')) = ?
                    OR (',' || REPLACE(REPLACE(COALESCE(a.instructor_name, ''), ' ', ''), '/', ',') || ',') LIKE '%,' || ? || ',%'
                )`;
                params.push(teacherName, teacherName, teacherName, teacherName);
            }
            teacherCondition = ` AND (
                EXISTS (SELECT 1 FROM session_timetable st WHERE st.session_id = s.id AND st.instructor_id = ?)
                OR EXISTS (
                    SELECT 1 FROM ncs_approved_registrations nr
                    INNER JOIN ncs_approved_curriculum nc ON nc.registration_id = nr.id
                    WHERE nr.approved_course_id = s.approved_course_id
                      AND ((nc.main_instructor_ids_json IS NOT NULL AND ${jsonIdCond}) OR nc.evaluator_id = ?)
                )
                OR EXISTS (SELECT 1 FROM courses lc WHERE lc.id = s.lms_course_id AND lc.teacher_id = ?)
                OR ${nameCond}
            )`;
        }

        let sessions: any[] = [];
        try {
            const q = c.env.DB.prepare(`
                SELECT s.id, s.session_number, s.session_name, s.status, s.instructor_name, a.instructor_name as approved_instructor_name, a.name as course_name, s.lms_course_id
                FROM course_sessions s
                JOIN approved_courses a ON s.approved_course_id = a.id
                WHERE 1=1 ${statusCondition} ${teacherCondition}
                ORDER BY s.training_start_date DESC, s.id DESC
            `);
            const out = params.length > 0 ? await q.bind(...params).all() : await q.all();
            sessions = out?.results ?? [];
        } catch (err: any) {
            console.error('exams/summary sessions query:', err?.message);
            return c.json({ success: true, data: [] });
        }

        const statusLabels: Record<string, string> = {
            recruiting: '모집중', in_progress: '진행중', completed: '마감', closed: '종료', always_open: '상시모집'
        };

        const summaryData = await Promise.all(sessions.map(async (session: any) => {
            try {
                const courseName = (session.course_name || '과정').trim();
                const sessionNum = session.session_number != null ? String(session.session_number) : '';
                const sessionNamePart = (session.session_name || '').trim();
                const title = `${courseName} (${sessionNum ? sessionNum + '회차' : ''}${sessionNamePart ? ' - ' + sessionNamePart : ''})`.replace(/\s*\(\s*\)\s*$/, '').trim() || courseName;
                let courseId: number | null = null;
                try {
                    courseId = await lmsCourseIdForSessionOrCreate(c.env.DB, session.id);
                } catch (_) {
                    try { courseId = await lmsCourseIdForSession(c.env.DB, session.id); } catch (_) { }
                }

                let examCount = 0, studentCount = 0, totalSubmissions = 0;
                let avgScore = 0;
                let examStartTime: string | null = null;
                let examEndTime: string | null = null;
                let examTimeLimit: number | null = null;
                try {
                    const eStat: any = await c.env.DB.prepare(
                        'SELECT COUNT(*) as student_count FROM course_session_enrollments WHERE session_id = ? AND status IN ("approved", "enrolled", "completed")'
                    ).bind(session.id).first();
                    studentCount = eStat?.student_count ?? 0;
                } catch (_) { }
                if (courseId) {
                    try {
                        const xStat: any = await c.env.DB.prepare('SELECT COUNT(*) as exam_count FROM exams WHERE course_id = ?').bind(courseId).first();
                        examCount = xStat?.exam_count ?? 0;
                    } catch (_) { }
                    try {
                        const latestExam: any = await c.env.DB.prepare(
                            'SELECT start_time, end_time, time_limit_minutes FROM exams WHERE course_id = ? ORDER BY CASE WHEN type = "practice" THEN 0 ELSE 1 END, created_at DESC LIMIT 1'
                        ).bind(courseId).first();
                        if (latestExam) {
                            examStartTime = latestExam.start_time || null;
                            examEndTime = latestExam.end_time || null;
                            examTimeLimit = latestExam.time_limit_minutes != null ? Number(latestExam.time_limit_minutes) : null;
                        }
                    } catch (_) { }
                    try {
                        const subStat: any = await c.env.DB.prepare(`
                            SELECT COUNT(DISTINCT student_id || '-' || exam_id) as total_submissions, AVG(total_score) as avg_score
                            FROM exam_submissions s
                            JOIN exams e ON s.exam_id = e.id
                            WHERE e.course_id = ?
                        `).bind(courseId).first();
                        totalSubmissions = subStat?.total_submissions ?? 0;
                        avgScore = Math.round((Number(subStat?.avg_score) || 0) * 10) / 10;
                    } catch (_) { }
                }
                const participationRate = (examCount > 0 && studentCount > 0)
                    ? Math.min(100, Math.round((totalSubmissions / (examCount * studentCount)) * 100))
                    : 0;

                return {
                    session_id: session.id,
                    id: session.id,
                    lms_course_id: courseId,
                    title,
                    status: session.status,
                    status_label: statusLabels[session.status] || session.status || '-',
                    teacher_name: session.instructor_name || session.approved_instructor_name || null,
                    exam_count: examCount,
                    exam_start_time: examStartTime,
                    exam_end_time: examEndTime,
                    exam_time_limit: examTimeLimit,
                    student_count: studentCount,
                    total_submissions: totalSubmissions,
                    avg_score: avgScore,
                    participation_rate: participationRate
                };
            } catch (rowErr: any) {
                console.error('exams/summary row err session.id=' + session?.id, rowErr?.message);
                return {
                    session_id: session?.id,
                    id: session?.id,
                    lms_course_id: null,
                    title: (session?.course_name || '과정') + ' (오류)',
                    status: session?.status,
                    status_label: statusLabels[session?.status] || '-',
                    teacher_name: session?.instructor_name || session?.approved_instructor_name || null,
                    exam_count: 0,
                    exam_start_time: null,
                    exam_end_time: null,
                    exam_time_limit: null,
                    student_count: 0,
                    total_submissions: 0,
                    avg_score: 0,
                    participation_rate: 0
                };
            }
        }));

        return c.json({ success: true, data: summaryData });
    } catch (e: any) {
        console.error('Failed to fetch exam summary:', e);
        return errorResponse(c, e?.message || '시험 요약 조회 실패', 500);
    }
});

// 성적 및 채점 현황 요약 조회 — 회차(course_sessions) 기준, 과제/시험관리와 동일 구조
app.get('/grades/summary', authMiddleware, async (c) => {
    try {
        const statusFilter = (c.req.query('status') || '').toString().toLowerCase().trim();
        let statusCondition = '';
        const params: (string | number)[] = [];
        if (statusFilter && ['recruiting', 'in_progress', 'completed', 'closed', 'always_open'].includes(statusFilter)) {
            statusCondition = ' AND s.status = ?';
            params.push(statusFilter);
        }
        const sessionId = c.req.query('session_id');
        if (sessionId !== undefined) {
            if (!/^[1-9]\d*$/.test(sessionId)) return errorResponse(c, '잘못된 회차 ID입니다.', 400);
            statusCondition += ' AND s.id = ?';
            params.push(sessionId);
        }
        let sessions: any[] = [];
        try {
            const q = c.env.DB.prepare(`
                SELECT s.id, s.session_number, s.session_name, s.status, s.instructor_name, a.name as course_name, s.lms_course_id,
                       EXISTS (SELECT 1 FROM course_sessions other
                               WHERE other.lms_course_id = s.lms_course_id AND other.id <> s.id) AS shared_lms
                FROM course_sessions s
                JOIN approved_courses a ON s.approved_course_id = a.id
                WHERE 1=1 ${statusCondition}
                ORDER BY s.training_start_date DESC, s.id DESC
            `);
            const out = params.length > 0 ? await q.bind(...params).all() : await q.all();
            sessions = out?.results ?? [];
        } catch (err: any) {
            console.error('grades/summary sessions query:', err?.message);
            return c.json({ success: true, data: [] });
        }

        const statusLabels: Record<string, string> = {
            recruiting: '모집중', in_progress: '진행중', completed: '마감', closed: '종료', always_open: '상시모집'
        };

        const summaryData = await Promise.all(sessions.map(async (session: any) => {
            try {
                const courseName = (session.course_name || '과정').trim();
                const sessionNum = session.session_number != null ? String(session.session_number) : '';
                const sessionNamePart = (session.session_name || '').trim();
                const title = `${courseName} (${sessionNum ? sessionNum + '회차' : ''}${sessionNamePart ? ' - ' + sessionNamePart : ''})`.replace(/\s*\(\s*\)\s*$/, '').trim() || courseName;
                const courseId = session.lms_course_id != null ? Number(session.lms_course_id) : null;

                let studentCount = 0, testedCount = 0, avgScore = 0, maxScore = 0;
                try {
                    const eStat: any = await c.env.DB.prepare(
                        'SELECT COUNT(*) as student_count FROM course_session_enrollments WHERE session_id = ? AND status IN ("approved", "enrolled", "completed")'
                    ).bind(session.id).first();
                    studentCount = eStat?.student_count ?? 0;
                } catch (_) { }
                // NCS 본평가 결과 우선 집계 (p.course_id 는 lms_course_id 만 매칭하여 타 과정 PK 충돌 방지)
                let hasNcsStats = false;
                if (!session.shared_lms && courseId != null && Number.isFinite(courseId) && courseId > 0) {
                    try {
                        const ncsStats: any = await c.env.DB.prepare(`
                            SELECT AVG(r.score) as avg_score, MAX(r.score) as max_score, COUNT(DISTINCT r.student_id) as tested_count
                            FROM ncs_evaluation_results r
                            JOIN ncs_evaluation_plans p ON p.id = r.plan_id
                            WHERE p.course_id = ? AND r.score IS NOT NULL
                        `).bind(courseId).first();
                        const cnt = Number(ncsStats?.tested_count ?? 0);
                        if (cnt > 0) {
                            testedCount = cnt;
                            avgScore = Math.round((Number(ncsStats?.avg_score) || 0) * 10) / 10;
                            maxScore = Math.round((Number(ncsStats?.max_score) || 0) * 10) / 10;
                            hasNcsStats = true;
                        }
                    } catch (_) { }
                }
                if (!session.shared_lms && !hasNcsStats && courseId) {
                    try {
                        const gradeStats: any = await c.env.DB.prepare(`
                            SELECT
                                AVG(CASE WHEN COALESCE(mx.max_pts, 0) > 0 THEN (s.total_score * 100.0 / mx.max_pts) ELSE s.total_score END) as avg_score,
                                MAX(CASE WHEN COALESCE(mx.max_pts, 0) > 0 THEN (s.total_score * 100.0 / mx.max_pts) ELSE s.total_score END) as max_score,
                                COUNT(DISTINCT s.student_id) as tested_count
                            FROM exam_submissions s
                            JOIN exams e ON s.exam_id = e.id
                            LEFT JOIN (SELECT exam_id, SUM(points) as max_pts FROM exam_questions GROUP BY exam_id) mx ON mx.exam_id = e.id
                            WHERE e.course_id = ? AND s.total_score IS NOT NULL
                        `).bind(courseId).first();
                        testedCount = gradeStats?.tested_count ?? 0;
                        avgScore = Math.round((Number(gradeStats?.avg_score) || 0) * 10) / 10;
                        maxScore = Math.round((Number(gradeStats?.max_score) || 0) * 10) / 10;
                    } catch (_) { }
                }

                return {
                    session_id: session.id,
                    id: session.id,
                    lms_course_id: courseId,
                    grades_scope_available: courseId != null && !session.shared_lms,
                    title,
                    status: session.status,
                    status_label: statusLabels[session.status] || session.status || '-',
                    teacher_name: session.instructor_name || null,
                    student_count: studentCount,
                    tested_count: testedCount,
                    avg_score: avgScore,
                    max_score: maxScore
                };
            } catch (rowErr: any) {
                console.error('grades/summary row err session.id=' + session?.id, rowErr?.message);
                return {
                    session_id: session?.id,
                    id: session?.id,
                    title: (session?.course_name || '과정') + ' (오류)',
                    status: session?.status,
                    status_label: statusLabels[session?.status] || '-',
                    teacher_name: session?.instructor_name || null,
                    student_count: 0,
                    tested_count: 0,
                    avg_score: 0,
                    max_score: 0
                };
            }
        }));

        return c.json({ success: true, data: summaryData });
    } catch (e: any) {
        console.error('Failed to fetch grade summary:', e);
        return errorResponse(c, e?.message || '성적 요약 조회 실패', 500);
    }
});

// NCS 평가 현황 요약 조회 (전체 과정)
app.get('/ncs-eval/summary', authMiddleware, async (c) => {
    try {
        const { results: courses } = await c.env.DB.prepare(`
            SELECT c.id, c.title, u.name as teacher_name
            FROM courses c
            LEFT JOIN users u ON c.teacher_id = u.id
            WHERE c.status != 'closed'
        `).all();

        const summaryData = await Promise.all(courses.map(async (course: any) => {
            // 1. 해당 과정의 총 NCS 능력단위 수
            const unitStats: any = await c.env.DB.prepare(`
                SELECT COUNT(*) as unit_count
                FROM course_ncs_units
                WHERE course_id = ?
            `).bind(course.id).first();

            // 2. 평가가 완료된(결과가 등록된) 능력단위 수
            const evaluatedStats: any = await c.env.DB.prepare(`
                SELECT COUNT(DISTINCT ncs_unit_id) as evaluated_count
                FROM ncs_evaluation_plans p
                JOIN ncs_evaluation_results r ON p.id = r.plan_id
                WHERE p.course_id = ?
            `).bind(course.id).first();

            // 3. 전체 평균 점수 및 이수 인원
            const scoreStats: any = await c.env.DB.prepare(`
                SELECT 
                    AVG(score) as avg_score,
                    COUNT(CASE WHEN is_passed = 1 THEN 1 END) as passed_count,
                    COUNT(*) as total_evals
                FROM ncs_evaluation_results r
                JOIN ncs_evaluation_plans p ON r.plan_id = p.id
                WHERE p.course_id = ?
            `).bind(course.id).first();

            const unitCount = unitStats.unit_count || 0;
            const evaluatedCount = evaluatedStats.evaluated_count || 0;
            const accomplishmentRate = unitCount > 0 ? Math.round((evaluatedCount / unitCount) * 100) : 0;

            return {
                ...course,
                unit_count: unitCount,
                evaluated_count: evaluatedCount,
                accomplishment_rate: accomplishmentRate,
                avg_score: Math.round((scoreStats.avg_score || 0) * 10) / 10,
                passed_count: scoreStats.passed_count || 0,
                total_evals: scoreStats.total_evals || 0
            };
        }));

        return c.json({ success: true, data: summaryData });
    } catch (e: any) {
        console.error('Failed to fetch NCS evaluation summary:', e);
        return errorResponse(c, e.message, 500);
    }
});

// 설문 참여 현황 요약 조회 — 회차(course_sessions) 기준, 과제/시험/성적관리와 동일 구조
app.get('/surveys/summary', authMiddleware, async (c) => {
    try {
        const statusFilter = (c.req.query('status') || '').toString().toLowerCase().trim();
        let statusCondition = '';
        const params: (string | number)[] = [];
        if (statusFilter && ['recruiting', 'in_progress', 'completed', 'closed', 'always_open'].includes(statusFilter)) {
            statusCondition = ' AND s.status = ?';
            params.push(statusFilter);
        }
        let sessions: any[] = [];
        try {
            const q = c.env.DB.prepare(`
                SELECT s.id, s.session_number, s.session_name, s.status, s.instructor_name, a.name as course_name, s.lms_course_id
                FROM course_sessions s
                JOIN approved_courses a ON s.approved_course_id = a.id
                WHERE 1=1 ${statusCondition}
                ORDER BY s.training_start_date DESC, s.id DESC
            `);
            const out = params.length > 0 ? await q.bind(...params).all() : await q.all();
            sessions = out?.results ?? [];
        } catch (err: any) {
            console.error('surveys/summary sessions query:', err?.message);
            return c.json({ success: true, data: [] });
        }

        const statusLabels: Record<string, string> = {
            recruiting: '모집중', in_progress: '진행중', completed: '마감', closed: '종료', always_open: '상시모집'
        };

        const summaryData = await Promise.all(sessions.map(async (session: any) => {
            try {
                const courseName = (session.course_name || '과정').trim();
                const sessionNum = session.session_number != null ? String(session.session_number) : '';
                const sessionNamePart = (session.session_name || '').trim();
                const title = `${courseName} (${sessionNum ? sessionNum + '회차' : ''}${sessionNamePart ? ' - ' + sessionNamePart : ''})`.replace(/\s*\(\s*\)\s*$/, '').trim() || courseName;
                let courseId: number | null = (session.lms_course_id != null && session.lms_course_id > 0) ? Number(session.lms_course_id) : null;
                if (courseId == null && title) {
                    try {
                        const row: any = await c.env.DB.prepare('SELECT id FROM courses WHERE TRIM(title) = ? LIMIT 1').bind(title).first();
                        if (row?.id) courseId = row.id;
                    } catch (_) { }
                }
                if (courseId == null && (courseName || sessionNum)) {
                    try {
                        const likePattern = '%' + courseName + '%' + (sessionNum ? sessionNum + '회차' : '') + '%';
                        const row: any = await c.env.DB.prepare('SELECT id FROM courses WHERE title LIKE ? ORDER BY LENGTH(title) ASC LIMIT 1').bind(likePattern).first();
                        if (row?.id) courseId = row.id;
                    } catch (_) { }
                }

                let studentCount = 0, surveyCount = 0, responseCount = 0;
                try {
                    const eStat: any = await c.env.DB.prepare(
                        'SELECT COUNT(*) as student_count FROM course_session_enrollments WHERE session_id = ? AND status IN ("approved", "enrolled", "completed")'
                    ).bind(session.id).first();
                    studentCount = eStat?.student_count ?? 0;
                } catch (_) { }

                // session_id 기준 설문 조회 (HRD 회차 설문)
                try {
                    const sStat: any = await c.env.DB.prepare(
                        'SELECT COUNT(*) as survey_count FROM surveys WHERE session_id = ?'
                    ).bind(session.id).first();
                    surveyCount += sStat?.survey_count ?? 0;
                } catch (_) { }
                try {
                    const rStat: any = await c.env.DB.prepare(`
                        SELECT COUNT(*) as response_count FROM survey_responses r
                        JOIN surveys sv ON r.survey_id = sv.id WHERE sv.session_id = ?
                    `).bind(session.id).first();
                    responseCount += rStat?.response_count ?? 0;
                } catch (_) { }

                // course_id 기준 설문도 포함 (lms_course_id 연결된 경우)
                if (courseId) {
                    try {
                        const sStat: any = await c.env.DB.prepare(
                            'SELECT COUNT(*) as survey_count FROM surveys WHERE course_id = ?'
                        ).bind(courseId).first();
                        surveyCount += sStat?.survey_count ?? 0;
                    } catch (_) { }
                    try {
                        const rStat: any = await c.env.DB.prepare(`
                            SELECT COUNT(*) as response_count FROM survey_responses r
                            JOIN surveys sv ON r.survey_id = sv.id WHERE sv.course_id = ?
                        `).bind(courseId).first();
                        responseCount += rStat?.response_count ?? 0;
                    } catch (_) { }
                }

                const participationRate = (surveyCount > 0 && studentCount > 0)
                    ? Math.min(100, Math.round((responseCount / (surveyCount * studentCount)) * 100))
                    : 0;


                return {
                    session_id: session.id,
                    id: session.id,
                    lms_course_id: courseId,
                    title,
                    status: session.status,
                    status_label: statusLabels[session.status] || session.status || '-',
                    teacher_name: session.instructor_name || null,
                    survey_count: surveyCount,
                    student_count: studentCount,
                    response_count: responseCount,
                    participation_rate: participationRate
                };
            } catch (rowErr: any) {
                console.error('surveys/summary row err session.id=' + session?.id, rowErr?.message);
                return {
                    session_id: session?.id,
                    id: session?.id,
                    title: (session?.course_name || '과정') + ' (오류)',
                    status: session?.status,
                    status_label: statusLabels[session?.status] || '-',
                    teacher_name: session?.instructor_name || null,
                    survey_count: 0,
                    student_count: 0,
                    response_count: 0,
                    participation_rate: 0
                };
            }
        }));

        return c.json({ success: true, data: summaryData });
    } catch (e: any) {
        console.error('Failed to fetch survey summary:', e);
        return errorResponse(c, e.message, 500);
    }
});

// NCS 이수 현황 요약 조회 (대시보드 차트용)
app.get('/courses/:courseId/ncs-summary', authMiddleware, async (c) => {
    try {
        const courseIdParam = c.req.param('courseId');
        // session_id 명시 시 해당 회차의 lms_course_id 로 직접 해석 (PK 충돌 방지)
        const sessionId = c.req.query('session_id');
        let courseId: number | null;
        if (sessionId !== undefined) {
            if (!/^[1-9]\d*$/.test(sessionId)) return errorResponse(c, '잘못된 회차 ID입니다.', 400);
            const session = await c.env.DB.prepare('SELECT lms_course_id FROM course_sessions WHERE id = ?')
                .bind(sessionId).first<{ lms_course_id: number | null }>();
            if (!session) return errorResponse(c, '회차를 찾을 수 없습니다.', 404);
            courseId = session.lms_course_id;
            if (courseId != null) await ensureTrainingLogSessionColumn(c.env.DB);
        } else {
            courseId = await resolveLmsCourseId(c.env.DB, courseIdParam);
        }

        if (!courseId) {
            return c.json({ success: true, data: [] });
        }

        const query = `
            SELECT 
                u.id as unit_id, u.name as unit_name, u.code as unit_code,
                cnu.training_hours as target_hours,
                COALESCE(SUM(tl.training_hours), 0) as current_hours
            FROM course_ncs_units cnu
            JOIN ncs_units u ON cnu.ncs_unit_id = u.id
            LEFT JOIN training_logs tl ON tl.course_id = cnu.course_id AND tl.ncs_unit_id = cnu.ncs_unit_id
                ${sessionId ? `AND (tl.session_id = ? OR (tl.session_id IS NULL AND NOT EXISTS (
                    SELECT 1 FROM course_sessions other WHERE other.lms_course_id = cnu.course_id AND other.id <> ?
                )))` : ''}
            WHERE cnu.course_id = ?
            GROUP BY u.id, u.name, u.code, cnu.training_hours
            ORDER BY u.code ASC
        `;
        const { results } = await c.env.DB.prepare(query).bind(...(sessionId ? [sessionId, sessionId, courseId] : [courseId])).all();

        return c.json({ success: true, data: results });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 수료생 취업 현황 조회
/** 취업 현황 대상: HRD 회차면 회차 수강생, 아니면 LMS 수강생. 저장 키는 항상 LMS courses.id */
async function resolveEmploymentScope(DB: any, courseIdParam: unknown, sessionIdParam: unknown): Promise<{ courseId: number | null; sessionId: number | null }> {
    const sid = Number(sessionIdParam);
    if (Number.isFinite(sid) && sid >= 1) {
        const exists = await DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(sid).first();
        if (exists) return { courseId: await lmsCourseIdForSession(DB, sid), sessionId: sid };
    }
    const courseId = await resolveSessionToLmsCourseId(DB, courseIdParam as any);
    if (!courseId) return { courseId: null, sessionId: null };
    const linked: any = await DB.prepare('SELECT id FROM course_sessions WHERE lms_course_id = ? ORDER BY id DESC LIMIT 1').bind(courseId).first();
    return { courseId, sessionId: linked ? Number(linked.id) : null };
}

async function canManageEmployment(DB: any, user: JWTPayload, courseId: number, sessionId: number | null): Promise<boolean> {
    if (user.role !== 'teacher' && user.role !== 'instructor') return user.role === 'admin';
    const course: any = await DB.prepare('SELECT teacher_id FROM courses WHERE id = ?').bind(courseId).first();
    if (course && course.teacher_id === user.userId) return true;
    if (sessionId == null) return false;
    const isInstructor = await DB.prepare('SELECT 1 FROM session_timetable WHERE session_id = ? AND instructor_id = ? LIMIT 1').bind(sessionId, user.userId).first();
    return !!isInstructor;
}

app.get('/courses/:courseId/employment', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const { courseId, sessionId } = await resolveEmploymentScope(c.env.DB, c.req.param('courseId'), c.req.query('session_id'));

        if (!courseId) {
            return c.json({ success: true, data: [] });
        }
        if (!(await canManageEmployment(c.env.DB, user, courseId, sessionId))) {
            return forbiddenResponse(c, '이 과정(회차)에 대한 권한이 없습니다.');
        }

        // 예전에 회차 PK로 저장된 취업 정보도 함께 표시 (그 번호가 다른 LMS 과정 번호가 아닐 때만)
        let legacyKey: number | null = null;
        if (sessionId != null && sessionId !== courseId) {
            const collides = await c.env.DB.prepare('SELECT id FROM courses WHERE id = ?').bind(sessionId).first();
            if (!collides) legacyKey = sessionId;
        }

        const studentsSql = sessionId != null
            ? `SELECT cse.user_id FROM course_session_enrollments cse WHERE cse.session_id = ? AND cse.status IN ('enrolled', 'approved', 'completed')
               UNION SELECT e.user_id FROM enrollments e WHERE e.course_id = ?`
            : `SELECT e.user_id FROM enrollments e WHERE e.course_id = ?`;
        const studentBinds = sessionId != null ? [sessionId, courseId] : [courseId];

        const query = `
            SELECT 
                u.id as student_id, u.name, u.phone,
                COALESCE(es.id, el.id) as employment_id,
                COALESCE(es.status, el.status) as status,
                COALESCE(es.company_name, el.company_name) as company_name,
                COALESCE(es.job_title, el.job_title) as job_title,
                COALESCE(es.employment_date, el.employment_date) as employment_date,
                COALESCE(es.insurance_covered, el.insurance_covered) as insurance_covered,
                COALESCE(es.notes, el.notes) as notes
            FROM users u
            LEFT JOIN employment_status es ON es.student_id = u.id AND es.course_id = ?
            LEFT JOIN employment_status el ON el.student_id = u.id AND el.course_id = ?
            WHERE u.id IN (${studentsSql}) AND u.role = 'student'
            ORDER BY u.name ASC
        `;
        const { results } = await c.env.DB.prepare(query).bind(courseId, legacyKey ?? -1, ...studentBinds).all();
        return c.json({ success: true, data: results });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 취업 현황 저장/수정
app.post('/employment', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const body = await c.req.json();
        const { student_id, status, company_name, job_title, employment_date, insurance_covered, notes } = body;

        const { courseId: course_id, sessionId } = await resolveEmploymentScope(c.env.DB, body.course_id, body.session_id);
        if (!course_id) {
            return errorResponse(c, '과정(회차)에 연결된 LMS 과정을 찾을 수 없습니다.', 400);
        }
        if (!(await canManageEmployment(c.env.DB, user, course_id, sessionId))) {
            return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');
        }

        // UPSERT logic using INSERT OR REPLACE (works in SQLite/D1 if there's a unique constraint, but we'll use conditional check)
        const existing = await c.env.DB.prepare("SELECT id FROM employment_status WHERE student_id = ? AND course_id = ?")
            .bind(student_id, course_id).first();

        if (existing) {
            await c.env.DB.prepare(`
                UPDATE employment_status 
                SET status = ?, company_name = ?, job_title = ?, employment_date = ?, insurance_covered = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).bind(status, company_name, job_title, employment_date, insurance_covered ? 1 : 0, notes, existing.id).run();
        } else {
            await c.env.DB.prepare(`
                INSERT INTO employment_status (student_id, course_id, status, company_name, job_title, employment_date, insurance_covered, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(student_id, course_id, status, company_name, job_title, employment_date, insurance_covered ? 1 : 0, notes).run();
        }

        return c.json({ success: true });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});


// 학생 자신의 취업 현황 조회
app.get('/my-employment', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const query = `
            SELECT 
                c.id as course_id, c.title as course_title,
                es.status, es.company_name, es.job_title, 
                es.employment_date, es.insurance_covered, es.notes
            FROM enrollments e
            JOIN courses c ON e.course_id = c.id
            LEFT JOIN employment_status es ON es.student_id = ? AND es.course_id = c.id
            WHERE e.user_id = ? AND e.status = 'approved'
            ORDER BY c.start_date DESC
        `;
        const { results } = await c.env.DB.prepare(query).bind(user.userId, user.userId).all();
        return c.json({ success: true, data: results });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 학생 자신의 취업 현황 업데이트
app.post('/my-employment', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const body = await c.req.json();
        const { course_id, status, company_name, job_title, employment_date, insurance_covered, notes } = body;

        // Check if student is actually enrolled in this course
        const enrollment = await c.env.DB.prepare("SELECT id FROM enrollments WHERE user_id = ? AND course_id = ? AND status = 'approved'")
            .bind(user.userId, course_id).first();

        if (!enrollment) {
            return errorResponse(c, '해당 과정에 대한 수강 기록이 없습니다.', 403);
        }

        const existing = await c.env.DB.prepare("SELECT id FROM employment_status WHERE student_id = ? AND course_id = ?")
            .bind(user.userId, course_id).first();

        if (existing) {
            await c.env.DB.prepare(`
                UPDATE employment_status 
                SET status = ?, company_name = ?, job_title = ?, employment_date = ?, insurance_covered = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
                WHERE id = ?
            `).bind(status, company_name, job_title, employment_date, insurance_covered ? 1 : 0, notes, existing.id).run();
        } else {
            await c.env.DB.prepare(`
                INSERT INTO employment_status (student_id, course_id, status, company_name, job_title, employment_date, insurance_covered, notes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            `).bind(user.userId, course_id, status, company_name, job_title, employment_date, insurance_covered ? 1 : 0, notes).run();
        }

        return c.json({ success: true, message: '취업 정보가 업데이트되었습니다.' });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// ============================================
// 시설 관리 API
// ============================================

// 시설 목록 조회
app.get('/facilities', authMiddleware, requireStaff, async (c) => {
    try {
        const search = c.req.query('search');
        let query = 'SELECT * FROM hrd_facilities';
        const params: any[] = [];

        if (search) {
            query += ' WHERE name LIKE ? OR manager_main LIKE ? OR description LIKE ?';
            const searchPattern = `%${search}%`;
            params.push(searchPattern, searchPattern, searchPattern);
        }

        query += ' ORDER BY created_at DESC';

        const { results } = await c.env.DB.prepare(query).bind(...params).all();
        return c.json({ success: true, data: results });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 시설 상세 조회
app.get('/facilities/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        const facility = await c.env.DB.prepare('SELECT * FROM hrd_facilities WHERE id = ?').bind(id).first();

        if (!facility) {
            return errorResponse(c, '시설을 찾을 수 없습니다.', 404);
        }

        return c.json({ success: true, data: facility });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 시설 등록
app.post('/facilities', authMiddleware, requireStaff, async (c) => {
    try {
        const body = await c.req.json();
        const { name, status, area, manager_main, manager_sub, description, image_url } = body;

        const result = await c.env.DB.prepare(`
            INSERT INTO hrd_facilities (name, status, area, manager_main, manager_sub, description, image_url, last_check)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
        `).bind(name, status || '양호', area, manager_main, manager_sub, description, image_url || null).run();

        return c.json({ success: true, data: { id: result.meta.last_row_id } });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 시설 수정
app.put('/facilities', authMiddleware, requireStaff, async (c) => {
    try {
        const body = await c.req.json();
        const { id, name, status, area, manager_main, manager_sub, description, image_url } = body;

        await c.env.DB.prepare(`
            UPDATE hrd_facilities 
            SET name = ?, status = ?, area = ?, manager_main = ?, manager_sub = ?, description = ?, image_url = ?, last_check = datetime('now')
            WHERE id = ?
        `).bind(name, status, area, manager_main, manager_sub, description, image_url || null, id).run();

        return c.json({ success: true });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 시설 삭제
app.delete('/facilities/:id', authMiddleware, requireStaff, async (c) => {
    try {
        const id = c.req.param('id');
        await c.env.DB.prepare('DELETE FROM hrd_facilities WHERE id = ?').bind(id).run();
        return c.json({ success: true });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 시설 보유 비품 목록 조회 (중요!)
app.get('/facilities/:id/items', authMiddleware, requireStaff, async (c) => {
    try {
        const facilityId = c.req.param('id');

        const { results } = await c.env.DB.prepare(`
            SELECT 
                i.id, i.category, i.name, i.model, i.status, i.location, i.memo,
                fi.quantity, fi.assigned_at
            FROM hrd_facility_items fi
            JOIN hrd_items i ON fi.item_id = i.id
            WHERE fi.facility_id = ?
            ORDER BY i.category, i.name
        `).bind(facilityId).all();

        return c.json({ success: true, data: results });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 시설에 물품 배정
app.post('/facilities/:id/items', authMiddleware, requireStaff, async (c) => {
    try {
        const facilityId = c.req.param('id');
        const body = await c.req.json();
        const { item_id, quantity } = body;

        await c.env.DB.prepare(`
            INSERT OR REPLACE INTO hrd_facility_items (facility_id, item_id, quantity)
            VALUES (?, ?, ?)
        `).bind(facilityId, item_id, quantity || 1).run();

        return c.json({ success: true });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 시설에서 물품 제거
app.delete('/facilities/:facilityId/items/:itemId', authMiddleware, requireStaff, async (c) => {
    try {
        const facilityId = c.req.param('facilityId');
        const itemId = c.req.param('itemId');

        await c.env.DB.prepare('DELETE FROM hrd_facility_items WHERE facility_id = ? AND item_id = ?')
            .bind(facilityId, itemId).run();

        return c.json({ success: true });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 중복된 엔드포인트 제거됨 - 위의 1016번과 1111번 라인에 이미 정의되어 있음

// 시설 이미지 목록
app.get('/facilities/:id/images', authMiddleware, requireStaff, async (c) => {
    try {
        const facilityId = c.req.param('id');
        const { results } = await c.env.DB.prepare('SELECT * FROM hrd_facility_images WHERE facility_id = ? ORDER BY created_at DESC')
            .bind(facilityId).all();

        return c.json({ success: true, data: results });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// 시설 이미지 추가
app.post('/facilities/:id/images', authMiddleware, requireStaff, async (c) => {
    try {
        const facilityId = c.req.param('id');
        const body = await c.req.json();
        const { name, size, url } = body;

        await c.env.DB.prepare('INSERT INTO hrd_facility_images (facility_id, name, size, url) VALUES (?, ?, ?, ?)')
            .bind(facilityId, name, size, url).run();

        return c.json({ success: true });
    } catch (e: any) {
        return errorResponse(c, e.message, 500);
    }
});

// End of HRD API
export default app;
