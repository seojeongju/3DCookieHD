// ============================================
// 과정 API
// ============================================

import { Hono } from 'hono';
import type { Bindings, Course, CourseFilter } from '../types';
import { successResponse, errorResponse, notFoundResponse, paginatedResponse } from '../utils/response';
import { verifyToken } from '../utils/jwt';
import { getOne, getAll, execute, calculatePagination } from '../utils/database';
import { authMiddleware, requireAdmin, requireTeacher, requireRole } from '../middleware/auth';
import { verifyCourseOwnership } from '../middleware/ownership';
import { calcActualDailyMinutes, calcAttendedMinutes } from '../lib/attendance';
import { isRegisteredLmsCourseId } from '../lib/lmsCourseContext';
import { getSessionTrainingDates, normalizeTrainingDate } from '../utils/session_training_dates';
import { lmsCourseIdForSession, lmsCourseIdForSessionOrCreate } from '../utils/sessionCourseResolution';
import { getEffectiveSessionStatus, todayKST } from '../utils/course_session_status';
import { attendanceKindSql, enrollmentBelongs, upsertAttendanceLog } from '../utils/attendance_enrollment';

const courses = new Hono<{ Bindings: Bindings }>();

const requireStaff = requireRole('admin', 'teacher', 'instructor');

/** 출결 화면의 :id(회차 PK 또는 LMS 과정 id) → 회차 id. 회차가 아니면 null(일반 과정) */
async function resolveAttendanceSessionId(DB: D1Database, idNum: number, sessionIdQ?: string): Promise<number | null> {
  const explicit = sessionIdQ ? parseInt(sessionIdQ, 10) : NaN;
  if (Number.isFinite(explicit) && explicit > 0) return explicit;
  if (isNaN(idNum)) return null;
  // /api/courses/:id/attendance 경로에서는 :id가 lms_course_id(예: 39 → session 40)일 수 있으므로 lms_course_id를 우선 조회
  const byLms = await DB.prepare('SELECT id FROM course_sessions WHERE lms_course_id = ? ORDER BY id DESC LIMIT 1').bind(idNum).first<{ id: number }>();
  if (byLms) return byLms.id;
  const inSessions = await DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(idNum).first<{ id: number }>();
  return inSessions ? inSessions.id : null;
}

/** 강사 UI용: 유효 상태 → courses 목록 status 값 */
function toTeacherCourseStatus(effective: string): string {
  const map: Record<string, string> = {
    recruiting: 'upcoming',
    in_progress: 'active',
    always_open: 'always_open',
    completed: 'completed',
    closed: 'completed',
    recruitment_closed: 'active',
  };
  return map[effective] || effective || 'upcoming';
}

/** 진행중 탭: 실제 개강·수업 중 (모집 전용은 recruiting 탭) */
const TEACHER_RUNNING_STATUSES = ['active', 'open', 'in_progress'];
/** 모집중 탭: 본인 배정 회차 중 모집·개강 전·상시모집 */
const TEACHER_RECRUITING_STATUSES = ['upcoming', 'recruiting', 'always_open'];
const TEACHER_COMPLETED_STATUSES = ['completed', 'closed'];

/** JSON 배열에 강사 id가 포함되는지 (숫자·문자열 모두) */
function sqlJsonArrayContainsId(col: string): string {
  return `(
    ${col} LIKE '%[' || ? || ']%'
    OR ${col} LIKE '%[' || ? || ',%'
    OR ${col} LIKE '%,' || ? || ',%'
    OR ${col} LIKE '%,' || ? || ']%'
    OR ${col} LIKE '%"' || ? || '"%'
  )`;
}

/**
 * LMS courses 행을 course_sessions(개강·종료일) 기준 유효 상태로 보정.
 * (LMS 과정이 status=active + start/end null 인 경우가 많아 미개강도 진행중으로 보이던 문제 방지)
 */
async function enrichCoursesWithLinkedSessionStatus(db: D1Database, courseRows: any[]): Promise<any[]> {
  if (!courseRows.length) return courseRows;
  const ids = [...new Set(courseRows.map((c) => Number(c.id)).filter((id) => Number.isFinite(id) && id > 0))];
  const sessionByLms = new Map<number, any>();

  for (let i = 0; i < ids.length; i += 40) {
    const chunk = ids.slice(i, i + 40);
    if (!chunk.length) continue;
    const ph = chunk.map(() => '?').join(',');
    const { results } = await db
      .prepare(
        `SELECT id, lms_course_id, status, recruitment_status, training_start_date, training_end_date
         FROM course_sessions
         WHERE lms_course_id IN (${ph})`
      )
      .bind(...chunk)
      .all();
    for (const r of (results || []) as any[]) {
      const lid = Number(r.lms_course_id);
      if (!Number.isFinite(lid) || lid <= 0) continue;
      const prev = sessionByLms.get(lid);
      const rStart = String(r.training_start_date || '');
      const pStart = String(prev?.training_start_date || '');
      if (!prev || rStart > pStart) sessionByLms.set(lid, r);
    }
  }

  return courseRows.map((course) => {
    const linked = sessionByLms.get(Number(course.id));
    if (linked) {
      const effective = getEffectiveSessionStatus({
        status: linked.status,
        recruitment_status: linked.recruitment_status,
        training_start_date: linked.training_start_date,
        training_end_date: linked.training_end_date,
      });
      return {
        ...course,
        status: toTeacherCourseStatus(effective),
        start_date: linked.training_start_date || course.start_date || null,
        end_date: linked.training_end_date || course.end_date || null,
        session_id: linked.id,
        lms_course_id: Number(course.id),
        is_hrd: true,
      };
    }

    if (course.start_date || course.end_date) {
      const effective = getEffectiveSessionStatus({
        status: course.status || 'recruiting',
        training_start_date: course.start_date,
        training_end_date: course.end_date,
      });
      return { ...course, status: toTeacherCourseStatus(effective) };
    }

    // 날짜 없는 active/open/in_progress → 진행중으로 오인하지 않도록 모집(예정) 처리
    const st = String(course.status || '').toLowerCase();
    if (st === 'active' || st === 'open' || st === 'in_progress') {
      return { ...course, status: 'upcoming' };
    }
    return course;
  });
}

