import { lmsHeaderHtml } from './components/lms_header';
import { LMS_SHELL_COLUMN_CLASS, LMS_SHELL_ROOT_CLASS, lmsFixedHeaderBlock, lmsScrollMainOpen } from './components/lms_page_shell';
import { hrdSidebar } from './components/hrd_sidebar';

export const adminLmsGradesHtml = (sidebar: string = hrdSidebar('courses')) => `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>성적 관리 - 와우쓰리디홍대센터</title>
    <link rel="stylesheet" href="/static/tailwind-app.css">
<link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    <style>
        .custom-scrollbar::-webkit-scrollbar { width: 4px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: #cbd5e1; border-radius: 2px; }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover { background: #94a3b8; }
    </style>
</head>
<body class="bg-gray-50 overflow-hidden">
    <div class="${LMS_SHELL_ROOT_CLASS}">
        ${sidebar}
        
        <div class="${LMS_SHELL_COLUMN_CLASS}">
            ${lmsFixedHeaderBlock(lmsHeaderHtml('grades'))}
            ${lmsScrollMainOpen()}

    <!-- 서브 헤더 -->
    <div class="bg-white border-b border-gray-200 sticky top-0 z-20">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
            <div class="flex flex-wrap justify-between items-center gap-3">
                <div>
                    <h2 class="text-xl font-bold text-gray-800">종합 성적표</h2>
                    <p id="gradeSummaryMeta" class="text-xs text-gray-400 mt-0.5">NCS 본평가 · 사전평가/시험 · 과제 성적을 통합 집계합니다.</p>
                </div>
                <div class="flex flex-wrap items-center gap-2">
                    <div id="gradeCategoryTabs" class="inline-flex items-center p-1 bg-slate-100 rounded-xl gap-1 text-xs font-bold">
                        <button type="button" data-cat="all" onclick="setGradeFilter('all')" class="grade-cat-btn px-3 py-1.5 rounded-lg bg-white text-slate-900 shadow-sm transition">전체</button>
                        <button type="button" data-cat="ncs" onclick="setGradeFilter('ncs')" class="grade-cat-btn px-3 py-1.5 rounded-lg text-slate-500 hover:text-slate-800 transition">NCS 본평가</button>
                        <button type="button" data-cat="exam" onclick="setGradeFilter('exam')" class="grade-cat-btn px-3 py-1.5 rounded-lg text-slate-500 hover:text-slate-800 transition">사전평가·시험</button>
                        <button type="button" data-cat="assignment" onclick="setGradeFilter('assignment')" class="grade-cat-btn px-3 py-1.5 rounded-lg text-slate-500 hover:text-slate-800 transition">과제</button>
                    </div>
                    <button onclick="exportGrades()" class="px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition flex items-center shadow-sm text-sm font-bold">
                        <i class="fas fa-file-excel mr-2"></i> 엑셀 다운로드
                    </button>
                    <button onclick="calculateFinal()" class="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition flex items-center shadow-sm text-sm font-bold">
                        <i class="fas fa-calculator mr-2"></i> 수료 처리
                    </button>
                </div>
            </div>
        </div>
    </div>

    <!-- 메인 컨텐츠 -->
    <main class="flex-1 max-w-full mx-auto w-full px-4 sm:px-6 lg:px-8 py-8 overflow-x-auto">
        <div class="bg-white rounded-xl shadow-sm border border-gray-200 min-w-max">
            <table class="min-w-full divide-y divide-gray-200">
                <thead class="bg-gray-50">
                    <tr id="tableHeader">
                        <!-- JS로 동적 생성됨 -->
                        <th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider sticky left-0 bg-gray-50 z-10 border-r border-gray-200">학생 정보</th>
                        <!-- 시험 컬럼들 -->
                        <th class="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider bg-gray-50">총점</th>
                        <th class="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider bg-gray-50">평균</th>
                        <th class="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider bg-gray-50">석차</th>
                    </tr>
                </thead>
                <tbody id="gradeList" class="bg-white divide-y divide-gray-200">
                    <tr>
                        <td colspan="10" class="px-6 py-10 text-center text-gray-500">
                            <i class="fas fa-spinner fa-spin mr-2"></i> 성적 데이터를 불러오는 중...
                        </td>
                    </tr>
                </tbody>
            </table>
        </div>
    </main>

    <script>
        const pathParts = window.location.pathname.split('/');
        const qs = new URLSearchParams(window.location.search);
        const sessionIdParam = qs.get('session_id') || '';
        const rawPathCourseId = pathParts[pathParts.indexOf('courses') + 1] || '';
        const courseId = rawPathCourseId || sessionIdParam;
        const courseType = (qs.get('type') || '').toLowerCase();
        let currentData = null;
        let activeCategory = 'all';

        const CAT_META = {
            ncs: { label: 'NCS 본평가', badge: 'bg-indigo-100 text-indigo-700' },
            exam: { label: '사전평가·시험', badge: 'bg-amber-100 text-amber-800' },
            assignment: { label: '과제', badge: 'bg-emerald-100 text-emerald-700' }
        };

        function escHtml(v) {
            return String(v == null ? '' : v)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        document.addEventListener('DOMContentLoaded', () => {
            loadGrades();
        });

        async function loadGrades() {
            try {
                const token = localStorage.getItem('token');
                const params = [];
                if (courseType === 'hrd') params.push('type=hrd');
                if (sessionIdParam) params.push('session_id=' + encodeURIComponent(sessionIdParam));
                const url = '/api/courses/' + encodeURIComponent(courseId) + '/grades' + (params.length ? '?' + params.join('&') : '');
                const response = await fetch(url, {
                    headers: { 'Authorization': 'Bearer ' + (token || '') }
                });
                const result = await response.json();
                
                if (!result.success) {
                    document.getElementById('gradeList').innerHTML = '<tr><td colspan="10" class="px-6 py-10 text-center text-red-500">' + escHtml(result.error || '데이터 로드 실패') + '</td></tr>';
                    return;
                }

                currentData = result.data;
                updateCategoryCounts(currentData.exams || []);
                renderTable(currentData);

            } catch (error) {
                console.error('Error:', error);
                document.getElementById('gradeList').innerHTML = '<tr><td colspan="10" class="px-6 py-10 text-center text-red-500">데이터 로드 실패</td></tr>';
            }
        }

        function updateCategoryCounts(exams) {
            const counts = { all: exams.length, ncs: 0, exam: 0, assignment: 0 };
            exams.forEach(e => {
                const cat = e.category || 'exam';
                if (counts[cat] != null) counts[cat] += 1;
            });
            document.querySelectorAll('#gradeCategoryTabs .grade-cat-btn').forEach(btn => {
                const cat = btn.getAttribute('data-cat');
                const base = cat === 'all' ? '전체' : (CAT_META[cat] ? CAT_META[cat].label : cat);
                btn.textContent = base + ' (' + (counts[cat] || 0) + ')';
            });
            const metaEl = document.getElementById('gradeSummaryMeta');
            if (metaEl) {
                metaEl.textContent = '전체 ' + counts.all + '항목 (NCS 본평가 ' + counts.ncs + ' · 사전평가·시험 ' + counts.exam + ' · 과제 ' + counts.assignment + ') · 평균은 100점 환산 기준';
            }
        }

        function setGradeFilter(cat) {
            activeCategory = cat || 'all';
            document.querySelectorAll('#gradeCategoryTabs .grade-cat-btn').forEach(btn => {
                const isActive = btn.getAttribute('data-cat') === activeCategory;
                btn.className = isActive
                    ? 'grade-cat-btn px-3 py-1.5 rounded-lg bg-white text-slate-900 shadow-sm transition'
                    : 'grade-cat-btn px-3 py-1.5 rounded-lg text-slate-500 hover:text-slate-800 transition';
            });
            if (currentData) renderTable(currentData);
        }

        function computeFilteredRows(data) {
            const allExams = data.exams || [];
            const filteredExams = activeCategory === 'all'
                ? allExams
                : allExams.filter(e => (e.category || 'exam') === activeCategory);

            const rows = (data.students || []).map(std => {
                let totalScore = 0;
                let maxTotalScore = 0;
                let pctSum = 0;
                let itemCount = 0;

                filteredExams.forEach(ex => {
                    const sc = std.scores ? std.scores[ex.id] : null;
                    if (sc != null) {
                        const maxPts = Number(ex.total_points || 100);
                        totalScore += Number(sc);
                        maxTotalScore += maxPts;
                        pctSum += maxPts > 0 ? (Number(sc) / maxPts) * 100 : 0;
                        itemCount += 1;
                    }
                });

                const avg = itemCount > 0 ? Math.round((pctSum / itemCount) * 10) / 10 : 0;
                return {
                    ...std,
                    _totalScore: Math.round(totalScore * 10) / 10,
                    _maxTotalScore: maxTotalScore,
                    _average: avg,
                    _itemCount: itemCount
                };
            });

            rows.sort((a, b) => {
                if ((a._itemCount > 0) !== (b._itemCount > 0)) return a._itemCount > 0 ? -1 : 1;
                if (b._average !== a._average) return b._average - a._average;
                if (b._totalScore !== a._totalScore) return b._totalScore - a._totalScore;
                return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
            });
            rows.forEach((r, idx) => { r._rank = r._itemCount > 0 ? idx + 1 : null; });
            return { filteredExams, rows };
        }

        function renderTable(data) {
            const { filteredExams, rows } = computeFilteredRows(data);
            const theadRow = document.getElementById('tableHeader');
            
            // 1. 헤더 구성
            let headerHtml = '<th class="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider sticky left-0 bg-gray-50 z-10 border-r border-gray-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.1)]">학생 정보</th>';
            
            filteredExams.forEach(exam => {
                const meta = CAT_META[exam.category] || { label: '평가', badge: 'bg-slate-100 text-slate-600' };
                headerHtml += \`<th class="px-5 py-3 text-center text-xs font-medium text-gray-600 bg-gray-50 min-w-[160px] align-bottom">
                    <div class="mb-1"><span class="inline-block px-2 py-0.5 rounded-full text-[10px] font-bold \${meta.badge}">\${escHtml(meta.label)}</span></div>
                    <div class="font-bold text-gray-800 leading-snug">\${escHtml(exam.title)}</div>
                    <span class="text-[11px] font-normal text-gray-400">(\${exam.total_points || 100}점 만점\${exam.planned_date ? ' · ' + escHtml(exam.planned_date) : ''})</span>
                </th>\`;
            });
            
            headerHtml += '<th class="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider bg-gray-50 border-l border-gray-200">총점</th>';
            headerHtml += '<th class="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider bg-gray-50">평균(100점)</th>';
            headerHtml += '<th class="px-6 py-3 text-center text-xs font-medium text-gray-500 uppercase tracking-wider bg-gray-50">석차</th>';
            
            theadRow.innerHTML = headerHtml;

            // 2. 바디 구성
            const tbody = document.getElementById('gradeList');
            
            if (rows.length === 0) {
                tbody.innerHTML = '<tr><td colspan="' + (filteredExams.length + 4) + '" class="px-6 py-10 text-center text-gray-500">등록된 수강생이 없습니다.</td></tr>';
                return;
            }

            tbody.innerHTML = rows.map(std => {
                let cells = '';
                filteredExams.forEach(exam => {
                    const score = std.scores ? std.scores[exam.id] : null;
                    const detail = (std.scoreDetails && std.scoreDetails[exam.id]) || null;
                    let scoreHtml = '<span class="text-gray-300">-</span>';
                    if (score !== null && score !== undefined) {
                        const maxPts = Number(exam.total_points || 100);
                        const passThreshold = exam.category === 'ncs' ? Number(exam.target_score ?? 60) : (maxPts * 0.6);
                        const isLow = Number(score) < passThreshold;
                        const scoreColor = isLow ? 'text-red-500 font-bold' : 'text-gray-900 font-bold';
                        if (exam.category === 'ncs') {
                            const passed = detail && detail.is_passed != null ? detail.is_passed === 1 : !isLow;
                            const pill = passed
                                ? '<span class="ml-1 inline-block px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-bold">이수</span>'
                                : '<span class="ml-1 inline-block px-1.5 py-0.5 rounded bg-rose-50 text-rose-600 text-[10px] font-bold">미이수</span>';
                            scoreHtml = \`<span class="\${scoreColor}">\${score}</span>\${pill}\`;
                        } else if (maxPts !== 100) {
                            scoreHtml = \`<span class="\${scoreColor}">\${score}</span> <span class="text-[11px] text-gray-400">/ \${maxPts}</span>\`;
                        } else {
                            scoreHtml = \`<span class="\${scoreColor}">\${score}</span>\`;
                        }
                    }
                    cells += \`<td class="px-5 py-4 whitespace-nowrap text-center text-sm">\${scoreHtml}</td>\`;
                });

                const totalHtml = std._itemCount > 0
                    ? \`\${std._totalScore}<span class="text-[11px] font-normal text-gray-400"> / \${std._maxTotalScore}</span>\`
                    : '<span class="text-gray-300">-</span>';
                const avgHtml = std._itemCount > 0 ? std._average + '점' : '<span class="text-gray-300">-</span>';
                const rankHtml = std._rank != null ? std._rank + '위' : '<span class="text-gray-300">-</span>';

                return \`
                    <tr class="hover:bg-gray-50 transition group">
                        <td class="px-6 py-4 whitespace-nowrap sticky left-0 bg-white z-10 border-r border-gray-200 group-hover:bg-gray-50">
                            <div class="flex items-center">
                                <div class="flex-shrink-0 h-8 w-8 rounded-full bg-blue-100 flex items-center justify-center text-blue-600 font-bold">
                                    \${escHtml((std.name || '?').charAt(0))}
                                </div>
                                <div class="ml-4">
                                    <div class="text-sm font-medium text-gray-900">\${escHtml(std.name || '-')}</div>
                                    <div class="text-xs text-gray-500">\${escHtml(std.email || '-')}</div>
                                </div>
                            </div>
                        </td>
                        \${cells}
                        <td class="px-6 py-4 whitespace-nowrap text-center text-sm font-bold text-gray-900 border-l border-gray-200">\${totalHtml}</td>
                        <td class="px-6 py-4 whitespace-nowrap text-center text-sm font-bold text-blue-600">\${avgHtml}</td>
                        <td class="px-6 py-4 whitespace-nowrap text-center text-sm text-gray-500">\${rankHtml}</td>
                    </tr>
                \`;
            }).join('');
        }

        function csvCell(val) {
            const s = String(val == null ? '' : val).replace(/"/g, '""');
            return '"' + s + '"';
        }

        function exportGrades() {
            if (!currentData) return;
            const { filteredExams, rows } = computeFilteredRows(currentData);
            const lines = [];
            const header = ['이름', '이메일', '연락처'];
            filteredExams.forEach(e => {
                const label = (CAT_META[e.category] ? CAT_META[e.category].label : '평가');
                header.push('[' + label + '] ' + e.title + ' (' + (e.total_points || 100) + '점)');
            });
            header.push('총점', '만점합계', '평균(100점)', '석차');
            lines.push(header.map(csvCell).join(','));

            rows.forEach(std => {
                const row = [std.name || '', std.email || '', std.phone || ''];
                filteredExams.forEach(e => {
                    const sc = std.scores ? std.scores[e.id] : null;
                    row.push(sc !== null && sc !== undefined ? sc : '');
                });
                row.push(
                    std._itemCount > 0 ? std._totalScore : '',
                    std._itemCount > 0 ? std._maxTotalScore : '',
                    std._itemCount > 0 ? std._average : '',
                    std._rank != null ? std._rank : ''
                );
                lines.push(row.map(csvCell).join(','));
            });

            const blob = new Blob(['\\uFEFF' + lines.join('\\n')], { type: 'text/csv;charset=utf-8;' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.setAttribute('href', url);
            link.setAttribute('download', '성적표_' + (courseType === 'hrd' ? '회차' : '과정') + courseId + '_' + activeCategory + '.csv');
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 1000);
        }

        function calculateFinal() {
            alert('수료 기준에 따른 자동 판정 기능은 준비 중입니다.');
        }
    </script>
            </div>
        </div>
    </div>
</body>
</html>
`;
