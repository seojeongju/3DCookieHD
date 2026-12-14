import { lmsHeaderHtml } from './components/lms_header';
import { hrdSidebar } from './components/hrd_sidebar';

export const adminLmsSurveyResultsHtml = (sidebar: string = hrdSidebar('courses')) => `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>강의후 설문 조사 결과 - 교육행정 시스템</title>
    <script src="https://cdn.tailwindcss.com"></script>
    <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    <style>
        .survey-report-sheet {
            width: 100%;
            max-width: 820px;
            margin: 0 auto;
            background: #ffffff;
            color: #111827;
            font-family: 'Malgun Gothic', 'Apple SD Gothic Neo', 'Noto Sans KR', sans-serif;
            border: 1.5px solid #1e293b;
        }
        .sr-title {
            background-color: #d9d9d9;
            text-align: center;
            font-size: 20px;
            font-weight: 800;
            letter-spacing: 0.08em;
            padding: 10px 12px;
            border-bottom: 1.5px solid #1e293b;
            color: #111827;
        }
        .sr-meta-table {
            width: 100%;
            border-collapse: collapse;
            table-layout: fixed;
            font-size: 12px;
        }
        .sr-meta-table th,
        .sr-meta-table td {
            border: 1px solid #334155;
            padding: 6px 8px;
            text-align: center;
            vertical-align: middle;
            word-break: keep-all;
        }
        .sr-meta-table th {
            background-color: #d9d9d9;
            font-weight: 700;
            color: #111827;
        }
        .sr-meta-table td {
            background-color: #ffffff;
            font-weight: 500;
            color: #111827;
        }
        .sr-section-bar {
            background-color: #d9d9d9;
            text-align: center;
            font-size: 13px;
            font-weight: 800;
            padding: 6px 10px;
            border-top: 1.5px solid #1e293b;
            border-bottom: 1px solid #334155;
            color: #111827;
            break-after: avoid;
            page-break-after: avoid;
        }
        .sr-pair-grid {
            display: grid;
            grid-template-columns: 1fr 1fr;
            border-bottom: 1px solid #334155;
            break-inside: avoid;
            page-break-inside: avoid;
        }
        .sr-pair-grid:last-child {
            border-bottom: none;
        }
        .sr-q-cell {
            display: flex;
            flex-direction: column;
            min-width: 0;
        }
        .sr-q-cell:first-child {
            border-right: 1px solid #334155;
        }
        .sr-q-head {
            display: flex;
            align-items: stretch;
            background-color: #bdd7ee;
            border-bottom: 1px solid #334155;
            min-height: 36px;
        }
        .sr-q-num {
            width: 34px;
            flex-shrink: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            font-size: 12px;
            font-weight: 700;
            border-right: 1px solid #334155;
            color: #111827;
        }
        .sr-q-text {
            flex: 1;
            display: flex;
            align-items: center;
            padding: 4px 8px;
            font-size: 11.5px;
            font-weight: 700;
            line-height: 1.3;
            color: #111827;
            word-break: keep-all;
        }
        .sr-q-body {
            flex: 1;
            padding: 8px 10px 6px;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            background: #ffffff;
            min-height: 176px;
        }
        .sr-legend {
            display: flex;
            flex-wrap: wrap;
            justify-content: center;
            gap: 4px 10px;
            margin-top: 4px;
            font-size: 10px;
            color: #334155;
        }
        .sr-legend-item {
            display: inline-flex;
            align-items: center;
            gap: 4px;
        }
        .sr-legend-dot {
            width: 8px;
            height: 8px;
            border-radius: 2px;
            display: inline-block;
            flex-shrink: 0;
        }
        .sr-opinion-table {
            width: 100%;
            border-collapse: collapse;
            font-size: 12px;
        }
        .sr-opinion-table td {
            border-bottom: 1px solid #475569;
            padding: 7px 10px;
            line-height: 1.45;
            min-height: 28px;
            vertical-align: middle;
            color: #111827;
        }
        .sr-opinion-table tr:last-child td {
            border-bottom: none;
        }
        .sr-opinion-num {
            width: 36px;
            text-align: center;
            font-weight: 700;
            color: #475569;
            border-right: 1px solid #cbd5e1;
            background-color: #f8fafc;
        }

        @media print {
            @page {
                size: A4 portrait;
                margin: 8mm 10mm;
            }
            html, body {
                background: #ffffff !important;
                height: auto !important;
                overflow: visible !important;
                margin: 0 !important;
                padding: 0 !important;
                -webkit-print-color-adjust: exact !important;
                print-color-adjust: exact !important;
            }
            .print-no,
            aside,
            nav,
            header {
                display: none !important;
            }
            #appShell,
            #mainColumn,
            #reportScrollArea {
                display: block !important;
                position: static !important;
                height: auto !important;
                max-height: none !important;
                overflow: visible !important;
                padding: 0 !important;
                margin: 0 !important;
                background: #ffffff !important;
            }
            .survey-report-sheet {
                max-width: 100% !important;
                width: 100% !important;
                box-shadow: none !important;
                border: 1.5px solid #000000 !important;
            }
            .sr-title,
            .sr-meta-table th,
            .sr-section-bar {
                background-color: #d9d9d9 !important;
            }
            .sr-q-head {
                background-color: #bdd7ee !important;
            }
            .sr-q-body {
                min-height: 155px !important;
                padding: 5px 8px 4px !important;
            }
            .sr-pair-grid {
                break-inside: avoid !important;
                page-break-inside: avoid !important;
            }
            .sr-section-bar {
                break-after: avoid !important;
                page-break-after: avoid !important;
            }
            .sr-opinion-section {
                break-inside: avoid !important;
                page-break-inside: avoid !important;
            }
        }
    </style>
</head>
<body class="bg-slate-100 font-sans">
    <div id="appShell" class="flex h-screen overflow-hidden">
        <div class="print-no">${sidebar}</div>
        <div id="mainColumn" class="flex-1 flex flex-col overflow-hidden bg-slate-100">
            <div class="print-no">${lmsHeaderHtml('surveys')}</div>

            <div id="reportScrollArea" class="flex-1 overflow-y-auto p-4 sm:p-6">
                <div class="max-w-[860px] mx-auto">
                    <!-- 상단 액션 바 -->
                    <div class="print-no flex flex-wrap justify-between items-center gap-3 mb-4 bg-white rounded-2xl border border-slate-200 px-4 py-3 shadow-sm">
                        <div class="flex items-center gap-2.5">
                            <button type="button" id="btnBack" onclick="goBackToList()" class="px-3.5 py-2 bg-slate-100 border border-slate-200 rounded-xl text-slate-700 hover:bg-slate-200 text-xs font-bold flex items-center gap-1.5 transition">
                                <i class="fas fa-arrow-left"></i> 목록으로
                            </button>
                            <span id="completionBadge" class="hidden px-2.5 py-1 rounded-full text-xs font-bold"></span>
                        </div>
                        <div class="flex items-center gap-2">
                            <button type="button" id="btnPrint" onclick="window.print()" class="hidden px-4 py-2 bg-slate-900 text-white rounded-xl hover:bg-blue-700 text-xs font-bold flex items-center gap-1.5 shadow-sm transition">
                                <i class="fas fa-print"></i> 분석표 인쇄
                            </button>
                        </div>
                    </div>

                    <!-- 요약 배너 (화면용) -->
                    <div id="summaryBar" class="print-no hidden mb-4 grid grid-cols-3 gap-3">
                        <div class="bg-white rounded-2xl border border-slate-200 px-4 py-3 shadow-sm">
                            <div class="text-[11px] font-bold text-slate-400">설문 참여 현황</div>
                            <div id="sumParticipation" class="mt-1 text-lg font-black text-slate-900">-</div>
                        </div>
                        <div class="bg-white rounded-2xl border border-slate-200 px-4 py-3 shadow-sm">
                            <div class="text-[11px] font-bold text-slate-400">전체 평균 만족도</div>
                            <div id="sumAverage" class="mt-1 text-lg font-black text-blue-600">-</div>
                        </div>
                        <div class="bg-white rounded-2xl border border-slate-200 px-4 py-3 shadow-sm">
                            <div class="text-[11px] font-bold text-slate-400">설문 상태</div>
                            <div id="sumStatus" class="mt-1 text-sm font-bold text-emerald-700">-</div>
                        </div>
                    </div>

                    <!-- 로딩 상태 -->
                    <div id="loadingBox" class="print-no bg-white rounded-2xl border border-slate-200 p-14 text-center shadow-sm">
                        <i class="fas fa-spinner fa-spin text-2xl text-blue-600 mb-3"></i>
                        <p class="text-sm font-bold text-slate-600">설문 분석 데이터를 불러오는 중입니다...</p>
                    </div>

                    <!-- 진행중(중간결과) 안내 배너 (화면용, 분석표는 바로 아래에 표시) -->
                    <div id="interimBanner" class="print-no hidden mb-4 bg-amber-50 border border-amber-200 rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <span class="w-8 h-8 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                                <i class="fas fa-hourglass-half text-sm"></i>
                            </span>
                            <div class="min-w-0">
                                <div id="interimTitle" class="text-xs font-black text-amber-900">설문 진행중 · 중간 집계 결과</div>
                                <p id="interimDesc" class="text-[11px] text-amber-800 mt-0.5">현재 참여 중인 응답을 기준으로 표시됩니다.</p>
                            </div>
                        </div>
                        <button type="button" id="btnCloseSurveyInline" onclick="closeSurveyAndReload()" class="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shadow-sm transition shrink-0">
                            <i class="fas fa-check-circle mr-1"></i> 설문 마감
                        </button>
                    </div>

                    <!-- 오류 표시 -->
                    <div id="errorBox" class="print-no hidden bg-white rounded-2xl border border-red-200 p-10 text-center shadow-sm">
                        <div class="w-14 h-14 rounded-2xl bg-red-50 text-red-500 flex items-center justify-center mx-auto mb-3">
                            <i class="fas fa-exclamation-triangle text-xl"></i>
                        </div>
                        <p id="errorMessage" class="text-sm font-bold text-red-600 mb-4">결과를 불러오지 못했습니다.</p>
                        <button type="button" onclick="goBackToList()" class="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold">목록으로</button>
                    </div>

                    <!-- 공식 강의후 설문 조사 결과 분석표 (화면 + A4 인쇄) -->
                    <div id="reportSheet" class="survey-report-sheet shadow-md hidden"></div>
                </div>
            </div>
        </div>
    </div>

    <script>
        var pathParts = window.location.pathname.split('/');
        var isTeacherPath = window.location.pathname.indexOf('/teacher/') === 0;
        var basePrefix = isTeacherPath ? '/teacher' : '/admin';
        var courseIdx = pathParts.indexOf('courses');
        var courseId = courseIdx >= 0 ? pathParts[courseIdx + 1] : '';
        var surveysIdx = pathParts.indexOf('surveys');
        var surveyId = surveysIdx >= 0 ? pathParts[surveysIdx + 1] : '';
        var urlParams = new URLSearchParams(window.location.search);
        var fromDashboard = urlParams.get('from') === 'dashboard';
        var autoPrint = urlParams.get('autoprint') === '1';

        function escHtml(v) {
            if (v == null) return '';
            return String(v)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        function goBackToList() {
            if (fromDashboard) {
                window.location.href = basePrefix;
                return;
            }
            var qs = new URLSearchParams(window.location.search);
            qs.delete('autoprint');
            qs.delete('from');
            var qStr = qs.toString();
            window.location.href = basePrefix + '/courses/' + courseId + '/lms/surveys' + (qStr ? ('?' + qStr) : '');
        }

        function formatSurveyDateKo(dateStr) {
            if (!dateStr) return '-';
            var s = String(dateStr).slice(0, 10);
            var m = s.match(/^(\\d{4})-(\\d{2})-(\\d{2})$/);
            if (!m) return s;
            var y = parseInt(m[1], 10);
            var mo = parseInt(m[2], 10);
            var d = parseInt(m[3], 10);
            var dt = new Date(y, mo - 1, d);
            var days = ['일', '월', '화', '수', '목', '금', '토'];
            var w = isNaN(dt.getTime()) ? '' : (' ' + days[dt.getDay()]);
            return y + '. ' + String(mo).padStart(2, '0') + '. ' + String(d).padStart(2, '0') + '.' + w;
        }

        function completionReasonLabel(reason) {
            if (reason === 'all_responded') return '전원 참여 완료';
            if (reason === 'closed') return '설문 마감 완료';
            if (reason === 'period_ended') return '설문 기간 종료';
            return '설문 진행중';
        }

        var SCALE_ITEMS = [
            { score: 5, label: '매우그렇다', shortLabel: '매우그렇다', color: '#4F81BD', textColor: '#111827' },
            { score: 4, label: '그렇다', shortLabel: '그렇다', color: '#93CDDD', textColor: '#111827' },
            { score: 3, label: '보통', shortLabel: '보통', color: '#F79646', textColor: '#111827' },
            { score: 2, label: '아니다', shortLabel: '아니다', color: '#C0504D', textColor: '#ffffff' },
            { score: 1, label: '매우아니다', shortLabel: '매우아니다', color: '#8064A2', textColor: '#ffffff' }
        ];

        function buildSvgPieChart(dist) {
            var counts = SCALE_ITEMS.map(function(item) {
                var c = Number((dist && (dist[item.score] != null ? dist[item.score] : dist[String(item.score)])) || 0);
                return { score: item.score, label: item.label, color: item.color, textColor: item.textColor, count: c };
            });
            var total = counts.reduce(function(acc, x) { return acc + x.count; }, 0);
            if (total === 0) {
                return '<div style="height:142px;display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:11px;">응답 데이터 없음</div>';
            }

            var nonZero = counts.filter(function(x) { return x.count > 0; });
            var cx = 120, cy = 74, r = 64;
            var svgParts = ['<svg viewBox="0 0 240 148" width="240" height="148" style="max-width:100%;height:auto;display:block;margin:0 auto;" xmlns="http://www.w3.org/2000/svg">'];

            if (nonZero.length === 1) {
                var only = nonZero[0];
                svgParts.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="' + only.color + '" stroke="#ffffff" stroke-width="1.2" />');
                svgParts.push(
                    '<text x="' + cx + '" y="' + (cy - 4) + '" text-anchor="middle" font-size="11" font-weight="700" fill="' + only.textColor + '">' + escHtml(only.label) + '</text>' +
                    '<text x="' + cx + '" y="' + (cy + 13) + '" text-anchor="middle" font-size="11" font-weight="700" fill="' + only.textColor + '">100%</text>'
                );
            } else {
                var startAngle = -Math.PI / 2;
                nonZero.forEach(function(seg) {
                    var ratio = seg.count / total;
                    var sliceAngle = ratio * Math.PI * 2;
                    var endAngle = startAngle + sliceAngle;
                    var x1 = cx + r * Math.cos(startAngle);
                    var y1 = cy + r * Math.sin(startAngle);
                    var x2 = cx + r * Math.cos(endAngle);
                    var y2 = cy + r * Math.sin(endAngle);
                    var largeArc = sliceAngle > Math.PI ? 1 : 0;
                    var d = 'M ' + cx + ' ' + cy + ' L ' + x1.toFixed(2) + ' ' + y1.toFixed(2) +
                        ' A ' + r + ' ' + r + ' 0 ' + largeArc + ' 1 ' + x2.toFixed(2) + ' ' + y2.toFixed(2) + ' Z';
                    svgParts.push('<path d="' + d + '" fill="' + seg.color + '" stroke="#ffffff" stroke-width="1.2" />');

                    var pct = Math.round(ratio * 100);
                    if (pct >= 11) {
                        var midAngle = startAngle + sliceAngle / 2;
                        var lr = r * 0.58;
                        var lx = cx + lr * Math.cos(midAngle);
                        var ly = cy + lr * Math.sin(midAngle);
                        svgParts.push(
                            '<text x="' + lx.toFixed(1) + '" y="' + (ly - 4).toFixed(1) + '" text-anchor="middle" font-size="10" font-weight="700" fill="' + seg.textColor + '">' + escHtml(seg.label) + '</text>' +
                            '<text x="' + lx.toFixed(1) + '" y="' + (ly + 9).toFixed(1) + '" text-anchor="middle" font-size="10" font-weight="700" fill="' + seg.textColor + '">' + pct + '%</text>'
                        );
                    }
                    startAngle = endAngle;
                });
            }
            svgParts.push('</svg>');

            var legendHtml = '<div class="sr-legend">' + nonZero.map(function(seg) {
                var pct = Math.round((seg.count / total) * 100);
                return '<span class="sr-legend-item">' +
                    '<span class="sr-legend-dot" style="background:' + seg.color + '"></span>' +
                    '<span>' + escHtml(seg.label) + ' ' + seg.count + '명(' + pct + '%)</span>' +
                '</span>';
            }).join('') + '</div>';

            return svgParts.join('') + legendHtml;
        }

        function buildChoiceBarsHtml(dist) {
            var entries = Object.keys(dist || {}).map(function(k) { return { label: k, count: Number(dist[k] || 0) }; });
            var total = entries.reduce(function(a, b) { return a + b.count; }, 0);
            if (!entries.length || total === 0) {
                return '<div style="padding:20px;color:#94a3b8;font-size:11px;">응답 데이터 없음</div>';
            }
            return '<div style="width:100%;padding:6px 4px;display:flex;flex-direction:column;gap:6px;">' +
                entries.map(function(e) {
                    var pct = Math.round((e.count / total) * 100);
                    return '<div>' +
                        '<div style="display:flex;justify-content:space-between;font-size:11px;margin-bottom:2px;"><span>' + escHtml(e.label) + '</span><span style="font-weight:700;">' + e.count + '명 (' + pct + '%)</span></div>' +
                        '<div style="height:8px;background:#e2e8f0;border-radius:4px;overflow:hidden;"><div style="height:100%;width:' + pct + '%;background:#4F81BD;"></div></div>' +
                    '</div>';
                }).join('') +
            '</div>';
        }

        function renderQuestionCell(q, displayNum) {
            if (!q) {
                return '<div class="sr-q-cell">' +
                    '<div class="sr-q-head"><div class="sr-q-num">&nbsp;</div><div class="sr-q-text">&nbsp;</div></div>' +
                    '<div class="sr-q-body"></div>' +
                '</div>';
            }
            var bodyHtml = q.question_type === 'rating'
                ? buildSvgPieChart(q.distribution || {})
                : buildChoiceBarsHtml(q.distribution || {});
            return '<div class="sr-q-cell">' +
                '<div class="sr-q-head">' +
                    '<div class="sr-q-num">' + displayNum + '</div>' +
                    '<div class="sr-q-text">' + escHtml(q.question_text) + '</div>' +
                '</div>' +
                '<div class="sr-q-body">' + bodyHtml + '</div>' +
            '</div>';
        }

        function renderSectionBlock(title, items) {
            if (!items || !items.length) return '';
            var rowsHtml = '';
            for (var i = 0; i < items.length; i += 2) {
                var qLeft = items[i];
                var qRight = items[i + 1] || null;
                rowsHtml += '<div class="sr-pair-grid">' +
                    renderQuestionCell(qLeft, i + 1) +
                    renderQuestionCell(qRight, i + 2) +
                '</div>';
            }
            return '<div class="sr-section-block">' +
                '<div class="sr-section-bar">' + escHtml(title) + '</div>' +
                rowsHtml +
            '</div>';
        }

        function renderReport(data) {
            var survey = data.survey || {};
            var stats = data.stats || {};
            var qStats = data.question_stats || [];

            var isPostLecture = survey.type === 'post_lecture';
            var reportTitle = isPostLecture ? '강의후 설문 조사 결과' : (survey.title || '설문 조사 결과');
            var surveyDateText = formatSurveyDateKo(survey.survey_date || survey.start_date || survey.end_date || survey.created_at);
            var courseTitle = survey.course_title || '-';
            var subjectTitle = survey.subject_title || survey.subject_name || '-';
            var teacherName = survey.teacher_name || '-';
            var totalTarget = Number(stats.total_target || 0);
            var totalResp = Number(stats.total_responses || 0);
            var peopleText = totalTarget > 0 ? ('총 ' + totalTarget + '명 중 ' + totalResp + '명') : ('총 ' + totalResp + '명 응답');

            var ratingOrChoice = qStats.filter(function(q) { return q.question_type === 'rating' || q.question_type === 'choice'; });
            var textQuestions = qStats.filter(function(q) { return q.question_type === 'text'; });

            var sectionsHtml = '';
            if (isPostLecture && ratingOrChoice.length >= 10) {
                sectionsHtml += renderSectionBlock('설문1 : 교육만족도', ratingOrChoice.slice(0, 3));
                sectionsHtml += renderSectionBlock('설문2 : 솔루션 평가 및 강사평가', ratingOrChoice.slice(3, 6));
                sectionsHtml += renderSectionBlock('설문3 : 교육내용평가', ratingOrChoice.slice(6, 10));
                if (ratingOrChoice.length > 10) {
                    sectionsHtml += renderSectionBlock('추가 설문 문항', ratingOrChoice.slice(10));
                }
            } else if (ratingOrChoice.length > 0) {
                sectionsHtml += renderSectionBlock('설문 문항별 분석 결과', ratingOrChoice);
            }

            // 서술형 소감 섹션
            var allOpinions = [];
            var opinionHeader = '설문 4 : 전반적인 교육 소감을 구체적으로 작성하여 주시기 바랍니다.';
            if (textQuestions.length > 0) {
                if (!isPostLecture && textQuestions[0].question_text) {
                    opinionHeader = '서술형 의견 : ' + textQuestions[0].question_text;
                }
                textQuestions.forEach(function(tq) {
                    (tq.text_answers || []).forEach(function(ans) {
                        var trimmed = String(ans || '').trim();
                        if (trimmed) allOpinions.push(trimmed);
                    });
                });
            }

            var minRows = Math.max(4, allOpinions.length);
            var opinionRowsHtml = '';
            for (var r = 0; r < minRows; r++) {
                var txt = allOpinions[r] || '';
                opinionRowsHtml += '<tr>' +
                    '<td class="sr-opinion-num">' + (txt ? (r + 1) : '&nbsp;') + '</td>' +
                    '<td>' + (txt ? escHtml(txt).replace(/\\n/g, '<br>') : '&nbsp;') + '</td>' +
                '</tr>';
            }

            var opinionSectionHtml = '<div class="sr-opinion-section">' +
                '<div class="sr-section-bar">' + escHtml(opinionHeader) + '</div>' +
                '<table class="sr-opinion-table"><tbody>' + opinionRowsHtml + '</tbody></table>' +
            '</div>';

            var html =
                '<div class="sr-title">' + escHtml(reportTitle) + '</div>' +
                '<table class="sr-meta-table">' +
                    '<colgroup>' +
                        '<col style="width:12%">' +
                        '<col style="width:28%">' +
                        '<col style="width:12%">' +
                        '<col style="width:16%">' +
                        '<col style="width:12%">' +
                        '<col style="width:20%">' +
                    '</colgroup>' +
                    '<tbody>' +
                        '<tr>' +
                            '<th>설문일자</th>' +
                            '<td>' + escHtml(surveyDateText) + '</td>' +
                            '<th>교육과정</th>' +
                            '<td colspan="3">' + escHtml(courseTitle) + '</td>' +
                        '</tr>' +
                        '<tr>' +
                            '<th>교육과목</th>' +
                            '<td>' + escHtml(subjectTitle) + '</td>' +
                            '<th>담당강사</th>' +
                            '<td>' + escHtml(teacherName) + '</td>' +
                            '<th>설문인원</th>' +
                            '<td>' + escHtml(peopleText) + '</td>' +
                        '</tr>' +
                    '</tbody>' +
                '</table>' +
                sectionsHtml +
                opinionSectionHtml;

            var sheet = document.getElementById('reportSheet');
            sheet.innerHTML = html;
            sheet.classList.remove('hidden');

            // 화면 상단 요약 바 업데이트
            var sumBar = document.getElementById('summaryBar');
            if (sumBar) sumBar.classList.remove('hidden');
            var sumPart = document.getElementById('sumParticipation');
            if (sumPart) sumPart.textContent = peopleText + ' (' + (stats.response_rate || 0) + '%)';
            var sumAvg = document.getElementById('sumAverage');
            if (sumAvg) sumAvg.textContent = stats.overall_average != null ? (stats.overall_average + ' / 5.0') : '-';
            var sumStatus = document.getElementById('sumStatus');
            if (sumStatus) {
                sumStatus.textContent = stats.is_completed ? completionReasonLabel(stats.completion_reason) : '진행중 (중간 집계)';
                sumStatus.className = stats.is_completed
                    ? 'mt-1 text-sm font-bold text-emerald-700'
                    : 'mt-1 text-sm font-bold text-amber-700';
            }

            var badge = document.getElementById('completionBadge');
            if (badge) {
                if (stats.is_completed) {
                    badge.textContent = completionReasonLabel(stats.completion_reason);
                    badge.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700';
                } else {
                    badge.textContent = '진행중 · 중간결과 (' + totalResp + '/' + totalTarget + '명)';
                    badge.className = 'px-2.5 py-1 rounded-full text-xs font-bold bg-amber-100 text-amber-800';
                }
                badge.classList.remove('hidden');
            }

            var interimBanner = document.getElementById('interimBanner');
            if (interimBanner) {
                if (isPostLecture && !stats.is_completed) {
                    interimBanner.classList.remove('hidden');
                    var iTitle = document.getElementById('interimTitle');
                    var iDesc = document.getElementById('interimDesc');
                    if (iTitle) {
                        iTitle.textContent = isTeacherPath
                            ? '설문 진행중 · 중간 결과 미리보기'
                            : '설문 진행중 · 관리자 상시 열람 (중간 집계)';
                    }
                    if (iDesc) {
                        iDesc.textContent = '현재 ' + totalResp + '명 / 총 ' + totalTarget + '명 참여 기준 집계입니다. 설문이 완료되면 최종 분석표로 확정됩니다.';
                    }
                } else {
                    interimBanner.classList.add('hidden');
                }
            }

            var btnPrint = document.getElementById('btnPrint');
            if (btnPrint) btnPrint.classList.remove('hidden');

            if (autoPrint) {
                setTimeout(function() { window.print(); }, 350);
            }
        }

        async function closeSurveyAndReload() {
            if (!confirm('이 설문을 마감하고 최종 결과로 확정하시겠습니까?\\n마감 후에는 수강생이 추가로 응답할 수 없습니다.')) return;
            var btn = document.getElementById('btnCloseSurveyInline');
            if (btn) {
                btn.disabled = true;
                btn.innerHTML = '<i class="fas fa-spinner fa-spin mr-1"></i> 마감 처리중...';
            }
            try {
                var token = localStorage.getItem('token');
                var res = await fetch('/api/surveys/' + surveyId + '/close', {
                    method: 'POST',
                    headers: { 'Authorization': 'Bearer ' + token }
                });
                var json = await res.json();
                if (!json.success) {
                    alert(json.error || '설문 마감 처리에 실패했습니다.');
                    if (btn) {
                        btn.disabled = false;
                        btn.innerHTML = '<i class="fas fa-check-circle mr-1"></i> 설문 마감';
                    }
                    return;
                }
                loadSurveyResults();
            } catch (e) {
                console.error(e);
                alert('설문 마감 중 오류가 발생했습니다.');
                if (btn) {
                    btn.disabled = false;
                    btn.innerHTML = '<i class="fas fa-check-circle mr-1"></i> 설문 마감';
                }
            }
        }

        async function loadSurveyResults() {
            var loadingBox = document.getElementById('loadingBox');
            var interimBanner = document.getElementById('interimBanner');
            var errorBox = document.getElementById('errorBox');
            var reportSheet = document.getElementById('reportSheet');
            if (loadingBox) loadingBox.classList.remove('hidden');
            if (interimBanner) interimBanner.classList.add('hidden');
            if (errorBox) errorBox.classList.add('hidden');
            if (reportSheet) reportSheet.classList.add('hidden');

            try {
                var token = localStorage.getItem('token');
                var res = await fetch('/api/surveys/' + surveyId + '/results', {
                    headers: { 'Authorization': 'Bearer ' + token }
                });
                var json = await res.json();
                if (loadingBox) loadingBox.classList.add('hidden');

                if (!res.ok || !json.success || !json.data) {
                    if (errorBox) errorBox.classList.remove('hidden');
                    var errEl = document.getElementById('errorMessage');
                    if (errEl) errEl.textContent = (json && json.error) ? json.error : '결과 데이터를 불러오지 못했습니다.';
                    return;
                }

                renderReport(json.data);
            } catch (e) {
                console.error(e);
                if (loadingBox) loadingBox.classList.add('hidden');
                if (errorBox) errorBox.classList.remove('hidden');
                var errEl = document.getElementById('errorMessage');
                if (errEl) errEl.textContent = '설문 결과를 불러오는 중 오류가 발생했습니다.';
            }
        }

        document.addEventListener('DOMContentLoaded', loadSurveyResults);
    </script>
</body>
</html>
`;