/** "HH:MM" 또는 "HH:MM:SS"를 자정 기준 분으로 변환 (시간대 무관) */
function timeToMinutesSinceMidnight(s: string | null | undefined): number | null {
  if (!s || typeof s !== 'string') return null;
  const parts = String(s).trim().substring(0, 8).split(':');
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1] || '0', 10);
  if (isNaN(h) || isNaN(m) || h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

/** 입실·퇴실 시간으로 수강 분 계산 (자정 넘김 처리) */
function attendanceDurationMinutes(checkIn: string | null | undefined, checkOut: string | null | undefined): number {
  const inM = timeToMinutesSinceMidnight(checkIn);
  const outM = timeToMinutesSinceMidnight(checkOut);
  if (inM == null || outM == null) return 0;
  let diff = outM - inM;
  if (diff <= 0) diff += 24 * 60;
  return diff;
}

/**
 * GET /api/courses
 * 과정 목록 조회 (필터링, 검색, 정렬, 페이지네이션)
 */
courses.get('/', async (c) => {
  try {
    const query = c.req.query();

    // 필터 파라미터
    const filter: CourseFilter = {
      category: query.category,
      region: query.region,
      campus_id: query.campus_id ? parseInt(query.campus_id) : undefined,
      status: query.status as any,
      min_price: query.min_price ? parseInt(query.min_price) : undefined,
      max_price: query.max_price ? parseInt(query.max_price) : undefined,
      search: query.search,
      sort: (query.sort as any) || 'latest',
      page: parseInt(query.page || '1'),
      limit: parseInt(query.limit || '12')
    };

    const { limit, offset } = calculatePagination(filter.page!, filter.limit!);

    // WHERE 조건 구성
    const conditions: string[] = [];
    const params: any[] = [];

    let isTeacher = false;
    let isAdmin = false;
    let teacherId: number | null = null;
    const scope = String(query.scope || '').toLowerCase();

    // 역할 기반 필터링 (강사는 본인 과정만)
    const authHeader = c.req.header('Authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7);
      try {
        const payload = await verifyToken(token);
        if (payload && payload.role === 'teacher') {
          isTeacher = true;
          teacherId = payload.userId;
          conditions.push('c.teacher_id = ?');
          params.push(payload.userId);
        } else if (payload && payload.role === 'admin') {
          isAdmin = true;
        } else if (!payload && (scope === 'teacher' || scope === 'admin')) {
          return errorResponse(c, '인증이 만료되었습니다. 다시 로그인해주세요.', 401);
        }
      } catch (e) {
        if (scope === 'teacher' || scope === 'admin') {
          return errorResponse(c, '인증이 만료되었습니다. 다시 로그인해주세요.', 401);
        }
        // 토큰 오류 무시 (비로그인 처리)
      }
    } else if (scope === 'teacher' || scope === 'admin') {
      return errorResponse(c, '로그인이 필요합니다.', 401);
    }

    if (filter.category) {
      conditions.push('c.category = ?');
      params.push(filter.category);
    }

    // 관리자·강사는 개강일 기준 유효 상태 보정 후 필터 (DB status만으로는 미개강이 진행중으로 잡힘)
    if (filter.status && !isTeacher && !isAdmin) {
      if (filter.status === 'running') {
        conditions.push("c.status IN ('active', 'open', 'upcoming', 'recruiting', 'in_progress')");
      } else if (filter.status === 'completed') {
        conditions.push("c.status IN ('completed', 'closed')");
      } else {
        conditions.push('c.status = ?');
        params.push(filter.status);
      }
    }

    if (filter.campus_id) {
      conditions.push('c.campus_id = ?');
      params.push(filter.campus_id);
    }

    if (filter.region) {
      conditions.push('camp.region = ?');
      params.push(filter.region);
    }

    if (filter.min_price !== undefined) {
      conditions.push('c.price >= ?');
      params.push(filter.min_price);
    }

    if (filter.max_price !== undefined) {
      conditions.push('c.price <= ?');
      params.push(filter.max_price);
    }

    if (filter.search) {
      conditions.push('(c.title LIKE ? OR c.description LIKE ?)');
      const searchTerm = `%${filter.search}%`;
      params.push(searchTerm, searchTerm);
    }

    // Year Filter
    const year = query.year;
    if (year) {
      conditions.push('c.start_date LIKE ?');
      params.push(`${year}-%`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    // 정렬 조건
    let orderBy = 'c.created_at DESC';
    switch (filter.sort) {
      case 'popular':
        orderBy = 'c.current_students DESC, c.view_count DESC';
        break;
      case 'price_asc':
        orderBy = 'c.price ASC';
        break;
      case 'price_desc':
        orderBy = 'c.price DESC';
        break;
      case 'rating':
        orderBy = 'c.rating DESC, c.review_count DESC';
        break;
    }

    // 강사: legacy courses + HRD 배정 회차를 합쳐서 반환
    if (isTeacher && teacherId != null) {
      const legacyQuery = `
        SELECT c.*, camp.name as campus_name, camp.region as campus_region, u.name as teacher_name
        FROM courses c
        LEFT JOIN campuses camp ON c.campus_id = camp.id
        LEFT JOIN users u ON c.teacher_id = u.id
        ${whereClause}
        ORDER BY ${orderBy}
      `;
      const legacyList = await getAll<any>(c.env.DB, legacyQuery, params);
      const legacyCount = legacyList.length;

      // 배정 경로: 시간표 / NCS 교과목 주강사 / 회차 강사명 / LMS 과정 teacher_id
      const teacherUser = await c.env.DB.prepare('SELECT name FROM users WHERE id = ?')
        .bind(teacherId)
        .first<{ name: string | null }>();
      const teacherName = String(teacherUser?.name || '').trim();
      const jsonIdCond = sqlJsonArrayContainsId('c.main_instructor_ids_json');
      // bind 순서: 시간표 / NCS 주강사(5) + 평가자(1) / LMS teacher_id / (선택) 강사명 4개
      const hrdAssignParams: any[] = [
        teacherId,
        teacherId, teacherId, teacherId, teacherId, String(teacherId),
        teacherId,
        teacherId,
      ];
      let instructorNameSql = '0';
      if (teacherName) {
        instructorNameSql = `(
          TRIM(COALESCE(s.instructor_name, '')) = ?
          OR (',' || REPLACE(REPLACE(COALESCE(s.instructor_name, ''), ' ', ''), '/', ',') || ',')
             LIKE '%,' || ? || ',%'
          OR TRIM(COALESCE(a.instructor_name, '')) = ?
          OR (',' || REPLACE(REPLACE(COALESCE(a.instructor_name, ''), ' ', ''), '/', ',') || ',')
             LIKE '%,' || ? || ',%'
        )`;
        hrdAssignParams.push(teacherName, teacherName, teacherName, teacherName);
      }

      const hrdRows = await c.env.DB.prepare(`
        SELECT DISTINCT s.id, s.session_number, s.session_name, s.status as session_status,
               s.recruitment_status, s.training_start_date, s.training_end_date, s.lms_course_id,
               a.name as course_name, cc.name as category_name
        FROM course_sessions s
        INNER JOIN approved_courses a ON s.approved_course_id = a.id
        LEFT JOIN course_categories cc ON a.category_id = cc.id
        WHERE
          EXISTS (
            SELECT 1 FROM session_timetable st
            WHERE st.session_id = s.id AND st.instructor_id = ?
          )
          OR EXISTS (
            SELECT 1
            FROM ncs_approved_registrations r
            INNER JOIN ncs_approved_curriculum c ON c.registration_id = r.id
            WHERE r.approved_course_id = s.approved_course_id
              AND ((c.main_instructor_ids_json IS NOT NULL AND ${jsonIdCond}) OR c.evaluator_id = ?)
          )
          OR EXISTS (
            SELECT 1 FROM courses lc
            WHERE lc.id = s.lms_course_id AND lc.teacher_id = ?
          )
          OR ${instructorNameSql}
      `).bind(...hrdAssignParams).all();

      const enrollmentCounts = new Map<number, number>();
      if (hrdRows.results && hrdRows.results.length > 0) {
        const sessionIds = [...new Set((hrdRows.results as any[]).map((r: any) => r.id))];
        for (const sid of sessionIds) {
          const r = await c.env.DB.prepare(
            "SELECT COUNT(*) as cnt FROM course_session_enrollments WHERE session_id = ? AND status IN ('approved', 'enrolled', 'completed')"
          ).bind(sid).first<{ cnt: number }>();
          enrollmentCounts.set(sid, r?.cnt ?? 0);
        }
      }

      const hrdList: any[] = [];
      const lmsMetaById = new Map<number, { title: string | null; max_students: number }>();
      const lmsIdsToFetch = [
        ...new Set(
          (hrdRows.results || [])
            .map((r: any) => {
              const id = r.lms_course_id != null ? Number(r.lms_course_id) : 0;
              return id > 0 ? id : 0;
            })
            .filter((id: number) => id > 0)
        ),
      ];
      for (let i = 0; i < lmsIdsToFetch.length; i += 40) {
        const chunk = lmsIdsToFetch.slice(i, i + 40);
        const ph = chunk.map(() => '?').join(',');
        const { results } = await c.env.DB.prepare(
          `SELECT id, title, max_students FROM courses WHERE id IN (${ph})`
        )
          .bind(...chunk)
          .all();
        for (const row of (results || []) as any[]) {
          lmsMetaById.set(Number(row.id), {
            title: row.title || null,
            max_students: Number(row.max_students) || 0,
          });
        }
      }

      for (const r of hrdRows.results || []) {
        const effective = getEffectiveSessionStatus({
          status: (r as any).session_status,
          recruitment_status: (r as any).recruitment_status,
          training_start_date: (r as any).training_start_date,
          training_end_date: (r as any).training_end_date,
        });
        const endDate = ((r as any).training_end_date || '').slice(0, 10);
        const startDate = ((r as any).training_start_date || '').slice(0, 10) || null;
        let normStatus = toTeacherCourseStatus(effective);
        if (effective === 'recruitment_closed' && startDate && todayKST() < startDate) {
          normStatus = 'upcoming';
        }

        const sessionId = Number((r as any).id);
        let lmsCourseId =
          (r as any).lms_course_id != null && Number((r as any).lms_course_id) > 0
            ? Number((r as any).lms_course_id)
            : null;
        if (!lmsCourseId) {
          lmsCourseId = await lmsCourseIdForSessionOrCreate(c.env.DB, sessionId);
        }
        if (lmsCourseId && !lmsMetaById.has(lmsCourseId)) {
          const meta = await c.env.DB.prepare(
            'SELECT id, title, max_students FROM courses WHERE id = ?'
          )
            .bind(lmsCourseId)
            .first<{ id: number; title: string | null; max_students: number }>();
          if (meta) {
            lmsMetaById.set(lmsCourseId, {
              title: meta.title || null,
              max_students: Number(meta.max_students) || 0,
            });
          }
        }
        const lmsMeta = lmsCourseId ? lmsMetaById.get(lmsCourseId) : null;

        const builtTitle =
          ((r as any).course_name || '') +
          ((r as any).session_number != null ? ' (' + (r as any).session_number + '회차)' : '') +
          ((r as any).session_name ? ' - ' + (r as any).session_name : '');

        hrdList.push({
          id: lmsCourseId ?? sessionId,
          session_id: sessionId,
          lms_course_id: lmsCourseId,
          title: lmsMeta?.title || builtTitle,
          category: (r as any).category_name || '국비지원',
          status: normStatus,
          start_date: startDate,
          end_date: endDate || null,
          thumbnail_url: null,
          current_students: enrollmentCounts.get(sessionId) ?? 0,
          max_students: lmsMeta?.max_students ?? 0,
          teacher_name: null,
          campus_name: null,
          campus_region: null,
          is_hrd: true,
        });
      }

      // legacy courses도 개강·종료일(연결 회차 포함) 기준 유효 상태 적용
      const legacyNormalized = await enrichCoursesWithLinkedSessionStatus(c.env.DB, legacyList);

      const hrdLmsIds = new Set(
        hrdList
          .map((h) => h.lms_course_id)
          .filter((id): id is number => id != null && Number(id) > 0)
      );
      const legacyFiltered = legacyNormalized.filter((course: any) => !hrdLmsIds.has(course.id));

      let merged = [...legacyFiltered, ...hrdList];
      if (filter.category) {
        merged = merged.filter((c: any) => (c.category || '') === filter.category);
      }
      if (filter.status) {
        if (filter.status === 'running') {
          merged = merged.filter((c: any) =>
            TEACHER_RUNNING_STATUSES.includes(c.status || '')
          );
        } else if (filter.status === 'recruiting') {
          merged = merged.filter((c: any) =>
            TEACHER_RECRUITING_STATUSES.includes(c.status || '')
          );
        } else if (filter.status === 'completed') {
          merged = merged.filter((c: any) =>
            TEACHER_COMPLETED_STATUSES.includes(c.status || '')
          );
        } else {
          merged = merged.filter((c: any) => (c.status || '') === filter.status);
        }
      }
      if (filter.search) {
        const term = (filter.search || '').toLowerCase();
        merged = merged.filter((c: any) => (c.title || '').toLowerCase().includes(term));
      }
      merged.sort((a: any, b: any) => {
        const da = a.created_at || a.start_date || '';
        const db = b.created_at || b.start_date || '';
        return db.localeCompare(da);
      });
      const total = merged.length;
      const courseList = merged.slice(offset, offset + limit);
      return paginatedResponse(c, courseList, filter.page!, filter.limit!, total);
    }

    // 총 개수 조회 (비강사 또는 일반)
    const countQuery = `
      SELECT COUNT(*) as total
      FROM courses c
      LEFT JOIN campuses camp ON c.campus_id = camp.id
      ${whereClause}
    `;
    const countResult = await getOne<{ total: number }>(c.env.DB, countQuery, params);
    const totalRaw = countResult?.total || 0;

    // 관리자: 회차 개강·종료일 기준 상태 보정 후 필터·페이지네이션 (미개강 active → 진행중 오표시 방지)
    if (isAdmin) {
      const adminQuery = `
        SELECT 
          c.*,
          camp.name as campus_name,
          camp.region as campus_region,
          u.name as teacher_name
        FROM courses c
        LEFT JOIN campuses camp ON c.campus_id = camp.id
        LEFT JOIN users u ON c.teacher_id = u.id
        ${whereClause}
        ORDER BY ${orderBy}
      `;
      const adminList = await getAll<any>(c.env.DB, adminQuery, params);
      let enriched = await enrichCoursesWithLinkedSessionStatus(c.env.DB, adminList);
      if (filter.status === 'running') {
        enriched = enriched.filter((course: any) =>
          TEACHER_RUNNING_STATUSES.includes(course.status || '')
        );
      } else if (filter.status === 'recruiting') {
        enriched = enriched.filter((course: any) =>
          TEACHER_RECRUITING_STATUSES.includes(course.status || '')
        );
      } else if (filter.status === 'completed') {
        enriched = enriched.filter((course: any) =>
          TEACHER_COMPLETED_STATUSES.includes(course.status || '')
        );
      } else if (filter.status) {
        enriched = enriched.filter((course: any) => (course.status || '') === filter.status);
      }
      const total = enriched.length;
      const pageRows = enriched.slice(offset, offset + limit);
      return paginatedResponse(c, pageRows, filter.page!, filter.limit!, total);
    }

    const coursesQuery = `
      SELECT 
        c.*,
        camp.name as campus_name,
        camp.region as campus_region,
        u.name as teacher_name
      FROM courses c
      LEFT JOIN campuses camp ON c.campus_id = camp.id
      LEFT JOIN users u ON c.teacher_id = u.id
      ${whereClause}
      ORDER BY ${orderBy}
      LIMIT ? OFFSET ?
    `;
    const courseList = await getAll<Course>(
      c.env.DB,
      coursesQuery,
      [...params, limit, offset]
    );

    return paginatedResponse(c, courseList, filter.page!, filter.limit!, totalRaw);

  } catch (error) {
    console.error('Get courses error:', error);
    return errorResponse(c, '과정 목록 조회 중 오류가 발생했습니다', 500);
  }
});

/**
 * GET /api/courses/:id
 * 과정 상세 조회
 */
courses.get('/:id', async (c) => {
  try {
    const idParam = c.req.param('id');
    let type = (c.req.query('type') || c.req.query('/type') || '').trim().toLowerCase();
    if (type === 'undefined' || type === '') type = '';

    if (type === 'hrd') {
      try {
        const rawId = parseInt(idParam, 10);
        if (isNaN(rawId)) return notFoundResponse(c, '잘못된 회차 ID입니다');

        const { DB } = c.env;

        const selectSessionJoin = `
          SELECT 
            s.*,
            a.name as approved_course_name,
            a.instructor_name as approved_instructor_name,
            a.daily_hours,
            a.total_hours,
            a.total_days,
            cat.name as category_name
          FROM course_sessions s
          LEFT JOIN approved_courses a ON s.approved_course_id = a.id
          LEFT JOIN course_categories cat ON a.category_id = cat.id
        `;

        let session: any = null;
        const isLmsCourse = await isRegisteredLmsCourseId(DB, rawId);

        // 대시보드 등에서 /courses/{숫자}/lms?session_id=회차PK 로 넘기면 경로 숫자와 courses.id 충돌 없이 정확한 회차 사용
        const sessionIdQ = c.req.query('session_id');
        const explicitSid =
          sessionIdQ != null && String(sessionIdQ).trim() !== ''
            ? parseInt(String(sessionIdQ), 10)
            : NaN;
        // 명시 session_id가 있으면 항상 해당 회차 우선 (경로 LMS id와 불일치해도 원본 회차로 폴백하지 않음)
        if (Number.isFinite(explicitSid) && explicitSid >= 1) {
          session = await DB.prepare(`${selectSessionJoin} WHERE s.id = ?`).bind(explicitSid).first<any>();
        }

        // courses.id(LMS)와 course_sessions.id가 겹치면 lms_course_id 연결 회차를 session PK 매칭보다 우선
        if (!session && isLmsCourse) {
          session = await DB.prepare(
            `${selectSessionJoin}
            WHERE s.lms_course_id = ?
            ORDER BY COALESCE(s.session_number, 999999) DESC, s.id DESC
            LIMIT 1`
          ).bind(rawId).first<any>();
        }

        if (!session) {
          session = await DB.prepare(`${selectSessionJoin} WHERE s.id = ?`).bind(rawId).first<any>();
        }

        // s.id 직접 조회 실패 시 approved_course_id(승인과정 PK)로 최신 회차 폴백
        if (!session && !isLmsCourse) {
          session = await DB.prepare(
            `${selectSessionJoin}
            WHERE s.approved_course_id = ?
            ORDER BY s.session_number DESC, s.id DESC
            LIMIT 1`
          )
            .bind(rawId)
            .first<any>();
        }

        // 최후 안전망: lms_course_id 레거시 매칭
        if (!session) {
          session = await DB.prepare(
            `${selectSessionJoin}
            WHERE s.lms_course_id = ?
            ORDER BY COALESCE(s.session_number, 999999) ASC, s.id ASC
            LIMIT 1`
          )
            .bind(rawId)
            .first<any>();
        }

        // 회차가 있으면 HRD 회차 정보를 우선 반환하고,
        // 없으면 아래 일반 과정 조회 로직으로 자연스럽게 폴백한다.
        if (session) {
          const dailyHoursResolved = session.daily_hours != null && Number(session.daily_hours) > 0
            ? Number(session.daily_hours)
            : (session.total_hours != null && session.total_days != null && Number(session.total_days) > 0 && Number(session.total_hours) > 0
              ? Math.round((Number(session.total_hours) / Number(session.total_days)) * 10) / 10
              : null);

          const realSessionId = session.id;
          const courseName = session.approved_course_name || '미지정 과정';
          const sessionNum = session.session_number || '1';
          const sessionNameSuffix = session.session_name ? ` - ${session.session_name}` : '';
          const fullTitle = `${courseName} (${sessionNum}회차)${sessionNameSuffix}`;

          let displayTitle = fullTitle;
          // HRD 회차의 경우, LMS 과정 타이틀로 덮어쓰지 않고 회차 고유의 이름을 사용합니다.
          /* 
          const lmsIdForTitle =
            session.lms_course_id != null && String(session.lms_course_id).trim() !== ''
              ? Number(session.lms_course_id)
              : NaN;
          if (Number.isFinite(lmsIdForTitle) && lmsIdForTitle >= 1) {
            const ctr = await DB.prepare('SELECT TRIM(title) AS t FROM courses WHERE id = ?')
              .bind(lmsIdForTitle)
              .first<{ t: string }>();
            const t = ctr?.t != null ? String(ctr.t).trim() : '';
            if (t) displayTitle = t;
          }
          */

          const studentCountResult = await DB.prepare(
            'SELECT COUNT(*) as count FROM course_session_enrollments WHERE session_id = ? AND status IN ("approved", "enrolled", "completed")'
          ).bind(realSessionId).first<{ count: number }>();

          return successResponse(c, {
            ...session,
            id: realSessionId,
            course_id: session.approved_course_id,
            title: displayTitle,
            name: displayTitle,
            teacher_name: session.instructor_name || session.approved_instructor_name,
            start_date: session.training_start_date,
            end_date: session.training_end_date,
            start_time: session.training_time_start,
            end_time: session.training_time_end,
            category: session.category_name || '국비지원',
            price: 0,
            current_students: studentCountResult?.count || 0,
            max_students: 0,
            status: getEffectiveSessionStatus({
              status: session.status || 'recruiting',
              training_start_date: session.training_start_date,
              training_end_date: session.training_end_date,
              recruitment_status: session.recruitment_status,
            }),
            daily_hours: dailyHoursResolved
          });
        }
      } catch (err: any) {
        console.error('HRD Course Detail Critical Error:', err);
        return c.json({
          success: false,
          error: '회차 정보를 처리하는 중 오류가 발생했습니다: ' + err.message
        }, 500);
      }
    }

    // type 없이 :id 하나로 조회 — 먼저 courses, 없으면 회차(session)로 해석 (개설 과정 ID 일원화)
    const id = idParam;
    const course = await getOne<any>(
      c.env.DB,
      `SELECT 
        c.*,
        camp.name as campus_name,
        camp.region as campus_region,
        camp.address as campus_address,
        camp.phone as campus_phone,
        u.name as teacher_name,
        u.profile_image as teacher_profile_image
      FROM courses c
      LEFT JOIN campuses camp ON c.campus_id = camp.id
      LEFT JOIN users u ON c.teacher_id = u.id
      WHERE c.id = ?`,
      [id]
    );

    if (course) {
      // 조회수 증가 (legacy courses 테이블)
      await execute(
        c.env.DB,
        'UPDATE courses SET view_count = view_count + 1 WHERE id = ?',
        [id]
      );
    } else {
      // 과정에 없으면 회차 ID로 해석
      const sessionId = parseInt(id, 10);
      if (!isNaN(sessionId)) {
        let session = await c.env.DB.prepare(`
          SELECT s.*, a.name as approved_course_name, a.instructor_name as approved_instructor_name, a.daily_hours, cat.name as category_name
          FROM course_sessions s
          LEFT JOIN approved_courses a ON s.approved_course_id = a.id
          LEFT JOIN course_categories cat ON a.category_id = cat.id
          WHERE s.id = ?
        `).bind(sessionId).first<any>();
        if (!session) {
          session = await c.env.DB.prepare(`
            SELECT s.*, a.name as approved_course_name, a.instructor_name as approved_instructor_name, a.daily_hours, cat.name as category_name
            FROM course_sessions s
            LEFT JOIN approved_courses a ON s.approved_course_id = a.id
            LEFT JOIN course_categories cat ON a.category_id = cat.id
            WHERE s.approved_course_id = ?
            ORDER BY s.session_number DESC, s.id DESC
            LIMIT 1
          `).bind(sessionId).first<any>();
        }
        if (session) {
          const realSessionId = session.id;
          const courseName = session.approved_course_name || '미지정 과정';
          const sessionNum = session.session_number || '1';
          const sessionNameSuffix = session.session_name ? ` - ${session.session_name}` : '';
          const fullTitle = `${courseName} (${sessionNum}회차)${sessionNameSuffix}`;
          const studentCountResult = await c.env.DB.prepare(
            'SELECT COUNT(*) as count FROM course_session_enrollments WHERE session_id = ? AND status IN ("approved", "enrolled", "completed")'
          ).bind(realSessionId).first<{ count: number }>();
          return successResponse(c, {
            ...session,
            id: realSessionId,
            course_id: session.approved_course_id,
            title: fullTitle,
            name: fullTitle,
            teacher_name: session.instructor_name || session.approved_instructor_name,
            start_date: session.training_start_date,
            end_date: session.training_end_date,
            start_time: session.training_time_start,
            end_time: session.training_time_end,
            category: session.category_name || '국비지원',
            price: 0,
            current_students: studentCountResult?.count || 0,
            max_students: 0,
            status: getEffectiveSessionStatus({
              status: session.status || 'recruiting',
              training_start_date: session.training_start_date,
              training_end_date: session.training_end_date,
              recruitment_status: session.recruitment_status,
            })
          });
        }
      }
      return notFoundResponse(c, '과정을 찾을 수 없습니다');
    }

    // JSON 필드 파싱
    if (course.curriculum) {
      try {
        course.curriculum = JSON.parse(course.curriculum);
      } catch { }
    }
    if (course.tags) {
      try {
        course.tags = JSON.parse(course.tags);
      } catch { }
    }
    if (course.detail_images) {
      try {
        course.detail_images = JSON.parse(course.detail_images);
      } catch { }
    }

    return successResponse(c, course);

  } catch (error) {
    console.error('Get course error:', error);
    return errorResponse(c, '과정 조회 중 오류가 발생했습니다', 500);
  }
});

/**
 * POST /api/courses
 * 과정 생성 (관리자 전용)
 */
courses.post('/', authMiddleware, requireAdmin, async (c) => {
  try {
    const body = await c.req.json();
    const {
      title, subtitle, subject, category, description, curriculum,
      duration_months, duration_hours, price, discount_price,
      thumbnail_url, detail_images, campus_id, teacher_id,
      max_students, start_date, end_date, schedule, tags, class_days
    } = body;

    // 필수 필드 검증
    if (!title || !category) {
      return errorResponse(c, '과정명과 카테고리는 필수입니다', 400);
    }

    // 과정 생성
    const result = await execute(
      c.env.DB,
      `INSERT INTO courses (
        title, subtitle, subject, category, description, curriculum,
        duration_months, duration_hours, price, discount_price,
        thumbnail_url, detail_images, campus_id, teacher_id,
        max_students, start_date, end_date, schedule, tags, class_days
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        title, subtitle || null, subject || null, category, description || null,
        curriculum ? JSON.stringify(curriculum) : null,
        duration_months || null, duration_hours || null, price || 0, discount_price || null,
        thumbnail_url || null,
        detail_images ? JSON.stringify(detail_images) : null,
        campus_id || null, teacher_id || null, max_students || 20,
        start_date || null, end_date || null, schedule || null,
        tags ? JSON.stringify(tags) : null,
        class_days ? JSON.stringify(class_days) : null
      ]
    );

    if (!result.success) {
      return errorResponse(c, '과정 생성에 실패했습니다', 500);
    }

    // 생성된 과정 조회
    const newCourse = await getOne<Course>(
      c.env.DB,
      'SELECT * FROM courses WHERE id = ?',
      [result.meta.last_row_id]
    );

    return successResponse(c, newCourse, '과정이 생성되었습니다', 201);

  } catch (error) {
    console.error('Create course error:', error);
    return errorResponse(c, '과정 생성 중 오류가 발생했습니다', 500);
  }
});

/**
 * PUT /api/courses/:id
 * 과정 수정 (관리자 및 담당 강사)
 */
courses.put('/:id', authMiddleware, requireTeacher, verifyCourseOwnership, async (c) => {
  try {
    const id = c.req.param('id');
    const body = await c.req.json();

    // 과정 존재 확인
    const course = await getOne<Course>(c.env.DB, 'SELECT * FROM courses WHERE id = ?', [id]);
    if (!course) {
      return notFoundResponse(c, '과정을 찾을 수 없습니다');
    }

    // 업데이트할 필드 준비
    const updates: string[] = [];
    const params: any[] = [];

    const fields = [
      'title', 'subtitle', 'subject', 'category', 'description',
      'duration_months', 'duration_hours', 'price', 'discount_price',
      'thumbnail_url', 'campus_id', 'teacher_id', 'status',
      'max_students', 'start_date', 'end_date', 'schedule'
    ];

    fields.forEach(field => {
      if (body[field] !== undefined) {
        updates.push(`${field} = ?`);
        // 빈 문자열을 null로 변환 (날짜 필드 등)
        if (body[field] === '') {
          params.push(null);
        } else {
          params.push(body[field]);
        }
      }
    });

    if (body.class_days !== undefined) {
      updates.push('class_days = ?');
      params.push(JSON.stringify(body.class_days));
    }

    // JSON 필드 처리
    if (body.curriculum !== undefined) {
      updates.push('curriculum = ?');
      params.push(JSON.stringify(body.curriculum));
    }
    if (body.tags !== undefined) {
      updates.push('tags = ?');
      params.push(JSON.stringify(body.tags));
    }
    if (body.detail_images !== undefined) {
      updates.push('detail_images = ?');
      params.push(JSON.stringify(body.detail_images));
    }

    if (updates.length === 0) {
      return errorResponse(c, '수정할 내용이 없습니다', 400);
    }

    updates.push('updated_at = CURRENT_TIMESTAMP');
    params.push(id);

    // 과정 업데이트
    await execute(
      c.env.DB,
      `UPDATE courses SET ${updates.join(', ')} WHERE id = ?`,
      params
    );

    // 업데이트된 과정 조회
    const updatedCourse = await getOne<Course>(
      c.env.DB,
      'SELECT * FROM courses WHERE id = ?',
      [id]
    );

    return successResponse(c, updatedCourse, '과정이 수정되었습니다');

  } catch (error) {
    console.error('Update course error:', error);
    return errorResponse(c, '과정 수정 중 오류가 발생했습니다', 500);
  }
});

/**
 * DELETE /api/courses/:id
 * 과정 삭제 (관리자 전용)
 * FK 제약이 있지만 ON DELETE가 없는 테이블은 API에서 순서대로 정리 후 과정 삭제
 */
courses.delete('/:id', authMiddleware, requireAdmin, async (c) => {
  try {
    const id = c.req.param('id');

    // 과정 존재 확인
    const course = await getOne<Course>(c.env.DB, 'SELECT * FROM courses WHERE id = ?', [id]);
    if (!course) {
      return notFoundResponse(c, '과정을 찾을 수 없습니다');
    }

    // 진행 중인 수강생(approved, pending)이 있는지 확인 — 취소(cancelled)된 수강은 제외
    const enrollmentCount = await getOne<{ count: number }>(
      c.env.DB,
      "SELECT COUNT(*) as count FROM enrollments WHERE course_id = ? AND status IN ('approved', 'pending')",
      [id]
    );

    if (enrollmentCount && enrollmentCount.count > 0) {
      return errorResponse(c, '수강생이 있는 과정은 삭제할 수 없습니다. 교육과정 수정에서 수강생 관리 → 수강 취소 후 삭제해 주세요.', 400);
    }

    // ON DELETE CASCADE/SET NULL이 없는 테이블: 과정 삭제 전 참조 제거 (순서 유지)
    const db = c.env.DB;

    // 1) 시험 관련: 제출 → 문제 → 시험
    await execute(db, 'DELETE FROM exam_submissions WHERE exam_id IN (SELECT id FROM exams WHERE course_id = ?)', [id]);
    await execute(db, 'DELETE FROM exam_questions WHERE exam_id IN (SELECT id FROM exams WHERE course_id = ?)', [id]);
    await execute(db, 'DELETE FROM exams WHERE course_id = ?', [id]);

    // 2) 평가 관련: student_scores → evaluations
    await execute(db, 'DELETE FROM student_scores WHERE evaluation_id IN (SELECT id FROM evaluations WHERE course_id = ?)', [id]);
    await execute(db, 'DELETE FROM evaluations WHERE course_id = ?', [id]);

    // 3) 훈련 일지, 취업 상태
    await execute(db, 'DELETE FROM training_logs WHERE course_id = ?', [id]);
    await execute(db, 'DELETE FROM employment_status WHERE course_id = ?', [id]);

    // 4) 포트폴리오는 course_id만 NULL 처리 (레코드 유지)
    await execute(db, "UPDATE posts SET course_id = NULL WHERE course_id = ? AND category = 'portfolio'", [id]);

    // 5) 설문은 ON DELETE SET NULL이 있으면 DB가 처리. 없으면 안전을 위해 NULL 처리
    try {
      await execute(db, 'UPDATE surveys SET course_id = NULL WHERE course_id = ?', [id]);
    } catch (_) {
      // surveys 테이블이 없거나 컬럼 구조가 다를 수 있음
    }

    // 과정 삭제 (enrollments, reviews 등 ON DELETE CASCADE 테이블은 DB가 처리)
    await execute(db, 'DELETE FROM courses WHERE id = ?', [id]);

    return successResponse(c, null, '과정이 삭제되었습니다');

  } catch (error) {
    console.error('Delete course error:', error);
    return errorResponse(c, '과정 삭제 중 오류가 발생했습니다', 500);
  }
});

// GET /api/courses/:id/grades - Get course gradebook (matrix): NCS 본평가 + 사전평가/시험 + 과제 통합
courses.get('/:id/grades', authMiddleware, requireStaff, async (c) => {
  const rawId = c.req.param('id');
  const type = (c.req.query('type') || '').toLowerCase();
  const sessionIdQ = c.req.query('session_id') || c.req.query('sessionId');
  const idNum = parseInt(rawId, 10);
  if (isNaN(idNum)) return errorResponse(c, '잘못된 ID입니다', 400);

  try {
    const resolvedSessionId = await resolveAttendanceSessionId(c.env.DB, idNum, sessionIdQ);
    const isHrd = type === 'hrd' || resolvedSessionId != null;

    let lmsCourseId: number | null = null;
    let students: any[] = [];

    if (isHrd && resolvedSessionId != null) {
      const sessionRow = await c.env.DB.prepare(
        'SELECT id, lms_course_id FROM course_sessions WHERE id = ?'
      ).bind(resolvedSessionId).first<{ id: number; lms_course_id: number | null }>();

      lmsCourseId = sessionRow?.lms_course_id != null && Number(sessionRow.lms_course_id) > 0
        ? Number(sessionRow.lms_course_id)
        : null;

      const { results: studentsRows } = await c.env.DB.prepare(`
        SELECT u.id, u.name, u.email, u.phone
        FROM course_session_enrollments e
        JOIN users u ON e.user_id = u.id
        WHERE e.session_id = ? AND e.status IN ('approved', 'enrolled', 'completed')
        ORDER BY u.name ASC
      `).bind(resolvedSessionId).all();
      students = studentsRows || [];
    } else {
      lmsCourseId = idNum;
      const { results: studentsRows } = await c.env.DB.prepare(`
        SELECT u.id, u.name, u.email, u.phone
        FROM enrollments e
        JOIN users u ON e.user_id = u.id
        WHERE e.course_id = ? AND e.status IN ('approved', 'completed')
        ORDER BY u.name ASC
      `).bind(idNum).all();
      students = studentsRows || [];
    }

    type GradeItem = {
      id: string;
      raw_id: number;
      category: 'ncs' | 'exam' | 'assignment';
      title: string;
      total_points: number;
      target_score?: number;
      evaluation_round?: number;
      planned_date?: string | null;
      time_limit_minutes: number | null;
      is_active: boolean;
    };

    type ScoreDetail = {
      score: number | null;
      max: number;
      is_passed: number | null;
      status: string | null;
    };

    const exams: GradeItem[] = [];
    // itemId -> studentId -> detail
    const detailMap = new Map<string, Map<number, ScoreDetail>>();

    const setScoreDetail = (itemId: string, studentId: number, detail: ScoreDetail) => {
      let byStd = detailMap.get(itemId);
      if (!byStd) {
        byStd = new Map<number, ScoreDetail>();
        detailMap.set(itemId, byStd);
      }
      const prev = byStd.get(studentId);
      if (!prev) {
        byStd.set(studentId, detail);
        return;
      }
      if (detail.score != null && (prev.score == null || detail.score >= prev.score)) {
        byStd.set(studentId, detail);
      }
    };

    // A. NCS 본평가 (ncs_evaluation_plans.course_id 는 항상 lms_course_id — session_id 혼입 시 타 과정과 PK 충돌 방지)
    const ncsCourseIds = lmsCourseId != null && Number.isFinite(lmsCourseId) && lmsCourseId > 0
      ? [lmsCourseId]
      : (resolvedSessionId != null && Number.isFinite(resolvedSessionId) && resolvedSessionId > 0
        ? [resolvedSessionId]
        : []);
    if (ncsCourseIds.length > 0) {
      try {
        const ph = ncsCourseIds.map(() => '?').join(',');
        const { results: planRows } = await c.env.DB.prepare(`
          SELECT p.id, p.course_id, p.ncs_unit_id, p.target_score, p.planned_date, p.status,
                 COALESCE(p.evaluation_round, 1) AS evaluation_round,
                 u.name AS unit_name
          FROM ncs_evaluation_plans p
          LEFT JOIN ncs_units u ON u.id = p.ncs_unit_id
          WHERE p.course_id IN (${ph})
            AND (p.status = 'confirmed' OR EXISTS (SELECT 1 FROM ncs_evaluation_results r WHERE r.plan_id = p.id))
          ORDER BY COALESCE(p.planned_date, '9999-12-31') ASC, COALESCE(p.evaluation_round, 1) ASC, p.id ASC
        `).bind(...ncsCourseIds).all<any>();

        const plans = planRows || [];
        if (plans.length > 0) {
          for (const p of plans) {
            const round = Number(p.evaluation_round || 1);
            const roundSuffix = round > 1 ? ` (${round - 1}차 재평가)` : '';
            const itemId = `ncs:${p.id}`;
            exams.push({
              id: itemId,
              raw_id: Number(p.id),
              category: 'ncs',
              title: `${p.unit_name || `NCS 평가 #${p.id}`}${roundSuffix}`,
              total_points: 100,
              target_score: p.target_score != null ? Number(p.target_score) : 60,
              evaluation_round: round,
              planned_date: p.planned_date || null,
              time_limit_minutes: null,
              is_active: true,
            });
          }
          const planIds = plans.map((p: any) => p.id);
          const pPh = planIds.map(() => '?').join(',');
          const { results: ncsResRows } = await c.env.DB.prepare(`
            SELECT plan_id, student_id, score, is_passed, feedback
            FROM ncs_evaluation_results
            WHERE plan_id IN (${pPh})
          `).bind(...planIds).all<any>();

          for (const r of ncsResRows || []) {
            if (r.score == null) continue;
            const numScore = Number(r.score);
            if (!Number.isFinite(numScore)) continue;
            setScoreDetail(`ncs:${r.plan_id}`, Number(r.student_id), {
              score: numScore,
              max: 100,
              is_passed: r.is_passed != null ? Number(r.is_passed) : null,
              status: r.is_passed === 1 ? 'passed' : (r.is_passed === 0 ? 'failed' : 'graded'),
            });
          }
        }
      } catch (e) {
        console.warn('grades ncs query skipped:', (e as Error)?.message);
      }
    }

    // B. 사전평가 / CBT 시험 (exams + exam_submissions)
    if (lmsCourseId != null) {
      try {
        const { results: examsRows } = await c.env.DB.prepare(`
          SELECT e.id, e.title, e.type, e.time_limit_minutes, e.is_active,
                 (SELECT SUM(points) FROM exam_questions WHERE exam_id = e.id) AS total_points
          FROM exams e
          WHERE e.course_id = ?
          ORDER BY e.created_at ASC, e.id ASC
        `).bind(lmsCourseId).all<any>();

        const examList = examsRows || [];
        if (examList.length > 0) {
          const examMaxMap = new Map<number, number>();
          for (const ex of examList) {
            const maxPts = ex.total_points != null && Number(ex.total_points) > 0 ? Number(ex.total_points) : 100;
            examMaxMap.set(Number(ex.id), maxPts);
            exams.push({
              id: `exam:${ex.id}`,
              raw_id: Number(ex.id),
              category: 'exam',
              title: ex.title || `시험 #${ex.id}`,
              total_points: maxPts,
              time_limit_minutes: ex.time_limit_minutes ?? null,
              is_active: Boolean(ex.is_active),
            });
          }

          const examIds = examList.map((ex: any) => ex.id);
          const ePh = examIds.map(() => '?').join(',');
          const { results: subRows } = await c.env.DB.prepare(`
            SELECT exam_id, student_id, total_score, status
            FROM exam_submissions
            WHERE exam_id IN (${ePh})
              AND (total_score IS NOT NULL OR status IN ('submitted', 'graded'))
            ORDER BY id ASC
          `).bind(...examIds).all<any>();

          for (const s of subRows || []) {
            if (s.total_score == null) continue;
            const numScore = Number(s.total_score);
            if (!Number.isFinite(numScore)) continue;
            setScoreDetail(`exam:${s.exam_id}`, Number(s.student_id), {
              score: numScore,
              max: examMaxMap.get(Number(s.exam_id)) ?? 100,
              is_passed: null,
              status: s.status || 'submitted',
            });
          }
        }
      } catch (e) {
        console.warn('grades exam query skipped:', (e as Error)?.message);
      }
    }

    // C. 과제 (assignments + assignment_submissions)
    try {
      let assignmentsRows: any[] = [];
      if (isHrd && resolvedSessionId != null) {
        if (lmsCourseId != null) {
          const out = await c.env.DB.prepare(`
            SELECT id, title, max_score AS total_points
            FROM assignments
            WHERE session_id = ? OR (course_id = ? AND session_id IS NULL)
            ORDER BY due_date ASC, id ASC
          `).bind(resolvedSessionId, lmsCourseId).all<any>();
          assignmentsRows = out.results || [];
        } else {
          const out = await c.env.DB.prepare(`
            SELECT id, title, max_score AS total_points
            FROM assignments
            WHERE session_id = ?
            ORDER BY due_date ASC, id ASC
          `).bind(resolvedSessionId).all<any>();
          assignmentsRows = out.results || [];
        }
      } else if (lmsCourseId != null) {
        const out = await c.env.DB.prepare(`
          SELECT id, title, max_score AS total_points
          FROM assignments
          WHERE course_id = ?
          ORDER BY due_date ASC, id ASC
        `).bind(lmsCourseId).all<any>();
        assignmentsRows = out.results || [];
      }

      if (assignmentsRows.length > 0) {
        const assignMaxMap = new Map<number, number>();
        for (const a of assignmentsRows) {
          const maxPts = a.total_points != null && Number(a.total_points) > 0 ? Number(a.total_points) : 100;
          assignMaxMap.set(Number(a.id), maxPts);
          exams.push({
            id: `assign:${a.id}`,
            raw_id: Number(a.id),
            category: 'assignment',
            title: a.title || `과제 #${a.id}`,
            total_points: maxPts,
            time_limit_minutes: null,
            is_active: true,
          });
        }

        const assignIds = assignmentsRows.map((a: any) => a.id);
        const aPh = assignIds.map(() => '?').join(',');
        const { results: assignSubRows } = await c.env.DB.prepare(`
          SELECT assignment_id, student_id, score, status
          FROM assignment_submissions
          WHERE assignment_id IN (${aPh})
        `).bind(...assignIds).all<any>();

        for (const s of assignSubRows || []) {
          if (s.score == null) continue;
          const numScore = Number(s.score);
          if (!Number.isFinite(numScore)) continue;
          setScoreDetail(`assign:${s.assignment_id}`, Number(s.student_id), {
            score: numScore,
            max: assignMaxMap.get(Number(s.assignment_id)) ?? 100,
            is_passed: null,
            status: s.status || 'graded',
          });
        }
      }
    } catch (e) {
      console.warn('grades assignment query skipped:', (e as Error)?.message);
    }

    const studentGrades = students.map((std: any) => {
      const scores: Record<string, number | null> = {};
      const scoreDetails: Record<string, ScoreDetail> = {};
      let totalScore = 0;
      let maxTotalScore = 0;
      let normalizedPctSum = 0;
      let itemCount = 0;

      for (const item of exams) {
        const detail = detailMap.get(item.id)?.get(Number(std.id));
        if (detail && detail.score != null) {
          scores[item.id] = detail.score;
          scoreDetails[item.id] = detail;
          totalScore += detail.score;
          maxTotalScore += item.total_points;
          normalizedPctSum += item.total_points > 0 ? (detail.score / item.total_points) * 100 : 0;
          itemCount++;
        } else {
          scores[item.id] = null;
          scoreDetails[item.id] = {
            score: null,
            max: item.total_points,
            is_passed: null,
            status: null,
          };
        }
      }

      const average = itemCount > 0 ? Math.round((normalizedPctSum / itemCount) * 10) / 10 : 0;

      return {
        ...std,
        scores,
        scoreDetails,
        totalScore: Math.round(totalScore * 10) / 10,
        maxTotalScore,
        itemCount,
        average,
      };
    });

    studentGrades.sort((a: any, b: any) => {
      if ((a.itemCount > 0) !== (b.itemCount > 0)) return a.itemCount > 0 ? -1 : 1;
      if (b.average !== a.average) return b.average - a.average;
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
    });
    studentGrades.forEach((std: any, index: number) => {
      std.rank = std.itemCount > 0 ? index + 1 : null;
    });

    return successResponse(c, {
      exams,
      students: studentGrades,
      session_id: resolvedSessionId,
      lms_course_id: lmsCourseId,
    });
  } catch (e: any) {
    return errorResponse(c, e.message, 500);
  }
});

