import { Hono } from 'hono';
import type { Bindings, JWTPayload } from '../types';
import { authMiddleware } from '../middleware/auth';
import { attendanceKindSql } from '../utils/attendance_enrollment';
import { getEffectiveExamActive, getExamScheduleStatus, getNowKstIso } from '../utils/examSchedule';
import { syncEvaluationPlansForCourse, resolveUnitToCurriculumSubjectMap } from './ncs';

const app = new Hono<{ Bindings: Bindings; Variables: { user: JWTPayload } }>();
app.use('*', authMiddleware);

type EnrollmentRow = {
    enrollment_id: number;
    session_id: number;
    course_name: string | null;
    session_number: number | null;
    training_start_date: string | null;
    training_end_date: string | null;
    location: string | null;
    instructor_name: string | null;
    lms_course_id: number | null;
    approved_course_id: number | null;
    access_code: string | null;
};

async function requireEnrollment(c: { env: Bindings; get: (k: 'user') => JWTPayload }, sessionId: number): Promise<EnrollmentRow | null> {
    const user = c.get('user');
    if (!user?.userId || isNaN(sessionId)) return null;
    return (await c.env.DB.prepare(
        `SELECT cse.id as enrollment_id, cse.session_id, ac.name as course_name, cs.session_number,
                cs.training_start_date, cs.training_end_date, cs.location, cs.instructor_name,
                cs.lms_course_id, cs.approved_course_id, cs.access_code
         FROM course_session_enrollments cse
         JOIN course_sessions cs ON cs.id = cse.session_id
         LEFT JOIN approved_courses ac ON ac.id = cs.approved_course_id
         WHERE cse.session_id = ? AND cse.user_id = ? AND cse.status IN ('enrolled', 'approved', 'completed')`
    ).bind(sessionId, user.userId).first()) as EnrollmentRow | null;
}

function todayYmd(): string {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

function attendanceLabel(status: string | null | undefined): string {
    const map: Record<string, string> = {
        present: '출석',
        attended: '출석',
        late: '지각',
        early: '조퇴',
        early_leave: '조퇴',
        absent: '결석',
        absent_under_50: '50%미만결석',
        public: '공결',
        excused: '공결',
        pending: '미처리',
    };
    if (!status) return '미처리';
    return map[status] || status;
}

/** 회차 지정 없는 게시글은 LMS 과정 id로만 매칭 (approved_courses.id와 번호가 겹쳐 다른 과정 글이 섞이는 것 방지) */
function sessionlessPostClause(enrolled: EnrollmentRow): { courseClause: string; ids: number[] } {
    if (!enrolled.lms_course_id) return { courseClause: '', ids: [] };
    return { courseClause: 'OR (p.session_id IS NULL AND p.course_id = ?)', ids: [enrolled.lms_course_id] };
}

function isAttendedStatus(status: string | null | undefined): boolean {
    return ['present', 'attended', 'late', 'early', 'early_leave', 'public', 'excused'].includes(String(status || ''));
}

async function loadTimetable(DB: D1Database, sessionId: number) {
    const { results } = await DB.prepare(
        `SELECT st.id, st.training_date, st.period_number, st.location, st.is_excluded,
                nac.name as subject_name, u.name as instructor_name,
                spc.start_time, spc.end_time
         FROM session_timetable st
         LEFT JOIN ncs_approved_curriculum nac ON nac.id = st.subject_id
         LEFT JOIN users u ON u.id = st.instructor_id
         LEFT JOIN session_period_configs spc
           ON spc.session_id = st.session_id AND spc.period_number = st.period_number
         WHERE st.session_id = ? AND IFNULL(st.is_excluded, 0) = 0
         ORDER BY st.training_date ASC, st.period_number ASC`
    ).bind(sessionId).all();
    return results || [];
}

app.get('/:sessionId/notices', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const { courseClause, ids } = sessionlessPostClause(enrolled);
    const { results } = await c.env.DB.prepare(
        `SELECT p.id, p.title, p.content, p.created_at, p.pinned, p.category, u.name as author_name,
                p.session_id
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id
         WHERE IFNULL(p.status, 'published') = 'published'
           AND p.category IN ('notice', '공지', '공지사항')
           AND (p.session_id = ? ${courseClause})
         ORDER BY IFNULL(p.pinned, 0) DESC, p.created_at DESC
         LIMIT 50`
    ).bind(sessionId, ...ids).all();
    const list = (results || []).map((row: Record<string, unknown>) => {
        const raw = String(row.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return { ...row, excerpt: raw.slice(0, 140) };
    });
    return c.json({ success: true, data: list });
});

app.post('/:sessionId/notices', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const user = c.get('user');
    if (!user?.userId || isNaN(sessionId)) return c.json({ success: false, error: '잘못된 요청입니다' }, 400);
    if (user.role !== 'admin' && user.role !== 'teacher' && user.role !== 'instructor') {
        return c.json({ success: false, error: '공지는 관리자·강사만 등록할 수 있습니다' }, 403);
    }
    const enrolled = await requireEnrollment(c, sessionId);
    let courseId = enrolled?.lms_course_id || null;
    if (!enrolled) {
        const session = await c.env.DB.prepare(
            `SELECT id, lms_course_id FROM course_sessions WHERE id = ?`
        ).bind(sessionId).first<{ id: number; lms_course_id: number | null }>();
        if (!session) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);
        courseId = session.lms_course_id;
    }
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const title = String(body.title || '').trim();
    const content = String(body.content || '').trim();
    if (!title || !content) return c.json({ success: false, error: '제목과 내용을 입력하세요' }, 400);
    await c.env.DB.prepare(
        `INSERT INTO posts (author_id, title, content, category, pinned, status, course_id, session_id, created_at, updated_at)
         VALUES (?, ?, ?, 'notice', 0, 'published', ?, ?, datetime('now'), datetime('now'))`
    ).bind(user.userId, title, content, courseId, sessionId).run();
    return c.json({ success: true });
});

