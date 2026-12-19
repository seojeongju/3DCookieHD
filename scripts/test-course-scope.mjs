// Run from the project root with Node 22.13+ using node scripts/test-course-scope.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import { createServer } from 'vite';

const sqlite = new DatabaseSync(':memory:');
const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, watch: null } });

function statement(sql, args = []) {
    const prepared = sqlite.prepare(sql);
    return {
        bind: (...values) => statement(sql, values),
        first: async () => prepared.get(...args) ?? null,
        all: async () => ({ results: prepared.all(...args) }),
        run: async () => {
            const result = prepared.run(...args);
            return { meta: { last_row_id: Number(result.lastInsertRowid), changes: result.changes } };
        },
    };
}

try {
    for (const name of [
        '0001_initial_schema', '0010_add_ncs_tables', '0033_add_course_categories',
        '0035_add_approved_courses', '0036_add_course_sessions', '0050_add_approved_courses_financial',
        '0057_add_course_sessions_instructor', '0058_add_course_sessions_extra',
        '0059_course_sessions_linked_homepage', '0060_course_sessions_training_times',
        '0061_course_sessions_homepage_exposed', '0062_course_sessions_session_name',
        '0063_timetable_tables', '0065_course_session_enrollments', '0066_course_sessions_access_code',
        '0067_add_missing_posts_columns', '0069_course_sessions_lms_course_id',
        '0071_add_course_sessions_excluded_dates', '0106_add_posts_session_id',
    ]) sqlite.exec(readFileSync(`migrations/${name}.sql`, 'utf8'));

    sqlite.exec(`
        ALTER TABLE course_sessions ADD COLUMN excluded_dates TEXT;
        CREATE TABLE hrd_student_details(user_id INTEGER PRIMARY KEY, status TEXT, updated_at TEXT);
        INSERT INTO users(id,email,name,role) VALUES (1,'admin@example.test','Test Admin','admin');
        INSERT INTO approved_courses(id,name) VALUES (1,'Instructor'),(2,'Fusion');
        INSERT INTO courses(id,title,category) VALUES (17,'Instructor','HRD'),(14,'Fusion','HRD');
        INSERT INTO course_sessions(id,approved_course_id,session_number,lms_course_id,url_plan,course_detail_description)
          VALUES (14,1,2,17,'instructor.pdf','<img src="shared.jpg">'),(7,2,1,14,'fusion.pdf','<img src="shared.jpg">');
        INSERT INTO posts(category,title,session_id,course_id) VALUES
          ('notice','selected',14,17),('notice','other',7,14),('notice','legacy',NULL,17);
        INSERT INTO session_timetable(session_id,training_date,period_number,subject_id)
          VALUES (14,'2026-05-08',1,81),(7,'2026-05-08',1,82);
        CREATE TABLE ncs_approved_registrations(id INTEGER PRIMARY KEY, approved_course_id INTEGER);
        CREATE TABLE ncs_approved_curriculum(id INTEGER PRIMARY KEY, registration_id INTEGER);
        INSERT INTO ncs_approved_registrations VALUES (91,1),(92,2);
        INSERT INTO ncs_approved_curriculum VALUES (81,91),(82,92);
        CREATE TABLE training_logs(course_id INTEGER, session_id INTEGER, ncs_unit_id INTEGER, training_hours INTEGER, date TEXT);
        INSERT INTO course_ncs_units(course_id,ncs_unit_id,training_hours) VALUES (17,1,30),(14,2,90);
        INSERT INTO training_logs(course_id,session_id,ncs_unit_id,training_hours) VALUES (17,14,1,3),(17,7,1,10),(14,7,2,5),(17,NULL,1,4);
        CREATE TABLE ncs_evaluation_plans(id INTEGER PRIMARY KEY, course_id INTEGER);
        CREATE TABLE ncs_evaluation_results(plan_id INTEGER, student_id INTEGER, score INTEGER);
        INSERT INTO ncs_evaluation_plans VALUES (1,17),(2,14);
        INSERT INTO ncs_evaluation_results VALUES (1,1,81),(2,2,91);
    `);
    const jwt = await vite.ssrLoadModule('/src/utils/jwt.ts');
    jwt.configureJwtSecret('course-scope-in-memory-regression-fixture');
    const token = await jwt.generateToken({ userId: 1, role: 'admin', email: 'admin@example.test' });
    async function request(api, path, body, method = 'POST', status = 200) {
        const { default: app } = await vite.ssrLoadModule('/src/api/' + api + '.ts');
        const response = await app.request(path, {
            method: body === undefined ? 'GET' : method,
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
        }, { DB: { prepare: statement, batch: async (statements) => Promise.all(statements.map(s => s.run())) } });
        const json = await response.json();
        assert.equal(response.status, status, path + ' ' + JSON.stringify(json));
        return json;
    }
    const dashboard = (await vite.ssrLoadModule('/src/views/admin_lms_dashboard.ts')).adminLmsDashboardHtml();
    const script = [...dashboard.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1])
        .find(code => code.includes('function loadTodaySchedule'));
    const urls = [];
    const element = { classList: { remove() {}, add() {} } };
    const browser = {
        URLSearchParams, console, localStorage: { getItem: () => token },
        window: { location: { pathname: '/admin/courses/17/lms', search: '?type=hrd&session_id=14' } },
        document: { addEventListener() {}, getElementById: () => element },
        fetch: async url => { urls.push(url); return { json: async () => ({ success: true, data: [] }) }; },
    };
    runInNewContext(script, browser);
    await runInNewContext('Promise.all([loadTodaySchedule(), loadNotices(), loadNcsProgress()])', browser);
    assert(urls.some(url => url.startsWith('/api/course-sessions/14/timetable?')));
    assert(urls.includes('/api/hrd/courses/17/ncs-summary?session_id=14'));
    assert(urls.some(url => url.startsWith('/api/posts?session_id=14&')));
    assert.equal(runInNewContext('lmsTrainingLogsPageHref()', browser), '/admin/courses/17/lms/training-logs?type=hrd&session_id=14');

    const schedule = () => request('course_sessions', '/14/timetable');
    assert.deepEqual((await schedule()).data.map(s => s.subject_id), [81]);
    await request('course_sessions', '/17/timetable', undefined, 'GET', 404);
    const row = { training_date: '2026-05-08', period_number: 1, subject_id: 81 };
    await request('course_sessions', '/14/timetable', { schedules: [row, { ...row, subject_id: 82 }] }, 'POST', 400);
    assert.equal((await schedule()).data[0].subject_id, 81);
    await request('course_sessions', '/14/timetable', { schedules: [row] });

    const notices = async () => (await request('posts', '/?category=notice&session_id=14')).data.map(p => p.title).sort();
    const progress = async () => (await request('hrd', '/courses/17/ncs-summary?session_id=14')).data;
    const grades = async () => (await request('hrd', '/grades/summary?session_id=14')).data;
    assert.deepEqual((await grades()).map(r => [r.session_id, r.avg_score]), [[14, 81]]);
    assert.deepEqual(await notices(), ['legacy', 'selected']);
    assert.deepEqual((await progress()).map(r => [r.unit_id, r.current_hours]), [[1, 7]]);
    await request('hrd', '/courses/17/ncs-summary?session_id=888', undefined, 'GET', 404);
    sqlite.exec('UPDATE course_sessions SET lms_course_id=17 WHERE id=7');
    assert.deepEqual((await grades()).map(r => r.grades_scope_available), [false]);
    assert.deepEqual(await notices(), ['selected']);
    assert.deepEqual((await progress()).map(r => [r.unit_id, r.current_hours]), [[1, 3]]);
    const { resolveLegacyHrdLmsRedirect } = await vite.ssrLoadModule('/src/utils/lmsEntryUrl.ts');
    const entry = query => resolveLegacyHrdLmsRedirect({ prepare: statement }, 'admin', '17', '/admin/courses/17/lms', query);
    assert.equal(await entry('?type=hrd'), '/admin/courses/sessions');
    assert.equal(await entry('?type=hrd&session_id=14'), null);
    assert.equal(await entry('?type=hrd&session_id=888'), '/admin/courses/sessions');
    sqlite.exec('UPDATE course_sessions SET lms_course_id=14 WHERE id=7');
    assert.equal(await entry('?type=hrd'), '/admin/courses/17/lms?type=hrd&session_id=14');
    assert.equal(await resolveLegacyHrdLmsRedirect({ prepare: statement }, 'admin', '14', '/admin/courses/14/lms', '?type=hrd'), '/admin/courses/sessions');

    assert.equal((await request('course_sessions', '/14')).data.other_detail_courses, 'Fusion');
    const notice = { title: 'new', content: 'from selected session' };
    await request('student_classroom', '/14/notices', notice);
    assert.deepEqual(await notices(), ['legacy', 'new', 'selected']);
    assert.deepEqual((await request('posts', '/?category=notice&session_id=7')).data.map(p => p.title), ['other']);
    sqlite.exec("UPDATE course_sessions SET session_name='Weekend' WHERE id=14");
    const next = await request('course_sessions', '/14/copy', {});
    const nextSession = (await request('course_sessions', '/' + next.new_session_id)).data;
    assert.equal(nextSession.approved_course_id, 1);
    assert.equal(nextSession.session_number, 3);
    assert.equal(nextSession.session_name, 'Weekend');
    assert.equal(nextSession.url_plan, 'instructor.pdf');
    assert.equal(nextSession.course_detail_description, '<img src="shared.jpg">');
    assert(nextSession.lms_course_id && nextSession.lms_course_id !== 17);
    assert.deepEqual((await request('course_sessions', '/' + nextSession.id + '/timetable')).data, []);
    assert.deepEqual((await request('posts', '/?category=notice&session_id=' + nextSession.id)).data, []);
    for (const include of [false, true]) {
        const copy = await request('course_sessions', '/14/copy', {
            new_session_name: 'next', copy_options: { plan: true, detail_description: include },
        });
        const saved = sqlite.prepare('SELECT * FROM course_sessions WHERE id=?').get(copy.new_session_id);
        assert.equal(saved.url_plan, 'instructor.pdf');
        assert.equal(saved.course_detail_description, include ? '<img src="shared.jpg">' : null);
        assert(saved.lms_course_id && saved.lms_course_id !== 17);
    }
    const registrations = await Promise.all([1, 2].map(approvedId => request('course_sessions', '/', {
        approved_course_id: approvedId, session_number: 20, homepage_exposed: false,
    }, 'POST', 201)));
    assert.deepEqual(registrations.map(r => r.data.approved_course_id), [1, 2]);
    assert.notEqual(registrations[0].data.lms_course_id, registrations[1].data.lms_course_id);
    await request('course_sessions', '/14', { homepage_exposed: false, course_detail_description: 'Instructor only' }, 'PUT');
    assert.equal((await request('course_sessions', '/14')).data.url_plan, 'instructor.pdf');
    assert.equal((await request('course_sessions', '/7')).data.course_detail_description, '<img src="shared.jpg">');
    const { courseSessionDetailHtml } = await vite.ssrLoadModule('/src/views/course_sessions_public.ts');
    assert(!courseSessionDetailHtml('17', 'general', { courseName: 'General' }).includes('<strong>카드 발급</strong>'));
    assert(courseSessionDetailHtml('14', 'session', { courseName: 'HRD' }).includes('<strong>카드 발급</strong>'));
    console.log('Course, session, notice, curriculum copy and public page checks passed.');
} finally {
    await vite.close();
    sqlite.close();
}
