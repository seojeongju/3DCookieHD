import { Hono } from 'hono';
import type { Bindings, JWTPayload, Course, Enrollment } from '../types';
import { authMiddleware, requireRole, requireAdmin } from '../middleware/auth';
import { isRegisteredLmsCourseId } from '../lib/lmsCourseContext';
import { attendanceKindSql } from '../utils/attendance_enrollment';
import { DROP_REASONS } from '../utils/enrollment_dropout';

const app = new Hono<{ Bindings: Bindings; Variables: { user: JWTPayload } }>();

// ============================================
// 수강 신청 목록 조회
// GET /api/enrollments
// type=hrd: course_id 는 LMS courses.id(우선) 또는 course_sessions.id. 제목 매칭 없이 lms_course_id 로 회차 확정
// ============================================
app.get('/', authMiddleware, async (c) => {
  try {
    const { DB } = c.env;
    const user = c.get('user');

    // 쿼리 파라미터
    const page = parseInt(c.req.query('page') || '1');
    const limit = parseInt(c.req.query('limit') || '10');
    const status = c.req.query('status'); // pending, approved, rejected, completed, cancelled
    const courseId = c.req.query('course_id'); // 과정별 필터링 (legacy: courses.id / HRD: approved_courses.id)
    const userIdQuery = c.req.query('user_id'); // 관리자용 사용자 필터
    const typeHrd = c.req.query('type') === 'hrd';
    const offset = (page - 1) * limit;

    // 관리자/강사: 사용자별 전체 수강과정(legacy + HRD 회차) 조회
    // 수강후기 작성자 선택 모달에서 사용
    if (userIdQuery && (user.role === 'admin' || user.role === 'teacher')) {
      const userId = parseInt(String(userIdQuery), 10);
      if (!userId) {
        return c.json({ success: true, data: [], pagination: { page, limit, total: 0, totalPages: 0 } });
      }

      // legacy enrollments
      let legacyQuery = `
        SELECT
          e.id,
          e.user_id,
          e.course_id,
          NULL as session_id,
          NULL as approved_course_id,
          NULL as lms_course_id,
          e.status,
          e.enrolled_at,
          u.name as user_name,
          u.email as user_email,
          u.phone as user_phone,
          c.title as course_title,
          c.category as course_category,
          c.thumbnail_url as course_thumbnail,
          c.start_date as course_start_date,
          c.end_date as course_end_date,
          cam.name as campus_name
        FROM enrollments e
        LEFT JOIN users u ON e.user_id = u.id
        LEFT JOIN courses c ON e.course_id = c.id
        LEFT JOIN campuses cam ON c.campus_id = cam.id
        WHERE e.user_id = ?
      `;
      const legacyParams: any[] = [userId];
      if (user.role === 'teacher') {
        legacyQuery += ' AND c.teacher_id = ?';
        legacyParams.push(user.userId);
      }
      const legacyRows = await DB.prepare(legacyQuery).bind(...legacyParams).all();

      // HRD course session enrollments
      let hrdQuery = `
        SELECT
          cse.id,
          cse.user_id,
          COALESCE(cs.lms_course_id, cs.approved_course_id) as course_id,
          cs.id as session_id,
          cs.approved_course_id as approved_course_id,
          cs.lms_course_id as lms_course_id,
          CASE
            WHEN cse.status = 'enrolled' THEN 'approved'
            ELSE cse.status
          END as status,
          cse.enrolled_at,
          u.name as user_name,
          u.email as user_email,
          u.phone as user_phone,
          (a.name || ' (' || cs.session_number || '회차)' || CASE WHEN cs.session_name IS NOT NULL AND cs.session_name != '' THEN (' - ' || cs.session_name) ELSE '' END) as course_title,
          '국비지원' as course_category,
          NULL as course_thumbnail,
          cs.training_start_date as course_start_date,
          cs.training_end_date as course_end_date,
          NULL as campus_name
        FROM course_session_enrollments cse
        INNER JOIN users u ON cse.user_id = u.id
        INNER JOIN course_sessions cs ON cse.session_id = cs.id
        INNER JOIN approved_courses a ON cs.approved_course_id = a.id
        WHERE cse.user_id = ?
      `;
      const hrdParams: any[] = [userId];
      if (user.role === 'teacher') {
        hrdQuery += `
          AND EXISTS (
            SELECT 1 FROM session_timetable st
            WHERE st.session_id = cs.id AND st.instructor_id = ?
          )
        `;
        hrdParams.push(user.userId);
      }
      const hrdRows = await DB.prepare(hrdQuery).bind(...hrdParams).all();

      const merged = [...(legacyRows.results || []), ...(hrdRows.results || [])]
        .sort((a: any, b: any) => {
          const ta = a?.enrolled_at ? Date.parse(String(a.enrolled_at)) : 0;
          const tb = b?.enrolled_at ? Date.parse(String(b.enrolled_at)) : 0;
          return tb - ta;
        });
      const total = merged.length;
      const paged = merged.slice(offset, offset + limit);

      return c.json({
        success: true,
        data: paged,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
      });
    }

    // HRD: LMS는 course_id=courses.id 인 경우가 대부분. session.id·approved_courses.id 와 숫자 충돌 시 엉뚱한 회차 방지 (courses.ts type=hrd 와 동일 순서)
    if ((typeHrd || Boolean(c.req.query('session_id'))) && courseId && (user.role === 'admin' || user.role === 'teacher')) {
      const courseIdNum = parseInt(String(courseId), 10);
      if (isNaN(courseIdNum)) {
        return c.json({ success: true, data: [], pagination: { page, limit, total: 0, totalPages: 0 } });
      }
      const search = (c.req.query('search') || '').trim();

      let asSession: { id: number; approved_course_id: number } | null = null;
      let isLmsCourse = false;

      // session_id 쿼리가 명시되면 해석 없이 해당 회차 직접 사용 (PK 충돌 방지)
      const explicitSessionId = c.req.query('session_id');
      const explicitSid = explicitSessionId != null && String(explicitSessionId).trim() !== ''
        ? parseInt(String(explicitSessionId), 10)
        : NaN;

      if (Number.isFinite(explicitSid) && explicitSid >= 1) {
        asSession = await DB.prepare('SELECT id, approved_course_id FROM course_sessions WHERE id = ?')
          .bind(explicitSid)
          .first<{ id: number; approved_course_id: number }>();
      } else {
        isLmsCourse = await isRegisteredLmsCourseId(DB, courseIdNum);

        if (isLmsCourse) {
          asSession = await DB.prepare(
            `SELECT id, approved_course_id FROM course_sessions
             WHERE lms_course_id = ?
             ORDER BY COALESCE(session_number, 999999) ASC, id ASC
             LIMIT 1`
          )
            .bind(courseIdNum)
            .first<{ id: number; approved_course_id: number }>();
        } else {
          asSession = await DB.prepare('SELECT id, approved_course_id FROM course_sessions WHERE id = ?')
            .bind(courseIdNum)
            .first<{ id: number; approved_course_id: number }>();
        }
      }

      if (asSession?.id != null) {
        // 해당 회차(session_id) 수강생 조회 (approved, enrolled, completed)
        const summaryRow = await DB.prepare(`
          SELECT
            COUNT(CASE WHEN cse.status IN ('approved', 'enrolled', 'completed', 'pending') THEN 1 END) as total,
            COUNT(CASE WHEN cse.status IN ('approved', 'enrolled') THEN 1 END) as approved,
            COUNT(CASE WHEN cse.status = 'pending' THEN 1 END) as pending,
            COUNT(CASE WHEN cse.status = 'completed' THEN 1 END) as completed
          FROM course_session_enrollments cse
          INNER JOIN users u ON cse.user_id = u.id
          WHERE cse.session_id = ?
        `).bind(asSession.id).first<{ total: number; approved: number; pending: number; completed: number }>();

        let countQuery = `
          SELECT COUNT(*) as total FROM course_session_enrollments cse
          INNER JOIN users u ON cse.user_id = u.id
          WHERE cse.session_id = ? AND cse.status IN ('approved', 'enrolled', 'completed')
        `;
        const countParams: any[] = [asSession.id];
        if (search) {
          countQuery += ` AND (u.name LIKE ? OR u.email LIKE ?)`;
          countParams.push('%' + search + '%', '%' + search + '%');
        }
        const countRow = await DB.prepare(countQuery).bind(...countParams).first<{ total: number }>();
        const total = countRow?.total ?? 0;

        let listQuery = `
          SELECT u.id as user_id, u.name as user_name, u.email as user_email, u.phone as user_phone,
                 cse.enrolled_at as enrolled_at, cse.status as status,
                 (SELECT COUNT(*) FROM attendance_logs al WHERE al.enrollment_id = cse.id AND ${attendanceKindSql('al', 'session')}) as attendance_count
          FROM course_session_enrollments cse
          INNER JOIN users u ON cse.user_id = u.id
          WHERE cse.session_id = ? AND cse.status IN ('approved', 'enrolled', 'completed')
        `;
        const listParams: any[] = [asSession.id];
        if (search) {
          listQuery += ` AND (u.name LIKE ? OR u.email LIKE ?)`;
          listParams.push('%' + search + '%', '%' + search + '%');
        }
        listQuery += ` ORDER BY u.name ASC, cse.enrolled_at ASC LIMIT ? OFFSET ?`;
        listParams.push(limit, offset);

        const { results } = await DB.prepare(listQuery).bind(...listParams).all();
        const { results: droppedResults } = await DB.prepare(
          `SELECT u.id as user_id, u.name as user_name, u.email as user_email, u.phone as user_phone,
                  cse.enrolled_at, cse.status, cse.dropped_at, cse.drop_reason, cse.drop_memo,
                  (SELECT COUNT(*) FROM attendance_logs al WHERE al.enrollment_id = cse.id AND ${attendanceKindSql('al', 'session')}) as attendance_count
           FROM course_session_enrollments cse
           INNER JOIN users u ON cse.user_id = u.id
           WHERE cse.session_id = ? AND cse.status = 'dropped'
           ORDER BY cse.dropped_at DESC, u.name ASC`
        ).bind(asSession.id).all();
        return c.json({
          success: true,
          session_id: asSession.id,
          data: results || [],
          dropped: droppedResults || [],
          drop_reasons: DROP_REASONS,
          summary: {
            total: summaryRow?.total ?? total,
            approved: summaryRow?.approved ?? 0,
            pending: summaryRow?.pending ?? 0,
            completed: summaryRow?.completed ?? 0,
          },
          pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
        });
      }

      let approvedCourseId: number | null = asSession?.approved_course_id ?? null;
      if (approvedCourseId == null && !isLmsCourse) {
        const asApproved = await DB.prepare('SELECT id FROM approved_courses WHERE id = ?').bind(courseIdNum).first<{ id: number }>();
        if (asApproved?.id != null) approvedCourseId = asApproved.id;
      }
      if (approvedCourseId == null) {
        return c.json({
          success: true,
          data: [],
          pagination: { page, limit, total: 0, totalPages: 0 }
        });
      }

      let countQuery = `
        SELECT COUNT(DISTINCT cse.user_id) as total
        FROM course_session_enrollments cse
        INNER JOIN course_sessions cs ON cse.session_id = cs.id
        INNER JOIN users u ON cse.user_id = u.id
        WHERE cs.approved_course_id = ? AND cse.status IN ('approved', 'enrolled', 'completed')
      `;
      const countParams: any[] = [approvedCourseId];
      if (search) {
        countQuery += ` AND (u.name LIKE ? OR u.email LIKE ?)`;
        countParams.push('%' + search + '%', '%' + search + '%');
      }
      const countRow = await DB.prepare(countQuery).bind(...countParams).first<{ total: number }>();
      const total = countRow?.total ?? 0;

      let listQuery = `
        SELECT u.id as user_id, u.name as user_name, u.email as user_email, u.phone as user_phone,
               MAX(cse.enrolled_at) as enrolled_at,
               CASE
                 WHEN SUM(CASE WHEN cse.status IN ('approved', 'enrolled') THEN 1 ELSE 0 END) > 0 THEN 'approved'
                 ELSE 'completed'
               END as status
        FROM course_session_enrollments cse
        INNER JOIN course_sessions cs ON cse.session_id = cs.id
        INNER JOIN users u ON cse.user_id = u.id
        WHERE cs.approved_course_id = ? AND cse.status IN ('approved', 'enrolled', 'completed')
      `;
      const listParams: any[] = [approvedCourseId];
      if (search) {
        listQuery += ` AND (u.name LIKE ? OR u.email LIKE ?)`;
        listParams.push('%' + search + '%', '%' + search + '%');
      }
      listQuery += ` GROUP BY u.id, u.name, u.email, u.phone ORDER BY enrolled_at DESC LIMIT ? OFFSET ?`;
      listParams.push(limit, offset);

      const { results } = await DB.prepare(listQuery).bind(...listParams).all();
      const approvedSummaryRow = await DB.prepare(`
        SELECT
          COUNT(DISTINCT CASE WHEN cse.status IN ('approved', 'enrolled', 'completed', 'pending') THEN cse.user_id END) as total,
          COUNT(DISTINCT CASE WHEN cse.status IN ('approved', 'enrolled') THEN cse.user_id END) as approved,
          COUNT(DISTINCT CASE WHEN cse.status = 'pending' THEN cse.user_id END) as pending,
          COUNT(DISTINCT CASE WHEN cse.status = 'completed' THEN cse.user_id END) as completed_raw
        FROM course_session_enrollments cse
        INNER JOIN course_sessions cs ON cse.session_id = cs.id
        WHERE cs.approved_course_id = ?
      `).bind(approvedCourseId).first<{ total: number; approved: number; pending: number; completed_raw: number }>();
      const fallbackApproved = approvedSummaryRow?.approved ?? 0;
      const fallbackCompleted = Math.max(0, (approvedSummaryRow?.total ?? 0) - fallbackApproved - (approvedSummaryRow?.pending ?? 0));
      return c.json({
        success: true,
        data: results || [],
        summary: {
          total: approvedSummaryRow?.total ?? total,
          approved: fallbackApproved,
          pending: approvedSummaryRow?.pending ?? 0,
          completed: fallbackCompleted,
        },
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
      });
    }

    // WHERE 조건 구성 (legacy enrollments)
    let whereClause = '';
    const params: any[] = [];

    // 강사인 경우 본인이 담당하는 과정의 수강생만 조회
    if (user.role === 'teacher') {
      // 과정 ID가 지정된 경우 해당 과정의 수강생만 조회
      if (courseId) {
        // 강사가 해당 과정의 담당자인지 확인
        const courseCheck = await DB.prepare('SELECT teacher_id FROM courses WHERE id = ?').bind(courseId).first<{ teacher_id: number }>();
        if (!courseCheck || courseCheck.teacher_id !== user.userId) {
          return c.json({ success: false, error: '권한이 없습니다' }, 403);
        }
        whereClause = 'WHERE e.course_id = ?';
        params.push(courseId);
        if (status) {
          whereClause += ' AND e.status = ?';
          params.push(status);
        }
      } else {
        // 과정 ID가 없으면 강사가 담당하는 모든 과정의 수강생 조회
        whereClause = 'WHERE c.teacher_id = ?';
        params.push(user.userId);
        if (status) {
          whereClause += ' AND e.status = ?';
          params.push(status);
        }
      }
    } else if (user.role !== 'admin') {
      // 일반 사용자는 본인 신청만 조회
      whereClause = 'WHERE e.user_id = ?';
      params.push(user.userId);

      if (status) {
        whereClause += ' AND e.status = ?';
        params.push(status);
      }
      if (courseId) {
        whereClause += ' AND e.course_id = ?';
        params.push(courseId);
      }
    } else {
      // 관리자는 모든 신청 조회 가능
      const conditions: string[] = [];
      if (userIdQuery) {
        conditions.push('e.user_id = ?');
        params.push(userIdQuery);
      }
      if (status) {
        conditions.push('e.status = ?');
        params.push(status);
      }
      if (courseId) {
        conditions.push('e.course_id = ?');
        params.push(courseId);
      }
      if (conditions.length > 0) {
        whereClause = 'WHERE ' + conditions.join(' AND ');
      }
    }

    // 전체 개수 조회
    const countQuery = `
      SELECT COUNT(*) as total
      FROM enrollments e
      ${whereClause}
`;
    const countResult = await DB.prepare(countQuery).bind(...params).first<{ total: number }>();
    const total = countResult?.total || 0;

    // 목록 조회 (과정 기간 포함)
    const query = `
      SELECT
        e.*,
        u.name as user_name,
        u.email as user_email,
        u.phone as user_phone,
        c.title as course_title,
        c.category as course_category,
        c.thumbnail_url as course_thumbnail,
        c.start_date as course_start_date,
        c.end_date as course_end_date,
        cam.name as campus_name
      FROM enrollments e
      LEFT JOIN users u ON e.user_id = u.id
      LEFT JOIN courses c ON e.course_id = c.id
      LEFT JOIN campuses cam ON c.campus_id = cam.id
      ${whereClause}
      ORDER BY e.enrolled_at DESC
      LIMIT ? OFFSET ?
    `;

    const result = await DB.prepare(query).bind(...params, limit, offset).all();

    let summary: { total: number; approved: number; pending: number; completed: number } | undefined;
    if (courseId && (user.role === 'admin' || user.role === 'teacher')) {
      const legacySummaryRow = await DB.prepare(`
        SELECT
          COUNT(*) as total,
          COUNT(CASE WHEN status IN ('approved', 'enrolled') THEN 1 END) as approved,
          COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending,
          COUNT(CASE WHEN status = 'completed' THEN 1 END) as completed
        FROM enrollments
        WHERE course_id = ?
      `).bind(courseId).first<{ total: number; approved: number; pending: number; completed: number }>();
      if (legacySummaryRow) {
        summary = {
          total: legacySummaryRow.total ?? total,
          approved: legacySummaryRow.approved ?? 0,
          pending: legacySummaryRow.pending ?? 0,
          completed: legacySummaryRow.completed ?? 0,
        };
      }
    }

    return c.json({
      success: true,
      data: result.results,
      ...(summary ? { summary } : {}),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Error fetching enrollments:', error);
    return c.json({ success: false, error: '수강 신청 목록 조회 중 오류가 발생했습니다' }, 500);
  }
});

// ============================================
// 수강 신청 상세 조회
// GET /api/enrollments/:id
// ============================================
app.get('/:id', authMiddleware, async (c) => {
  try {
    const { DB } = c.env;
    const user = c.get('user');
    const id = c.req.param('id');

    const query = `
      SELECT
e.*,
  u.name as user_name,
  u.email as user_email,
  u.phone as user_phone,
  c.title as course_title,
  c.category as course_category,
  c.description as course_description,
  c.duration_months,
  c.duration_hours,
  c.price,
  c.discount_price,
  c.thumbnail_url as course_thumbnail,
  cam.name as campus_name,
  cam.address as campus_address,
  cam.phone as campus_phone
      FROM enrollments e
      LEFT JOIN users u ON e.user_id = u.id
      LEFT JOIN courses c ON e.course_id = c.id
      LEFT JOIN campuses cam ON c.campus_id = cam.id
      WHERE e.id = ?
  `;

    const enrollment = await DB.prepare(query).bind(id).first();

    if (!enrollment) {
      return c.json({ success: false, error: '수강 신청을 찾을 수 없습니다' }, 404);
    }

    // 본인 또는 관리자만 조회 가능
    if (user.role !== 'admin' && enrollment.user_id !== user.userId) {
      return c.json({ success: false, error: '권한이 없습니다' }, 403);
    }

    return c.json({
      success: true,
      data: enrollment
    });
  } catch (error) {
    console.error('Error fetching enrollment:', error);
    return c.json({ success: false, error: '수강 신청 조회 중 오류가 발생했습니다' }, 500);
  }
});

// ============================================
// 수강 신청 생성
// POST /api/enrollments
// ============================================
app.post('/', authMiddleware, async (c) => {
  try {
    const { DB } = c.env;
    const user = c.get('user');
    const body = await c.req.json();

    const { course_id, payment_method, payment_amount } = body;

    // 필수 필드 검증
    if (!course_id) {
      return c.json({ success: false, error: '과정 ID는 필수입니다' }, 400);
    }

    // 과정 존재 여부 확인
    const course = await DB.prepare('SELECT * FROM courses WHERE id = ?').bind(course_id).first<Course>();
    if (!course) {
      return c.json({ success: false, error: '존재하지 않는 과정입니다' }, 404);
    }

    // 이미 신청한 과정인지 확인 (승인/진행중인 신청만)
    const existing = await DB.prepare(`
      SELECT * FROM enrollments 
      WHERE user_id = ? AND course_id = ?
  AND status IN('pending', 'approved', 'completed')
    `).bind(user.userId, course_id).first();

    if (existing) {
      return c.json({ success: false, error: '이미 신청한 과정입니다' }, 400);
    }

    // 정원 확인
    if (course.current_students >= course.max_students) {
      return c.json({ success: false, error: '정원이 마감되었습니다' }, 400);
    }

    // 수강 신청 생성
    const result = await DB.prepare(`
      INSERT INTO enrollments(
      user_id, course_id, status,
      payment_status, payment_method, payment_amount,
      enrolled_at
    ) VALUES(?, ?, 'pending', 'unpaid', ?, ?, datetime('now'))
      `).bind(
      user.userId,
      course_id,
      payment_method || null,
      payment_amount || course.discount_price || course.price
    ).run();

    // 과정 수강생 수 증가
    await DB.prepare(`
      UPDATE courses 
      SET current_students = current_students + 1 
      WHERE id = ?
  `).bind(course_id).run();

    return c.json({
      success: true,
      data: {
        id: result.meta.last_row_id,
        user_id: user.userId,
        course_id,
        status: 'pending',
        message: '수강 신청이 완료되었습니다. 승인을 기다려주세요.'
      }
    }, 201);
  } catch (error) {
    console.error('Error creating enrollment:', error);
    return c.json({ success: false, error: '수강 신청 중 오류가 발생했습니다' }, 500);
  }
});

// ============================================
// 수강 신청 상태 변경 (관리자 전용)
// PUT /api/enrollments/:id/status
// ============================================
app.put('/:id/status', authMiddleware, requireAdmin, async (c) => {
  try {
    const { DB } = c.env;
    const id = c.req.param('id');
    const { status } = await c.req.json();

    // 상태 검증
    const validStatuses = ['pending', 'approved', 'rejected', 'completed', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return c.json({ success: false, error: '유효하지 않은 상태입니다' }, 400);
    }

    // 수강 신청 조회
    const enrollment = await DB.prepare('SELECT * FROM enrollments WHERE id = ?').bind(id).first();
    if (!enrollment) {
      return c.json({ success: false, error: '수강 신청을 찾을 수 없습니다' }, 404);
    }

    // 상태 업데이트
    await DB.prepare(`
      UPDATE enrollments 
      SET status = ?,
  completed_at = CASE WHEN ? = 'completed' THEN datetime('now') ELSE completed_at END
      WHERE id = ?
  `).bind(status, status, id).run();

    return c.json({
      success: true,
      message: '상태가 변경되었습니다'
    });
  } catch (error) {
    console.error('Error updating enrollment status:', error);
    return c.json({ success: false, error: '상태 변경 중 오류가 발생했습니다' }, 500);
  }
});

// ============================================
// 수강 신청 취소
// DELETE /api/enrollments/:id
// ============================================
app.delete('/:id', authMiddleware, async (c) => {
  try {
    const { DB } = c.env;
    const user = c.get('user');
    const id = c.req.param('id');

    // 수강 신청 조회
    const enrollment = await DB.prepare('SELECT * FROM enrollments WHERE id = ?').bind(id).first<Enrollment>();

    if (!enrollment) {
      return c.json({ success: false, error: '수강 신청을 찾을 수 없습니다' }, 404);
    }

    // 본인 또는 관리자만 취소 가능
    if (user.role !== 'admin' && enrollment.user_id !== user.userId) {
      return c.json({ success: false, error: '권한이 없습니다' }, 403);
    }

    // pending 또는 approved 상태만 취소 가능
    if (!['pending', 'approved'].includes(enrollment.status)) {
      return c.json({ success: false, error: '취소할 수 없는 상태입니다' }, 400);
    }

    // 상태를 cancelled로 변경
    await DB.prepare(`
      UPDATE enrollments 
      SET status = 'cancelled' 
      WHERE id = ?
  `).bind(id).run();

    // 과정 수강생 수 감소
    await DB.prepare(`
      UPDATE courses 
      SET current_students = current_students - 1 
      WHERE id = ?
  `).bind(enrollment.course_id).run();

    return c.json({
      success: true,
      message: '수강 신청이 취소되었습니다'
    });
  } catch (error) {
    console.error('Error cancelling enrollment:', error);
    return c.json({ success: false, error: '수강 신청 취소 중 오류가 발생했습니다' }, 500);
  }
});

export default app;