app.get('/:sessionId/qna', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const { courseClause, ids } = sessionlessPostClause(enrolled);
    const { results } = await c.env.DB.prepare(
        `SELECT p.id, p.title, p.content, p.created_at, p.sub_category, u.name as author_name,
                p.session_id, p.author_id,
                (SELECT COUNT(*) FROM comments WHERE post_id = p.id) as comment_count
         FROM posts p
         LEFT JOIN users u ON u.id = p.author_id
         WHERE IFNULL(p.status, 'published') = 'published'
           AND p.category = 'qna'
           AND (p.session_id = ? ${courseClause})
         ORDER BY p.created_at DESC
         LIMIT 50`
    ).bind(sessionId, ...ids).all();
    const list = (results || []).map((row: Record<string, unknown>) => {
        const raw = String(row.content || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        return { ...row, excerpt: raw.slice(0, 140) };
    });
    return c.json({ success: true, data: list });
});

app.post('/:sessionId/qna', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const user = c.get('user');
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const title = String(body.title || '').trim();
    const content = String(body.content || '').trim();
    if (!title || !content) return c.json({ success: false, error: '제목과 내용을 입력하세요' }, 400);
    await c.env.DB.prepare(
        `INSERT INTO posts (author_id, title, content, category, sub_category, status, course_id, session_id, created_at, updated_at)
         VALUES (?, ?, ?, 'qna', 'public', 'published', ?, ?, datetime('now'), datetime('now'))`
    ).bind(user.userId, title, content, enrolled.lms_course_id ?? null, sessionId).run();
    return c.json({ success: true });
});

