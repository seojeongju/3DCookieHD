import { lmsHeaderHtml } from './components/lms_header';
import { LMS_SHELL_COLUMN_CLASS, LMS_SHELL_ROOT_CLASS, lmsFixedHeaderBlock, lmsScrollMainOpen } from './components/lms_page_shell';
import { hrdSidebar } from './components/hrd_sidebar';

export const adminLmsStudentsHtml = (sidebar: string = hrdSidebar('courses')) => `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>수강생 관리 - 학사관리</title>
    <link rel="stylesheet" href="/static/tailwind-app.css">
<link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    <style>
        .bento-card { transition: all 0.4s cubic-bezier(0.4, 0, 0.2, 1); }
        .bento-card:hover { transform: translateY(-2px); box-shadow: 0 20px 25px -5px rgb(0 0 0 / 0.08), 0 8px 10px -6px rgb(0 0 0 / 0.06); }
        .custom-scrollbar::-webkit-scrollbar { width: 6px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: #f1f3f5; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 3px; }
    </style>
</head>
<body class="bg-slate-50 overflow-hidden">
    <div class="${LMS_SHELL_ROOT_CLASS}">
        ${sidebar}
        
        <div class="${LMS_SHELL_COLUMN_CLASS}">
            ${lmsFixedHeaderBlock(lmsHeaderHtml('students'))}
            ${lmsScrollMainOpen()}

                <!-- 메인: 인박스 벤토 그리드 -->
                <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <!-- 요약 카드 (Bento Grid) -->
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
            <div class="bento-card bg-white rounded-[2rem] p-6 border border-slate-200/60 shadow-sm border-l-4 border-indigo-500">
                <div class="flex justify-between items-center mb-4">
                    <span class="text-[10px] font-black text-slate-400 uppercase tracking-widest">전체 수강생</span>
                    <i class="fas fa-user-graduate text-indigo-500 text-xl"></i>
                </div>
                <div class="text-3xl font-black text-slate-900 tracking-tight" id="summaryTotal">0</div>
                <div class="text-xs font-bold text-slate-400 mt-1">명</div>
            </div>
            <div class="bento-card bg-white rounded-[2rem] p-6 border border-slate-200/60 shadow-sm border-l-4 border-emerald-500">
                <div class="flex justify-between items-center mb-4">
                    <span class="text-[10px] font-black text-slate-400 uppercase tracking-widest">수강중</span>
                    <i class="fas fa-user-check text-emerald-500 text-xl"></i>
                </div>
                <div class="text-3xl font-black text-slate-900 tracking-tight" id="summaryApproved">0</div>
                <div class="text-xs font-bold text-slate-400 mt-1">명</div>
            </div>
            <div class="bento-card bg-white rounded-[2rem] p-6 border border-slate-200/60 shadow-sm border-l-4 border-amber-500">
                <div class="flex justify-between items-center mb-4">
                    <span class="text-[10px] font-black text-slate-400 uppercase tracking-widest">대기</span>
                    <i class="fas fa-clock text-amber-500 text-xl"></i>
                </div>
                <div class="text-3xl font-black text-slate-900 tracking-tight" id="summaryPending">0</div>
                <div class="text-xs font-bold text-slate-400 mt-1">명</div>
            </div>
            <div class="bento-card bg-white rounded-[2rem] p-6 border border-slate-200/60 shadow-sm border-l-4 border-slate-400">
                <div class="flex justify-between items-center mb-4">
                    <span class="text-[10px] font-black text-slate-400 uppercase tracking-widest">수료/기타</span>
                    <i class="fas fa-graduation-cap text-slate-500 text-xl"></i>
                </div>
                <div class="text-3xl font-black text-slate-900 tracking-tight" id="summaryOther">0</div>
                <div class="text-xs font-bold text-slate-400 mt-1">명</div>
            </div>
        </div>

        <!-- 수강생 목록 (Bento In-box) -->
        <div class="bento-card bg-white rounded-[2.5rem] border border-slate-200/60 shadow-xl overflow-hidden">
            <div class="px-8 py-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-50/50">
                <div class="flex items-center gap-4">
                    <div class="w-12 h-12 rounded-2xl bg-indigo-100 flex items-center justify-center text-indigo-600">
                        <i class="fas fa-users text-lg"></i>
                    </div>
                    <div>
                        <h2 class="text-xl font-black text-slate-900 tracking-tight">수강생 목록</h2>
                        <p class="text-[10px] font-bold text-slate-400 uppercase tracking-widest mt-0.5">과정별 수강 신청 현황</p>
                    </div>
                </div>
                <div class="flex flex-wrap items-center gap-3">
                    <div class="relative w-full sm:w-72">
                        <i class="fas fa-search absolute left-4 top-1/2 -translate-y-1/2 text-slate-400 text-sm"></i>
                        <input type="text" id="studentSearch" placeholder="이름 또는 이메일 검색..." 
                               class="w-full pl-11 pr-4 py-3 bg-white border border-slate-200 rounded-2xl focus:ring-4 focus:ring-indigo-100 focus:border-indigo-300 outline-none transition-all text-sm font-medium">
                    </div>
                    <span id="searchResultTextLms" class="text-sm text-slate-500"></span>
                    <label class="flex items-center gap-1.5 text-sm text-slate-500">
                        <span>페이지당</span>
                        <select id="rowsPerPageLms" onchange="window.__lmsSetRowsPerPage(parseInt(this.value,10))" class="border border-slate-300 rounded-lg px-2 py-1.5 text-sm focus:ring-2 focus:ring-indigo-500">
                            <option value="10">10</option>
                            <option value="20" selected>20</option>
                            <option value="30">30</option>
                            <option value="50">50</option>
                        </select>
                        <span>건</span>
                    </label>
                </div>
            </div>
            <div class="overflow-x-auto custom-scrollbar">
                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="bg-slate-50/80 border-b border-slate-100">
                            <th class="px-8 py-5 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">수강생 정보</th>
                            <th class="px-6 py-5 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">연락처</th>
                            <th class="px-6 py-5 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] text-center">상태</th>
                            <th class="px-6 py-5 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">등록일</th>
                            <th class="px-6 py-5 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] text-center">NCS 평가 대리입력</th>
                            <th class="px-6 py-5 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] text-center">수강 관리</th>
                        </tr>
                    </thead>
                    <tbody id="studentsTableBody" class="divide-y divide-slate-50">
                        <tr>
                            <td colspan="6" class="px-8 py-20 text-center text-slate-400">
                                <i class="fas fa-spinner fa-spin text-2xl mb-4 block"></i>
                                <span class="text-sm font-bold uppercase tracking-widest">수강생 목록을 불러오는 중...</span>
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            <div class="px-8 py-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div id="paginationRangeLms" class="text-sm text-slate-600"></div>
                <nav id="paginationContainer" class="flex flex-wrap items-center justify-center gap-1"></nav>
            </div>
        </div>

        <!-- 중도포기 (중도탈락) 목록 (HRD 회차 연결 시 표시) -->
        <div id="lmsDroppedSection" class="hidden mt-8 bento-card bg-white rounded-[2.5rem] border border-slate-200/60 shadow-xl overflow-hidden">
            <div class="px-8 py-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 bg-rose-50/40">
                <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-2xl bg-rose-100 flex items-center justify-center text-rose-600">
                        <i class="fas fa-user-slash"></i>
                    </div>
                    <div>
                        <h3 class="text-lg font-black text-slate-900 tracking-tight flex items-center gap-2">
                            중도포기 (중도탈락)
                            <span id="lmsDroppedCount" class="text-xs font-bold text-rose-600 bg-rose-100 px-2.5 py-0.5 rounded-full">0명</span>
                        </h3>
                        <p class="text-[11px] text-slate-500 mt-0.5">중도포기 시 탈락 전 출결·평가 기록은 보존되며 출석부에는 '(중도탈락)'으로 표기됩니다. 잘못 등록한 경우 [등록 취소]로 기록을 완전히 삭제할 수 있습니다.</p>
                    </div>
                </div>
            </div>
            <div class="overflow-x-auto custom-scrollbar">
                <table class="w-full text-left border-collapse">
                    <thead>
                        <tr class="bg-slate-50/80 border-b border-slate-100">
                            <th class="px-8 py-4 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">이름</th>
                            <th class="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">포기(탈락)일</th>
                            <th class="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">사유</th>
                            <th class="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">메모</th>
                            <th class="px-6 py-4 text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] text-center">관리</th>
                        </tr>
                    </thead>
                    <tbody id="lmsDroppedTableBody" class="divide-y divide-slate-50">
                        <tr><td colspan="5" class="px-8 py-10 text-center text-slate-400 text-xs">중도포기(중도탈락)한 훈련생이 없습니다.</td></tr>
                    </tbody>
                </table>
            </div>
        </div>
    </div>

    <script>
        (function() {
            const pathParts = window.location.pathname.split('/');
            const courseIdIndex = pathParts.indexOf('courses') + 1;
            const courseId = new URLSearchParams(window.location.search).get('session_id') || pathParts[courseIdIndex];
            let allStudents = [];
            let droppedStudents = [];
            let dropReasonsMap = {};
            let resolvedSessionId = new URLSearchParams(window.location.search).get('session_id') || '';
            let studentLeaveMeta = {};
            let currentPage = 1;
            let limit = 20;

            function getToken() { return localStorage.getItem('token'); }
            function setRowsPerPageLms(n) {
                limit = n;
                document.getElementById('rowsPerPageLms').value = String(n);
                loadStudents(1);
            }

            function getUrlTypeHrd() {
                try {
                    return (new URLSearchParams(window.location.search)).get('type') === 'hrd';
                } catch (_) { return false; }
            }

            async function loadStudents(page = 1) {
                if (!courseId) return;
                currentPage = page;
                document.getElementById('searchResultTextLms').textContent = '';
                document.getElementById('paginationRangeLms').textContent = '';
                const tbody = document.getElementById('studentsTableBody');
                tbody.innerHTML = '<tr><td colspan="6" class="px-8 py-12 text-center text-slate-400"><i class="fas fa-spinner fa-spin text-2xl mb-4 block"></i>불러오는 중...</td></tr>';
                try {
                    const search = document.getElementById('studentSearch').value.trim();
                    const _sidParam = new URLSearchParams(window.location.search).get('session_id');
                    let url = '/api/enrollments?course_id=' + courseId + '&page=' + page + '&limit=' + limit;
                    if (getUrlTypeHrd()) url += '&type=hrd';
                    if (_sidParam) url += '&session_id=' + encodeURIComponent(_sidParam);
                    if (search) url += '&search=' + encodeURIComponent(search);
                    const res = await fetch(url, { headers: { 'Authorization': 'Bearer ' + getToken() } });
                    const result = await res.json();
                    if (!result.success) {
                        tbody.innerHTML = '<tr><td colspan="6" class="px-8 py-12 text-center text-red-500">목록을 불러올 수 없습니다.</td></tr>';
                        return;
                    }
                    allStudents = result.data || [];
                    if (result.session_id != null) resolvedSessionId = String(result.session_id);
                    else if (_sidParam) resolvedSessionId = String(_sidParam);
                    droppedStudents = Array.isArray(result.dropped) ? result.dropped : [];
                    dropReasonsMap = result.drop_reasons || {};
                    const p = result.pagination || {};
                    const total = p.total != null ? p.total : 0;
                    const totalPages = p.totalPages != null ? p.totalPages : 1;
                    const pageNum = p.page != null ? p.page : page;
                    if (p.limit) {
                        limit = p.limit;
                        const sel = document.getElementById('rowsPerPageLms');
                        if (sel) sel.value = String(p.limit);
                    }
                    document.getElementById('searchResultTextLms').textContent = '검색결과 ' + total + '건';
                    const hdrCountEl = document.getElementById('header-studentCount');
                    if (hdrCountEl) hdrCountEl.textContent = String(total);
                    updateSummary(allStudents, result.pagination || {}, result.summary || null);
                    renderTable(allStudents);
                    renderDroppedTable(droppedStudents, dropReasonsMap);
                    const start = total === 0 ? 0 : (pageNum - 1) * (p.limit || limit) + 1;
                    const end = Math.min(pageNum * (p.limit || limit), total);
                    document.getElementById('paginationRangeLms').textContent = total > 0 ? start + '-' + end + ' / ' + total + '건' : '';
                    renderPagination(totalPages, pageNum);
                } catch (e) {
                    console.error(e);
                    tbody.innerHTML = '<tr><td colspan="6" class="px-8 py-12 text-center text-red-500">오류가 발생했습니다.</td></tr>';
                }
            }

            function updateSummary(list, pagination, summary) {
                if (summary && typeof summary === 'object') {
                    const total = summary.total != null ? Number(summary.total) : ((pagination && pagination.total != null) ? pagination.total : list.length);
                    const approved = Number(summary.approved || 0);
                    const pending = Number(summary.pending || 0);
                    const completed = Number(summary.completed || 0);
                    const other = Math.max(completed, total - approved - pending);
                    document.getElementById('summaryTotal').textContent = total;
                    document.getElementById('summaryApproved').textContent = approved;
                    document.getElementById('summaryPending').textContent = pending;
                    document.getElementById('summaryOther').textContent = other;
                    return;
                }
                const total = (pagination && pagination.total != null) ? pagination.total : list.length;
                const approved = list.filter(s => {
                    const st = (s.status || '').toLowerCase();
                    return st === 'approved' || st === 'enrolled';
                }).length;
                const pending = list.filter(s => (s.status || '').toLowerCase() === 'pending').length;
                const other = Math.max(0, list.length - approved - pending);
                document.getElementById('summaryTotal').textContent = total;
                document.getElementById('summaryApproved').textContent = approved;
                document.getElementById('summaryPending').textContent = pending;
                document.getElementById('summaryOther').textContent = other;
            }

            function renderTable(students) {
                const tbody = document.getElementById('studentsTableBody');
                const searchTerm = (document.getElementById('studentSearch').value || '').toLowerCase();
                const filtered = searchTerm
                    ? students.filter(s =>
                        (s.user_name && s.user_name.toLowerCase().includes(searchTerm)) ||
                        (s.user_email && s.user_email.toLowerCase().includes(searchTerm))
                    )
                    : students;
                if (filtered.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="6" class="px-8 py-20 text-center text-slate-400 font-black uppercase text-xs tracking-widest">조회된 수강생이 없습니다.</td></tr>';
                    return;
                }
                filtered.forEach(s => {
                    const sidKey = String(s.user_id || s.student_id || '');
                    if (sidKey) {
                        studentLeaveMeta[sidKey] = {
                            name: s.user_name || '수강생',
                            email: s.user_email || '',
                            attCount: Number(s.attendance_count || 0),
                            alreadyDropped: false
                        };
                    }
                });
                tbody.innerHTML = filtered.map(s => {
                    const stLower = (s.status || '').toLowerCase();
                    const isActive = stLower === 'approved' || stLower === 'enrolled';
                    const isCompleted = stLower === 'completed';
                    const statusClass = isActive
                        ? 'bg-emerald-50 text-emerald-600 border-emerald-100'
                        : isCompleted
                            ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                            : stLower === 'pending'
                                ? 'bg-amber-50 text-amber-600 border-amber-100'
                                : stLower === 'dropped'
                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                    : 'bg-slate-50 text-slate-600 border-slate-100';
                    const statusText = isActive
                        ? '수강중'
                        : isCompleted
                            ? '수료'
                            : stLower === 'pending'
                                ? '대기'
                                : stLower === 'dropped'
                                    ? '중도포기'
                                    : stLower === 'cancelled'
                                        ? '취소'
                                        : stLower === 'rejected'
                                            ? '거절'
                                            : (s.status || '');
                    const date = s.enrolled_at ? s.enrolled_at.split('T')[0] : '-';
                    const studentId = s.user_id || s.student_id; // ensure we get the ID
                    const isAdmin = window.location.pathname.startsWith('/admin');
                    const href = isAdmin
                        ? '/admin/students/' + studentId + '/journey'
                        : '/teacher/courses/' + courseId + '/lms/students/' + studentId + '/consultation?type=hrd';
                    const resetPwdBtnHtml = '<button type="button" onclick="window.__openLmsResetPwdModal(' + Number(studentId) + ')" class="px-2.5 py-1.5 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 text-xs font-black hover:bg-amber-500 hover:text-white transition whitespace-nowrap" title="임시 비밀번호 발급 — 다음 로그인 시 새 비밀번호 재설정 필수">임시비번 발급</button>';
                    const leaveActionsHtml = resolvedSessionId
                        ? '<div class="inline-flex items-center justify-center gap-1.5 flex-wrap">' +
                            resetPwdBtnHtml +
                            '<button type="button" onclick="window.__openLmsLeaveModal(' + Number(studentId) + ', &#39;dropout&#39;)" class="px-2.5 py-1.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 text-xs font-black hover:bg-rose-600 hover:text-white transition whitespace-nowrap" title="수강 중 포기 — 기록 보존 및 출석부 (중도탈락) 표기">중도포기</button>' +
                            '<button type="button" onclick="window.__openLmsLeaveModal(' + Number(studentId) + ', &#39;cancel&#39;)" class="px-2.5 py-1.5 rounded-xl bg-slate-50 text-slate-600 border border-slate-200 text-xs font-black hover:bg-red-700 hover:text-white hover:border-red-700 transition whitespace-nowrap" title="완전 삭제 — 출석부 등 모든 자료 미잔존">등록 취소</button>' +
                          '</div>'
                        : '<div class="inline-flex items-center justify-center">' + resetPwdBtnHtml + '</div>';
                    return '<tr class="group hover:bg-slate-50/80 transition-all duration-300 cursor-pointer" data-href="' + href + '">' +
                        '<td class="px-8 py-6">' +
                            '<div class="flex items-center gap-4">' +
                                '<div class="w-12 h-12 rounded-2xl bg-indigo-100 flex items-center justify-center text-indigo-600 font-black text-lg">' + escHtml((s.user_name || 'S')[0]) + '</div>' +
                                '<div class="flex flex-col">' +
                                    '<span class="text-sm font-black text-slate-900 tracking-tight">' + escHtml(s.user_name || '-') + '</span>' +
                                    '<span class="text-[10px] font-bold text-slate-400">' + escHtml(s.user_email || '-') + '</span>' +
                                '</div>' +
                            '</div>' +
                        '</td>' +
                        '<td class="px-6 py-6 font-mono text-xs font-bold text-slate-500">' + escHtml(s.user_phone || '-') + '</td>' +
                        '<td class="px-6 py-6 text-center">' +
                            '<span class="px-3 py-1 text-[10px] font-black rounded-full uppercase tracking-widest border ' + statusClass + '">' + escHtml(statusText) + '</span>' +
                        '</td>' +
                        '<td class="px-6 py-6 text-xs font-bold text-slate-400 tracking-widest uppercase">' + escHtml(date) + '</td>' +
                        '<td class="px-6 py-6 text-center" onclick="event.stopPropagation()">' +
                            '<button type="button" onclick="window.__openStudentNcsProxy(' + Number(studentId) + ', ' + JSON.stringify(s.user_name || '수강생').replace(/"/g, '&quot;') + ')" class="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-50 text-sky-700 border border-sky-200 text-xs font-black hover:bg-sky-600 hover:text-white transition whitespace-nowrap">' +
                                '<i class="fas fa-file-circle-plus"></i> 답안·파일 대리입력' +
                            '</button>' +
                        '</td>' +
                        '<td class="px-6 py-6 text-center" onclick="event.stopPropagation()">' +
                            leaveActionsHtml +
                        '</td>' +
                    '</tr>';
                }).join('');
            }

            function renderDroppedTable(list, reasons) {
                const sec = document.getElementById('lmsDroppedSection');
                const tbody = document.getElementById('lmsDroppedTableBody');
                const countEl = document.getElementById('lmsDroppedCount');
                if (!sec || !tbody) return;
                if (!resolvedSessionId) {
                    sec.classList.add('hidden');
                    return;
                }
                sec.classList.remove('hidden');
                if (countEl) countEl.textContent = list.length + '명';
                if (!list || list.length === 0) {
                    tbody.innerHTML = '<tr><td colspan="5" class="px-8 py-10 text-center text-slate-400 text-xs">중도포기(중도탈락)한 훈련생이 없습니다.</td></tr>';
                    return;
                }
                list.forEach(d => {
                    const sidKey = String(d.user_id || '');
                    if (sidKey) {
                        studentLeaveMeta[sidKey] = {
                            name: d.user_name || '수강생',
                            attCount: Number(d.attendance_count || 0),
                            alreadyDropped: true
                        };
                    }
                });
                tbody.innerHTML = list.map(d => {
                    const uid = Number(d.user_id);
                    const reasonLabel = (reasons && reasons[d.drop_reason]) || d.drop_reason || '-';
                    return '<tr class="hover:bg-rose-50/40 transition">' +
                        '<td class="px-8 py-4">' +
                            '<div class="font-bold text-sm text-slate-800">' + escHtml(d.user_name || '-') + '</div>' +
                            (d.user_phone ? '<div class="text-[11px] font-mono text-slate-400">' + escHtml(d.user_phone) + '</div>' : '') +
                        '</td>' +
                        '<td class="px-6 py-4 text-xs font-bold text-slate-600 whitespace-nowrap">' + escHtml(d.dropped_at || '-') + '</td>' +
                        '<td class="px-6 py-4"><span class="px-2.5 py-1 rounded-lg bg-rose-50 text-rose-600 text-xs font-black border border-rose-100">' + escHtml(reasonLabel) + '</span></td>' +
                        '<td class="px-6 py-4 text-xs text-slate-500 max-w-xs break-words">' + escHtml(d.drop_memo || '-') + '</td>' +
                        '<td class="px-6 py-4 text-center whitespace-nowrap">' +
                            '<div class="inline-flex items-center justify-center gap-1.5">' +
                                '<button type="button" onclick="window.__restoreLmsDropped(' + uid + ')" class="px-2.5 py-1.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-black hover:bg-emerald-600 hover:text-white transition">수강 복귀</button>' +
                                '<button type="button" onclick="window.__openLmsLeaveModal(' + uid + ', &#39;cancel&#39;)" class="px-2.5 py-1.5 rounded-xl bg-red-50 text-red-700 border border-red-200 text-xs font-black hover:bg-red-700 hover:text-white transition" title="완전 삭제 — 출석부 등 모든 자료에서 제거">등록 취소</button>' +
                            '</div>' +
                        '</td>' +
                    '</tr>';
                }).join('');
            }

            function renderPagination(totalPages, pageNum) {
                const container = document.getElementById('paginationContainer');
                if (!totalPages || totalPages <= 1) {
                    container.innerHTML = '';
                    return;
                }
                const current = pageNum != null ? pageNum : currentPage;
                const radius = 2;
                const pages = [];
                for (let i = 1; i <= totalPages; i++) {
                    if (i === 1 || i === totalPages || (i >= current - radius && i <= current + radius)) pages.push(i);
                    else if (pages[pages.length - 1] !== '...') pages.push('...');
                }
                let html = '';
                html += '<button type="button" onclick="window.__lmsStudentsPage(' + (current - 1) + ')" ' + (current <= 1 ? 'disabled' : '') + ' class="px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium ' + (current <= 1 ? 'opacity-50 cursor-not-allowed bg-slate-50 text-slate-400' : 'bg-white text-slate-700 hover:bg-slate-50') + '"><i class="fas fa-chevron-left mr-1"></i> 이전</button>';
                pages.forEach(function(n) {
                    if (n === '...') html += '<span class="px-2 py-2 text-slate-400">…</span>';
                    else {
                        const active = n === current;
                        html += '<button type="button" onclick="window.__lmsStudentsPage(' + n + ')" class="min-w-[2.25rem] px-3 py-2 rounded-lg text-sm font-medium ' + (active ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-300 text-slate-600 hover:bg-slate-50') + '">' + n + '</button>';
                    }
                });
                html += '<button type="button" onclick="window.__lmsStudentsPage(' + (current + 1) + ')" ' + (current >= totalPages ? 'disabled' : '') + ' class="px-3 py-2 rounded-lg border border-slate-300 text-sm font-medium ' + (current >= totalPages ? 'opacity-50 cursor-not-allowed bg-slate-50 text-slate-400' : 'bg-white text-slate-700 hover:bg-slate-50') + '">다음 <i class="fas fa-chevron-right ml-1"></i></button>';
                container.innerHTML = html;
            }

            window.__lmsStudentsPage = function(page) { loadStudents(page); };
            window.__lmsSetRowsPerPage = function(n) { setRowsPerPageLms(n); };

            document.getElementById('studentsTableBody').addEventListener('click', function(e) {
                if (e.target.closest('button, a')) return;
                const row = e.target.closest('tr[data-href]');
                if (row) location.href = row.getAttribute('data-href');
            });

            // NCS 평가 답안·첨부파일 강사 대리입력 모달
            let proxyPlansCache = null;
            let activeProxyStudent = { id: null, name: '' };

            async function ensureProxyPlans() {
                if (proxyPlansCache) return proxyPlansCache;
                const _sid = new URLSearchParams(window.location.search).get('session_id') || '';
                const all = [];
                for (const r of [1, 2, 3]) {
                    try {
                        const res = await fetch('/api/ncs/plans?courseId=' + encodeURIComponent(courseId) + '&evaluation_round=' + r + (_sid ? '&session_id=' + encodeURIComponent(_sid) : ''), {
                            headers: { 'Authorization': 'Bearer ' + getToken() }
                        });
                        const j = await res.json();
                        (Array.isArray(j?.data) ? j.data : []).forEach(p => all.push({ ...p, __round: r }));
                    } catch (_) {}
                }
                proxyPlansCache = all;
                return all;
            }

            window.__openStudentNcsProxy = async function(studentId, studentName) {
                activeProxyStudent = { id: Number(studentId), name: studentName || '수강생' };
                const modal = document.getElementById('studentNcsProxyModal');
                const nameEl = document.getElementById('ncsProxyStudentName');
                const planSel = document.getElementById('ncsProxyPlanSelect');
                if (!modal || !planSel) return;
                if (nameEl) nameEl.textContent = activeProxyStudent.name;
                modal.classList.remove('hidden');
                modal.classList.add('flex');
                planSel.innerHTML = '<option value="">평가 계획을 불러오는 중...</option>';
                const plans = await ensureProxyPlans();
                if (!plans.length) {
                    planSel.innerHTML = '<option value="">등록된 NCS 본평가 계획이 없습니다</option>';
                    document.getElementById('ncsProxyExistingBox').innerHTML = '<p class="text-xs text-slate-400">먼저 NCS평가(본평가)관리 > 평가계획에서 계획을 저장해 주세요.</p>';
                    return;
                }
                planSel.innerHTML = plans.map(p => {
                    const label = '[' + p.__round + '차] ' + (p.subject_name || p.unit_name || '교과목') + (p.planned_date ? ' (' + p.planned_date + ')' : '');
                    return '<option value="' + p.id + '">' + label + '</option>';
                }).join('');
                await window.__onNcsProxyPlanChange(planSel.value);
            };

            window.__closeStudentNcsProxy = function() {
                const modal = document.getElementById('studentNcsProxyModal');
                if (modal) {
                    modal.classList.add('hidden');
                    modal.classList.remove('flex');
                }
            };

            let activeProxyQuestions = [];
            let extraModalQuestionCount = 0;

            function escHtml(v) {
                return String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
            }

            function stripHtmlToPlain(html) {
                var clean = String(html || '')
                    .replace(/<!--qimg-->[\\s\\S]*?<!--\\/qimg-->/gi, '')
                    .replace(/<!--\\/?qimg-->/gi, '')
                    .replace(/<!--\\/?qbody-->/gi, '');
                const tmp = document.createElement('div');
                tmp.innerHTML = clean;
                return (tmp.textContent || tmp.innerText || '').replace(/\\s+/g, ' ').trim();
            }

            function formatModalNumberedComment(comment) {
                const raw = String(comment || '').trim();
                if (!raw) return '';
                const lines = raw.split(/\\r?\\n/).map(l => l.trim()).filter(Boolean);
                const hasNumbered = lines.some(l => /^\\d+\\s*[\\.\\)\\ 번:]/.test(l));
                if (!hasNumbered && lines.length <= 1) {
                    return '<div class="text-slate-700 mt-1 whitespace-pre-wrap bg-white p-2 rounded border border-slate-100">' + escHtml(raw) + '</div>';
                }
                return '<div class="space-y-1 mt-1">' + lines.map(line => {
                    const m = line.match(/^(\\d+)\\s*(?:[\\.\\)\\:]|번\\s*:?)\\s*(.*)$/);
                    if (m) {
                        return '<div class="flex items-start gap-1.5 text-xs bg-white border border-slate-200 rounded-lg px-2 py-1">' +
                            '<span class="inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 rounded bg-indigo-600 text-white text-[10px] font-black shrink-0">' + escHtml(m[1]) + '</span>' +
                            '<span class="text-slate-800 font-medium break-all whitespace-pre-wrap">' + escHtml(m[2] || '-') + '</span>' +
                        '</div>';
                    }
                    return '<div class="text-xs text-slate-600 bg-white rounded px-2 py-1 whitespace-pre-wrap">' + escHtml(line) + '</div>';
                }).join('') + '</div>';
            }

            function parseModalNumberedAnswers(comment) {
                const map = {};
                const extra = [];
                String(comment || '').split(/\\r?\\n/).forEach(line => {
                    const t = line.trim();
                    if (!t) return;
                    const m = t.match(/^(\\d+)\\s*(?:[\\.\\)\\:]|번\\s*:?)\\s*(.*)$/);
                    if (m) map[Number(m[1])] = m[2] || '';
                    else if (t.startsWith('[비고]')) extra.push(t.replace(/^\\[비고\\]\\s*/, ''));
                    else extra.push(t);
                });
                return { map, extra: extra.join('\\n') };
            }

            function renderModalQuestionInputs(prefillComment) {
                const box = document.getElementById('ncsProxyNumberedBox');
                const label = document.getElementById('ncsProxyQCountLabel');
                const memoEl = document.getElementById('ncsProxyAnswer');
                if (!box) return;
                const qRows = Array.isArray(activeProxyQuestions) ? activeProxyQuestions : [];
                const baseCount = qRows.length > 0 ? qRows.length : 1;
                const totalCount = baseCount + extraModalQuestionCount;
                if (label) label.textContent = qRows.length > 0 ? ('등록된 평가문항 ' + qRows.length + '개 기준') : ('총 ' + totalCount + '개 문항 입력란');
                const parsed = parseModalNumberedAnswers(prefillComment || '');
                if (memoEl && prefillComment != null) memoEl.value = parsed.extra || '';

                let html = '';
                for (let i = 0; i < totalCount; i++) {
                    const q = qRows[i] || null;
                    const qNo = q && q.no ? Number(q.no) : (i + 1);
                    const qText = q ? stripHtmlToPlain(q.text) : '';
                    const cleanPrompt = qText.replace(new RegExp('^' + qNo + '\\s*[\\.\\)]\\s*'), '');
                    const val = parsed.map[qNo] != null ? parsed.map[qNo] : '';
                    html += '<div class="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-2">' +
                        '<div class="flex items-start gap-2.5">' +
                            '<span class="inline-flex items-center justify-center px-2 py-0.5 rounded-lg bg-indigo-600 text-white text-xs font-black shrink-0 mt-0.5">1. 문항 ' + qNo + '</span>' +
                            '<div class="flex-1 min-w-0 space-y-1.5">' +
                                (cleanPrompt
                                    ? '<p class="text-xs font-bold text-slate-800 break-keep">' + escHtml(cleanPrompt) + '</p>'
                                    : '<p class="text-xs font-bold text-slate-600">' + qNo + '번 문항 정답 / 답안</p>') +
                                '<input type="text" data-modal-qno="' + qNo + '" value="' + escHtml(val) + '" placeholder="' + qNo + '번 문항 정답 또는 답안을 입력하세요" class="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:ring-2 focus:ring-sky-500 outline-none" />' +
                            '</div>' +
                        '</div>' +
                        '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">' +
                            '<div class="rounded-lg border border-amber-200 bg-white p-2">' +
                                '<label class="block text-[11px] font-black text-amber-800 mb-1"><span class="inline-block px-1.5 py-0.5 rounded bg-amber-100 mr-1">사진란</span>' + qNo + '번 사진/이미지 (멀티)</label>' +
                                '<input type="file" data-modal-qphoto="' + qNo + '" multiple accept="image/*" class="block w-full text-xs text-slate-600 file:mr-2 file:px-2.5 file:py-1 file:rounded-lg file:border file:border-amber-200 file:bg-amber-50 file:text-amber-800 file:text-xs file:font-bold" />' +
                            '</div>' +
                            '<div class="rounded-lg border border-emerald-200 bg-white p-2">' +
                                '<label class="block text-[11px] font-black text-emerald-800 mb-1"><span class="inline-block px-1.5 py-0.5 rounded bg-emerald-100 mr-1">첨부파일란</span>' + qNo + '번 설계·문서 파일 (멀티)</label>' +
                                '<input type="file" data-modal-qfile="' + qNo + '" multiple accept=".stl,.step,.stp,.iges,.igs,.obj,.3mf,.f3d,.gcode,.dwg,.dxf,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.hwp,.txt,.zip,.rar,.7z,.mp4,image/*" class="block w-full text-xs text-slate-600 file:mr-2 file:px-2.5 file:py-1 file:rounded-lg file:border file:border-emerald-200 file:bg-emerald-50 file:text-emerald-800 file:text-xs file:font-bold" />' +
                            '</div>' +
                        '</div>' +
                    '</div>';
                }
                box.innerHTML = html;
            }

            window.__addModalProxyQuestion = function() {
                const cur = collectModalFormattedAnswers();
                extraModalQuestionCount += 1;
                renderModalQuestionInputs(cur);
            };

            function collectModalFormattedAnswers() {
                const inputs = Array.from(document.querySelectorAll('#ncsProxyNumberedBox input[data-modal-qno]'));
                const lines = [];
                let anyNum = false;
                inputs.forEach(inp => {
                    const no = inp.getAttribute('data-modal-qno');
                    const v = String(inp.value || '').trim();
                    if (v !== '') anyNum = true;
                    lines.push(no + '. ' + v);
                });
                const memo = (document.getElementById('ncsProxyAnswer')?.value || '').trim();
                const out = [];
                if (anyNum) out.push(...lines);
                if (memo) out.push(anyNum ? ('[비고] ' + memo) : memo);
                return out.join('\\n').trim();
            }

            window.__onNcsProxyPlanChange = async function(planId) {
                const box = document.getElementById('ncsProxyExistingBox');
                const titleInput = document.getElementById('ncsProxyTitle');
                const plans = proxyPlansCache || [];
                const plan = plans.find(p => String(p.id) === String(planId));
                if (titleInput && plan) {
                    titleInput.value = (plan.subject_name || plan.unit_name || '본평가') + ' - ' + activeProxyStudent.name + ' (강사 대리입력)';
                }
                if (!box || !planId || !activeProxyStudent.id) return;
                box.innerHTML = '<p class="text-xs text-slate-400">제출 내역 및 문항 조회 중...</p>';
                try {
                    const _sid = new URLSearchParams(window.location.search).get('session_id') || '';
                    const [evRes, evalRes] = await Promise.all([
                        fetch('/api/ncs/evidence?planId=' + encodeURIComponent(planId) + '&studentId=' + encodeURIComponent(activeProxyStudent.id), {
                            headers: { 'Authorization': 'Bearer ' + getToken() }
                        }),
                        fetch('/api/ncs/evaluations/' + encodeURIComponent(planId) + (_sid ? '?session_id=' + encodeURIComponent(_sid) : ''), {
                            headers: { 'Authorization': 'Bearer ' + getToken() }
                        })
                    ]);
                    const j = await evRes.json();
                    const evalJ = await evalRes.json();
                    activeProxyQuestions = Array.isArray(evalJ?.exam_spec?.questions?.rows) ? evalJ.exam_spec.questions.rows : [];
                    extraModalQuestionCount = 0;
                    const list = Array.isArray(j?.data) ? j.data : [];
                    const latestWithComment = list.find(ev => ev && String(ev.comment || '').trim() !== '');
                    renderModalQuestionInputs(latestWithComment ? latestWithComment.comment : '');
                    if (!list.length) {
                        box.innerHTML = '<p class="text-xs text-slate-400">아직 제출된 답안이나 첨부파일이 없습니다.</p>';
                        return;
                    }
                    box.innerHTML = '<div class="space-y-1.5">' + list.map(ev => {
                        const hasUrl = ev.file_url && String(ev.file_url).trim() !== '';
                        return '<div class="rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-xs flex items-start justify-between gap-2">' +
                            '<div class="min-w-0 flex-1">' +
                                (hasUrl
                                    ? '<a href="' + escHtml(ev.file_url) + '" target="_blank" rel="noopener" class="font-bold text-sky-700 hover:underline break-all"><i class="fas fa-paperclip mr-1"></i>' + escHtml(ev.file_name || '제출파일') + '</a>'
                                    : '<span class="font-bold text-indigo-700"><i class="fas fa-pen-nib mr-1"></i>' + escHtml(ev.file_name || '답안 입력') + '</span>') +
                                (ev.comment ? formatModalNumberedComment(ev.comment) : '') +
                            '</div>' +
                            '<button type="button" onclick="window.__deleteNcsProxyEvidence(' + ev.id + ')" class="text-slate-400 hover:text-rose-500 px-1" title="삭제"><i class="fas fa-trash-can"></i></button>' +
                        '</div>';
                    }).join('') + '</div>';
                } catch (_) {
                    box.innerHTML = '<p class="text-xs text-rose-500">제출 내역을 불러오지 못했습니다.</p>';
                }
            };

            window.__deleteNcsProxyEvidence = async function(evId) {
                if (!confirm('이 제출물/답안을 삭제하시겠습니까?')) return;
                try {
                    const res = await fetch('/api/ncs/evidence/' + evId, {
                        method: 'DELETE',
                        headers: { 'Authorization': 'Bearer ' + getToken() }
                    });
                    const j = await res.json();
                    if (j?.success) {
                        await window.__onNcsProxyPlanChange(document.getElementById('ncsProxyPlanSelect').value);
                    } else {
                        alert(j?.error || '삭제 실패');
                    }
                } catch (_) {
                    alert('삭제 중 오류가 발생했습니다.');
                }
            };

            window.__submitStudentNcsProxy = async function() {
                const planId = document.getElementById('ncsProxyPlanSelect')?.value;
                if (!planId || !activeProxyStudent.id) { alert('평가 계획을 선택하세요.'); return; }
                const title = (document.getElementById('ncsProxyTitle')?.value || '').trim() || '강사 대리입력';
                const url = (document.getElementById('ncsProxyUrl')?.value || '').trim();
                const answer = collectModalFormattedAnswers();
                const fi = document.getElementById('ncsProxyFiles');
                const files = fi && fi.files ? Array.from(fi.files) : [];
                const perQPhotoInputs = Array.from(document.querySelectorAll('#ncsProxyNumberedBox input[data-modal-qphoto]'));
                const perQFileInputs = Array.from(document.querySelectorAll('#ncsProxyNumberedBox input[data-modal-qfile]'));
                const perQItems = [];
                perQPhotoInputs.forEach(inp => {
                    const qNo = inp.getAttribute('data-modal-qphoto');
                    const list = inp.files ? Array.from(inp.files) : [];
                    list.forEach(f => perQItems.push({ qNo, kind: 'photo', file: f }));
                });
                perQFileInputs.forEach(inp => {
                    const qNo = inp.getAttribute('data-modal-qfile');
                    const list = inp.files ? Array.from(inp.files) : [];
                    list.forEach(f => perQItems.push({ qNo, kind: 'file', file: f }));
                });
                if (!files.length && !perQItems.length && !url && !answer) {
                    alert('문항별 정답/답안 내용을 입력하거나 사진/파일 또는 링크를 첨부해 주세요.');
                    return;
                }
                const btn = document.getElementById('ncsProxySaveBtn');
                if (btn) { btn.disabled = true; btn.textContent = '저장 중...'; }
                try {
                    const items = [];
                    for (const qf of perQItems) {
                        const fd = new FormData();
                        fd.append('file', qf.file);
                        fd.append('category', 'evidence');
                        fd.append('folder', 'ncs-evidence/' + planId);
                        const upRes = await fetch('/api/upload', {
                            method: 'POST',
                            headers: { 'Authorization': 'Bearer ' + getToken() },
                            body: fd
                        });
                        const upJson = await upRes.json();
                        if (!upJson?.success || !upJson?.data?.url) throw new Error(upJson?.error || (qf.file.name + ' 업로드 실패'));
                        const fType = qf.kind === 'photo' || String(qf.file.type || '').startsWith('image/') ? 'image' : 'document';
                        const prefix = qf.kind === 'photo' ? ('[문항 ' + qf.qNo + '][사진] ') : ('[문항 ' + qf.qNo + '][첨부파일] ');
                        items.push({ name: prefix + (upJson.data.originalName || qf.file.name), url: upJson.data.url, type: fType, comment: '' });
                    }
                    for (const f of files) {
                        const fd = new FormData();
                        fd.append('file', f);
                        fd.append('category', 'evidence');
                        fd.append('folder', 'ncs-evidence/' + planId);
                        const upRes = await fetch('/api/upload', {
                            method: 'POST',
                            headers: { 'Authorization': 'Bearer ' + getToken() },
                            body: fd
                        });
                        const upJson = await upRes.json();
                        if (!upJson?.success || !upJson?.data?.url) throw new Error(upJson?.error || (f.name + ' 업로드 실패'));
                        const fType = String(f.type || '').startsWith('image/') ? 'image' : 'document';
                        items.push({ name: title + ' · ' + (upJson.data.originalName || f.name), url: upJson.data.url, type: fType, comment: '' });
                    }
                    if (url) items.push({ name: title, url, type: 'link', comment: '' });
                    if (answer) items.push({ name: title, url: '', type: 'answer', comment: answer });

                    for (const it of items) {
                        const res = await fetch('/api/ncs/evidence', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                'Authorization': 'Bearer ' + getToken()
                            },
                            body: JSON.stringify({
                                plan_id: Number(planId),
                                student_id: activeProxyStudent.id,
                                file_name: it.name,
                                file_url: it.url,
                                file_type: it.type,
                                comment: it.comment != null ? it.comment : ''
                            })
                        });
                        const j = await res.json();
                        if (!j?.success) throw new Error(j?.error || '저장 실패');
                    }
                    document.getElementById('ncsProxyUrl').value = '';
                    document.getElementById('ncsProxyAnswer').value = '';
                    if (fi) fi.value = '';
                    alert('수강생 답안/첨부파일이 등록되었습니다.');
                    await window.__onNcsProxyPlanChange(planId);
                } catch (e) {
                    alert(e.message || '저장 중 오류가 발생했습니다.');
                } finally {
                    if (btn) { btn.disabled = false; btn.textContent = '대리 답안 · 파일 저장'; }
                }
            };

            // LMS 수강생 관리: 중도포기(기록 보존) / 등록 취소(완전 삭제) 모달 제어
            let activeLeaveTarget = { id: null, name: '', attCount: 0, alreadyDropped: false };

            function lmsKstToday() {
                return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
            }

            function getLmsLeaveMode() {
                const cancelRadio = document.getElementById('lmsLeaveActionCancel');
                return (cancelRadio && cancelRadio.checked) ? 'cancel' : 'dropout';
            }

            window.__syncLmsLeaveUi = function() {
                const mode = getLmsLeaveMode();
                const dropoutRadio = document.getElementById('lmsLeaveActionDropout');
                const cancelRadio = document.getElementById('lmsLeaveActionCancel');
                const dropoutCard = document.getElementById('lmsLeaveActionDropoutCard');
                const cancelCard = document.getElementById('lmsLeaveActionCancelCard');
                const fieldsBox = document.getElementById('lmsDropoutFieldsBox');
                const warningBox = document.getElementById('lmsCancelWarningBox');
                const warningDetail = document.getElementById('lmsCancelWarningDetail');
                const submitBtn = document.getElementById('lmsLeaveSubmitBtn');
                const targetEl = document.getElementById('lmsLeaveTarget');

                if (dropoutRadio) dropoutRadio.disabled = activeLeaveTarget.alreadyDropped;
                if (dropoutCard) {
                    if (activeLeaveTarget.alreadyDropped) {
                        dropoutCard.className = 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-slate-100 bg-slate-50 opacity-50 cursor-not-allowed transition';
                    } else if (mode === 'dropout') {
                        dropoutCard.className = 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-rose-500 bg-rose-50/50 cursor-pointer transition';
                    } else {
                        dropoutCard.className = 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-slate-200 bg-white hover:border-rose-300 cursor-pointer transition';
                    }
                }
                if (cancelCard) {
                    cancelCard.className = mode === 'cancel'
                        ? 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-red-600 bg-red-50/60 cursor-pointer transition'
                        : 'relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-slate-200 bg-white hover:border-red-300 cursor-pointer transition';
                }
                if (cancelRadio && mode === 'cancel') cancelRadio.checked = true;
                if (dropoutRadio && mode === 'dropout') dropoutRadio.checked = true;

                if (fieldsBox) fieldsBox.classList.toggle('hidden', mode !== 'dropout');
                if (warningBox) warningBox.classList.toggle('hidden', mode !== 'cancel');

                if (targetEl) {
                    const who = (activeLeaveTarget.name || '수강생') + ' 훈련생';
                    targetEl.textContent = mode === 'cancel'
                        ? (who + '의 수강 등록을 완전히 취소합니다. (자료 미잔존)')
                        : (who + '을 이 회차에서 중도포기(중도탈락) 처리합니다.');
                }
                if (warningDetail) {
                    const attText = activeLeaveTarget.attCount > 0
                        ? ('현재 기록된 출결 ' + activeLeaveTarget.attCount + '건을 포함하여 ')
                        : '';
                    warningDetail.textContent = attText + '해당 회차의 수강 배정·출결·평가·설문 응답 기록이 모두 영구 삭제되며, 출석부 등 어떤 자료에도 남지 않습니다.';
                }
                if (submitBtn) {
                    if (mode === 'cancel') {
                        submitBtn.textContent = '등록 취소 (자료 삭제)';
                        submitBtn.className = 'px-4 py-2 rounded-xl text-sm font-bold bg-red-700 text-white hover:bg-red-800 transition';
                    } else {
                        submitBtn.textContent = '중도포기 처리';
                        submitBtn.className = 'px-4 py-2 rounded-xl text-sm font-bold bg-rose-600 text-white hover:bg-rose-700 transition';
                    }
                }
            };

            window.__openLmsLeaveModal = function(studentId, defaultMode) {
                if (!resolvedSessionId) {
                    alert('연결된 HRD 회차 정보를 찾을 수 없습니다.');
                    return;
                }
                const meta = studentLeaveMeta[String(studentId)] || { name: '수강생', attCount: 0, alreadyDropped: false };
                activeLeaveTarget = {
                    id: Number(studentId),
                    name: meta.name || '수강생',
                    attCount: Number(meta.attCount || 0),
                    alreadyDropped: !!meta.alreadyDropped
                };
                const mode = activeLeaveTarget.alreadyDropped ? 'cancel' : (defaultMode === 'cancel' ? 'cancel' : 'dropout');
                const dropoutRadio = document.getElementById('lmsLeaveActionDropout');
                const cancelRadio = document.getElementById('lmsLeaveActionCancel');
                if (dropoutRadio) dropoutRadio.checked = (mode === 'dropout');
                if (cancelRadio) cancelRadio.checked = (mode === 'cancel');
                const dateEl = document.getElementById('lmsDropoutDate');
                const reasonEl = document.getElementById('lmsDropoutReason');
                const memoEl = document.getElementById('lmsDropoutMemo');
                if (dateEl) dateEl.value = lmsKstToday();
                if (reasonEl) reasonEl.value = '';
                if (memoEl) memoEl.value = '';
                window.__syncLmsLeaveUi();
                const modal = document.getElementById('lmsLeaveModal');
                if (modal) {
                    modal.classList.remove('hidden');
                    modal.classList.add('flex');
                }
            };

            window.__closeLmsLeaveModal = function() {
                const modal = document.getElementById('lmsLeaveModal');
                if (modal) {
                    modal.classList.add('hidden');
                    modal.classList.remove('flex');
                }
                activeLeaveTarget = { id: null, name: '', attCount: 0, alreadyDropped: false };
            };

            window.__submitLmsLeave = async function() {
                if (!resolvedSessionId || !activeLeaveTarget.id) return;
                const mode = getLmsLeaveMode();
                const btn = document.getElementById('lmsLeaveSubmitBtn');

                if (mode === 'cancel') {
                    const msg = activeLeaveTarget.attCount > 0
                        ? ('정말로 [' + activeLeaveTarget.name + ']의 등록을 취소하시겠습니까?\\n\\n출결 기록 ' + activeLeaveTarget.attCount + '건을 포함해 이 회차의 모든 수강 자료가 영구 삭제되며 복구할 수 없습니다.')
                        : ('정말로 [' + activeLeaveTarget.name + ']의 등록을 취소하시겠습니까?\\n\\n해당 회차의 모든 수강 자료가 삭제되어 출석부 등에 남지 않습니다.');
                    if (!confirm(msg)) return;
                    if (btn) btn.disabled = true;
                    try {
                        const res = await fetch('/api/course-sessions/' + encodeURIComponent(resolvedSessionId) + '/enrollments/' + encodeURIComponent(activeLeaveTarget.id) + '?force=1', {
                            method: 'DELETE',
                            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
                            body: JSON.stringify({ force: true })
                        });
                        const json = await res.json();
                        if (json && json.success) {
                            window.__closeLmsLeaveModal();
                            await loadStudents(currentPage);
                        } else {
                            alert((json && json.error) || '등록 취소 실패');
                        }
                    } catch (_) {
                        alert('등록 취소 처리 중 오류가 발생했습니다.');
                    } finally {
                        if (btn) btn.disabled = false;
                    }
                    return;
                }

                const reason = (document.getElementById('lmsDropoutReason') && document.getElementById('lmsDropoutReason').value) || '';
                if (!reason) {
                    alert('중도포기 사유를 선택하세요.');
                    return;
                }
                if (btn) btn.disabled = true;
                try {
                    const res = await fetch('/api/course-sessions/' + encodeURIComponent(resolvedSessionId) + '/enrollments/' + encodeURIComponent(activeLeaveTarget.id) + '/dropout', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
                        body: JSON.stringify({
                            dropped_at: (document.getElementById('lmsDropoutDate') && document.getElementById('lmsDropoutDate').value) || lmsKstToday(),
                            reason: reason,
                            memo: (document.getElementById('lmsDropoutMemo') && document.getElementById('lmsDropoutMemo').value) || ''
                        })
                    });
                    const json = await res.json();
                    if (json && json.success) {
                        window.__closeLmsLeaveModal();
                        await loadStudents(currentPage);
                    } else {
                        alert((json && json.error) || '중도포기 처리 실패');
                    }
                } catch (_) {
                    alert('중도포기 처리 중 오류가 발생했습니다.');
                } finally {
                    if (btn) btn.disabled = false;
                }
            };

            window.__restoreLmsDropped = async function(uid) {
                if (!resolvedSessionId || !uid) return;
                if (!confirm('중도포기(중도탈락)를 취소하고 다시 수강 중으로 되돌릴까요?')) return;
                try {
                    const res = await fetch('/api/course-sessions/' + encodeURIComponent(resolvedSessionId) + '/enrollments/' + encodeURIComponent(uid) + '/restore', {
                        method: 'POST',
                        headers: { 'Authorization': 'Bearer ' + getToken() }
                    });
                    const json = await res.json();
                    if (json && json.success) {
                        await loadStudents(currentPage);
                    } else {
                        alert((json && json.error) || '수강 복귀 처리 실패');
                    }
                } catch (_) {
                    alert('수강 복귀 처리 중 오류가 발생했습니다.');
                }
            };

            // LMS 수강생 비밀번호 초기화 / 임시 비밀번호 발급 모달 제어
            let activeResetPwdUserId = null;

            window.__openLmsResetPwdModal = function(uid) {
                const meta = studentLeaveMeta[String(uid)] || { name: '수강생', email: '' };
                activeResetPwdUserId = Number(uid);
                const modal = document.getElementById('lmsResetPwdModal');
                const step1 = document.getElementById('lmsResetPwdStep1');
                const step2 = document.getElementById('lmsResetPwdStep2');
                const target1 = document.getElementById('lmsResetPwdTarget');
                const target2 = document.getElementById('lmsResetPwdDoneTarget');
                const errBox = document.getElementById('lmsResetPwdErr');
                const emailChk = document.getElementById('lmsResetPwdSendEmail');
                const emailStatus = document.getElementById('lmsResetPwdEmailStatus');
                const confirmBtn = document.getElementById('lmsResetPwdConfirmBtn');
                const label = meta.name + (meta.email ? ' (' + meta.email + ')' : '');
                if (target1) target1.textContent = label;
                if (target2) target2.textContent = label;
                if (errBox) { errBox.classList.add('hidden'); errBox.textContent = ''; }
                if (emailChk) emailChk.checked = Boolean(meta.email && meta.email.indexOf('@') > 0);
                if (emailStatus) { emailStatus.className = 'hidden'; emailStatus.textContent = ''; }
                if (confirmBtn) { confirmBtn.disabled = false; confirmBtn.textContent = '임시 비밀번호 발급'; }
                if (step1) step1.classList.remove('hidden');
                if (step2) step2.classList.add('hidden');
                if (modal) { modal.classList.remove('hidden'); modal.classList.add('flex'); }
            };

            window.__closeLmsResetPwdModal = function() {
                const modal = document.getElementById('lmsResetPwdModal');
                if (modal) { modal.classList.add('hidden'); modal.classList.remove('flex'); }
                activeResetPwdUserId = null;
            };

            window.__executeLmsResetPwd = async function() {
                if (!activeResetPwdUserId) return;
                const btn = document.getElementById('lmsResetPwdConfirmBtn');
                const errBox = document.getElementById('lmsResetPwdErr');
                const emailChk = document.getElementById('lmsResetPwdSendEmail');
                const sendEmail = Boolean(emailChk && emailChk.checked);
                if (errBox) errBox.classList.add('hidden');
                if (btn) { btn.disabled = true; btn.textContent = '발급 중...'; }
                try {
                    const res = await fetch('/api/users/' + encodeURIComponent(activeResetPwdUserId) + '/reset-password', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + getToken() },
                        body: JSON.stringify({ send_email: sendEmail })
                    });
                    const json = await res.json();
                    if (json && json.success) {
                        const pwdEl = document.getElementById('lmsIssuedTempPwd');
                        const emailStatus = document.getElementById('lmsResetPwdEmailStatus');
                        if (pwdEl) pwdEl.textContent = json.temp_password || '';
                        if (emailStatus) {
                            if (sendEmail && json.email_sent) {
                                emailStatus.textContent = '✓ 등록된 이메일로 임시 비밀번호 안내 메일을 발송했습니다.';
                                emailStatus.className = 'rounded-xl px-3.5 py-2.5 text-xs font-bold bg-emerald-50 border border-emerald-200 text-emerald-700';
                            } else if (sendEmail && json.email_error) {
                                emailStatus.textContent = '메일 발송 실패: ' + json.email_error;
                                emailStatus.className = 'rounded-xl px-3.5 py-2.5 text-xs font-bold bg-amber-50 border border-amber-200 text-amber-800';
                            } else {
                                emailStatus.className = 'hidden';
                            }
                        }
                        const step1 = document.getElementById('lmsResetPwdStep1');
                        const step2 = document.getElementById('lmsResetPwdStep2');
                        if (step1) step1.classList.add('hidden');
                        if (step2) step2.classList.remove('hidden');
                    } else {
                        if (errBox) {
                            errBox.textContent = (json && json.error) || '임시 비밀번호 발급에 실패했습니다.';
                            errBox.classList.remove('hidden');
                        }
                        if (btn) { btn.disabled = false; btn.textContent = '임시 비밀번호 발급'; }
                    }
                } catch (_) {
                    if (errBox) {
                        errBox.textContent = '서버 연결에 실패했습니다.';
                        errBox.classList.remove('hidden');
                    }
                    if (btn) { btn.disabled = false; btn.textContent = '임시 비밀번호 발급'; }
                }
            };

            window.__copyLmsTempPwd = function() {
                const pwdEl = document.getElementById('lmsIssuedTempPwd');
                const btn = document.getElementById('lmsCopyTempPwdBtn');
                const text = pwdEl ? pwdEl.textContent.trim() : '';
                if (!text || !navigator.clipboard) return;
                navigator.clipboard.writeText(text).then(function() {
                    if (btn) {
                        btn.textContent = '복사됨 ✓';
                        setTimeout(function() { btn.textContent = '복사'; }, 2000);
                    }
                });
            };

            document.getElementById('studentSearch').addEventListener('keyup', function(e) {
                if (e.key === 'Enter') loadStudents(1);
            });

            if (document.readyState === 'loading') {
                document.addEventListener('DOMContentLoaded', function() { loadStudents(1); });
            } else {
                loadStudents(1);
            }
        })();
    </script>
            </div>
        </div>
    </div>

    <!-- 수강생 관리: 강사 대리 NCS 답안·파일 입력 모달 -->
    <div id="studentNcsProxyModal" class="fixed inset-0 z-50 hidden items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4">
        <div class="bg-white rounded-3xl shadow-2xl border border-slate-200 max-w-2xl w-full overflow-hidden">
            <div class="px-6 py-4 bg-slate-50 border-b border-slate-100 flex items-center justify-between">
                <div>
                    <span class="text-[10px] font-black uppercase tracking-widest text-sky-600">NCS 본평가 강사 대리 입력</span>
                    <h3 class="text-lg font-black text-slate-900 mt-0.5"><span id="ncsProxyStudentName">수강생</span> · 답안 및 첨부파일 등록</h3>
                </div>
                <button type="button" onclick="window.__closeStudentNcsProxy()" class="w-9 h-9 rounded-xl bg-white border border-slate-200 text-slate-400 hover:text-slate-700 flex items-center justify-center"><i class="fas fa-times"></i></button>
            </div>
            <div class="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
                <div>
                    <label class="block text-xs font-black text-slate-700 mb-1">1. 평가 교과목(계획) 선택</label>
                    <select id="ncsProxyPlanSelect" onchange="window.__onNcsProxyPlanChange(this.value)" class="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-sm font-bold text-slate-800 bg-white"></select>
                </div>
                <div>
                    <label class="block text-xs font-black text-slate-700 mb-1">기존 제출 내역</label>
                    <div id="ncsProxyExistingBox" class="rounded-xl border border-slate-200 p-3 bg-white max-h-40 overflow-y-auto"></div>
                </div>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                        <label class="block text-xs font-bold text-slate-600 mb-1">제출 제목</label>
                        <input id="ncsProxyTitle" type="text" class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
                    </div>
                    <div>
                        <label class="block text-xs font-bold text-slate-600 mb-1">외부 링크 (선택)</label>
                        <input id="ncsProxyUrl" type="url" placeholder="https://..." class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm" />
                    </div>
                </div>
                <div>
                    <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <label class="block text-xs font-bold text-slate-600">문항별 정답 / 답안 입력 (<span id="ncsProxyQCountLabel">문항 수에 맞춰 자동 표시</span>)</label>
                        <button type="button" onclick="window.__addModalProxyQuestion()" class="px-2.5 py-1 rounded-lg border border-sky-200 bg-sky-50 text-sky-700 text-[11px] font-black hover:bg-sky-100">
                            <i class="fas fa-plus mr-1"></i>문항 입력란 추가
                        </button>
                    </div>
                    <div id="ncsProxyNumberedBox" class="space-y-2"></div>
                    <div class="mt-2.5">
                        <label class="block text-[11px] font-bold text-slate-500 mb-1">추가 메모 / 종합 의견 (선택)</label>
                        <textarea id="ncsProxyAnswer" rows="2" placeholder="추가 서술 답안이나 메모가 있으면 입력하세요..." class="w-full px-3 py-2 rounded-xl border border-slate-200 text-sm focus:ring-2 focus:ring-sky-500 outline-none"></textarea>
                    </div>
                </div>
                <div>
                    <label class="block text-xs font-bold text-slate-600 mb-1">평가 결과물 파일 첨부 (다중 선택 가능)</label>
                    <input id="ncsProxyFiles" type="file" multiple accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.gif,.webp,.txt,.zip,.rar,.stl,.step,.stp,.iges,.igs,.obj,.3mf,.f3d,.gcode,.mp4" class="block w-full text-sm text-slate-600 file:mr-3 file:px-4 file:py-2 file:rounded-xl file:border-0 file:bg-sky-50 file:text-sky-700 file:text-xs file:font-black hover:file:bg-sky-100" />
                </div>
            </div>
            <div class="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
                <button type="button" onclick="window.__closeStudentNcsProxy()" class="px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 hover:bg-slate-100">닫기</button>
                <button type="button" id="ncsProxySaveBtn" onclick="window.__submitStudentNcsProxy()" class="px-5 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-black hover:bg-sky-700">대리 답안 · 파일 저장</button>
            </div>
        </div>
    </div>
    <!-- 수강생 관리: 중도포기 / 등록 취소 모달 -->
    <div id="lmsLeaveModal" class="hidden fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm items-center justify-center p-4" onclick="if(event.target===this)window.__closeLmsLeaveModal()">
        <div class="bg-white rounded-[2.5rem] border border-slate-200/60 shadow-2xl w-full max-w-lg p-8">
            <h3 class="text-lg font-black tracking-tight text-slate-800 mb-1">
                <i class="fas fa-user-minus text-rose-500 mr-2"></i>수강생 중도포기 / 등록 취소
            </h3>
            <p id="lmsLeaveTarget" class="text-sm text-slate-500 mb-4"></p>

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mb-5">
                <label id="lmsLeaveActionDropoutCard" class="relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-rose-500 bg-rose-50/50 cursor-pointer transition">
                    <input type="radio" name="lmsLeaveActionType" id="lmsLeaveActionDropout" value="dropout" checked onchange="window.__syncLmsLeaveUi()" class="mt-0.5 accent-rose-600">
                    <div>
                        <div class="text-sm font-black text-slate-800">중도포기</div>
                        <div class="text-[11px] text-slate-500 leading-snug mt-0.5">기록 보존 · 출석부에 (중도탈락) 표기</div>
                    </div>
                </label>
                <label id="lmsLeaveActionCancelCard" class="relative flex items-start gap-2.5 p-3.5 rounded-2xl border-2 border-slate-200 bg-white hover:border-red-300 cursor-pointer transition">
                    <input type="radio" name="lmsLeaveActionType" id="lmsLeaveActionCancel" value="cancel" onchange="window.__syncLmsLeaveUi()" class="mt-0.5 accent-red-600">
                    <div>
                        <div class="text-sm font-black text-red-700">등록 취소</div>
                        <div class="text-[11px] text-slate-500 leading-snug mt-0.5">완전 삭제 · 출석부 등 모든 자료 미잔존</div>
                    </div>
                </label>
            </div>

            <div id="lmsDropoutFieldsBox">
                <div class="mb-4 px-3.5 py-2.5 rounded-xl bg-rose-50/70 border border-rose-100 text-xs text-rose-800">
                    <i class="fas fa-info-circle mr-1"></i>기존 출결·평가 기록이 보존되며 출석부 등에 <strong>(중도탈락)</strong>으로 표기됩니다.
                </div>
                <label class="block text-xs font-bold text-slate-500 mb-1">포기(탈락)일</label>
                <input type="date" id="lmsDropoutDate" class="w-full mb-4 px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-rose-200 outline-none">
                <label class="block text-xs font-bold text-slate-500 mb-1">사유</label>
                <select id="lmsDropoutReason" class="w-full mb-4 px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-rose-200 outline-none">
                    <option value="">사유를 선택하세요</option>
                    <option value="employment">취업</option>
                    <option value="personal">개인 사정</option>
                    <option value="attendance">출석 미달</option>
                    <option value="other">기타</option>
                </select>
                <label class="block text-xs font-bold text-slate-500 mb-1">메모 (선택)</label>
                <textarea id="lmsDropoutMemo" rows="3" maxlength="500" placeholder="예: 10/7 전화 상담 후 포기 의사 확인" class="w-full mb-6 px-3 py-2 border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-rose-200 outline-none"></textarea>
            </div>

            <div id="lmsCancelWarningBox" class="hidden mb-6 p-4 rounded-2xl bg-red-50 border border-red-200 text-red-900 space-y-2">
                <div class="flex items-center gap-2 text-sm font-black text-red-700">
                    <i class="fas fa-exclamation-triangle"></i> 이 회차의 모든 수강 자료가 영구 삭제됩니다
                </div>
                <p id="lmsCancelWarningDetail" class="text-xs leading-relaxed text-red-800"></p>
                <p class="text-[11px] text-red-600/90">※ 훈련생 회원 계정 자체는 삭제되지 않으며, 이후 다시 과정에 배정할 수 있습니다.</p>
            </div>

            <div class="flex justify-end gap-2">
                <button type="button" onclick="window.__closeLmsLeaveModal()" class="px-4 py-2 rounded-xl text-sm font-bold text-slate-500 hover:bg-slate-100 transition">닫기</button>
                <button type="button" id="lmsLeaveSubmitBtn" onclick="window.__submitLmsLeave()" class="px-4 py-2 rounded-xl text-sm font-bold bg-rose-600 text-white hover:bg-rose-700 transition">중도포기 처리</button>
            </div>
        </div>
    </div>
    <!-- 수강생 관리: 비밀번호 초기화 / 임시 비밀번호 발급 모달 -->
    <div id="lmsResetPwdModal" class="hidden fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm items-center justify-center p-4" onclick="if(event.target===this)window.__closeLmsResetPwdModal()">
        <div class="bg-white rounded-[2.5rem] border border-slate-200/60 shadow-2xl w-full max-w-md overflow-hidden">
            <div id="lmsResetPwdStep1">
                <div class="px-6 py-5 border-b border-slate-100 flex items-center justify-between">
                    <h3 class="text-lg font-black text-slate-900"><i class="fas fa-key text-amber-500 mr-2"></i>임시 비밀번호 발급</h3>
                    <button type="button" onclick="window.__closeLmsResetPwdModal()" class="w-8 h-8 rounded-xl text-slate-400 hover:bg-slate-100 flex items-center justify-center"><i class="fas fa-times"></i></button>
                </div>
                <div class="p-6 space-y-4">
                    <div class="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 text-sm font-bold text-slate-800" id="lmsResetPwdTarget"></div>
                    <div class="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 leading-relaxed">
                        기존 비밀번호는 즉시 만료되고 <strong>무작위 8자리 임시 비밀번호</strong>가 발급됩니다. 수강생은 다음 로그인 시 <strong>새 비밀번호(6자 이상)로 반드시 재설정</strong>해야 합니다.
                    </div>
                    <label class="flex items-center gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer hover:bg-sky-50/50 transition">
                        <input type="checkbox" id="lmsResetPwdSendEmail" class="w-4 h-4 accent-sky-600 rounded">
                        <span class="text-xs font-bold text-slate-700">등록된 이메일로 임시 비밀번호 함께 발송</span>
                    </label>
                    <p id="lmsResetPwdErr" class="hidden text-xs font-bold text-rose-600"></p>
                </div>
                <div class="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-2">
                    <button type="button" onclick="window.__closeLmsResetPwdModal()" class="px-4 py-2 rounded-xl text-xs font-bold text-slate-500 hover:bg-slate-200/70 transition">취소</button>
                    <button type="button" id="lmsResetPwdConfirmBtn" onclick="window.__executeLmsResetPwd()" class="px-5 py-2 rounded-xl bg-amber-500 text-white text-xs font-black hover:bg-amber-600 transition">임시 비밀번호 발급</button>
                </div>
            </div>
            <div id="lmsResetPwdStep2" class="hidden p-6 text-center space-y-4">
                <div class="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto"><i class="fas fa-check text-xl"></i></div>
                <div>
                    <h3 class="text-lg font-black text-slate-900">임시 비밀번호 발급 완료</h3>
                    <p id="lmsResetPwdDoneTarget" class="text-xs text-slate-500 mt-1"></p>
                </div>
                <div class="p-4 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2">
                    <code id="lmsIssuedTempPwd" class="text-2xl font-black text-indigo-600 tracking-[0.18em] font-mono select-all flex-1 text-center"></code>
                    <button type="button" id="lmsCopyTempPwdBtn" onclick="window.__copyLmsTempPwd()" class="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 hover:text-indigo-600 hover:border-indigo-300 transition shrink-0">복사</button>
                </div>
                <div id="lmsResetPwdEmailStatus" class="hidden"></div>
                <p class="text-[11px] text-slate-400">보안상 창을 닫으면 임시 비밀번호를 다시 확인할 수 없습니다.</p>
                <button type="button" onclick="window.__closeLmsResetPwdModal()" class="w-full py-3 rounded-xl bg-slate-900 text-white text-sm font-bold hover:bg-indigo-600 transition">확인 및 닫기</button>
            </div>
        </div>
    </div>
</body>
</html>
 `;