/**
 * GET /api/courses/:id/attendance-info
 * HRD 회차 마감 여부 및 최종 훈련일 조회 (출결 페이지 초기 날짜 설정용)
 */
courses.get('/:id/attendance-info', async (c) => {
  try {
    const courseId = c.req.param('id');
    const type = c.req.query('type');
    if (type !== 'hrd') {
      return successResponse(c, { session_status: '', training_end_date: null, last_training_date: null });
    }
    const idNum = parseInt(courseId, 10);
    const sessionIdQ = c.req.query('session_id');
    let resolvedSid = sessionIdQ ? parseInt(sessionIdQ, 10) : NaN;

    if (!Number.isFinite(resolvedSid) || resolvedSid < 1) {
      if (!isNaN(idNum)) {
        const byLms: any = await c.env.DB.prepare('SELECT id FROM course_sessions WHERE lms_course_id = ? ORDER BY id DESC LIMIT 1').bind(idNum).first();
        if (byLms) resolvedSid = byLms.id;
        else {
          const byId: any = await c.env.DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(idNum).first();
          if (byId) resolvedSid = byId.id;
        }
      }
    }
    const lookupSid = Number.isFinite(resolvedSid) && resolvedSid >= 1 ? resolvedSid : courseId;

    const session = await getOne<any>(c.env.DB, `
      SELECT cs.training_start_date, cs.training_end_date, cs.status as session_status
      FROM course_sessions cs
      WHERE cs.id = ?
    `, [lookupSid]);
    if (!session) {
      return successResponse(c, { session_status: '', training_end_date: null, last_training_date: null });
    }
    const trainingEndDate = normalizeTrainingDate(session.training_end_date);
    const trainingStartDate = normalizeTrainingDate(session.training_start_date);
    let lastTrainingDate = trainingEndDate;
    const trainingDates = await getSessionTrainingDates(
      c.env.DB,
      Number(lookupSid),
      trainingStartDate,
      trainingEndDate
    );
    if (trainingDates.length > 0) {
      lastTrainingDate = trainingDates[trainingDates.length - 1];
    }
    return successResponse(c, {
      session_status: session.session_status || '',
      training_end_date: trainingEndDate || null,
      last_training_date: lastTrainingDate || trainingEndDate || null
    });
  } catch (e: any) {
    console.error('attendance-info error:', e);
    return errorResponse(c, e.message, 500);
  }
});