app.get('/:sessionId/ncs', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const userId = c.get('user').userId;
    const courseId = enrolled.lms_course_id;
    if (!courseId) return c.json({ success: true, data: { question_count: 0, has_submitted: false } });
    let questionCount = 0;
    let hasSubmitted = false;
    try {
        const countRow = await c.env.DB.prepare(
            'SELECT COUNT(*) as cnt FROM ncs_course_questions WHERE course_id = ?'
        ).bind(courseId).first<{ cnt: number }>();
        questionCount = Number(countRow?.cnt ?? 0);
        if (questionCount > 0) {
            const sub = await c.env.DB.prepare(
                'SELECT 1 FROM ncs_cbt_submissions WHERE session_id = ? AND user_id = ? LIMIT 1'
            ).bind(sessionId, userId).first();
            hasSubmitted = !!sub;
        }
    } catch {
        questionCount = 0;
        hasSubmitted = false;
    }
    return c.json({ success: true, data: { question_count: questionCount, has_submitted: hasSubmitted } });
});

app.get('/:sessionId/ncs-plans', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const userId = c.get('user').userId;
    if (!enrolled.lms_course_id) return c.json({ success: true, data: [] });
    try {
        // 평가계획(ncs_plan_documents) 저장 후 평가실행 탭을 열지 않았더라도 학생에게 즉시 노출되도록 동기화
        await syncEvaluationPlansForCourse(c.env.DB, enrolled.lms_course_id, sessionId);
    } catch {
        /* 동기화 실패 시에도 기존 ncs_evaluation_plans 조회 계속 */
    }
    try {
        const { results } = await c.env.DB.prepare(
            `SELECT p.id, p.ncs_unit_id, p.method, p.planned_date, p.target_score, p.course_id, p.evaluation_round, p.status,
                    u.name as unit_name, u.code as unit_code,
                    (SELECT 1 FROM ncs_evidence ev WHERE ev.plan_id = p.id AND ev.student_id = ? LIMIT 1) as has_evidence
             FROM ncs_evaluation_plans p
             JOIN ncs_units u ON u.id = p.ncs_unit_id
             WHERE p.course_id = ?
             ORDER BY COALESCE(p.evaluation_round, 1) ASC, p.planned_date DESC, p.id ASC`
        ).bind(userId, enrolled.lms_course_id).all();
        const rows = (results || []) as any[];
        const subjMap = await resolveUnitToCurriculumSubjectMap(c.env.DB, enrolled.lms_course_id, sessionId);
        for (const r of rows) {
            const subj = subjMap.get(Number(r.ncs_unit_id));
            if (subj) {
                r.subject_name = subj.subject_name;
                r.curriculum_id = subj.curriculum_id;
            }
        }
        return c.json({ success: true, data: rows });
    } catch {
        return c.json({ success: true, data: [] });
    }
});

