/**
 * 교육 종료일이 지난 과정·회차 및 수강생 자동 종강·수료 동기화 유틸리티
 * - isolate당 하루(KST) 1회 자동 실행 (동시 요청 중복 방지)
 * - 중도포기(dropped) 및 폐강(closed) 상태는 절대 변경하지 않음
 * - 회차 수정·수동 동기화 시 force: true로 즉시 재실행 가능
 */
import { SQL_TODAY_KST, todayKST } from './course_session_status';
import { syncStudentCompletionStatus } from './student_journey_status';

let lastSyncedKstDate: string | null = null;
let inFlightSync: Promise<void> | null = null;

export function resetEndedSessionsSyncCache(): void {
  lastSyncedKstDate = null;
  inFlightSync = null;
}

async function runEndedSessionsSync(DB: D1Database, today: string): Promise<void> {
  const todayExpr = SQL_TODAY_KST;

  // 1. course_sessions: 종료일 경과 → completed, 진행 기간 중 recruiting → in_progress
  await DB.prepare(`
    UPDATE course_sessions SET status = CASE
      WHEN status = 'closed' THEN 'closed'
      WHEN status = 'completed' THEN 'completed'
      WHEN status = 'always_open'
           AND training_end_date IS NOT NULL
           AND TRIM(COALESCE(training_end_date, '')) <> ''
           AND date(substr(training_end_date, 1, 10)) < ${todayExpr} THEN 'completed'
      WHEN status = 'always_open' THEN 'always_open'
      WHEN training_start_date IS NOT NULL
           AND TRIM(COALESCE(training_start_date, '')) <> ''
           AND date(substr(training_start_date, 1, 10)) > ${todayExpr} THEN 'recruiting'
      WHEN training_end_date IS NOT NULL
           AND TRIM(COALESCE(training_end_date, '')) <> ''
           AND date(substr(training_end_date, 1, 10)) < ${todayExpr} THEN 'completed'
      WHEN (training_start_date IS NULL OR TRIM(COALESCE(training_start_date, '')) = '' OR date(substr(training_start_date, 1, 10)) <= ${todayExpr})
           AND (training_end_date IS NULL OR TRIM(COALESCE(training_end_date, '')) = '' OR date(substr(training_end_date, 1, 10)) >= ${todayExpr}) THEN 'in_progress'
      ELSE status
    END
    WHERE status NOT IN ('closed', 'completed')
  `).run();

  // 2. course_session_enrollments: 종강(또는 종료일 경과) 회차의 enrolled/approved → completed (dropped 보존)
  await DB.prepare(`
    UPDATE course_session_enrollments
    SET status = 'completed'
    WHERE status IN ('enrolled', 'approved')
      AND session_id IN (
        SELECT id FROM course_sessions
        WHERE status <> 'closed'
          AND (
            status = 'completed'
            OR (
              training_end_date IS NOT NULL
              AND TRIM(COALESCE(training_end_date, '')) <> ''
              AND date(substr(training_end_date, 1, 10)) < ${todayExpr}
            )
          )
      )
  `).run();

  // 3. courses (레거시 일반과정): 종료일 경과 → completed
  await DB.prepare(`
    UPDATE courses
    SET status = 'completed', updated_at = CURRENT_TIMESTAMP
    WHERE LOWER(TRIM(COALESCE(status, ''))) NOT IN ('completed', 'closed')
      AND end_date IS NOT NULL
      AND TRIM(COALESCE(end_date, '')) <> ''
      AND date(substr(end_date, 1, 10)) < ${todayExpr}
  `).run();

  // 4. enrollments (레거시 일반과정): 종강 과정의 enrolled/approved → completed
  await DB.prepare(`
    UPDATE enrollments
    SET status = 'completed', completed_at = COALESCE(completed_at, datetime('now'))
    WHERE status IN ('approved', 'enrolled')
      AND course_id IN (
        SELECT id FROM courses
        WHERE LOWER(TRIM(COALESCE(status, ''))) <> 'closed'
          AND (
            LOWER(TRIM(COALESCE(status, ''))) = 'completed'
            OR (
              end_date IS NOT NULL
              AND TRIM(COALESCE(end_date, '')) <> ''
              AND date(substr(end_date, 1, 10)) < ${todayExpr}
            )
          )
      )
  `).run();

  // 5. hrd_student_details: 배정된 모든 회차(폐강 제외)가 종료된 learning 훈련생 → completed
  await syncStudentCompletionStatus(DB);

  lastSyncedKstDate = today;
}

export async function ensureEndedSessionsSynced(
  DB: D1Database | undefined,
  opts?: { force?: boolean }
): Promise<void> {
  if (!DB) return;
  const today = todayKST();
  if (!opts?.force && lastSyncedKstDate === today) return;

  if (inFlightSync && !opts?.force) {
    return inFlightSync;
  }

  const runPromise = runEndedSessionsSync(DB, today).catch((err) => {
    console.error('ensureEndedSessionsSynced failed:', err);
  });

  if (!opts?.force) {
    inFlightSync = runPromise.finally(() => {
      inFlightSync = null;
    });
    return inFlightSync;
  }

  return runPromise;
}