/**
 * GET /api/courses/:id/attendance
 * 특정 날짜의 출결 현황 조회. :id가 회차 ID 또는 LMS courses.id일 때 정확한 회차 기준 조회
 */
courses.get('/:id/attendance', authMiddleware, requireStaff, async (c) => {
  try {
    const courseId = c.req.param('id');
    const date = c.req.query('date'); // YYYY-MM-DD
    const type = c.req.query('type');
    const idNum = parseInt(courseId, 10);
    const sessionIdQ = c.req.query('session_id');

    const realSessionId = await resolveAttendanceSessionId(c.env.DB, idNum, sessionIdQ);
    const isHrd = type === 'hrd' || realSessionId != null;

    if (!date) {
      return errorResponse(c, '날짜(date) 파라미터가 필요합니다', 400);
    }

    let students: any[] = [];
    let attendanceLogs: any[] = [];
    let defaultStartTime = '09:00';
    let defaultEndTime = '18:00';
    let sessionDetails: any = null;
    let allSessionLogs: any[] = [];
    let timetableTotalDays = 0;
    let timetableProgressedDays = 0;
    let allTimetableDates: string[] = [];
    const todayStr = new Date().toISOString().split('T')[0];
    const searchDateStr = (date || '').toString().substring(0, 10);
    let progressCap = searchDateStr;
    if (searchDateStr > todayStr) progressCap = todayStr;

    if (isHrd && realSessionId) {
      const targetSessionId = realSessionId;
      // 0. 회차 정보 조회 (기본 시간 설정 + 마감 여부 + 훈련 기간)
      const session = await getOne<any>(c.env.DB, `
        SELECT cs.training_time_start, cs.training_time_end, cs.training_start_date, cs.training_end_date, cs.days_of_week, cs.status as session_status, ac.total_days, ac.total_hours, ac.daily_hours
        FROM course_sessions cs
        JOIN approved_courses ac ON cs.approved_course_id = ac.id
        WHERE cs.id = ?
      `, [targetSessionId]);
      if (session) {
        if (session.training_time_start) defaultStartTime = session.training_time_start;
        if (session.training_time_end) defaultEndTime = session.training_time_end;
        sessionDetails = session;
      }

      // 1. HRD 회차의 수강생 목록 조회 (approved, enrolled + 조회일 이후에 중도탈락한 훈련생)
      students = await getAll<any>(c.env.DB, `
        SELECT u.id,
               u.name || CASE WHEN e.status = 'dropped' THEN ' (중도탈락)' ELSE '' END as name,
               u.phone, e.id as enrollment_id
        FROM course_session_enrollments e
        JOIN users u ON e.user_id = u.id
        WHERE e.session_id = ?
          AND (e.status IN ('approved', 'enrolled', 'completed') OR (e.status = 'dropped' AND e.dropped_at > ?))
      `, [targetSessionId, date]);

      // 2. 해당 날짜의 출결 기록 조회 (course_session_enrollments ID 사용)
      attendanceLogs = await getAll<any>(c.env.DB, `
        SELECT * FROM attendance_logs 
        WHERE enrollment_id IN (
          SELECT id FROM course_session_enrollments WHERE session_id = ?
        ) AND date = ? AND ${attendanceKindSql('', 'session')}
      `, [targetSessionId, date]);

      // 2-1. 전체 출석 기록 조회 (for rate calculation)
      allSessionLogs = await getAll<any>(c.env.DB, `
        SELECT enrollment_id, date, check_in_time as check_in, check_out_time as check_out, status
        FROM attendance_logs
        WHERE enrollment_id IN (
          SELECT id FROM course_session_enrollments WHERE session_id = ?
        ) AND ${attendanceKindSql('', 'session')}
      `, [targetSessionId]);

      allTimetableDates = await getSessionTrainingDates(
        c.env.DB,
        Number(targetSessionId),
        sessionDetails?.training_start_date,
        sessionDetails?.training_end_date,
        sessionDetails?.days_of_week
      );
      timetableTotalDays = allTimetableDates.length;
      timetableProgressedDays = allTimetableDates.filter(d => d <= progressCap).length;

    } else {
      // 1. 일반 과정의 수강생 목록 조회
      const studentsQuery = `
        SELECT 
          u.id, u.name, u.phone, e.id as enrollment_id
        FROM enrollments e
        JOIN users u ON e.user_id = u.id
        WHERE e.course_id = ? AND e.status = 'approved'
      `;
      students = await getAll<any>(c.env.DB, studentsQuery, [courseId]);

      // 2. 해당 날짜의 출결 기록 조회
      const attendanceQuery = `
        SELECT * FROM attendance_logs 
        WHERE enrollment_id IN (
          SELECT id FROM enrollments WHERE course_id = ?
        ) AND date = ? AND ${attendanceKindSql('', 'course')}
      `;
      attendanceLogs = await getAll<any>(c.env.DB, attendanceQuery, [courseId, date]);

      // 2-1. 전체 출거 기록 조회 (날짜 + 체크인/아웃 포함 → 지각/조퇴 집계 가능하도록)
      allSessionLogs = await getAll<any>(c.env.DB, `
        SELECT enrollment_id, date, check_in_time as check_in, check_out_time as check_out, status
        FROM attendance_logs 
        WHERE enrollment_id IN (
          SELECT id FROM enrollments WHERE course_id = ?
        ) AND ${attendanceKindSql('', 'course')}
      `, [courseId]);
    }

    // 3. 데이터 병합
    const result = students.map(student => {
      const log = attendanceLogs.find(l => l.enrollment_id === student.enrollment_id);

      const sLogs = allSessionLogs.filter(l => {
        if (l.enrollment_id !== student.enrollment_id) return false;
        const ld = (l.date || '').toString().split('T')[0];
        return !ld || ld <= progressCap;
      });
      let attendance_rate = 0;
      let advanced_attendance: any = null;

      if (type === 'hrd' && sessionDetails) {
        const { total_days, total_hours, daily_hours, training_time_start, training_time_end } = sessionDetails;
        // daily_hours가 명시된 경우 시간 기반(단기) 처리
        // daily_hours가 없을 때만 total_days/total_hours 기준으로 장기 판별
        const isLongTerm = !daily_hours && (total_days >= 10 && total_hours >= 40);

        // 실제 일일 수업 분 (training_time 우선, 없으면 daily_hours × 60 fallback)
        const actualDailyMinutes = calcActualDailyMinutes(training_time_start, training_time_end, daily_hours);

        const byDate = new Map<string, { check_in?: string; check_out?: string; status?: string }>();
        sLogs.forEach(l => {
          const d = (l.date || '').toString().split('T')[0];
          if (!d) return;

          if (byDate.has(d)) {
            const existing = byDate.get(d)!;
            // 결석이 있으면 우선
            if (l.status === 'absent' || l.status === 'absent_under_50') {
              existing.status = l.status;
            } else if (
              (existing.status === 'late' && l.status === 'early_leave') ||
              (existing.status === 'early_leave' && l.status === 'late')
            ) {
              // 지각 + 조퇴 → late_and_early
              // check_in:  지각 레코드의 check_in (더 늦은 입실 시간)
              // check_out: 조퇴 레코드의 check_out (더 이른 퇴실 시간)
              const lateCheckIn = existing.status === 'late' ? existing.check_in : l.check_in;
              const earlyCheckOut = existing.status === 'late' ? l.check_out : existing.check_out;
              existing.status = 'late_and_early';
              existing.check_in = lateCheckIn;
              existing.check_out = earlyCheckOut;
            }
            // 그 외(같은 상태 중복 등)는 첫 번째 레코드 유지
          } else {
            byDate.set(d, { check_in: l.check_in, check_out: l.check_out, status: l.status });
          }
        });

        const daysProgressed = byDate.size;
        let presentCount = 0;
        let absentCount = 0;
        let lateCount = 0;
        let earlyCount = 0;
        let outingCount = 0;
        let accumulatedMinutes = 0;

        byDate.forEach((day) => {
          const { status, check_in, check_out } = day;

          if (status === 'present') presentCount++;
          else if (status === 'absent' || status === 'absent_under_50') absentCount++;
          else if (status === 'late') lateCount++;
          else if (status === 'early_leave') earlyCount++;
          else if (status === 'public_leave') outingCount++;
          else if (status === 'late_and_early') {
            lateCount++;
            earlyCount++;
          }

          if (!isLongTerm) {
            // 출석 상태 + 실제 check_in/check_out 시간으로 인정 분 계산
            // late/early_leave/late_and_early는 실제 시간이 공제됨
            accumulatedMinutes += calcAttendedMinutes(
              status, check_in, check_out,
              training_time_start || '00:00',
              training_time_end || '23:59',
              actualDailyMinutes
            );
          }
        });

        if (isLongTerm) {
          // 지각/조퇴/외출 합산 3회당 결석 1일
          const penaltyDays = Math.floor((lateCount + earlyCount + outingCount) / 3);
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
            outing: outingCount,
            totalAbsentConverted,
            currentRate: currentAttendanceRate,
            finalRate: finalAttendanceRate
          };
        } else {
          // 단기(시간 기반) 과정
          // ▪ expectedTotalMinutes   : timetable 전체 훈련일 수 × actualDailyMinutes
          // ▪ expectedCurrentMinutes : timetable 오늘까지 훈련일 수 × actualDailyMinutes
          const expectedTotalMinutes = timetableTotalDays > 0
            ? Math.round(timetableTotalDays * actualDailyMinutes)
            : (total_hours > 0 ? Math.round(total_hours * 60) : 0);
          const expectedCurrentMinutes = timetableProgressedDays > 0
            ? Math.round(timetableProgressedDays * actualDailyMinutes)
            : (daysProgressed > 0 ? Math.round(daysProgressed * actualDailyMinutes) : 0);

          // 분자: 결석일 제외 실제 누적분 (클램핑 없음)
          const rawAccumulated = Math.round(accumulatedMinutes);

          // currentRate: 현재 진행일 기준 출석률
          const currentAttendanceRate = expectedCurrentMinutes > 0
            ? Math.min(100, (rawAccumulated / expectedCurrentMinutes) * 100).toFixed(1)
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
            outing: outingCount,
          };
        }
      } else {
        // 일반 과정 — HRD와 동일한 byDate 기반 지각/조퇴/결석 카운트
        const byDateG = new Map<string, { check_in?: string; check_out?: string; status?: string }>();
        sLogs.forEach((l: any) => {
          const d = (l.date || '').toString().split('T')[0];
          if (!d) return;
          if (byDateG.has(d)) {
            const existing = byDateG.get(d)!;
            if (l.status === 'absent' || l.status === 'absent_under_50') {
              existing.status = l.status;
            } else if (
              (existing.status === 'late' && l.status === 'early_leave') ||
              (existing.status === 'early_leave' && l.status === 'late')
            ) {
              existing.status = 'late_and_early';
            }
          } else {
            byDateG.set(d, { check_in: l.check_in, check_out: l.check_out, status: l.status });
          }
        });

        let gPresent = 0, gAbsent = 0, gLate = 0, gEarly = 0, gOuting = 0, gLateEarly = 0;
        byDateG.forEach(({ status }) => {
          if (status === 'present') gPresent++;
          else if (status === 'absent' || status === 'absent_under_50') gAbsent++;
          else if (status === 'late') gLate++;
          else if (status === 'early_leave') gEarly++;
          else if (status === 'public_leave') gOuting++;
          else if (status === 'late_and_early') gLateEarly++;
          else if (!status) gPresent++; // 상태 없으면 출석으로
        });

        const totalDays = byDateG.size;
        const absentTotal = gAbsent;
        attendance_rate = totalDays > 0 ? Math.round(((totalDays - absentTotal) / totalDays) * 100) : 0;
        if (byDateG.size > 0) {
          advanced_attendance = {
            type: 'days',
            isLongTerm: null,
            daysProgressed: totalDays,
            present: gPresent,
            absent: gAbsent,
            late: gLate,
            early: gEarly,
            outing: gOuting,
            lateAndEarly: gLateEarly,
          };
        }
      }

      return {
        id: student.id,
        enrollment_id: student.enrollment_id,
        name: student.name,
        phone: student.phone,
        check_in: log ? log.check_in_time : null,
        check_out: log ? log.check_out_time : null,
        status: log ? log.status : null, // 기록 없으면 null (프론트에서 처리)
        note: log ? log.note : null,
        has_log: !!log,
        attendance_rate,
        advanced_attendance
      };
    });

    const payload: Record<string, unknown> = {
      date,
      students: result,
      default_start_time: defaultStartTime,
      default_end_time: defaultEndTime
    };
    if (type === 'hrd' && sessionDetails) {
      if (sessionDetails.session_status) payload.session_status = sessionDetails.session_status;
      const dateStr = (date || '').toString().substring(0, 10);
      let isTrainingDay = false;
      // allTimetableDates는 위 isHrd 블록에서 이미 조회됨 → 재사용 (중복 DB 조회 없음)
      if (allTimetableDates.length > 0) {
        isTrainingDay = new Set(allTimetableDates).has(dateStr);
      } else {
        // timetable이 없으면 훈련 기간 범위로 판별 (fallback)
        const start = (sessionDetails.training_start_date || '').toString().substring(0, 10);
        const end = (sessionDetails.training_end_date || '').toString().substring(0, 10);
        if (start && end && dateStr >= start && dateStr <= end) isTrainingDay = true;
      }
      payload.is_training_day = isTrainingDay;
    }

    // ── 전체 과정 기간 누적 통계 (enrollment_id + 날짜 기준 중복 제거) ──
    const totalStats: Record<string, number> = {
      present: 0, late: 0, early_leave: 0, absent: 0,
      public_leave: 0, absent_under_50: 0, late_and_early: 0
    };
    // "enrollmentId_date" → 최종 상태 맵
    // date가 없는 레거시 데이터는 enrollmentId_idx 키로 fallback
    const byEnrollmentDate = new Map<string, string>();
    const enrollmentCounters = new Map<string, number>(); // fallback용 카운터
    allSessionLogs.forEach((log: any) => {
      const d = (log.date || '').toString().split('T')[0];
      const newStatus = log.status || 'present';
      let key: string;
      if (d) {
        key = `${log.enrollment_id}_${d}`;
      } else {
        // date 없는 레거시 데이터: idx 기반 고유키
        const cnt = (enrollmentCounters.get(String(log.enrollment_id)) || 0) + 1;
        enrollmentCounters.set(String(log.enrollment_id), cnt);
        key = `${log.enrollment_id}_idx_${cnt}`;
      }
      const existing = byEnrollmentDate.get(key);
      if (!existing) {
        byEnrollmentDate.set(key, newStatus);
      } else {
        if ((existing === 'late' && newStatus === 'early_leave') ||
          (existing === 'early_leave' && newStatus === 'late')) {
          byEnrollmentDate.set(key, 'late_and_early');
        } else if (newStatus === 'absent' || newStatus === 'absent_under_50') {
          byEnrollmentDate.set(key, newStatus);
        }
      }
    });
    byEnrollmentDate.forEach((status) => {
      if (totalStats[status] !== undefined) totalStats[status]++;
    });
    payload.total_stats = totalStats;

    return successResponse(c, payload);

  } catch (error) {
    console.error('Get attendance error:', error);
    return errorResponse(c, '출결 조회 중 오류가 발생했습니다', 500);
  }
});