/** 이름 느슨 비교 (교과목명 ↔ 능력단위명) */
function ncsNamesRoughlyMatch(a: unknown, b: unknown): boolean {
    const norm = (s: unknown) => String(s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
    const x = norm(a);
    const y = norm(b);
    if (!x || !y) return false;
    return x === y || x.includes(y) || y.includes(x);
}

function parsePayload(raw: unknown): Record<string, any> {
    try {
        return raw ? JSON.parse(String(raw)) : {};
    } catch {
        return {};
    }
}

/**
 * 학생용 본평가 시험지: 계획(능력단위)에 해당하는 교과목의 평가문항·평가내용·일정과
 * 본인 제출물·채점 결과를 함께 돌려준다. (교사가 평가계획 7단계에서 저장한 문서 기준)
 */
app.get('/:sessionId/ncs-plans/:planId/exam', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const planId = parseInt(c.req.param('planId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    if (!enrolled.lms_course_id || !Number.isFinite(planId)) {
        return c.json({ success: false, error: '평가 계획을 찾을 수 없습니다' }, 404);
    }
    const userId = c.get('user').userId;
    const db = c.env.DB;

    const plan: any = await db.prepare(
        `SELECT p.*, u.name as unit_name, u.code as unit_code
         FROM ncs_evaluation_plans p
         JOIN ncs_units u ON u.id = p.ncs_unit_id
         WHERE p.id = ? AND p.course_id = ?`
    ).bind(planId, enrolled.lms_course_id).first();
    if (!plan) return c.json({ success: false, error: '평가 계획을 찾을 수 없습니다' }, 404);

    const round = Number(plan.evaluation_round) || 1;
    const unitCode = String(plan.unit_code || '');
    const subjMap = await resolveUnitToCurriculumSubjectMap(db, enrolled.lms_course_id, sessionId);
    const mappedSubj = subjMap.get(Number(plan.ncs_unit_id));
    const curriculumId = mappedSubj?.curriculum_id ?? (unitCode.startsWith('CURR-') ? parseInt(unitCode.slice(5), 10) : NaN);
    const unitName = String(plan.unit_name || '');
    const subjectName = mappedSubj?.subject_name || unitName;
    const matches = (cid: unknown, subj: unknown) =>
        (Number.isFinite(curriculumId) && cid != null && String(cid).trim() === String(curriculumId)) ||
        ncsNamesRoughlyMatch(subj, subjectName) ||
        ncsNamesRoughlyMatch(subj, unitName);

    // 계획 문서는 LMS 과정 ID 또는 회차 ID로 저장될 수 있음
    let docs: any[] = [];
    try {
        const { results } = await db.prepare(
            `SELECT doc_type, payload_json
             FROM ncs_plan_documents
             WHERE course_id IN (?, ?) AND evaluation_round = ? AND doc_type IN ('questions', 'tools', 'schedule')
             ORDER BY updated_at DESC, id DESC`
        ).bind(enrolled.lms_course_id, sessionId, round).all();
        docs = results || [];
    } catch {
        docs = [];
    }

    // 평가문항: 이 교과목 전용 문서(상단 curriculum_id/subject_name 일치)를 우선, 없으면 행 기준 매칭
    let questions: any[] = [];
    let questionAttachments: any[] = [];
    let questionNotes = '';
    let questionTarget = 0;
    const questionDocs = docs
        .filter((x) => x.doc_type === 'questions')
        .map((x) => ({ p: parsePayload(x.payload_json) }));
    const orderedQuestionDocs = [
        ...questionDocs.filter((x) => matches(x.p.curriculum_id, x.p.subject_name)),
        ...questionDocs.filter((x) => !matches(x.p.curriculum_id, x.p.subject_name)),
    ];
    for (const { p } of orderedQuestionDocs) {
        const rows = (Array.isArray(p.rows) ? p.rows : []).filter((r: any) =>
            matches(r?.curriculum_id || p.curriculum_id, r?.subject || p.subject_name)
        );
        if (!rows.length) continue;
        questions = rows
            .map((r: any) => ({
                no: Number(r?.no || 0),
                type: String(r?.type || ''),
                text: String(r?.text || ''),
                score: Number(r?.score || 0),
            }))
            .sort((a: any, b: any) => a.no - b.no);
        questionAttachments = Array.isArray(p.attachments) ? p.attachments : [];
        questionNotes = String(p.notes || '');
        questionTarget = Number(p.total_target || 0);
        break;
    }

    // 평가내용(평가도구): 이 교과목 문서
    let criteriaGroups: any[] = [];
    let toolsMeta: Record<string, string> = {};
    for (const d of docs.filter((x) => x.doc_type === 'tools')) {
        const p = parsePayload(d.payload_json);
        if (!matches(p.curriculum_id, p.subject_name)) continue;
        const groups = Array.isArray(p.criteria_groups) ? p.criteria_groups : [];
        const hasBody = groups.some((g: any) => (Array.isArray(g?.lines) ? g.lines : []).some((l: any) => String(l?.text || '').trim()));
        if (!hasBody) continue;
        criteriaGroups = groups.map((g: any) => ({
            element_title: String(g?.element_title || g?.element_name || g?.name || '').trim(),
            lines: (Array.isArray(g?.lines) ? g.lines : [])
                .map((l: any) => ({ label: String(l?.label || '').trim(), text: String(l?.text || '').trim() }))
                .filter((l: any) => l.text)
                .map((l: any, idx: number) => ({ label: `${idx + 1}.`, text: l.text })),
        }));
        toolsMeta = {
            eval_datetime: String(p.tools_eval_datetime || ''),
            duration: String(p.tools_eval_duration || ''),
            achievement_note: String(p.tools_achievement_note || ''),
            unit_level: String(p.tools_unit_name_level || ''),
        };
        break;
    }

    // 일정
    let schedule: Record<string, string> | null = null;
    for (const d of docs.filter((x) => x.doc_type === 'schedule')) {
        const p = parsePayload(d.payload_json);
        const hit = (Array.isArray(p.rows) ? p.rows : []).find((r: any) => matches(r?.curriculum_id, r?.subject) && String(r?.date || '').trim());
        if (!hit) continue;
        schedule = {
            date: String(hit.date || ''),
            time: String(hit.time || ''),
            time_end: String(hit.time_end || ''),
            place: String(hit.place || ''),
            instructor_name: String(hit.instructor_name || ''),
        };
        break;
    }

    // 시험일 이전 응시 제한 (학생 역할일 때 시험 예정일 전이면 차단)
    const userRole = String(c.get('user')?.role || '');
    const examDateYmd = String((schedule && schedule.date) || plan.planned_date || '').trim().slice(0, 10);
    const kstTodayYmd = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
    if (userRole === 'student' && /^\d{4}-\d{2}-\d{2}$/.test(examDateYmd) && kstTodayYmd < examDateYmd) {
        return c.json({
            success: false,
            error: `시험일(${examDateYmd}) 이전에는 시험에 응시할 수 없습니다.`,
            before_exam_date: true,
            planned_date: examDateYmd,
        }, 403);
    }

    let evidence: any[] = [];
    try {
        const { results } = await db.prepare(
            'SELECT id, file_name, file_url, file_type, comment, uploaded_at FROM ncs_evidence WHERE plan_id = ? AND student_id = ? ORDER BY uploaded_at DESC'
        ).bind(planId, userId).all();
        evidence = results || [];
    } catch {
        evidence = [];
    }
    let result: any = null;
    try {
        result = await db.prepare(
            'SELECT score, is_passed, feedback, graded_at FROM ncs_evaluation_results WHERE plan_id = ? AND student_id = ?'
        ).bind(planId, userId).first();
    } catch {
        result = null;
    }

    return c.json({
        success: true,
        data: {
            plan: {
                id: plan.id,
                subject_name: subjectName,
                unit_name: unitName,
                unit_code: unitCode.startsWith('CURR-') ? '' : unitCode,
                method: plan.method || '',
                planned_date: plan.planned_date || '',
                target_score: plan.target_score,
                status: plan.status || '',
                evaluation_round: round,
            },
            schedule,
            questions: {
                rows: questions,
                attachments: questionAttachments,
                notes: questionNotes,
                total_score: questions.reduce((s: number, q: any) => s + (Number(q.score) || 0), 0),
                target: questionTarget,
            },
            tools: { criteria_groups: criteriaGroups, ...toolsMeta },
            evidence,
            result: result && result.score != null ? result : null,
        },
    });
});

app.get('/:sessionId/materials', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const materials: Record<string, unknown>[] = [];
    if (enrolled.lms_course_id) {
        try {
            const { results } = await c.env.DB.prepare(
                `SELECT id, title, type, file_url, description, week, created_at
                 FROM course_materials WHERE course_id = ? ORDER BY week ASC, order_index ASC, id DESC`
            ).bind(enrolled.lms_course_id).all();
            for (const row of results || []) {
                materials.push({ source: 'material', ...row });
            }
        } catch {
            /* 테이블이 없거나 비어 있으면 과제 첨부만 사용 */
        }
    }
    const { results: assignmentFiles } = await c.env.DB.prepare(
        `SELECT id, title, attachment_url as file_url, due_date as created_at
         FROM assignments
         WHERE session_id = ? AND attachment_url IS NOT NULL AND TRIM(attachment_url) <> ''
         ORDER BY due_date DESC`
    ).bind(sessionId).all();
    for (const row of assignmentFiles || []) {
        materials.push({ source: 'assignment', type: 'file', ...row });
    }
    return c.json({ success: true, data: materials });
});

