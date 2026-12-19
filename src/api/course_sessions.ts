import { Hono } from 'hono';
import type { Bindings } from '../types';
import { authMiddleware, requireAdmin, requireRole } from '../middleware/auth';
import {
  applyEffectiveStatus,
  applyEffectiveStatusToList,
  getEffectiveSessionStatus,
  sqlWhereEffectiveActive,
  sqlWhereEffectiveStatusEquals,
  sqlOrderHomeCourses,
  sqlWhereRecruitmentClosed,
  sqlWhereDateUpcomingOrInProgress,
} from '../utils/course_session_status';
import { getCourseSessionTimetableHeaderByLmsCourseId } from '../lib/lmsCourseContext';
import { ensureDedicatedLmsCourseForSession } from '../utils/sessionCourseResolution';
import { sendClassroomPinEmail } from '../utils/email';
import { syncStudentCompletionStatus } from '../utils/student_journey_status';
import { DROP_REASONS, recomputeJourneyAfterLeave } from '../utils/enrollment_dropout';
import { attendanceKindSql } from '../utils/attendance_enrollment';
import { resolveIndexNowKey, submitIndexNow } from '../utils/indexnow';
import { SITE_ORIGIN } from '../utils/seo';

const STATUS_VALUES = ['recruiting', 'in_progress', 'completed', 'always_open', 'closed'] as const;

const app = new Hono<{ Bindings: Bindings }>();

/**
 * GET /api/course-sessions/stats
 * 진행상황별 건수 (검색 조건 적용)
 */
app.get('/stats', authMiddleware, requireAdmin, async (c) => {
  try {
    const categoryId = c.req.query('category_id');
    const approvedCourseId = c.req.query('approved_course_id');
    const name = c.req.query('name');
    const instructorName = c.req.query('instructor_name');
    const trainingStartFrom = c.req.query('training_start_from');

    const { DB } = c.env;
    const params: (string | number)[] = [];
    const conditions: string[] = ['1=1'];
    if (approvedCourseId !== undefined && approvedCourseId !== '') {
      conditions.push('s.approved_course_id = ?');
      params.push(approvedCourseId);
    }
    if (categoryId !== undefined && categoryId !== '') {
      conditions.push('a.category_id = ?');
      params.push(categoryId);
    }
    if (name !== undefined && name !== '') {
      conditions.push('a.name LIKE ?');
      params.push('%' + name + '%');
    }
    if (instructorName !== undefined && instructorName !== '') {
      conditions.push('a.instructor_name LIKE ?');
      params.push('%' + instructorName + '%');
    }
    if (trainingStartFrom !== undefined && trainingStartFrom !== '') {
      conditions.push('s.training_start_date >= ?');
      params.push(trainingStartFrom);
    }
    const whereClause = conditions.join(' AND ');

    const rows = await DB.prepare(
      `SELECT s.status, COUNT(*) as cnt
       FROM course_sessions s
       INNER JOIN approved_courses a ON a.id = s.approved_course_id
       WHERE ${whereClause}
       GROUP BY s.status`
    )
      .bind(...params)
      .all();

    const list = (rows.results || []) as { status: string; cnt: number }[];
    const stats: Record<string, number> = {};
    STATUS_VALUES.forEach((s) => (stats[s] = 0));
    list.forEach((r) => (stats[r.status] = r.cnt));
    return c.json({ success: true, data: stats });
  } catch (e) {
    console.error('course-sessions stats:', e);
    return c.json({ success: false, error: '통계 조회 실패' }, 500);
  }
});

/**
 * GET /api/course-sessions/me/enrollments
 * 내 수강신청 목록 (HRD 회차) - 인증된 사용자용
 */
app.get('/me/enrollments', authMiddleware, async (c) => {
  try {
    const user = c.get('user');
    const { DB } = c.env;

    // course_session_enrollments 테이블에서 조회
    // student_id = user.userId
    const rows = await DB.prepare(`
        SELECT 
            s.id, s.approved_course_id, s.session_number, s.session_name, s.status,
            s.training_start_date, s.training_end_date, s.instructor_name,
            s.course_list_image_url, s.main_slide_image_url, s.lms_course_id,
            a.name as course_name, c.name as category_name,
            e.enrolled_at, e.status as enrollment_status,
            s.access_code
        FROM course_session_enrollments e
        JOIN course_sessions s ON e.session_id = s.id
        JOIN approved_courses a ON s.approved_course_id = a.id
        LEFT JOIN course_categories c ON a.category_id = c.id
        WHERE e.user_id = ? AND e.status IN ('approved', 'enrolled')
        ORDER BY s.training_start_date DESC
    `).bind(user.userId).all();

    const data = (rows.results || []).map((r: any) => {
      const effectiveStatus = getEffectiveSessionStatus({
        status: r.status,
        training_start_date: r.training_start_date,
        training_end_date: r.training_end_date,
      });
      return {
        ...r,
        status: effectiveStatus,
        course_title: (r.course_name || '') + (r.session_number ? ` (${r.session_number}회차)` : ''),
        course_thumbnail: r.course_list_image_url || r.main_slide_image_url || '/static/course_placeholder.svg',
        course_category: r.category_name || '국비지원',
        enrolled_at: r.enrolled_at,
        course_id: r.approved_course_id,
        session_id: r.id,
        has_access_code: !!(r.access_code && r.access_code.trim().length > 0),
        access_code: undefined,
      };
    });

    return c.json({ success: true, data });
  } catch (e) {
    console.error('my enrollments error:', e);
    return c.json({ success: false, error: '수강 목록 조회 실패' }, 500);
  }
});

/** 연동 홈페이지 노출용 컬럼 (0059). 없으면 무시 */
const LINKED_HOMEPAGE_COLS = `s.recruitment_status, s.representative_image_exposure, s.recruitment_grace_period,
  s.syllabus_exposure, s.main_slide_image_url, s.course_list_image_url, s.course_detail_description, s.session_name,
  s.training_time_start, s.training_time_end, s.lunch_time_start, s.lunch_time_end`;

/**
 * GET /api/course-sessions/public
 * 교육과정 전체보기 = 교육운영관리에서 관리되는 과정(회차)만 노출.
 * course_sessions(승인과정 회차)만 사용하며, legacy courses 테이블은 제외.
 */
app.get('/public', async (c) => {
  try {
    const status = c.req.query('status');
    const categoryName = c.req.query('category');
    const page = Math.max(1, parseInt(c.req.query('page') || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '12', 10)));
    const offset = (page - 1) * limit;
    const { DB } = c.env;

    const params: (string | number)[] = [];

    let sessionStatusFilter = "";
    let useHomeOrder = false;
    if (status && status.trim() !== '') {
      const s = status.trim();
      if (s === 'recruiting' || s === 'in_progress' || s === 'completed') {
        sessionStatusFilter = ` AND ${sqlWhereEffectiveStatusEquals('s', s)}`;
      } else if (s === 'recruitment_closed' || s === '마감') {
        sessionStatusFilter = ` AND ${sqlWhereRecruitmentClosed('s')} AND ${sqlWhereDateUpcomingOrInProgress('s')}`;
      } else if (s === 'always_open') {
        sessionStatusFilter = ` AND s.status = 'always_open' AND (
          s.training_end_date IS NULL
          OR length(trim(s.training_end_date)) = 0
          OR date(s.training_end_date) >= date('now', '+9 hours')
        )`;
      } else if (s === 'closed') {
        sessionStatusFilter = " AND s.status = 'closed'";
      } else {
        sessionStatusFilter = " AND s.status = ?";
        params.push(s);
      }
    } else {
      sessionStatusFilter = ` AND ${sqlWhereEffectiveActive('s')}`;
      useHomeOrder = true;
    }

    let sessionCategoryFilter = "";
    if (categoryName && categoryName.trim() !== '') {
      sessionCategoryFilter = " AND cat.name LIKE ?";
      params.push('%' + categoryName.trim() + '%');
    }

    const qRaw = (c.req.query('q') || '').trim();
    let sessionKeywordFilter = "";
    if (qRaw) {
      const like = '%' + qRaw + '%';
      sessionKeywordFilter = " AND (a.name LIKE ? OR IFNULL(s.session_name,'') LIKE ? OR IFNULL(cat.name,'') LIKE ?)";
      params.push(like, like, like);
    }

    const countRow = await DB.prepare(`
      SELECT COUNT(*) as total FROM course_sessions s
      INNER JOIN approved_courses a ON a.id = s.approved_course_id
      LEFT JOIN course_categories cat ON cat.id = a.category_id
      WHERE (s.homepage_exposed = 1 OR s.homepage_exposed IS NULL) ${sessionStatusFilter} ${sessionCategoryFilter} ${sessionKeywordFilter}
    `).bind(...params).first<{ total: number }>();

    const total = countRow?.total ?? 0;

    params.push(limit, offset);
    const rows = await DB.prepare(`
      SELECT 
        'session' as source,
        s.id,
        a.name as course_name,
        cat.name as category_name,
        s.status,
        s.recruitment_status,
        s.training_start_date,
        s.training_end_date,
        s.instructor_name,
        COALESCE(NULLIF(TRIM(s.course_list_image_url), ''), NULLIF(TRIM(s.main_slide_image_url), ''), '/static/course_placeholder.svg') as image_url,
        s.session_number,
        s.session_name
      FROM course_sessions s
      INNER JOIN approved_courses a ON a.id = s.approved_course_id
      LEFT JOIN course_categories cat ON cat.id = a.category_id
      WHERE (s.homepage_exposed = 1 OR s.homepage_exposed IS NULL) ${sessionStatusFilter} ${sessionCategoryFilter} ${sessionKeywordFilter}
      ORDER BY ${useHomeOrder ? sqlOrderHomeCourses('s') : 's.training_start_date DESC, s.id DESC'}
      LIMIT ? OFFSET ?
    `).bind(...params).all();

    const list = applyEffectiveStatusToList((rows.results || []) as { status: string; recruitment_status?: string; training_start_date?: string; training_end_date?: string }[]);
    return c.json({
      success: true,
      data: list,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (e) {
    console.error('course-sessions unified public list:', e);
    return c.json({ success: false, error: '목록 조회 실패' }, 500);
  }
});

/**
 * GET /api/course-sessions/public/:id
 * 연동 홈페이지용 회차 상세 (인증 없음)
 */
app.get('/public/:id', async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const source = c.req.query('source'); // 'session' | 'general'
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
    const { DB } = c.env;
    let row: Record<string, unknown> | null = null;

    if (source === 'general') {
      row = await DB.prepare(
        `SELECT 
          c.id, 
          c.title as course_name, 
          c.category as category_name, 
          CASE WHEN c.status = 'active' THEN 'recruiting' ELSE 'completed' END as status,
          c.start_date as training_start_date, 
          c.end_date as training_end_date,
          c.duration_hours as total_hours,
          c.thumbnail_url as image_url,
          c.description as course_detail_description,
          NULL as session_number,
          NULL as instructor_name,
          NULL as location,
          NULL as url_plan,
          'none' as syllabus_exposure
        FROM courses c
        WHERE c.id = ?`
      ).bind(id).first() as Record<string, unknown> | null;
    } else {
      try {
        row = await DB.prepare(
          `SELECT s.id, s.approved_course_id, s.session_number, s.session_name, s.status,
            s.training_start_date, s.training_end_date, s.instructor_name,
            s.target_audience, s.days_of_week, s.location,
            s.url_plan, s.url_detail_plan,
            CASE WHEN s.access_code IS NOT NULL AND s.access_code != '' THEN 1 ELSE 0 END as has_access_code,
            ${LINKED_HOMEPAGE_COLS},
            a.name as course_name, a.total_hours, a.daily_hours, a.instructor_name as course_instructor,
            cat.name as category_name
           FROM course_sessions s
           INNER JOIN approved_courses a ON a.id = s.approved_course_id
           LEFT JOIN course_categories cat ON cat.id = a.category_id
           WHERE s.id = ?`
        ).bind(id).first() as Record<string, unknown> | null;
      } catch {
        row = await DB.prepare(
          `SELECT s.id, s.approved_course_id, s.session_number, s.session_name, s.status,
            s.training_start_date, s.training_end_date, s.instructor_name,
            s.target_audience, s.days_of_week, s.location,
            s.url_plan, s.url_detail_plan,
            a.name as course_name, a.total_hours, a.daily_hours,
            cat.name as category_name
           FROM course_sessions s
           INNER JOIN approved_courses a ON a.id = s.approved_course_id
           LEFT JOIN course_categories cat ON cat.id = a.category_id
           WHERE s.id = ?`
        ).bind(id).first() as Record<string, unknown> | null;
      }
    }
    if (!row) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);
    if (row && typeof (row as any).training_start_date !== 'undefined') {
      (row as any).status = getEffectiveSessionStatus(row as any);
    }
    return c.json({ success: true, data: row });
  } catch (e) {
    console.error('course-sessions public get:', e);
    return c.json({ success: false, error: '상세 조회 실패' }, 500);
  }
});