/**
 * POST /api/courses/:id/attendance
 * 출결 기록 저장. :id(회차/과정)에 속한 수강 번호만 저장하며 수강 종류를 함께 기록
 */
courses.post('/:id/attendance', authMiddleware, requireStaff, async (c) => {
  try {
    const idNum = parseInt(c.req.param('id'), 10);
    const body = await c.req.json();
    const { date, records } = body;

    if (!date || !records || !Array.isArray(records)) {
      return errorResponse(c, '유효하지 않은 데이터입니다', 400);
    }
    if (isNaN(idNum)) return errorResponse(c, '잘못된 ID입니다', 400);

    const sessionId = await resolveAttendanceSessionId(
      c.env.DB, idNum, c.req.query('session_id') || (body.session_id != null ? String(body.session_id) : undefined),
    );
    const kind = sessionId != null ? 'session' : 'course';
    const scopeId = sessionId ?? idNum;

    const invalid: number[] = [];
    for (const record of records) {
      const enrollmentId = Number(record.enrollment_id);
      if (!Number.isFinite(enrollmentId) || !(await enrollmentBelongs(c.env.DB, kind, enrollmentId, scopeId))) {
        invalid.push(record.enrollment_id);
      }
    }
    if (invalid.length > 0) {
      return errorResponse(c, `이 과정에 속하지 않은 수강 번호가 포함되어 저장하지 않았습니다: ${invalid.join(', ')}`, 400);
    }

    for (const record of records) {
      await upsertAttendanceLog(c.env.DB, kind, Number(record.enrollment_id), date, {
        check_in: record.check_in || null,
        check_out: record.check_out || null,
        status: record.status,
        note: record.note || null,
      });
    }

    return successResponse(c, null, '출결 기록이 저장되었습니다');

  } catch (error) {
    console.error('Save attendance error:', error);
    return errorResponse(c, '출결 저장 중 오류가 발생했습니다', 500);
  }
});

export default courses;