app.get('/:sessionId/surveys', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const userId = c.get('user').userId;
    const { results } = await c.env.DB.prepare(
        `SELECT s.id, s.course_id, s.session_id, s.type, s.title, s.description, s.start_date, s.end_date, s.status, s.subject_name,
                CASE WHEN sr.id IS NOT NULL THEN 'completed' ELSE 'pending' END as response_status
         FROM surveys s
         LEFT JOIN survey_responses sr ON sr.survey_id = s.id AND sr.student_id = ?
         WHERE s.status = 'active'
           AND (s.start_date IS NULL OR s.start_date <= date('now'))
           AND (s.end_date IS NULL OR s.end_date >= date('now'))
           AND (
                s.session_id = ?
                OR (s.course_id = ? AND s.session_id IS NULL)
           )
         ORDER BY s.created_at DESC`
    ).bind(userId, sessionId, enrolled.lms_course_id || 0).all();
    return c.json({ success: true, data: results || [] });
});

app.get('/:sessionId/timetable', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const rows = await loadTimetable(c.env.DB, sessionId);
    return c.json({ success: true, data: rows });
});

app.get('/:sessionId/exams', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const userId = c.get('user').userId;
    const courseId = enrolled.lms_course_id;
    if (!courseId) return c.json({ success: true, data: [] });
    const { results } = await c.env.DB.prepare(
        `SELECT e.id, e.title, e.description, e.type, e.start_time, e.end_time,
                e.time_limit_minutes, e.is_active, e.course_id,
                (SELECT 1 FROM exam_submissions WHERE exam_id = e.id AND student_id = ? LIMIT 1) as has_submitted
         FROM exams e
         WHERE e.course_id = ? AND (IFNULL(e.is_active, 0) = 1 OR e.start_time IS NOT NULL OR e.end_time IS NOT NULL)
         ORDER BY e.created_at DESC`
    ).bind(userId, courseId).all();
    const nowKst = getNowKstIso();
    const enriched = (results || []).map((row: any) => ({
        ...row,
        is_active: getEffectiveExamActive(row.is_active, row.start_time, row.end_time, nowKst),
        schedule_status: getExamScheduleStatus(row.start_time, row.end_time, nowKst)
    }));
    return c.json({ success: true, data: enriched });
});