/**
 * GET /api/course-sessions
 * 회차별 과정 목록 (필터·페이지네이션)
 */
app.get('/', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const categoryId = c.req.query('category_id');
    const approvedCourseId = c.req.query('approved_course_id');
    const lmsCourseId = c.req.query('lms_course_id');
    const status = c.req.query('status');
    const name = c.req.query('name');
    const instructorName = c.req.query('instructor_name');
    const trainingStartFrom = c.req.query('training_start_from');
    const page = Math.max(1, parseInt(c.req.query('page') || '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(c.req.query('limit') || '15', 10)));
    const offset = (page - 1) * limit;

    const { DB } = c.env;
    const params: (string | number)[] = [];
    const conditions: string[] = ['1=1'];
    if (approvedCourseId !== undefined && approvedCourseId !== '') {
      conditions.push('s.approved_course_id = ?');
      params.push(approvedCourseId);
    }
    if (lmsCourseId !== undefined && lmsCourseId !== '') {
      const lid = parseInt(String(lmsCourseId), 10);
      if (!Number.isNaN(lid) && lid > 0) {
        conditions.push('s.lms_course_id = ?');
        params.push(lid);
      }
    }
    if (categoryId !== undefined && categoryId !== '') {
      conditions.push('a.category_id = ?');
      params.push(categoryId);
    }
    if (status !== undefined && status !== '') {
      if (status === 'in_progress' || status === 'recruiting' || status === 'completed') {
        conditions.push(sqlWhereEffectiveStatusEquals('s', status));
      } else {
        conditions.push('s.status = ?');
        params.push(status);
      }
    }
    if (name !== undefined && name !== '') {
      conditions.push('a.name LIKE ?');
      params.push('%' + name + '%');
    }
    if (instructorName !== undefined && instructorName !== '') {
      conditions.push('a.instructor_name LIKE ?');
      params.push('%' + instructorName + '%');
    }
    if (trainingStartFrom !== undefined && trainingStartFrom !== '') {
      conditions.push('s.training_start_date >= ?');
      params.push(trainingStartFrom);
    }
    const whereClause = conditions.join(' AND ');

    const countRow = await DB.prepare(
      `SELECT COUNT(*) as total FROM course_sessions s INNER JOIN approved_courses a ON a.id = s.approved_course_id WHERE ${whereClause}`
    )
      .bind(...params)
      .first<{ total: number }>();
    const total = countRow?.total ?? 0;

    params.push(limit, offset);
    let rows: { results: Record<string, unknown>[] };
    try {
      rows = await DB.prepare(
        `SELECT s.id, s.approved_course_id, s.lms_course_id, s.session_number, s.session_name, s.status,
                s.training_start_date, s.training_end_date, s.url_ncs, s.url_plan, s.url_detail_plan,
                s.registered_at, s.created_at, s.homepage_exposed, s.instructor_name,
                a.name as course_name, a.category_id, a.instructor_name as approved_instructor_name,
                c.name as category_name
         FROM course_sessions s
         INNER JOIN approved_courses a ON a.id = s.approved_course_id
         LEFT JOIN course_categories c ON c.id = a.category_id
         WHERE ${whereClause}
         ORDER BY s.training_start_date DESC, s.id DESC
         LIMIT ? OFFSET ?`
      )
        .bind(...params)
        .all() as { results: Record<string, unknown>[] };
    } catch (e) {
      if (!/session_name|homepage_exposed|no such column/i.test(String((e as Error)?.message ?? e))) throw e;
      rows = await DB.prepare(
        `SELECT s.id, s.approved_course_id, s.lms_course_id, s.session_number, s.status,
                s.training_start_date, s.training_end_date, s.url_ncs, s.url_plan, s.url_detail_plan,
                s.registered_at, s.created_at, s.homepage_exposed, s.instructor_name,
                a.name as course_name, a.category_id, a.instructor_name as approved_instructor_name,
                c.name as category_name
         FROM course_sessions s
         INNER JOIN approved_courses a ON a.id = s.approved_course_id
         LEFT JOIN course_categories c ON c.id = a.category_id
         WHERE ${whereClause}
         ORDER BY s.training_start_date DESC, s.id DESC
         LIMIT ? OFFSET ?`
      )
        .bind(...params)
        .all() as { results: Record<string, unknown>[] };
    }

    const list = applyEffectiveStatusToList((rows.results || []) as { status: string; training_start_date?: string | null; training_end_date?: string | null }[]);
    return c.json({
      success: true,
      data: list,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (e) {
    console.error('course-sessions list:', e);
    return c.json({ success: false, error: '목록 조회 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions/sync-status
 * 개강일·종료일 기준으로 회차 상태를 DB에 일괄 반영 (관리자 전용)
 * - 오늘 < 개강일 → recruiting, 개강일~종료일 → in_progress, 종료일 지남 → completed
 */
app.post('/sync-status', authMiddleware, requireAdmin, async (c) => {
  try {
    const { DB } = c.env;
    const result = await DB.prepare(`
      UPDATE course_sessions SET status = CASE
        WHEN status = 'closed' THEN 'closed'
        WHEN status = 'completed' THEN 'completed'
        WHEN status = 'always_open' AND training_end_date IS NOT NULL AND TRIM(COALESCE(training_end_date,'')) <> '' AND date(training_end_date) < date('now', '+9 hours') THEN 'completed'
        WHEN status = 'always_open' THEN 'always_open'
        WHEN training_start_date IS NOT NULL AND TRIM(COALESCE(training_start_date,'')) <> '' AND date(training_start_date) > date('now', '+9 hours') THEN 'recruiting'
        WHEN training_end_date IS NOT NULL AND TRIM(COALESCE(training_end_date,'')) <> '' AND date(training_end_date) < date('now', '+9 hours') THEN 'completed'
        WHEN (training_start_date IS NULL OR TRIM(COALESCE(training_start_date,'')) = '' OR date(training_start_date) <= date('now', '+9 hours'))
             AND (training_end_date IS NULL OR TRIM(COALESCE(training_end_date,'')) = '' OR date(training_end_date) >= date('now', '+9 hours')) THEN 'in_progress'
        ELSE status
      END
    `).run();
    await syncStudentCompletionStatus(DB);
    return c.json({
      success: true,
      message: '회차 상태가 개강일·종료일 기준으로 동기화되었습니다.',
      meta: { changes: result.meta?.changes ?? 0 },
    });
  } catch (e) {
    console.error('course-sessions sync-status:', e);
    return c.json({ success: false, error: '상태 동기화 실패' }, 500);
  }
});

// ============================================
// 시간표(Timetable) 관련 API
// ============================================

type TimetableSessionHeader = {
  id: number;
  approved_course_id: number;
  instructor_name: string | null;
};

/**
 * URL의 :id 가 course_sessions.id, approved_course_id, 또는 courses.id(lms_course_id) 인 경우 모두 실제 회차로 해석
 *
 * preferLmsCourse: LMS 개설 과정 ID로 호출할 때 — 세션 PK·승인과정 ID와 숫자만 같아도 먼저 매칭되는 것을 막기 위해
 * lms_course_id 매칭을 최우선한다. (기본값은 시간표 UI 등에서 회차 PK로 조회하는 흐름을 유지)
 */
async function resolveCourseSessionForTimetableApi(
  DB: D1Database,
  rawId: number,
  opts?: { preferLmsCourse?: boolean }
): Promise<TimetableSessionHeader | null> {
  const preferLms = opts?.preferLmsCourse === true;

  const fetchByLms = () => getCourseSessionTimetableHeaderByLmsCourseId(DB, rawId);

  const fetchByPk = () =>
    DB.prepare(
      'SELECT id, approved_course_id, instructor_name FROM course_sessions WHERE id = ?'
    )
      .bind(rawId)
      .first<TimetableSessionHeader>();

  const fetchByApproved = () =>
    DB.prepare(
      `SELECT id, approved_course_id, instructor_name FROM course_sessions
       WHERE approved_course_id = ? ORDER BY COALESCE(session_number, 999999) ASC, id ASC LIMIT 1`
    )
      .bind(rawId)
      .first<TimetableSessionHeader>();

  if (preferLms) {
    const byLms = await fetchByLms();
    if (byLms) {
      console.log(`[CourseSessionResolve] id ${rawId} → session ${byLms.id} (lms_course_id, prefer)`);
      return byLms;
    }
    const byPk = await fetchByPk();
    if (byPk) return byPk;
    const byApproved = await fetchByApproved();
    if (byApproved) {
      console.log(`[CourseSessionResolve] id ${rawId} → session ${byApproved.id} (approved_course_id, prefer)`);
      return byApproved;
    }
    return null;
  }

  const byPk = await fetchByPk();
  if (byPk) return byPk;

  const byApproved = await fetchByApproved();
  if (byApproved) {
    console.log(`[CourseSessionResolve] id ${rawId} → session ${byApproved.id} (approved_course_id)`);
    return byApproved;
  }

  const byLms = await fetchByLms();
  if (byLms) {
    console.log(`[CourseSessionResolve] id ${rawId} → session ${byLms.id} (lms_course_id)`);
    return byLms;
  }
  return null;
}

/**
 * GET /api/course-sessions/:id/timetable/config
 * 교시 설정 조회
 */
app.get('/:id/timetable/config', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

    const { DB } = c.env;
    const resolved = await resolveCourseSessionForTimetableApi(DB, id);
    const sessionId = resolved ? resolved.id : id;
    if (!resolved) {
      console.warn(`[TimetableConfig] No session found for ID ${id}`);
    }

    const configs = await DB.prepare(
      'SELECT * FROM session_period_configs WHERE session_id = ? ORDER BY period_number ASC'
    )
      .bind(sessionId)
      .all();

    return c.json({ success: true, data: configs.results || [] });
  } catch (e) {
    console.error('timetable config get:', e);
    return c.json({ success: false, error: '설정 조회 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions/:id/timetable/config
 * 교시 설정 저장
 */
app.post('/:id/timetable/config', authMiddleware, requireAdmin, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

    const body = await c.req.json<{ configs: any[] }>();
    const configs = body.configs || [];
    const { DB } = c.env;

    // Transaction implementation locally using batch
    const stmts = [
      DB.prepare('DELETE FROM session_period_configs WHERE session_id = ?').bind(id)
    ];

    for (const cfg of configs) {
      stmts.push(
        DB.prepare(
          'INSERT INTO session_period_configs (session_id, period_number, start_time, end_time, break_minute) VALUES (?, ?, ?, ?, ?)'
        ).bind(id, cfg.period_number, cfg.start_time, cfg.end_time, cfg.break_minute || 0)
      );
    }

    await DB.batch(stmts);
    return c.json({ success: true });
  } catch (e) {
    console.error('timetable config save:', e);
    return c.json({ success: false, error: '설정 저장 실패' }, 500);
  }
});

/**
 * GET /api/course-sessions/:id/timetable/resources
 * 교과목 및 강사 리스트 조회 (NCS 편성 정보 기반)
 */
app.get('/:id/timetable/resources', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

    const { DB } = c.env;

    const preferLmsCourse = String(c.req.query('prefer') || '').toLowerCase() === 'lms_course';
    const session = await resolveCourseSessionForTimetableApi(DB, id, { preferLmsCourse });
    if (!session) {
      console.warn(`[TimetableResources] No session found for ID ${id}`);
      return c.json({ success: false, error: '회차 정보 없음' }, 404);
    }

    const sessionId = session.id;

    // 2. NCS Registration ID
    // Check if registration exists for this approved course
    const registration = await DB.prepare('SELECT id FROM ncs_approved_registrations WHERE approved_course_id = ?').bind(session.approved_course_id).first<{ id: number }>();

    let subjects: any[] = [];
    if (registration) {
      // 교과목당 1행 + 시간은 training_hours 합계 (다중 시간 행 JOIN으로 중복 나오지 않게)
      const rows = await DB.prepare(
        `SELECT
             c.id,
             c.name,
             c.type,
             c.classification as ncs_classification_code,
             COALESCE(
               (SELECT SUM(COALESCE(h.theory_hours, 0) + COALESCE(h.practice_hours, 0))
                FROM ncs_approved_training_hours h WHERE h.curriculum_id = c.id),
               0
             ) as total_time,
             COALESCE(NULLIF(TRIM(c.job_name), ''), r.main_job_name) as main_job_name,
             r.main_job_code,
             c.ability_units_json,
             c.units_json
           FROM ncs_approved_curriculum c
           LEFT JOIN ncs_approved_registrations r ON r.id = c.registration_id
           WHERE c.registration_id = ?
           ORDER BY c.id`
      )
        .bind(registration.id)
        .all();
      subjects = rows.results || [];
    }

    // 시간표에만 있고 NCS 편성 목록에 빠진 교과목 보강
    const ttDistinct = await DB.prepare(
      `SELECT DISTINCT subject_id FROM session_timetable
       WHERE session_id = ? AND subject_id IS NOT NULL AND (is_excluded IS NULL OR is_excluded = 0)`
    )
      .bind(sessionId)
      .all();
    const ttIds = (ttDistinct.results || [])
      .map((r: any) => r.subject_id)
      .filter((id: any) => id != null && Number.isFinite(Number(id)));
    const haveIds = new Set(subjects.map((s: any) => Number(s.id)));
    const missingIds = [...new Set(ttIds.map((id: any) => Number(id)))].filter((id) => !haveIds.has(id));
    if (missingIds.length > 0) {
      const placeholders = missingIds.map(() => '?').join(',');
      const extra = await DB.prepare(
        `SELECT
             c.id,
             c.name,
             c.type,
             c.classification as ncs_classification_code,
             COALESCE(
               (SELECT SUM(COALESCE(h.theory_hours, 0) + COALESCE(h.practice_hours, 0))
                FROM ncs_approved_training_hours h WHERE h.curriculum_id = c.id),
               0
             ) as total_time,
             COALESCE(NULLIF(TRIM(c.job_name), ''), r.main_job_name) as main_job_name,
             r.main_job_code,
             c.ability_units_json,
             c.units_json
           FROM ncs_approved_curriculum c
           LEFT JOIN ncs_approved_registrations r ON r.id = c.registration_id
           WHERE c.id IN (${placeholders})
           ORDER BY c.id`
      )
        .bind(...missingIds)
        .all();
      subjects = [...subjects, ...((extra.results || []) as any[])];
    }

    // 3. Instructors (Filtered by assignment)
    let instructors: any[] = [];
    try {
      const curriculumInstructorIds = new Set<number>();
      const timetableInstructorIds = new Set<number>();
      const assignedIds = new Set<number>();

      // A. Fetch from curriculum assignments
      if (registration) {
        const currRows = await DB.prepare(
          'SELECT main_instructor_ids_json FROM ncs_approved_curriculum WHERE registration_id = ?'
        ).bind(registration.id).all();

        (currRows.results || []).forEach((r: any) => {
          if (r.main_instructor_ids_json) {
            try {
              const ids = JSON.parse(r.main_instructor_ids_json);
              if (Array.isArray(ids)) {
                ids.forEach((rawId: any) => {
                  const numId = Number(rawId);
                  if (Number.isFinite(numId) && numId > 0) {
                    curriculumInstructorIds.add(numId);
                    assignedIds.add(numId);
                  }
                });
              }
            } catch (e) { }
          }
        });
      }

      // B. Include instructors already assigned in the current timetable
      const currentTimetableInstructors = await DB.prepare(
        'SELECT DISTINCT instructor_id FROM session_timetable WHERE session_id = ? AND instructor_id IS NOT NULL'
      ).bind(sessionId).all();

      (currentTimetableInstructors.results || []).forEach((r: any) => {
        const numId = Number(r.instructor_id);
        if (Number.isFinite(numId) && numId > 0) {
          timetableInstructorIds.add(numId);
          assignedIds.add(numId);
        }
      });

      // C. Build query based on IDs and session instructor name
      let instQuery = `
        SELECT u.id, TRIM(u.name) AS name, u.role, u.status,
               i.status AS instructor_status,
               CASE WHEN i.user_id IS NOT NULL THEN 1 ELSE 0 END AS has_hrd_profile
        FROM users u
        LEFT JOIN hrd_instructors i ON i.user_id = u.id
        WHERE u.role IN ('teacher', 'instructor', 'admin')
          AND TRIM(COALESCE(u.name, '')) != ''
      `;
      const params: any[] = [];

      if (assignedIds.size > 0 || (session.instructor_name && session.instructor_name.trim())) {
        let filterParts: string[] = [];

        if (assignedIds.size > 0) {
          const idsArray = Array.from(assignedIds);
          const placeholders = idsArray.map(() => '?').join(',');
          filterParts.push(`u.id IN (${placeholders})`);
          params.push(...idsArray);
        }

        if (session.instructor_name && session.instructor_name.trim()) {
          // Splitting by comma if multiple names are listed
          const names = session.instructor_name.split(/[,/]/).map(n => n.trim()).filter(n => n);
          if (names.length > 0) {
            const namePlaceholders = names.map(() => '?').join(',');
            filterParts.push(`TRIM(u.name) IN (${namePlaceholders})`);
            params.push(...names);
          }
        }

        if (filterParts.length > 0) {
          instQuery += ` AND (${filterParts.join(' OR ')})`;
        }
      }

      instQuery += " ORDER BY TRIM(u.name) ASC, u.id ASC";
      const instRows = await DB.prepare(instQuery).bind(...params).all();
      const rawInstList = (instRows.results || []) as any[];

      // 정지/비활성 계정은 이미 이 시간표에 배정된 경우가 아니면 제외
      const eligible = rawInstList.filter((row) => {
        const uid = Number(row.id);
        if (timetableInstructorIds.has(uid)) return true;
        const st = String(row.status || '').trim().toLowerCase();
        return !st || st === 'active';
      });

      // 동일 강사명 중복 제거 (이미 시간표 배정 > 교과목 배정 > 활성 교강사 프로필 > teacher 역할 > 낮은 ID 우선)
      const rankRow = (row: any): number => {
        const uid = Number(row.id);
        const st = String(row.status || '').trim().toLowerCase();
        const ist = String(row.instructor_status || '').trim().toLowerCase();
        let score = 0;
        if (timetableInstructorIds.has(uid)) score += 1000;
        if (curriculumInstructorIds.has(uid)) score += 500;
        if (!st || st === 'active') score += 200;
        if (Number(row.has_hrd_profile) === 1) score += 100;
        if (ist === 'active') score += 50;
        if (row.role === 'teacher' || row.role === 'instructor') score += 20;
        return score;
      };

      const byId = new Map<number, any>();
      const bestByName = new Map<string, any>();
      for (const row of eligible) {
        const uid = Number(row.id);
        if (byId.has(uid)) continue;
        byId.set(uid, row);

        const nameKey = String(row.name || '').trim().toLowerCase();
        if (!nameKey) continue;
        const prev = bestByName.get(nameKey);
        if (!prev) {
          bestByName.set(nameKey, row);
        } else {
          const prevRank = rankRow(prev);
          const curRank = rankRow(row);
          if (curRank > prevRank || (curRank === prevRank && uid < Number(prev.id))) {
            bestByName.set(nameKey, row);
          }
        }
      }

      // 시간표에 이미 다른 ID로 배정된 동명이인이 있다면 보존하되, 그 외는 이름당 1건만 노출
      const selectedMap = new Map<number, any>();
      for (const row of bestByName.values()) {
        selectedMap.set(Number(row.id), row);
      }
      for (const row of eligible) {
        const uid = Number(row.id);
        if (timetableInstructorIds.has(uid) && !selectedMap.has(uid)) {
          selectedMap.set(uid, row);
        }
      }

      instructors = Array.from(selectedMap.values())
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ko') || Number(a.id) - Number(b.id))
        .map((row) => ({ id: row.id, name: row.name }));

      // Note: If no instructors found, we return empty array instead of all instructors
      // This ensures only assigned instructors appear in the timetable
    } catch (e) {
      console.error('instructor filter error:', e);
      // On error, return empty array to maintain security
      instructors = [];
    }

    return c.json({
      success: true,
      data: {
        subjects: subjects,
        instructors: instructors
      }
    });
  } catch (e) {
    console.error('timetable resources get:', e);
    return c.json({ success: false, error: '리소스 조회 실패' }, 500);
  }
});

/**
 * GET /api/course-sessions/:id/timetable
 * 시간표 조회
 */
app.get('/:id/timetable', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const startDate = c.req.query('start_date');
    const endDate = c.req.query('end_date');

    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

    const { DB } = c.env;
    let query = 'SELECT * FROM session_timetable WHERE session_id = ?';
    const resolved = await resolveCourseSessionForTimetableApi(DB, id);
    const session_id = resolved ? resolved.id : id;

    const params: any[] = [session_id];

    if (startDate) {
      query += ' AND training_date >= ?';
      params.push(startDate);
    }
    if (endDate) {
      query += ' AND training_date <= ?';
      params.push(endDate);
    }

    const rows = await DB.prepare(query).bind(...params).all();
    return c.json({ success: true, data: rows.results || [] });
  } catch (e) {
    console.error('timetable get:', e);
    return c.json({ success: false, error: '시간표 조회 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions/:id/timetable
 * 시간표 저장 (Batch Update/Insert)
 */
app.post('/:id/timetable', authMiddleware, requireAdmin, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

    const body = await c.req.json<{ schedules: any[] }>();
    const schedules = body.schedules || [];
    const { DB } = c.env;

    // Strategy: Upsert logic: Delete (date, period) then Insert.

    // Process in chunks to avoid D1 batch limits (approx 100 statements limit)
    const CHUNK_SIZE = 20;
    for (let i = 0; i < schedules.length; i += CHUNK_SIZE) {
      const chunk = schedules.slice(i, i + CHUNK_SIZE);
      const stmts: any[] = [];

      for (const s of chunk) {
        stmts.push(DB.prepare(
          'DELETE FROM session_timetable WHERE session_id = ? AND training_date = ? AND period_number = ?'
        ).bind(id, s.training_date, s.period_number));

        if (!s.is_excluded && s.subject_id) {
          stmts.push(DB.prepare(
            `INSERT INTO session_timetable (
                         session_id, training_date, period_number, subject_id, instructor_id, location, is_excluded
                     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).bind(id, s.training_date, s.period_number, s.subject_id, s.instructor_id || null, s.location || null, s.is_excluded || 0));
        } else if (s.is_excluded) {
          stmts.push(DB.prepare(
            `INSERT INTO session_timetable (
                         session_id, training_date, period_number, subject_id, instructor_id, location, is_excluded
                     ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).bind(id, s.training_date, s.period_number, null, null, null, 1));
        }
      }

      if (stmts.length > 0) await DB.batch(stmts);
    }

    return c.json({ success: true });
  } catch (e) {
    console.error('timetable save:', e);
    return c.json({ success: false, error: '시간표 저장 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions
 */
app.post('/', authMiddleware, requireAdmin, async (c) => {
  try {
    const body = await c.req.json<{
      approved_course_id: number;
      session_number: number;
      status?: string;
      instructor_name?: string;
      target_audience?: string | string[];
      days_of_week?: string | string[];
      location?: string;
      training_start_date?: string;
      training_end_date?: string;
      url_ncs?: string;
      url_plan?: string;
      url_detail_plan?: string;
      registered_at?: string;
      recruitment_status?: string;
      representative_image_exposure?: string;
      recruitment_grace_period?: number;
      syllabus_exposure?: string;
      main_slide_image_url?: string;
      course_list_image_url?: string;
      course_detail_description?: string;
      training_time_start?: string;
      training_time_end?: string;
      lunch_time_start?: string;
      lunch_time_end?: string;
      homepage_exposed?: number | boolean;
      session_name?: string;
      access_code?: string;
      excluded_dates?: string;
    }>();
    const approvedCourseId = body.approved_course_id;
    const sessionNumber = body.session_number;
    if (approvedCourseId == null || sessionNumber == null) {
      return c.json({ success: false, error: '승인과정 ID와 회차를 입력하세요' }, 400);
    }
    const status = (body.status && STATUS_VALUES.includes(body.status as any)) ? body.status : 'recruiting';
    const instructorName = (body.instructor_name || '').trim() || null;
    const targetAudience = Array.isArray(body.target_audience) ? body.target_audience.join(',') : (typeof body.target_audience === 'string' ? body.target_audience.trim() : null) || null;
    const daysOfWeek = Array.isArray(body.days_of_week) ? body.days_of_week.join(',') : (typeof body.days_of_week === 'string' ? body.days_of_week.trim() : null) || null;
    const location = (body.location || '').trim() || null;
    const trainingStart = (body.training_start_date || '').trim() || null;
    const trainingEnd = (body.training_end_date || '').trim() || null;
    const trainingTimeStart = (body.training_time_start || '').trim() || null;
    const trainingTimeEnd = (body.training_time_end || '').trim() || null;
    const lunchTimeStart = (body.lunch_time_start || '').trim() || null;
    const lunchTimeEnd = (body.lunch_time_end || '').trim() || null;
    const urlNcs = (body.url_ncs || '').trim() || null;
    const urlPlan = (body.url_plan || '').trim() || null;
    const urlDetailPlan = (body.url_detail_plan || '').trim() || null;
    const registeredAt = (body.registered_at || '').trim() || null;
    const recruitmentStatus = (body.recruitment_status || 'normal').trim() || 'normal';
    const representativeImageExposure = (body.representative_image_exposure || 'expose').trim() || 'expose';
    const recruitmentGracePeriod = typeof body.recruitment_grace_period === 'number' ? body.recruitment_grace_period : (parseInt(String(body.recruitment_grace_period || '0'), 10) || 0);
    const syllabusExposure = (body.syllabus_exposure || 'hide').trim() || 'hide';
    const mainSlideImageUrl = (body.main_slide_image_url || '').trim() || null;
    const courseListImageUrl = (body.course_list_image_url || '').trim() || null;
    const courseDetailDescription = (body.course_detail_description || '').trim() || null;
    const homepageExposed = body.homepage_exposed === true || body.homepage_exposed === 1 ? 1 : 0;
    const sessionName = (body.session_name || '').trim() || null;
    const accessCode = (body.access_code || '').trim() || null;

    const { DB } = c.env;
    const existing = await DB.prepare(
      'SELECT id FROM course_sessions WHERE approved_course_id = ? AND session_number = ?'
    )
      .bind(approvedCourseId, sessionNumber)
      .first();
    if (existing) return c.json({ success: false, error: '이미 같은 회차가 등록되어 있습니다' }, 400);

    try {
      await DB.prepare(
        `INSERT INTO course_sessions (
          approved_course_id, session_number, status, instructor_name, target_audience, days_of_week, location,
          training_start_date, training_end_date, training_time_start, training_time_end, lunch_time_start, lunch_time_end,
          url_ncs, url_plan, url_detail_plan, registered_at,
          recruitment_status, representative_image_exposure, recruitment_grace_period, syllabus_exposure,
          main_slide_image_url, course_list_image_url, course_detail_description, homepage_exposed, session_name, access_code, excluded_dates
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(approvedCourseId, sessionNumber, status, instructorName, targetAudience, daysOfWeek, location, trainingStart, trainingEnd, trainingTimeStart, trainingTimeEnd, lunchTimeStart, lunchTimeEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt, recruitmentStatus, representativeImageExposure, recruitmentGracePeriod, syllabusExposure, mainSlideImageUrl, courseListImageUrl, courseDetailDescription, homepageExposed, sessionName, accessCode, body.excluded_dates || null)
        .run();
    } catch (err: unknown) {
      const msg = String(err && typeof err === 'object' && 'message' in err ? (err as Error).message : err);
      if (/session_name|no such column/i.test(msg) && /session_name/i.test(msg)) {
        return c.json({ success: false, error: '회차별과정명을 저장하려면 DB 마이그레이션 0062를 적용하세요. (npm run db:migrate:prod)' }, 400);
      }
      if (/homepage_exposed|training_time_start|training_time_end|lunch_time_start|lunch_time_end|recruitment_status|representative_image_exposure|recruitment_grace_period|syllabus_exposure|main_slide_image_url|course_list_image_url|course_detail_description|no such column/i.test(msg)) {
        try {
          await DB.prepare(
            `INSERT INTO course_sessions (
              approved_course_id, session_number, status, instructor_name, target_audience, days_of_week, location,
              training_start_date, training_end_date, url_ncs, url_plan, url_detail_plan, registered_at,
              recruitment_status, representative_image_exposure, recruitment_grace_period, syllabus_exposure,
              main_slide_image_url, course_list_image_url, course_detail_description, session_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(approvedCourseId, sessionNumber, status, instructorName, targetAudience, daysOfWeek, location, trainingStart, trainingEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt, recruitmentStatus, representativeImageExposure, recruitmentGracePeriod, syllabusExposure, mainSlideImageUrl, courseListImageUrl, courseDetailDescription, sessionName)
            .run();
        } catch (errFallback: unknown) {
          const msgF = String(errFallback && typeof errFallback === 'object' && 'message' in errFallback ? (errFallback as Error).message : errFallback);
          if (/recruitment_status|representative_image_exposure|recruitment_grace_period|syllabus_exposure|main_slide_image_url|course_list_image_url|course_detail_description|no such column/i.test(msgF)) {
            try {
              await DB.prepare(
                `INSERT INTO course_sessions (
                  approved_course_id, session_number, status, instructor_name, target_audience, days_of_week, location,
                  training_start_date, training_end_date, url_ncs, url_plan, url_detail_plan, registered_at, session_name
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
              )
                .bind(approvedCourseId, sessionNumber, status, instructorName, targetAudience, daysOfWeek, location, trainingStart, trainingEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt, sessionName)
                .run();
            } catch (err2: unknown) {
              const msg2 = String(err2 && typeof err2 === 'object' && 'message' in err2 ? (err2 as Error).message : err2);
              if (/session_name|instructor_name|target_audience|days_of_week|location|no such column/i.test(msg2)) {
                await DB.prepare(
                  `INSERT INTO course_sessions (
                    approved_course_id, session_number, status, training_start_date, training_end_date,
                    url_ncs, url_plan, url_detail_plan, registered_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
                )
                  .bind(approvedCourseId, sessionNumber, status, trainingStart, trainingEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt)
                  .run();
              } else throw err2;
            }
          } else throw errFallback;
        }
      } else throw err;
    }

    const row: any = await DB.prepare(
      `SELECT s.id, s.approved_course_id, s.session_number, s.status,
              s.training_start_date, s.training_end_date, s.url_ncs, s.url_plan, s.url_detail_plan,
              s.registered_at, s.created_at, a.name as course_name, a.instructor_name, c.name as category_name
       FROM course_sessions s
       INNER JOIN approved_courses a ON a.id = s.approved_course_id
       LEFT JOIN course_categories c ON c.id = a.category_id
       ORDER BY s.id DESC LIMIT 1`
    ).first();

    // 신규 회차 개설 즉시 1:1 전용 LMS 과정(courses) 발급 및 lms_course_id 확정 연결
    if (row && row.id) {
      try {
        const dedicatedId = await ensureDedicatedLmsCourseForSession(DB, Number(row.id));
        if (dedicatedId) {
          row.lms_course_id = dedicatedId;
        }
      } catch (lmsErr) {
        console.error('Failed to auto-issue dedicated LMS course for session:', lmsErr);
      }

      const isExposed = body.homepage_exposed === undefined ? true : Boolean(body.homepage_exposed);
      if (isExposed) {
        const origin = (c.env.SITE_URL || SITE_ORIGIN).replace(/\/$/, '');
        const notifyUrls = ['/course-sessions', `/course-sessions/${row.id}`, '/sitemap.xml', '/rss.xml'];
        try {
          c.executionCtx.waitUntil(
            resolveIndexNowKey(c.env, DB).then((key) => submitIndexNow(origin, key, notifyUrls))
          );
        } catch {
          // executionCtx가 없는 환경(로컬 테스트 등)에서는 무시
        }
      }
    }

    return c.json({ success: true, data: row }, 201);
  } catch (e) {
    const errMsg = e && typeof e === 'object' && 'message' in e ? String((e as Error).message) : String(e);
    console.error('course-sessions create:', e);
    return c.json({ success: false, error: errMsg ? '등록 실패: ' + errMsg : '등록 실패' }, 500);
  }
});

/**
 * GET /api/course-sessions/:id
 */
app.get('/:id', authMiddleware, requireAdmin, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
    const { DB } = c.env;
    let row: Record<string, unknown> | null = null;
    try {
      row = await DB.prepare(
        `SELECT s.id, s.approved_course_id, s.session_number, s.session_name, s.status,
                s.training_start_date, s.training_end_date,
                s.training_time_start, s.training_time_end, s.lunch_time_start, s.lunch_time_end,
                s.url_ncs, s.url_plan, s.url_detail_plan,
                s.registered_at, s.created_at, s.target_audience, s.days_of_week, s.location,
                s.recruitment_status, s.representative_image_exposure, s.recruitment_grace_period,
                s.syllabus_exposure, s.main_slide_image_url, s.course_list_image_url, s.course_detail_description,
                s.homepage_exposed, s.access_code, s.instructor_name, s.excluded_dates,
                a.name as course_name, a.total_hours, a.instructor_name as approved_instructor_name, c.name as category_name
         FROM course_sessions s
         INNER JOIN approved_courses a ON a.id = s.approved_course_id
         LEFT JOIN course_categories c ON c.id = a.category_id
         WHERE s.id = ?`
      )
        .bind(id)
        .first() as Record<string, unknown> | null;
    } catch {
      try {
        row = await DB.prepare(
          `SELECT s.id, s.approved_course_id, s.session_number, s.status,
                  s.training_start_date, s.training_end_date, s.url_ncs, s.url_plan, s.url_detail_plan,
                  s.registered_at, s.created_at, s.target_audience, s.days_of_week, s.location, s.instructor_name,
                  a.name as course_name, a.total_hours, a.instructor_name as approved_instructor_name, c.name as category_name
           FROM course_sessions s
           INNER JOIN approved_courses a ON a.id = s.approved_course_id
           LEFT JOIN course_categories c ON c.id = a.category_id
           WHERE s.id = ?`
        )
          .bind(id)
          .first() as Record<string, unknown> | null;
      } catch {
        row = await DB.prepare(
          `SELECT s.id, s.approved_course_id, s.session_number, s.status,
                  s.training_start_date, s.training_end_date, s.url_ncs, s.url_plan, s.url_detail_plan,
                  s.registered_at, s.created_at, s.instructor_name, a.name as course_name, a.total_hours,
                  a.instructor_name as approved_instructor_name, c.name as category_name
           FROM course_sessions s
           INNER JOIN approved_courses a ON a.id = s.approved_course_id
           LEFT JOIN course_categories c ON c.id = a.category_id
           WHERE s.id = ?`
        )
          .bind(id)
          .first() as Record<string, unknown> | null;
      }
    }
    if (!row) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);
    return c.json({ success: true, data: row });
  } catch (e) {
    console.error('course-sessions get:', e);
    return c.json({ success: false, error: '조회 실패' }, 500);
  }
});

/**
 * PUT /api/course-sessions/:id
 */
app.put('/:id', authMiddleware, requireAdmin, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
    const body = await c.req.json<{
      status?: string;
      session_number?: number;
      instructor_name?: string;
      target_audience?: string | string[];
      days_of_week?: string | string[];
      location?: string;
      training_start_date?: string;
      training_end_date?: string;
      url_ncs?: string;
      url_plan?: string;
      url_detail_plan?: string;
      registered_at?: string;
      recruitment_status?: string;
      representative_image_exposure?: string;
      recruitment_grace_period?: number;
      syllabus_exposure?: string;
      main_slide_image_url?: string;
      course_list_image_url?: string;
      course_detail_description?: string;
      training_time_start?: string;
      training_time_end?: string;
      lunch_time_start?: string;
      lunch_time_end?: string;
      homepage_exposed?: number | boolean;
      session_name?: string;
      access_code?: string;
      excluded_dates?: string;
    }>();

    const { DB } = c.env;
    const existing = await DB.prepare('SELECT id, approved_course_id, session_number FROM course_sessions WHERE id = ?').bind(id).first<{
      id: number;
      approved_course_id: number;
      session_number: number | null;
    }>();
    if (!existing) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);

    let nextSessionNumber: number | undefined;
    if (body.session_number != null && String(body.session_number).trim() !== '') {
      const parsed = typeof body.session_number === 'number'
        ? body.session_number
        : parseInt(String(body.session_number), 10);
      if (!Number.isFinite(parsed) || parsed < 1) {
        return c.json({ success: false, error: '회차는 1 이상의 숫자여야 합니다' }, 400);
      }
      if (parsed !== existing.session_number) {
        const dup = await DB.prepare(
          'SELECT id FROM course_sessions WHERE approved_course_id = ? AND session_number = ? AND id != ?'
        ).bind(existing.approved_course_id, parsed, id).first();
        if (dup) return c.json({ success: false, error: '이미 같은 회차가 등록되어 있습니다' }, 400);
        nextSessionNumber = parsed;
      }
    }

    const status = (body.status && STATUS_VALUES.includes(body.status as any)) ? body.status : undefined;
    const sessionName = (body.session_name || '').trim() || null;
    const instructorName = (body.instructor_name || '').trim() || null;
    const targetAudience = Array.isArray(body.target_audience) ? body.target_audience.join(',') : (typeof body.target_audience === 'string' ? body.target_audience.trim() : null) || null;
    const daysOfWeek = Array.isArray(body.days_of_week) ? body.days_of_week.join(',') : (typeof body.days_of_week === 'string' ? body.days_of_week.trim() : null) || null;
    const location = (body.location || '').trim() || null;
    const trainingStart = (body.training_start_date || '').trim() || null;
    const trainingEnd = (body.training_end_date || '').trim() || null;
    const trainingTimeStart = (body.training_time_start || '').trim() || null;
    const trainingTimeEnd = (body.training_time_end || '').trim() || null;
    const lunchTimeStart = (body.lunch_time_start || '').trim() || null;
    const lunchTimeEnd = (body.lunch_time_end || '').trim() || null;
    const homepageExposed = body.homepage_exposed === true || body.homepage_exposed === 1 ? 1 : (body.homepage_exposed === false || body.homepage_exposed === 0 ? 0 : null);
    const urlNcs = (body.url_ncs || '').trim() || null;
    const urlPlan = (body.url_plan || '').trim() || null;
    const urlDetailPlan = (body.url_detail_plan || '').trim() || null;
    const registeredAt = (body.registered_at || '').trim() || null;
    const recruitmentStatus = (body.recruitment_status || '').trim() || null;
    const representativeImageExposure = (body.representative_image_exposure || '').trim() || null;
    const recruitmentGracePeriod = body.recruitment_grace_period != null ? (typeof body.recruitment_grace_period === 'number' ? body.recruitment_grace_period : parseInt(String(body.recruitment_grace_period), 10) || 0) : null;
    const syllabusExposure = (body.syllabus_exposure || '').trim() || null;
    const mainSlideImageUrl = (body.main_slide_image_url || '').trim() || null;
    const courseListImageUrl = (body.course_list_image_url || '').trim() || null;
    const courseDetailDescription = (body.course_detail_description || '').trim() || null;
    const accessCode = (body.access_code || '').trim() || null;

    try {
      await DB.prepare(
        `UPDATE course_sessions SET
          session_number = COALESCE(?, session_number),
          status = COALESCE(?, status), instructor_name = ?, target_audience = ?, days_of_week = ?, location = ?,
          training_start_date = ?, training_end_date = ?,
          training_time_start = ?, training_time_end = ?, lunch_time_start = ?, lunch_time_end = ?,
          url_ncs = ?, url_plan = ?, url_detail_plan = ?, registered_at = ?,
          recruitment_status = COALESCE(?, recruitment_status), representative_image_exposure = COALESCE(?, representative_image_exposure),
          recruitment_grace_period = COALESCE(?, recruitment_grace_period), syllabus_exposure = COALESCE(?, syllabus_exposure),
          main_slide_image_url = ?, course_list_image_url = ?, course_detail_description = ?,
          homepage_exposed = COALESCE(?, homepage_exposed), session_name = ?, access_code = ?, excluded_dates = ?
         WHERE id = ?`
      )
        .bind(nextSessionNumber ?? null, status ?? null, instructorName, targetAudience, daysOfWeek, location, trainingStart, trainingEnd, trainingTimeStart, trainingTimeEnd, lunchTimeStart, lunchTimeEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt, recruitmentStatus, representativeImageExposure, recruitmentGracePeriod, syllabusExposure, mainSlideImageUrl, courseListImageUrl, courseDetailDescription, homepageExposed ?? null, sessionName, accessCode, body.excluded_dates || null, id)
        .run();
    } catch (err: unknown) {
      const msg = String(err && typeof err === 'object' && 'message' in err ? (err as Error).message : err);
      if (/session_name|no such column/i.test(msg) && /session_name/i.test(msg)) {
        return c.json({ success: false, error: '회차별과정명을 저장하려면 DB 마이그레이션 0062를 적용하세요. (npm run db:migrate:prod)' }, 400);
      }
      if (/session_name|homepage_exposed|training_time_start|training_time_end|lunch_time_start|lunch_time_end|recruitment_status|representative_image_exposure|recruitment_grace_period|syllabus_exposure|main_slide_image_url|course_list_image_url|course_detail_description|no such column/i.test(msg)) {
        try {
          await DB.prepare(
            `UPDATE course_sessions SET
              session_number = COALESCE(?, session_number),
              status = COALESCE(?, status), instructor_name = ?, target_audience = ?, days_of_week = ?, location = ?,
              training_start_date = ?, training_end_date = ?,
              url_ncs = ?, url_plan = ?, url_detail_plan = ?, registered_at = ?,
              recruitment_status = COALESCE(?, recruitment_status), representative_image_exposure = COALESCE(?, representative_image_exposure),
              recruitment_grace_period = COALESCE(?, recruitment_grace_period), syllabus_exposure = COALESCE(?, syllabus_exposure),
              main_slide_image_url = ?, course_list_image_url = ?, course_detail_description = ?
             WHERE id = ?`
          )
            .bind(nextSessionNumber ?? null, status ?? null, instructorName, targetAudience, daysOfWeek, location, trainingStart, trainingEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt, recruitmentStatus, representativeImageExposure, recruitmentGracePeriod, syllabusExposure, mainSlideImageUrl, courseListImageUrl, courseDetailDescription, id)
            .run();
        } catch (err2: unknown) {
          const msg2 = String(err2 && typeof err2 === 'object' && 'message' in err2 ? (err2 as Error).message : err2);
          if (/instructor_name|target_audience|days_of_week|location|no such column/i.test(msg2)) {
            await DB.prepare(
              `UPDATE course_sessions SET
                session_number = COALESCE(?, session_number),
                status = COALESCE(?, status), training_start_date = ?, training_end_date = ?,
                url_ncs = ?, url_plan = ?, url_detail_plan = ?, registered_at = ?
               WHERE id = ?`
            )
              .bind(nextSessionNumber ?? null, status ?? null, trainingStart, trainingEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt, id)
              .run();
          } else throw err2;
        }
      } else throw err;
    }

    const row: any = await DB.prepare(
      `SELECT s.id, s.approved_course_id, s.session_number, s.status,
              s.training_start_date, s.training_end_date, s.url_ncs, s.url_plan, s.url_detail_plan,
              s.registered_at, s.created_at, a.name as course_name, a.instructor_name, c.name as category_name
       FROM course_sessions s
       INNER JOIN approved_courses a ON a.id = s.approved_course_id
       LEFT JOIN course_categories c ON c.id = a.category_id
       WHERE s.id = ?`
    )
      .bind(id)
      .first();

    if (row && row.id) {
      try {
        const dedicatedId = await ensureDedicatedLmsCourseForSession(DB, Number(row.id));
        if (dedicatedId) {
          row.lms_course_id = dedicatedId;
        }
      } catch (lmsErr) {
        console.error('Failed to sync dedicated LMS course on update:', lmsErr);
      }

      const isExposed = body.homepage_exposed === undefined ? true : Boolean(body.homepage_exposed);
      if (isExposed) {
        const origin = (c.env.SITE_URL || SITE_ORIGIN).replace(/\/$/, '');
        const notifyUrls = ['/course-sessions', `/course-sessions/${row.id}`, '/sitemap.xml', '/rss.xml'];
        try {
          c.executionCtx.waitUntil(
            resolveIndexNowKey(c.env, DB).then((key) => submitIndexNow(origin, key, notifyUrls))
          );
        } catch {
          // executionCtx가 없는 환경(로컬 테스트 등)에서는 무시
        }
      }
    }

    return c.json({ success: true, data: row });
  } catch (e) {
    console.error('course-sessions update:', e);
    return c.json({ success: false, error: '수정 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions/:id/verify-access
 * 회차 접근 코드(PIN) 검증
 */
app.post('/:id/verify-access', authMiddleware, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

    const body = await c.req.json<{ code: string }>();
    const code = body.code || '';
    if (!code) return c.json({ success: false, error: '코드를 입력하세요' }, 400);

    const { DB } = c.env;
    const session = await DB.prepare('SELECT access_code FROM course_sessions WHERE id = ?').bind(id).first<{ access_code: string }>();

    if (!session) {
      return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);
    }

    if (!session.access_code) {
      // 코드가 설정되지 않은 경우 누구나 통과 (또는 설정 필요 메시지?)
      // 여기서는 "설정되지 않음 = 인증 불필요" 로 간주하여 성공 처리
      return c.json({ success: true, verified: true });
    }

    if (session.access_code === code.trim()) {
      return c.json({ success: true, verified: true });
    } else {
      return c.json({ success: false, error: '코드가 올바르지 않습니다' }, 401);
    }
  } catch (e) {
    console.error('verify-access error:', e);
    return c.json({ success: false, error: '인증 중 오류가 발생했습니다' }, 500);
  }
});

/**
 * PATCH /api/course-sessions/:id
 * 홈페이지 노출 여부만 변경 (목록에서 등록/삭제용)
 */
app.patch('/:id', authMiddleware, requireAdmin, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
    const body = await c.req.json<{ homepage_exposed?: number | boolean }>();
    const val = body.homepage_exposed === true || body.homepage_exposed === 1 ? 1 : 0;
    const { DB } = c.env;
    const existing = await DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);
    try {
      await DB.prepare('UPDATE course_sessions SET homepage_exposed = ? WHERE id = ?').bind(val, id).run();
    } catch (e) {
      if (!/homepage_exposed|no such column/i.test(String((e as Error)?.message ?? e))) throw e;
      return c.json({ success: false, error: '홈페이지 노출 컬럼이 없습니다. 마이그레이션 0061을 적용하세요.' }, 400);
    }
    return c.json({ success: true, data: { homepage_exposed: val } });
  } catch (e) {
    console.error('course-sessions patch:', e);
    return c.json({ success: false, error: '수정 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions/:id/copy
 * 회차별 과정 복사
 */
app.post('/:id/copy', authMiddleware, requireAdmin, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

    const body = await c.req.json<{
      new_session_name: string;
      copy_options: {
        schedule: boolean;
        plan: boolean;
        ncs: boolean;
      };
    }>();

    const { new_session_name, copy_options } = body;
    if (!new_session_name) return c.json({ success: false, error: '새 회차명을 입력하세요' }, 400);

    const { DB } = c.env;

    // 1. 원본 회차 조회
    const source = await DB.prepare('SELECT * FROM course_sessions WHERE id = ?').bind(id).first<any>();
    if (!source) return c.json({ success: false, error: '복사할 회차를 찾을 수 없습니다' }, 404);

    // 2. 새 회차 번호 계산 (같은 승인과정 내 최대 회차 + 1)
    const maxRow = await DB.prepare('SELECT MAX(session_number) as max_num FROM course_sessions WHERE approved_course_id = ?')
      .bind(source.approved_course_id).first<{ max_num: number }>();
    const newSessionNumber = (maxRow?.max_num || 0) + 1;

    // 3. 복사할 데이터 준비
    const approvedCourseId = source.approved_course_id;
    const status = 'recruiting';
    const instructorName = source.instructor_name;
    const location = source.location;
    const targetAudience = source.target_audience;

    // 옵션에 따른 복사
    const daysOfWeek = copy_options.schedule ? source.days_of_week : null;
    const trainingTimeStart = copy_options.schedule ? source.training_time_start : null;
    const trainingTimeEnd = copy_options.schedule ? source.training_time_end : null;
    const lunchTimeStart = copy_options.schedule ? source.lunch_time_start : null;
    const lunchTimeEnd = copy_options.schedule ? source.lunch_time_end : null;

    // 날짜는 초기화 (새로운 기수이므로)
    const trainingStart = null;
    const trainingEnd = null;

    const urlNcs = copy_options.ncs ? source.url_ncs : null;
    const urlPlan = copy_options.plan ? source.url_plan : null;
    const urlDetailPlan = copy_options.plan ? source.url_detail_plan : null;
    const courseDetailDescription = copy_options.plan ? source.course_detail_description : null;

    // 기타 설정 복사
    const recruitmentStatus = source.recruitment_status || 'normal';
    const representativeImageExposure = source.representative_image_exposure || 'expose';
    const recruitmentGracePeriod = source.recruitment_grace_period || 0;
    const syllabusExposure = source.syllabus_exposure || 'hide';
    const homepageExposed = source.homepage_exposed; // 홈페이지 노출여부는 그대로 복사할지? 보통은 신규 등록시 노출 안함이 안전하지만, "복사"의 의미상 설정값 유지.

    const mainSlideImageUrl = source.main_slide_image_url;
    const courseListImageUrl = source.course_list_image_url;

    const registeredAt = new Date().toISOString().split('T')[0]; // 오늘 날짜

    // 4. 삽입 실행
    let newSessionId: number | null = null;
    try {
      const result = await DB.prepare(
        `INSERT INTO course_sessions (
          approved_course_id, session_number, session_name, status, instructor_name, target_audience, days_of_week, location,
          training_start_date, training_end_date, training_time_start, training_time_end, lunch_time_start, lunch_time_end,
          url_ncs, url_plan, url_detail_plan, registered_at,
          recruitment_status, representative_image_exposure, recruitment_grace_period, syllabus_exposure,
          main_slide_image_url, course_list_image_url, course_detail_description, homepage_exposed
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(approvedCourseId, newSessionNumber, new_session_name, status, instructorName, targetAudience, daysOfWeek, location,
          trainingStart, trainingEnd, trainingTimeStart, trainingTimeEnd, lunchTimeStart, lunchTimeEnd,
          urlNcs, urlPlan, urlDetailPlan, registeredAt,
          recruitmentStatus, representativeImageExposure, recruitmentGracePeriod, syllabusExposure,
          mainSlideImageUrl, courseListImageUrl, courseDetailDescription, homepageExposed)
        .run();
      newSessionId = result.meta.last_row_id;
    } catch (err: unknown) {
      const msg = String(err && typeof err === 'object' && 'message' in err ? (err as Error).message : err);
      // Fallback for missing columns (older schema compatibility)
      if (/homepage_exposed|training_time_start|training_time_end|lunch_time_start|lunch_time_end|recruitment_status|representative_image_exposure|recruitment_grace_period|syllabus_exposure|main_slide_image_url|course_list_image_url|course_detail_description|no such column/i.test(msg)) {
        try {
          const result2 = await DB.prepare(
            `INSERT INTO course_sessions (
              approved_course_id, session_number, session_name, status, instructor_name, target_audience, days_of_week, location,
              training_start_date, training_end_date, url_ncs, url_plan, url_detail_plan, registered_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
            .bind(approvedCourseId, newSessionNumber, new_session_name, status, instructorName, targetAudience, daysOfWeek, location,
              trainingStart, trainingEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt)
            .run();
          newSessionId = result2.meta.last_row_id;
        } catch (err2: unknown) {
          const msg2 = String(err2 && typeof err2 === 'object' && 'message' in err2 ? (err2 as Error).message : err2);
          if (/instructor_name|target_audience|days_of_week|location|no such column/i.test(msg2)) {
            const result3 = await DB.prepare(
              `INSERT INTO course_sessions (
                    approved_course_id, session_number, status, training_start_date, training_end_date,
                    url_ncs, url_plan, url_detail_plan, registered_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
              .bind(approvedCourseId, newSessionNumber, status, trainingStart, trainingEnd, urlNcs, urlPlan, urlDetailPlan, registeredAt)
              .run();
            newSessionId = result3.meta.last_row_id;
          } else {
            throw err2;
          }
        }
      } else {
        throw err;
      }
    }

    // 원본 lms_course_id / 훈련일지를 공유하지 않도록 회차 전용 LMS 과정을 즉시 생성
    let lmsCourseId: number | null = null;
    if (newSessionId != null) {
      try {
        lmsCourseId = await ensureDedicatedLmsCourseForSession(DB, Number(newSessionId));
      } catch (linkErr) {
        console.error('course-sessions copy ensure dedicated LMS:', linkErr);
      }
    }

    return c.json({
      success: true,
      message: '복사되었습니다',
      new_session_id: newSessionId,
      lms_course_id: lmsCourseId,
    });
  } catch (e) {
    const errMsg = e && typeof e === 'object' && 'message' in e ? String((e as Error).message) : String(e);
    console.error('course-sessions copy:', e);
    return c.json({ success: false, error: '복사 실패: ' + errMsg }, 500);
  }
});

/**
 * DELETE /api/course-sessions/:id
 */
app.delete('/:id', authMiddleware, requireAdmin, async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
    const { DB } = c.env;
    const existing = await DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(id).first();
    if (!existing) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);
    await DB.prepare('DELETE FROM course_sessions WHERE id = ?').bind(id).run();
    return c.json({ success: true, message: '삭제되었습니다' });
  } catch (e) {
    console.error('course-sessions delete:', e);
    return c.json({ success: false, error: '삭제 실패' }, 500);
  }
});

/**
 * GET /api/course-sessions/:id/enrollments
 * 회차별 등록된 수강생 목록
 */
app.get('/:id/enrollments', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 회차 ID' }, 400);
    const { DB } = c.env;
    const session = await DB.prepare('SELECT id, approved_course_id, session_number, session_name FROM course_sessions WHERE id = ?').bind(id).first();
    if (!session) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);

    const { results } = await DB.prepare(
      `SELECT e.id, e.session_id, e.user_id, e.status, e.enrolled_at,
              u.name, u.phone, u.email,
              (SELECT COUNT(*) FROM attendance_logs al WHERE al.enrollment_id = e.id AND ${attendanceKindSql('al', 'session')}) AS attendance_count
       FROM course_session_enrollments e
       INNER JOIN users u ON u.id = e.user_id
       WHERE e.session_id = ? AND e.status IN ('approved', 'enrolled')
       ORDER BY u.name ASC, e.enrolled_at ASC`
    ).bind(id).all();

    const { results: dropped } = await DB.prepare(
      `SELECT e.id, e.session_id, e.user_id, e.status, e.enrolled_at, e.dropped_at, e.drop_reason, e.drop_memo,
              u.name, u.phone, u.email,
              (SELECT COUNT(*) FROM attendance_logs al WHERE al.enrollment_id = e.id AND ${attendanceKindSql('al', 'session')}) AS attendance_count
       FROM course_session_enrollments e
       INNER JOIN users u ON u.id = e.user_id
       WHERE e.session_id = ? AND e.status = 'dropped'
       ORDER BY e.dropped_at DESC, u.name ASC`
    ).bind(id).all();

    return c.json({ success: true, data: results || [], dropped: dropped || [], drop_reasons: DROP_REASONS, session });
  } catch (e) {
    console.error('course-sessions enrollments list:', e);
    return c.json({ success: false, error: '수강생 목록 조회 실패' }, 500);
  }
});

/**
 * GET /api/course-sessions/:id/enrollment-candidates
 * 회차에 등록할 수 있는 전체 수강생 회원 (이 회차 수강 중·중도탈락 및 정지 계정 제외)
 */
app.get('/:id/enrollment-candidates', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 회차 ID' }, 400);
    const { DB } = c.env;
    const { results } = await DB.prepare(
      `SELECT u.id, u.name, u.phone, u.email, u.created_at, u.status AS account_status, d.status AS journey_status,
              (SELECT a.name || ' ' || cs.session_number || '회차'
                 FROM course_session_enrollments cse
                 JOIN course_sessions cs ON cs.id = cse.session_id
                 JOIN approved_courses a ON a.id = cs.approved_course_id
                WHERE cse.user_id = u.id AND cse.status IN ('enrolled', 'approved') AND cs.status <> 'closed'
                ORDER BY cs.training_start_date DESC LIMIT 1) AS current_course
       FROM users u
       LEFT JOIN hrd_student_details d ON d.user_id = u.id
       WHERE u.role = 'student'
         AND COALESCE(u.status, '') <> 'suspended'
         AND NOT EXISTS (
           SELECT 1 FROM course_session_enrollments x
           WHERE x.session_id = ? AND x.user_id = u.id AND x.status IN ('enrolled', 'approved', 'dropped')
         )
       ORDER BY u.created_at DESC, u.id DESC`
    ).bind(id).all();
    return c.json({ success: true, data: results || [] });
  } catch (e) {
    console.error('course-sessions enrollment candidates:', e);
    return c.json({ success: false, error: '수강생 목록 조회 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions/:id/enrollments
 * 회차에 수강생 등록 (user_ids 배열)
 */
app.post('/:id/enrollments', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 회차 ID' }, 400);
    const body = await c.req.json<{ user_ids: number[] }>();
    const userIds = Array.isArray(body.user_ids) ? body.user_ids : [];
    if (userIds.length === 0) return c.json({ success: false, error: '등록할 수강생을 선택하세요' }, 400);

    const { DB } = c.env;
    const session = await DB.prepare('SELECT id FROM course_sessions WHERE id = ?').bind(id).first();
    if (!session) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);

    let added = 0;
    for (const userId of userIds) {
      const uid = parseInt(String(userId), 10);
      if (isNaN(uid)) continue;
      // 같은 회차에서 중도탈락했던 훈련생은 기존 기록을 다시 수강 중으로 되돌림 (출결 이력 유지)
      const rejoined = await DB.prepare(
        `UPDATE course_session_enrollments SET status = 'enrolled', dropped_at = NULL, drop_reason = NULL, drop_memo = NULL
         WHERE session_id = ? AND user_id = ? AND status = 'dropped'`
      ).bind(id, uid).run();
      let joined = (rejoined.meta?.changes ?? 0) > 0;
      if (!joined) {
        try {
          await DB.prepare(
            'INSERT INTO course_session_enrollments (session_id, user_id, status) VALUES (?, ?, ?)'
          ).bind(id, uid, 'enrolled').run();
          joined = true;
        } catch (_) {
          // UNIQUE violation = already enrolled, skip
        }
      }
      if (joined) {
        added++;
        // 여정 자동화: 과정 배정 시 집중 훈련으로 전환 — 수료 완료·중도탈락 후 재수강 포함
        await DB.prepare(
          `UPDATE hrd_student_details SET status = 'learning' WHERE user_id = ? AND (status IS NULL OR status IN ('consulting', 'registered', 'completed', 'dropout'))`
        ).bind(uid).run();
      }
    }
    return c.json({ success: true, message: `${added}명 등록되었습니다`, added });
  } catch (e) {
    console.error('course-sessions enrollments add:', e);
    return c.json({ success: false, error: '수강생 등록 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions/:id/enrollments/send-pin
 * 등록 수강생에게 강의실 PIN 안내 메일
 */
app.post('/:id/enrollments/send-pin', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    if (isNaN(id)) return c.json({ success: false, error: '잘못된 회차 ID' }, 400);
    const body: { user_ids?: (number | string)[] } = await c.req
      .json<{ user_ids?: (number | string)[] }>()
      .catch(() => ({}));
    const { DB } = c.env;
    const session = await DB.prepare(
      `SELECT s.id, s.session_number, s.session_name, s.access_code, a.name as course_name
       FROM course_sessions s
       LEFT JOIN approved_courses a ON a.id = s.approved_course_id
       WHERE s.id = ?`
    ).bind(id).first<{ id: number; session_number: number | null; session_name: string | null; access_code: string | null; course_name: string | null }>();
    if (!session) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);
    const pin = String(session.access_code || '').trim();
    if (!pin) return c.json({ success: false, error: '이 회차에 접근 인증 코드(PIN)가 없습니다. 먼저 PIN을 저장하세요.' }, 400);

    const filterIds = Array.isArray(body.user_ids)
      ? body.user_ids.map((n: number | string) => parseInt(String(n), 10)).filter((n: number) => !isNaN(n))
      : [];
    let sql = `SELECT u.id, u.name, u.email
               FROM course_session_enrollments e
               INNER JOIN users u ON u.id = e.user_id
               WHERE e.session_id = ? AND e.status IN ('approved', 'enrolled')`;
    const params: (string | number)[] = [id];
    if (filterIds.length) {
      sql += ` AND u.id IN (${filterIds.map(() => '?').join(',')})`;
      params.push(...filterIds);
    }
    const { results } = await DB.prepare(sql).bind(...params).all<{ id: number; name: string; email: string | null }>();
    const targets = (results || []).filter((u) => String(u.email || '').includes('@')).slice(0, 120);
    if (!targets.length) return c.json({ success: false, error: '이메일이 있는 수강생이 없습니다' }, 400);

    const baseUrl = String(c.env.SITE_URL || 'https://3dcookiehd.com').replace(/\/$/, '');
    const courseLabel = [session.course_name, session.session_number != null ? `${session.session_number}회차` : '', session.session_name].filter(Boolean).join(' ');
    let sent = 0;
    let failed = 0;
    for (const user of targets) {
      const result = await sendClassroomPinEmail(
        c.env,
        String(user.email),
        user.name || '수강생',
        courseLabel,
        pin,
        `${baseUrl}/student/classroom/${id}`,
        `${baseUrl}/login`
      );
      if (result.ok) sent += 1;
      else failed += 1;
    }
    return c.json({ success: sent > 0, sent, failed, total: targets.length, error: sent === 0 ? '이메일 발송에 실패했습니다. 메일 설정을 확인하세요.' : undefined });
  } catch (e) {
    console.error('course-sessions send-pin:', e);
    return c.json({ success: false, error: 'PIN 안내 메일 발송에 실패했습니다' }, 500);
  }
});

/**
 * POST /api/course-sessions/:id/enrollments/:userId/dropout
 * 중도탈락 처리: 수강 기록·출결은 남기고 탈락일·사유 기록, 여정 상태 재계산
 */
app.post('/:id/enrollments/:userId/dropout', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const userId = parseInt(c.req.param('userId'), 10);
    if (isNaN(id) || isNaN(userId)) return c.json({ success: false, error: '잘못된 ID' }, 400);
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const reason = String(body.reason || '');
    if (!DROP_REASONS[reason]) return c.json({ success: false, error: '중도포기 사유를 선택하세요' }, 400);
    const kstToday = new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const droppedAt = /^\d{4}-\d{2}-\d{2}$/.test(String(body.dropped_at || '')) ? String(body.dropped_at) : kstToday;
    const memo = String(body.memo || '').trim().slice(0, 500) || null;

    const { DB } = c.env;
    const res = await DB.prepare(
      `UPDATE course_session_enrollments SET status = 'dropped', dropped_at = ?, drop_reason = ?, drop_memo = ?
       WHERE session_id = ? AND user_id = ? AND status IN ('enrolled', 'approved')`
    ).bind(droppedAt, reason, memo, id, userId).run();
    if ((res.meta?.changes ?? 0) === 0) return c.json({ success: false, error: '이 회차에 수강 중인 기록이 없습니다' }, 404);
    await recomputeJourneyAfterLeave(DB, userId);
    return c.json({ success: true, message: '중도포기(중도탈락)로 처리했습니다' });
  } catch (e) {
    console.error('course-sessions enrollments dropout:', e);
    return c.json({ success: false, error: '중도탈락 처리 실패' }, 500);
  }
});

/**
 * POST /api/course-sessions/:id/enrollments/:userId/restore
 * 중도탈락 취소 (다시 수강 중으로)
 */
app.post('/:id/enrollments/:userId/restore', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const userId = parseInt(c.req.param('userId'), 10);
    if (isNaN(id) || isNaN(userId)) return c.json({ success: false, error: '잘못된 ID' }, 400);
    const { DB } = c.env;
    const res = await DB.prepare(
      `UPDATE course_session_enrollments SET status = 'enrolled', dropped_at = NULL, drop_reason = NULL, drop_memo = NULL
       WHERE session_id = ? AND user_id = ? AND status = 'dropped'`
    ).bind(id, userId).run();
    if ((res.meta?.changes ?? 0) === 0) return c.json({ success: false, error: '중도탈락 기록이 없습니다' }, 404);
    await DB.prepare(
      `UPDATE hrd_student_details SET status = 'learning', updated_at = CURRENT_TIMESTAMP WHERE user_id = ? AND status = 'dropout'`
    ).bind(userId).run();
    await syncStudentCompletionStatus(DB, [userId]);
    return c.json({ success: true, message: '수강 중으로 되돌렸습니다' });
  } catch (e) {
    console.error('course-sessions enrollments restore:', e);
    return c.json({ success: false, error: '복귀 처리 실패' }, 500);
  }
});

/**
 * DELETE /api/course-sessions/:id/enrollments/:userId
 * 등록 취소(완전 삭제): 수강 배정 및 해당 회차 출결·설문·평가 등 연관 기록을 모두 삭제해 자료가 남지 않도록 함
 * - ?force=1 또는 body.force=true 지정 시 출결 기록이 있거나 이미 중도포기된 상태여도 일괄 삭제
 */
app.delete('/:id/enrollments/:userId', authMiddleware, requireRole('admin', 'teacher', 'instructor'), async (c) => {
  try {
    const id = parseInt(c.req.param('id'), 10);
    const userId = parseInt(c.req.param('userId'), 10);
    if (isNaN(id) || isNaN(userId)) return c.json({ success: false, error: '잘못된 ID' }, 400);
    const forceParam = String(c.req.query('force') || '').toLowerCase();
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>));
    const force =
      forceParam === '1' ||
      forceParam === 'true' ||
      body?.force === true ||
      body?.force === 1 ||
      String(body?.force || '') === '1';

    const { DB } = c.env;
    const enrollment = await DB.prepare(
      'SELECT id, status FROM course_session_enrollments WHERE session_id = ? AND user_id = ?'
    ).bind(id, userId).first<{ id: number; status: string }>();
    if (!enrollment) return c.json({ success: false, error: '등록 기록이 없습니다' }, 404);

    const logs = await DB.prepare(
      `SELECT COUNT(*) AS n FROM attendance_logs WHERE enrollment_id = ? AND ${attendanceKindSql('', 'session')}`
    ).bind(enrollment.id).first<{ n: number }>();
    const attendanceCount = Number(logs?.n ?? 0);
    if (!force && attendanceCount > 0) {
      return c.json({
        success: false,
        code: 'HAS_ATTENDANCE',
        attendance_count: attendanceCount,
        error: `출결 기록(${attendanceCount}건)이 있습니다. 기록을 보존하려면 [중도포기]를, 기록까지 모두 삭제하려면 [등록 취소(완전 삭제)]를 선택하세요.`,
      }, 409);
    }

    const safeRun = async (sql: string, ...binds: (string | number | null)[]) => {
      try {
        await DB.prepare(sql).bind(...binds).run();
      } catch (err) {
        const msg = String((err as Error)?.message ?? err);
        if (!/no such table|no such column/i.test(msg)) throw err;
      }
    };

    // 1) 회차 출결 기록 삭제 (코어 테이블)
    await DB.prepare(
      `DELETE FROM attendance_logs WHERE enrollment_id = ? AND ${attendanceKindSql('', 'session')}`
    ).bind(enrollment.id).run();

    // 2) 회차 직접 귀속 기록 삭제 (사전평가 CBT 제출, 회차별 설문 응답)
    await safeRun('DELETE FROM ncs_cbt_submissions WHERE session_id = ? AND user_id = ?', id, userId);
    await safeRun(
      `DELETE FROM survey_answers WHERE response_id IN (
         SELECT sr.id FROM survey_responses sr
         INNER JOIN surveys s ON s.id = sr.survey_id
         WHERE s.session_id = ? AND sr.student_id = ?
       )`,
      id,
      userId
    );
    await safeRun(
      'DELETE FROM survey_responses WHERE student_id = ? AND survey_id IN (SELECT id FROM surveys WHERE session_id = ?)',
      userId,
      id
    );

    // 3) 이 회차가 단독으로 소유한 전용 lms_course_id가 있다면 해당 과정 귀속 평가·과제·시험·설문·레거시 수강 기록도 함께 정리
    const sessionRow = await DB.prepare('SELECT lms_course_id FROM course_sessions WHERE id = ?')
      .bind(id)
      .first<{ lms_course_id: number | null }>();
    if (sessionRow?.lms_course_id != null) {
      const sharedRow = await DB.prepare('SELECT COUNT(*) AS n FROM course_sessions WHERE lms_course_id = ?')
        .bind(sessionRow.lms_course_id)
        .first<{ n: number }>();
      if (Number(sharedRow?.n ?? 0) === 1) {
        const lmsCourseId = sessionRow.lms_course_id;
        await safeRun(
          `DELETE FROM survey_answers WHERE response_id IN (
             SELECT sr.id FROM survey_responses sr
             INNER JOIN surveys s ON s.id = sr.survey_id
             WHERE s.course_id = ? AND sr.student_id = ?
           )`,
          lmsCourseId,
          userId
        );
        await safeRun(
          'DELETE FROM survey_responses WHERE student_id = ? AND survey_id IN (SELECT id FROM surveys WHERE course_id = ?)',
          userId,
          lmsCourseId
        );
        await safeRun(
          'DELETE FROM ncs_evidence WHERE student_id = ? AND plan_id IN (SELECT id FROM ncs_evaluation_plans WHERE course_id = ?)',
          userId,
          lmsCourseId
        );
        await safeRun(
          'DELETE FROM ncs_evaluation_results WHERE student_id = ? AND plan_id IN (SELECT id FROM ncs_evaluation_plans WHERE course_id = ?)',
          userId,
          lmsCourseId
        );
        await safeRun(
          `DELETE FROM exam_answers WHERE submission_id IN (
             SELECT es.id FROM exam_submissions es
             INNER JOIN exams ex ON ex.id = es.exam_id
             WHERE ex.course_id = ? AND es.student_id = ?
           )`,
          lmsCourseId,
          userId
        );
        await safeRun(
          'DELETE FROM exam_submissions WHERE student_id = ? AND exam_id IN (SELECT id FROM exams WHERE course_id = ?)',
          userId,
          lmsCourseId
        );
        await safeRun(
          'DELETE FROM assignment_submissions WHERE student_id = ? AND assignment_id IN (SELECT id FROM assignments WHERE course_id = ?)',
          userId,
          lmsCourseId
        );
        await safeRun(
          `DELETE FROM attendance_logs WHERE enrollment_id IN (
             SELECT id FROM enrollments WHERE course_id = ? AND user_id = ?
           ) AND ${attendanceKindSql('', 'course')}`,
          lmsCourseId,
          userId
        );
        await safeRun('DELETE FROM enrollments WHERE course_id = ? AND user_id = ?', lmsCourseId, userId);
      }
    }

    // 4) 회차 수강 배정 레코드 삭제 및 훈련생 여정 상태 재계산 (회원 계정은 유지)
    await DB.prepare('DELETE FROM course_session_enrollments WHERE id = ?').bind(enrollment.id).run();
    await recomputeJourneyAfterLeave(DB, userId);

    return c.json({
      success: true,
      message: '등록이 취소되어 해당 회차의 모든 기록이 삭제되었습니다.',
      deleted_attendance_count: attendanceCount,
    });
  } catch (e) {
    console.error('course-sessions enrollments delete:', e);
    return c.json({ success: false, error: '등록 취소 처리 실패' }, 500);
  }
});



export default app;