app.get('/:sessionId/assignments', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const userId = c.get('user').userId;
    let { results } = await c.env.DB.prepare(
        `SELECT a.id, a.title, a.description, a.due_date, a.max_score, a.attachment_url, a.session_id, a.course_id,
                u.name as teacher_name,
                s.id as submission_id, s.submitted_at, s.score, s.status as submission_status, s.feedback,
                s.attachment_url as submission_file
         FROM assignments a
         LEFT JOIN users u ON a.teacher_id = u.id
         LEFT JOIN assignment_submissions s ON s.assignment_id = a.id AND s.student_id = ?
         WHERE a.session_id = ?
         ORDER BY a.due_date DESC`
    ).bind(userId, sessionId).all();
    if ((!results || results.length === 0) && enrolled.lms_course_id) {
        results = (await c.env.DB.prepare(
            `SELECT a.id, a.title, a.description, a.due_date, a.max_score, a.attachment_url, a.session_id, a.course_id,
                    u.name as teacher_name,
                    s.id as submission_id, s.submitted_at, s.score, s.status as submission_status, s.feedback,
                    s.attachment_url as submission_file
             FROM assignments a
             LEFT JOIN users u ON a.teacher_id = u.id
             LEFT JOIN assignment_submissions s ON s.assignment_id = a.id AND s.student_id = ?
             WHERE a.course_id = ? AND a.session_id IS NULL
             ORDER BY a.due_date DESC`
        ).bind(userId, enrolled.lms_course_id).all()).results;
    }
    return c.json({ success: true, data: results || [] });
});

app.get('/:sessionId/attendance', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const { results } = await c.env.DB.prepare(
        `SELECT date, status, check_in_time, check_out_time, note
         FROM attendance_logs
         WHERE enrollment_id = ? AND ${attendanceKindSql('', 'session')}
         ORDER BY date DESC`
    ).bind(enrolled.enrollment_id).all();
    const logs = (results || []).map((row: Record<string, unknown>) => ({
        ...row,
        label: attendanceLabel(row.status as string),
        attended: isAttendedStatus(row.status as string),
    }));
    const attended = logs.filter((l: { attended: boolean }) => l.attended).length;
    return c.json({
        success: true,
        data: {
            logs,
            summary: {
                recorded: logs.length,
                attended,
                rate: logs.length ? Math.round((attended / logs.length) * 100) : 0,
            },
        },
    });
});

app.get('/:sessionId/grades', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const userId = c.get('user').userId;
    const exams = enrolled.lms_course_id
        ? (await c.env.DB.prepare(
            `SELECT e.title, es.total_score as score, es.submitted_at, es.status,
                    (SELECT SUM(points) FROM exam_questions WHERE exam_id = e.id) as total_points
             FROM exam_submissions es
             JOIN exams e ON e.id = es.exam_id
             WHERE es.student_id = ? AND e.course_id = ?
             ORDER BY es.submitted_at DESC`
        ).bind(userId, enrolled.lms_course_id).all()).results
        : [];
    const assignments = (await c.env.DB.prepare(
        `SELECT a.title, s.score, s.status, a.max_score, s.feedback, s.submitted_at
         FROM assignment_submissions s
         JOIN assignments a ON a.id = s.assignment_id
         WHERE s.student_id = ? AND (a.session_id = ? OR (a.course_id = ? AND a.session_id IS NULL))
         ORDER BY s.submitted_at DESC`
    ).bind(userId, sessionId, enrolled.lms_course_id || 0).all()).results;
    let ncsEvaluations: any[] = [];
    if (enrolled.lms_course_id) {
        try {
            ncsEvaluations = (await c.env.DB.prepare(
                `SELECT p.id as plan_id,
                        COALESCE(u.name, 'NCS 평가') as unit_name,
                        COALESCE(p.evaluation_round, 1) as evaluation_round,
                        COALESCE(p.target_score, 60) as target_score,
                        p.planned_date,
                        r.score, r.is_passed, r.feedback, r.graded_at
                 FROM ncs_evaluation_results r
                 JOIN ncs_evaluation_plans p ON p.id = r.plan_id
                 LEFT JOIN ncs_units u ON u.id = p.ncs_unit_id
                 WHERE r.student_id = ?
                   AND p.course_id = ?
                   AND r.score IS NOT NULL
                 ORDER BY COALESCE(p.planned_date, r.graded_at) DESC, p.id DESC`
            ).bind(userId, enrolled.lms_course_id).all()).results || [];
        } catch (_) {
            ncsEvaluations = [];
        }
    }
    return c.json({
        success: true,
        data: { ncs_evaluations: ncsEvaluations, exams: exams || [], assignments: assignments || [] }
    });
});

app.get('/:sessionId', async (c) => {
    const sessionId = parseInt(c.req.param('sessionId'), 10);
    const enrolled = await requireEnrollment(c, sessionId);
    if (!enrolled) return c.json({ success: false, error: '이 강의실에 등록되어 있지 않습니다' }, 403);
    const today = todayYmd();
    const timetable = await loadTimetable(c.env.DB, sessionId);
    const upcoming = timetable.filter((row: { training_date?: string }) => String(row.training_date || '') >= today).slice(0, 6);
    const { results: logs } = await c.env.DB.prepare(
        `SELECT status FROM attendance_logs WHERE enrollment_id = ? AND ${attendanceKindSql('', 'session')}`
    ).bind(enrolled.enrollment_id).all();
    const logRows = logs || [];
    const attended = logRows.filter((l: { status?: string }) => isAttendedStatus(l.status)).length;
    const classDates: string[] = [];
    const seenDates: Record<string, boolean> = {};
    timetable.forEach((row: { training_date?: string }) => {
        const d = String(row.training_date || '').slice(0, 10);
        if (!d || seenDates[d]) return;
        seenDates[d] = true;
        classDates.push(d);
    });
    const { results: attDateRows } = await c.env.DB.prepare(
        `SELECT date, status FROM attendance_logs WHERE enrollment_id = ? AND ${attendanceKindSql('', 'session')}`
    ).bind(enrolled.enrollment_id).all();
    const attendedDates: Record<string, boolean> = {};
    (attDateRows || []).forEach((row: { date?: string; status?: string }) => {
        if (isAttendedStatus(row.status)) attendedDates[String(row.date || '').slice(0, 10)] = true;
    });
    const pastDays = classDates.filter((d) => d <= today).length;
    const completedDays = classDates.filter((d) => attendedDates[d]).length;
    const curriculumRate = pastDays ? Math.round((classDates.filter((d) => d <= today && attendedDates[d]).length / pastDays) * 100) : 0;
    const userId = c.get('user').userId;
    let pendingExams = 0;
    let pendingAssignments = 0;
    let pendingSurveys = 0;
    if (enrolled.lms_course_id) {
        const ex = await c.env.DB.prepare(
            `SELECT COUNT(*) as n FROM exams e
             WHERE e.course_id = ? AND IFNULL(e.is_active, 0) = 1
               AND NOT EXISTS (SELECT 1 FROM exam_submissions s WHERE s.exam_id = e.id AND s.student_id = ?)`
        ).bind(enrolled.lms_course_id, userId).first<{ n: number }>();
        pendingExams = Number(ex?.n || 0);
    }
    const asg = await c.env.DB.prepare(
        `SELECT COUNT(*) as n FROM assignments a
         WHERE a.session_id = ?
           AND NOT EXISTS (SELECT 1 FROM assignment_submissions s WHERE s.assignment_id = a.id AND s.student_id = ?)`
    ).bind(sessionId, userId).first<{ n: number }>();
    pendingAssignments = Number(asg?.n || 0);
    const sv = await c.env.DB.prepare(
        `SELECT COUNT(*) as n FROM surveys s
         WHERE s.status = 'active'
           AND (s.start_date IS NULL OR s.start_date <= date('now'))
           AND (s.end_date IS NULL OR s.end_date >= date('now'))
           AND (s.session_id = ? OR (s.course_id = ? AND s.session_id IS NULL))
           AND NOT EXISTS (SELECT 1 FROM survey_responses r WHERE r.survey_id = s.id AND r.student_id = ?)`
    ).bind(sessionId, enrolled.lms_course_id || 0, userId).first<{ n: number }>();
    pendingSurveys = Number(sv?.n || 0);
    return c.json({
        success: true,
        data: {
            session_id: sessionId,
            course_name: enrolled.course_name,
            session_number: enrolled.session_number,
            training_start_date: enrolled.training_start_date,
            training_end_date: enrolled.training_end_date,
            location: enrolled.location,
            instructor_name: enrolled.instructor_name,
            has_access_code: enrolled.access_code ? 1 : 0,
            lms_course_id: enrolled.lms_course_id,
            approved_course_id: enrolled.approved_course_id,
            attendance: {
                recorded: logRows.length,
                attended,
                rate: logRows.length ? Math.round((attended / logRows.length) * 100) : 0,
            },
            pending: { exams: pendingExams, assignments: pendingAssignments, surveys: pendingSurveys },
            curriculum: {
                total_days: classDates.length,
                past_days: pastDays,
                completed_days: completedDays,
                rate: curriculumRate,
            },
            upcoming,
        },
    });
});

export default app;
