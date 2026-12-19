import { hrdSidebar } from './components/hrd_sidebar';

export const adminSeoHtml = (sidebarHtml?: string) => `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>SEO·AEO·GEO 통합 관제 - 관리자</title>
    <link rel="stylesheet" href="/static/tailwind-app.css">
    <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
</head>
<body class="bg-slate-50 font-sans text-slate-900 antialiased overflow-hidden">
    <div class="flex h-[100dvh] overflow-hidden">
        ${sidebarHtml || hrdSidebar('seo')}

        <main class="flex-1 flex flex-col overflow-hidden relative">
            <div class="absolute inset-0 bg-[radial-gradient(#e2e8f0_1px,transparent_1px)] [background-size:32px_32px] opacity-40 pointer-events-none"></div>

            <header class="bg-white/80 backdrop-blur-md border-b border-slate-200/60 sticky top-0 z-20 px-6 sm:px-8 py-5 flex flex-wrap justify-between items-center gap-3">
                <div class="flex items-center gap-3">
                    <h1 class="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">SEO·AEO·GEO 통합 관제</h1>
                    <span class="px-2.5 py-0.5 bg-indigo-600 text-white text-[10px] font-black rounded-lg uppercase tracking-widest">GROWTH</span>
                </div>
                <div class="flex items-center gap-2">
                    <a href="/admin/analytics" class="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700 transition inline-flex items-center gap-1.5">
                        <i class="fas fa-chart-line text-teal-500"></i> 접속·AI 유입 분석
                    </a>
                    <button type="button" onclick="loadSeoOverview()" class="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-xs font-bold text-white transition inline-flex items-center gap-1.5">
                        <i class="fas fa-rotate"></i> 새로고침
                    </button>
                </div>
            </header>

            <div class="flex-1 overflow-y-auto p-6 sm:p-8 relative z-10 space-y-6">
                <!-- KPI 카드 -->
                <section class="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="SEO·GEO 핵심 지표">
                    <div class="bg-white rounded-3xl border border-slate-200/70 p-5 shadow-sm">
                        <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">정적·가이드 URL</p>
                        <div class="text-3xl font-black text-indigo-600" id="kpiStaticPaths">-</div>
                        <p class="text-xs text-slate-500 mt-1">sitemap.xml 기본 수록</p>
                    </div>
                    <div class="bg-white rounded-3xl border border-slate-200/70 p-5 shadow-sm">
                        <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">활성 모집·진행 회차</p>
                        <div class="text-3xl font-black text-emerald-600" id="kpiActiveSessions">-</div>
                        <p class="text-xs text-slate-500 mt-1" id="kpiApprovedCourses">승인과정 -종</p>
                    </div>
                    <div class="bg-white rounded-3xl border border-slate-200/70 p-5 shadow-sm">
                        <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">실측 신뢰 자산</p>
                        <div class="text-3xl font-black text-blue-600" id="kpiPerformance">-</div>
                        <p class="text-xs text-slate-500 mt-1" id="kpiPortfolios">포트폴리오 -건 · 후기 -건</p>
                    </div>
                    <div class="bg-white rounded-3xl border border-slate-200/70 p-5 shadow-sm">
                        <p class="text-[11px] font-bold text-slate-400 uppercase tracking-wider mb-1">IndexNow 최근 제출</p>
                        <div class="text-lg font-black text-slate-800 mt-1" id="kpiIndexNowStatus">이력 없음</div>
                        <p class="text-xs text-slate-500 mt-1" id="kpiIndexNowTime">원클릭 색인 제출 가능</p>
                    </div>
                </section>

                <div class="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    <!-- 기계 판독 엔드포인트 점검 -->
                    <section class="bg-white rounded-[2rem] border border-slate-200/70 shadow-sm overflow-hidden">
                        <div class="px-6 py-5 border-b border-slate-100 flex items-center justify-between gap-2">
                            <div>
                                <h2 class="text-base font-black text-slate-900">검색·AI 엔드포인트 점검</h2>
                                <p class="text-xs text-slate-500 mt-0.5">크롤러와 LLM이 수집하는 공개 리소스 응답 상태를 확인합니다.</p>
                            </div>
                            <button type="button" onclick="checkAllEndpoints()" class="px-3.5 py-2 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-700 text-xs font-black transition">
                                <i class="fas fa-stethoscope mr-1"></i> 전체 응답 체크
                            </button>
                        </div>
                        <div class="divide-y divide-slate-100" id="endpointList">
                            <div class="p-6 text-center text-sm text-slate-400">불러오는 중...</div>
                        </div>
                    </section>

                    <!-- IndexNow 즉시 색인 제출 -->
                    <section class="bg-white rounded-[2rem] border border-slate-200/70 shadow-sm overflow-hidden flex flex-col">
                        <div class="px-6 py-5 border-b border-slate-100">
                            <h2 class="text-base font-black text-slate-900">IndexNow 즉시 색인 요청</h2>
                            <p class="text-xs text-slate-500 mt-0.5">네이버·Bing 등에 신규/변경 URL을 즉시 통보합니다. (로컬/.pages.dev는 자동 스킵)</p>
                        </div>
                        <div class="p-6 space-y-4 flex-1">
                            <div class="flex flex-wrap items-center gap-3">
                                <button type="button" id="btnIndexNowCore" onclick="submitIndexNowReq('core')" class="px-5 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-black shadow-sm transition inline-flex items-center gap-2">
                                    <i class="fas fa-bolt"></i> 핵심 URL 전체 색인 요청
                                </button>
                                <span class="text-xs text-slate-500">정적·가이드 + 활성 회차 최대 30건 (네이버→Bing→IndexNow→Yandex 자동 폴백)</span>
                            </div>
                            <div class="pt-3 border-t border-slate-100 space-y-2">
                                <label for="customIndexNowUrls" class="block text-xs font-bold text-slate-700">개별 URL 직접 제출 (줄바꿈 구분)</label>
                                <textarea id="customIndexNowUrls" rows="3" placeholder="/guides/blender-3d-printing&#10;/course-sessions/51" class="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs font-mono focus:bg-white focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/10 outline-none"></textarea>
                                <button type="button" id="btnIndexNowCustom" onclick="submitIndexNowReq('custom')" class="px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold transition">
                                    입력한 URL만 제출
                                </button>
                            </div>
                            <div id="indexNowResultBox" class="hidden rounded-2xl bg-slate-50 border border-slate-200 p-4 text-xs font-mono text-slate-700"></div>
                        </div>
                    </section>
                </div>

                <!-- 콘텐츠 SEO 누락 감사 -->
                <div class="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    <section class="bg-white rounded-[2rem] border border-slate-200/70 shadow-sm overflow-hidden">
                        <div class="px-6 py-5 border-b border-slate-100">
                            <h2 class="text-base font-black text-slate-900">설명 부족 회차 (40자 미만)</h2>
                            <p class="text-xs text-slate-500 mt-0.5">상세 커리큘럼 설명을 보강하면 과정 상세 SEO·AI 인용률이 크게 높아집니다.</p>
                        </div>
                        <div class="overflow-x-auto max-h-80 overflow-y-auto">
                            <table class="w-full text-left border-collapse text-xs">
                                <thead class="bg-slate-50 text-slate-500 font-bold sticky top-0">
                                    <tr>
                                        <th class="px-5 py-3">과정명</th>
                                        <th class="px-4 py-3 whitespace-nowrap">글자수</th>
                                        <th class="px-4 py-3 whitespace-nowrap">이미지</th>
                                        <th class="px-4 py-3 whitespace-nowrap">수정</th>
                                    </tr>
                                </thead>
                                <tbody id="auditMissingDescBody" class="divide-y divide-slate-100">
                                    <tr><td colspan="4" class="px-5 py-6 text-center text-slate-400">점검 중...</td></tr>
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section class="bg-white rounded-[2rem] border border-slate-200/70 shadow-sm overflow-hidden">
                        <div class="px-6 py-5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <div class="flex flex-wrap items-center gap-2">
                                    <h2 class="text-base font-black text-slate-900">이미지 누락 회차 · 보강 필요 포트폴리오</h2>
                                    <span id="thumbAuditBadge" class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600">점검 중</span>
                                </div>
                                <p class="text-xs text-slate-500 mt-0.5">썸네일 누락·상대경로는 본문 첫 이미지로 자동 보정할 수 있으며, 설명 0자 항목은 삭제 대신 텍스트 보강을 권장합니다.</p>
                            </div>
                            <button type="button" id="btnBackfillThumbnails" onclick="runThumbnailBackfill()" class="shrink-0 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black transition inline-flex items-center gap-1.5">
                                <i class="fas fa-wand-magic-sparkles"></i> 썸네일 자동 보정
                            </button>
                        </div>
                        <div id="backfillResultBox" class="hidden mx-5 mt-3 rounded-xl border px-3.5 py-2.5 text-xs"></div>
                        <div class="overflow-x-auto max-h-80 overflow-y-auto">
                            <table class="w-full text-left border-collapse text-xs">
                                <thead class="bg-slate-50 text-slate-500 font-bold sticky top-0">
                                    <tr>
                                        <th class="px-5 py-3">구분</th>
                                        <th class="px-4 py-3">제목</th>
                                        <th class="px-4 py-3 whitespace-nowrap">사유</th>
                                        <th class="px-4 py-3 whitespace-nowrap">이동</th>
                                    </tr>
                                </thead>
                                <tbody id="auditMediaBody" class="divide-y divide-slate-100">
                                    <tr><td colspan="4" class="px-5 py-6 text-center text-slate-400">점검 중...</td></tr>
                                </tbody>
                            </table>
                        </div>
                    </section>
                </div>

                <!-- 검색엔진 인증키 및 AI 크롤러 정책 -->
                <section class="bg-white rounded-[2rem] border border-slate-200/70 shadow-sm overflow-hidden">
                    <div class="px-6 py-5 border-b border-slate-100">
                        <h2 class="text-base font-black text-slate-900">검색엔진 인증키 · AI 크롤러 정책 (무배포 반영)</h2>
                        <p class="text-xs text-slate-500 mt-0.5">저장 즉시 /robots.txt, /ai.txt, HTML 메타태그(Google/Naver/Bing)에 반영됩니다. (환경변수 값이 있으면 환경변수 우선)</p>
                    </div>
                    <form id="seoSettingsForm" onsubmit="saveSeoSettings(event)" class="p-6 space-y-5">
                        <div class="grid grid-cols-1 md:grid-cols-2 gap-5">
                            <div>
                                <label class="block text-xs font-bold text-slate-700 mb-1.5" for="setGoogle">Google Search Console 인증 코드</label>
                                <input type="text" id="setGoogle" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-mono focus:bg-white focus:border-indigo-500 outline-none" placeholder="google-site-verification content 값">
                                <p id="envNoteGoogle" class="text-[11px] text-amber-600 font-bold mt-1 hidden">환경변수 GOOGLE_SITE_VERIFICATION 설정됨</p>
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-slate-700 mb-1.5" for="setNaver">네이버 서치어드바이저 인증 코드</label>
                                <input type="text" id="setNaver" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-mono focus:bg-white focus:border-indigo-500 outline-none" placeholder="naver-site-verification content 값">
                                <p id="envNoteNaver" class="text-[11px] text-amber-600 font-bold mt-1 hidden">환경변수 NAVER_SITE_VERIFICATION 설정됨</p>
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-slate-700 mb-1.5" for="setBing">Bing Webmaster 인증 코드</label>
                                <input type="text" id="setBing" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-mono focus:bg-white focus:border-indigo-500 outline-none" placeholder="msvalidate.01 content 값">
                                <p id="envNoteBing" class="text-[11px] text-amber-600 font-bold mt-1 hidden">환경변수 BING_SITE_VERIFICATION 설정됨</p>
                            </div>
                            <div>
                                <label class="block text-xs font-bold text-slate-700 mb-1.5" for="setIndexNowKey">IndexNow 키 (영문·숫자·하이픈 8~128자)</label>
                                <input type="text" id="setIndexNowKey" class="w-full rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-mono focus:bg-white focus:border-indigo-500 outline-none" placeholder="비워두면 기본 키 사용">
                            </div>
                        </div>
                        <div class="pt-2 border-t border-slate-100">
                            <label class="block text-xs font-bold text-slate-700 mb-2">AI 학습 크롤러 정책 (robots.txt · ai.txt)</label>
                            <div class="flex flex-wrap gap-4">
                                <label class="inline-flex items-center gap-2 cursor-pointer rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-800">
                                    <input type="radio" name="ai_train_policy" value="allow" checked class="text-indigo-600">
                                    공개 페이지 AI 학습·검색 전면 허용 (GEO 극대화 권장)
                                </label>
                                <label class="inline-flex items-center gap-2 cursor-pointer rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-800">
                                    <input type="radio" name="ai_train_policy" value="deny" class="text-indigo-600">
                                    AI 학습 크롤러 차단 (검색 봇만 허용)
                                </label>
                            </div>
                        </div>
                        <div class="flex justify-end">
                            <button type="submit" id="btnSaveSeoSettings" class="px-6 py-3 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-black shadow-sm transition inline-flex items-center gap-2">
                                <i class="fas fa-save"></i> 설정 저장
                            </button>
                        </div>
                    </form>
                </section>
            </div>
        </main>
    </div>

    <script>
        var seoEndpointsCache = [];

        function getAuthHeaders() {
            var token = localStorage.getItem('token') || '';
            var h = { 'Content-Type': 'application/json' };
            if (token) h['Authorization'] = 'Bearer ' + token;
            return h;
        }

        function escText(v) {
            return String(v == null ? '' : v)
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/"/g, '&quot;');
        }

        async function loadSeoOverview() {
            try {
                var res = await fetch('/api/admin/seo/overview', { headers: getAuthHeaders() });
                if (res.status === 401 || res.status === 403) {
                    alert('관리자 로그인이 필요합니다.');
                    location.href = '/login?redirect=%2Fadmin%2Fseo';
                    return;
                }
                var json = await res.json();
                if (!json.success || !json.data) {
                    alert(json.error || '데이터를 불러오지 못했습니다.');
                    return;
                }
                var d = json.data;
                var st = d.stats || {};
                document.getElementById('kpiStaticPaths').textContent = (st.staticPathsCount || 0) + '개';
                document.getElementById('kpiActiveSessions').textContent = (st.activeSessionsCount || 0) + '건';
                document.getElementById('kpiApprovedCourses').textContent = '승인과정 ' + (st.approvedCoursesCount || 0) + '종';
                document.getElementById('kpiPerformance').textContent = (st.performanceCount || 0).toLocaleString('ko-KR') + '건';
                document.getElementById('kpiPortfolios').textContent = '포트폴리오 ' + (st.portfoliosCount || 0) + '건 · 후기 ' + (st.approvedReviewsCount || 0) + '건';

                var log = d.lastIndexNowLog;
                if (log && log.timestamp) {
                    var statusLabel;
                    if (log.ok) {
                        statusLabel = '성공 (' + (log.submittedCount || 0) + '건' + (log.engine ? ' · ' + log.engine : '') + ')';
                    } else if (log.error === 'skipped_non_production') {
                        statusLabel = '로컬 스킵';
                    } else if (Number(log.status) === 429 || log.error === 'http_429') {
                        statusLabel = '일시 제한 (429)';
                    } else {
                        statusLabel = '실패 (' + (log.error || log.status) + ')';
                    }
                    document.getElementById('kpiIndexNowStatus').textContent = statusLabel;
                    document.getElementById('kpiIndexNowTime').textContent = new Date(log.timestamp).toLocaleString('ko-KR');
                }

                seoEndpointsCache = d.endpoints || [];
                renderEndpoints(seoEndpointsCache);
                renderAudit(d.audit || {});

                var cfg = d.settings || {};
                document.getElementById('setGoogle').value = cfg.google_site_verification || '';
                document.getElementById('setNaver').value = cfg.naver_site_verification || '';
                document.getElementById('setBing').value = cfg.bing_site_verification || '';
                document.getElementById('setIndexNowKey').value = cfg.indexnow_key || '';
                document.getElementById('envNoteGoogle').classList.toggle('hidden', !cfg.envHasGoogle);
                document.getElementById('envNoteNaver').classList.toggle('hidden', !cfg.envHasNaver);
                document.getElementById('envNoteBing').classList.toggle('hidden', !cfg.envHasBing);
                var policy = cfg.ai_train_policy === 'deny' ? 'deny' : 'allow';
                var radio = document.querySelector('input[name="ai_train_policy"][value="' + policy + '"]');
                if (radio) radio.checked = true;
            } catch (e) {
                console.error('loadSeoOverview error:', e);
            }
        }

        function renderEndpoints(list) {
            var box = document.getElementById('endpointList');
            if (!box) return;
            box.innerHTML = list.map(function(item, idx) {
                return '<div class="px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/60">'
                    + '<div class="min-w-0">'
                    + '<div class="flex items-center gap-2"><span class="text-sm font-black text-slate-800">' + escText(item.label) + '</span>'
                    + '<span id="epStatus-' + idx + '" class="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-500">대기</span></div>'
                    + '<p class="text-xs text-slate-500 truncate mt-0.5"><span class="font-mono">' + escText(item.path) + '</span> · ' + escText(item.desc) + '</p>'
                    + '</div>'
                    + '<a href="' + escText(item.path) + '" target="_blank" rel="noopener noreferrer" class="shrink-0 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:bg-slate-100">열기</a>'
                    + '</div>';
            }).join('');
        }

        async function checkAllEndpoints() {
            for (var i = 0; i < seoEndpointsCache.length; i++) {
                var ep = seoEndpointsCache[i];
                var badge = document.getElementById('epStatus-' + i);
                if (!badge) continue;
                badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-700';
                badge.textContent = '확인중';
                try {
                    var res = await fetch(ep.path, { method: 'GET', cache: 'no-store' });
                    if (res.ok) {
                        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700';
                        badge.textContent = 'HTTP ' + res.status;
                    } else {
                        badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700';
                        badge.textContent = 'HTTP ' + res.status;
                    }
                } catch (e) {
                    badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700';
                    badge.textContent = '오류';
                }
            }
        }

        function renderAudit(audit) {
            var descBody = document.getElementById('auditMissingDescBody');
            var descList = audit.sessionsMissingDesc || [];
            if (descBody) {
                descBody.innerHTML = descList.length
                    ? descList.map(function(s) {
                        return '<tr>'
                            + '<td class="px-5 py-3 font-bold text-slate-800 max-w-[240px] truncate">' + escText(s.name) + '</td>'
                            + '<td class="px-4 py-3 text-rose-600 font-bold">' + (s.descLength || 0) + '자</td>'
                            + '<td class="px-4 py-3">' + (s.hasImage ? '<span class="text-emerald-600 font-bold">있음</span>' : '<span class="text-amber-600 font-bold">없음</span>') + '</td>'
                            + '<td class="px-4 py-3"><a href="/admin/courses/sessions/register/' + s.id + '" class="text-indigo-600 font-bold hover:underline">수정</a></td>'
                            + '</tr>';
                    }).join('')
                    : '<tr><td colspan="4" class="px-5 py-6 text-center text-emerald-600 font-bold">설명이 부족한 활성 회차가 없습니다.</td></tr>';
            }

            var mediaBody = document.getElementById('auditMediaBody');
            var thumbBadge = document.getElementById('thumbAuditBadge');
            var counts = audit.counts || {};
            var missingList = audit.portfoliosMissingThumb || [];
            var autoFixCount = Number(counts.portfoliosAutoFixable || 0);
            var relHtmlCount = Number(counts.portfoliosRelHtml || 0);
            var missingThumbCount = Number(counts.portfoliosMissingThumb != null ? counts.portfoliosMissingThumb : missingList.length);
            if (thumbBadge) {
                if (autoFixCount > 0 || relHtmlCount > 0) {
                    thumbBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800';
                    var badgeParts = [];
                    if (autoFixCount > 0) badgeParts.push('자동 보정 가능 ' + autoFixCount + '건');
                    if (relHtmlCount > 0) badgeParts.push('상대경로 HTML ' + relHtmlCount + '건');
                    thumbBadge.textContent = badgeParts.join(' · ');
                } else if (missingThumbCount > 0) {
                    thumbBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-700';
                    thumbBadge.textContent = '썸네일 누락 ' + missingThumbCount + '건';
                } else {
                    thumbBadge.className = 'px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-700';
                    thumbBadge.textContent = '썸네일 모두 정상';
                }
            }

            var mediaRows = [];
            missingList.forEach(function(p) {
                var badgeCls = p.canAutoFix
                    ? 'text-amber-700 bg-amber-50 border border-amber-200'
                    : 'text-rose-700 bg-rose-50 border border-rose-200';
                var label = p.canAutoFix ? '썸네일 누락 · 자동보정 가능' : '썸네일 누락';
                mediaRows.push('<tr class="bg-amber-50/30">'
                    + '<td class="px-5 py-3"><span class="px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-bold">포트폴리오</span></td>'
                    + '<td class="px-4 py-3 font-bold text-slate-800 max-w-[200px] truncate">' + escText(p.title) + '</td>'
                    + '<td class="px-4 py-3 whitespace-nowrap"><span class="px-2 py-0.5 rounded-full text-[10px] font-bold ' + badgeCls + '">' + escText(label) + '</span></td>'
                    + '<td class="px-4 py-3"><a href="/admin/portfolio-gallery" class="text-indigo-600 font-bold hover:underline">관리</a></td>'
                    + '</tr>');
            });
            (audit.sessionsMissingImage || []).forEach(function(s) {
                mediaRows.push('<tr>'
                    + '<td class="px-5 py-3"><span class="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold">회차</span></td>'
                    + '<td class="px-4 py-3 font-bold text-slate-800 max-w-[200px] truncate">' + escText(s.name) + '</td>'
                    + '<td class="px-4 py-3 text-amber-600 font-bold">이미지 없음</td>'
                    + '<td class="px-4 py-3"><a href="/admin/courses/sessions/register/' + s.id + '" class="text-indigo-600 font-bold hover:underline">수정</a></td>'
                    + '</tr>');
            });
            (audit.portfoliosWeakDesc || []).forEach(function(p) {
                var reason = !p.hasThumb ? '썸네일 없음' : '설명 보강 (' + (p.descLength || 0) + '자)';
                mediaRows.push('<tr>'
                    + '<td class="px-5 py-3"><span class="px-2 py-0.5 rounded bg-purple-50 text-purple-700 font-bold">포트폴리오</span></td>'
                    + '<td class="px-4 py-3 font-bold text-slate-800 max-w-[200px] truncate">' + escText(p.title) + '</td>'
                    + '<td class="px-4 py-3 text-slate-600 font-bold">' + escText(reason) + '</td>'
                    + '<td class="px-4 py-3"><a href="/admin/portfolio-gallery" class="text-indigo-600 font-bold hover:underline">관리</a></td>'
                    + '</tr>');
            });
            if (mediaBody) {
                mediaBody.innerHTML = mediaRows.length
                    ? mediaRows.join('')
                    : '<tr><td colspan="4" class="px-5 py-6 text-center text-emerald-600 font-bold">누락 항목이 없습니다.</td></tr>';
            }
        }

        async function runThumbnailBackfill() {
            var btn = document.getElementById('btnBackfillThumbnails');
            var box = document.getElementById('backfillResultBox');
            if (btn) {
                btn.disabled = true;
                btn.classList.add('opacity-60', 'cursor-not-allowed');
            }
            if (box) {
                box.className = 'mx-5 mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700';
                box.textContent = '본문 이미지에서 대표 썸네일 추출 및 상대경로 정규화 중...';
            }
            try {
                var res = await fetch('/api/admin/seo/backfill-thumbnails', {
                    method: 'POST',
                    headers: getAuthHeaders(),
                });
                var json = await res.json();
                if (!json.success || !json.data) {
                    if (box) {
                        box.className = 'mx-5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 font-bold';
                        box.textContent = '보정 실패: ' + (json.error || res.status);
                    }
                    return;
                }
                var r = json.data;
                if (box) {
                    var totalFixed = (r.updatedPortfolioThumbnails || 0) + (r.normalizedPortfolioHtml || 0) + (r.updatedSessionImages || 0);
                    box.className = totalFixed > 0
                        ? 'mx-5 mt-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800'
                        : 'mx-5 mt-3 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700';
                    box.innerHTML = '<div class="font-black">보정 완료 · 포트폴리오 썸네일 ' + escText(r.updatedPortfolioThumbnails || 0) + '건 / HTML 상대경로 정규화 ' + escText(r.normalizedPortfolioHtml || 0) + '건 / 회차 이미지 ' + escText(r.updatedSessionImages || 0) + '건</div>'
                        + (r.skippedNoImage > 0 ? '<div class="mt-0.5 text-amber-700">본문 이미지도 없어 건너뛴 항목: ' + escText(r.skippedNoImage) + '건</div>' : '');
                }
                loadSeoOverview();
            } catch (e) {
                if (box) {
                    box.className = 'mx-5 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700 font-bold';
                    box.textContent = '요청 오류: ' + (e && e.message ? e.message : e);
                }
            } finally {
                if (btn) {
                    btn.disabled = false;
                    btn.classList.remove('opacity-60', 'cursor-not-allowed');
                }
            }
        }

        function renderIndexNowResult(box, data) {
            var d = data || {};
            var isOk = Boolean(d.ok);
            var is429 = Number(d.status) === 429 || d.error === 'http_429';
            var bannerHtml = '';
            if (isOk) {
                bannerHtml = '<div class="rounded-xl bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-emerald-800 font-sans">'
                    + '<div class="font-black text-xs">성공 · ' + escText(d.submittedCount || 0) + '건 제출 완료 (엔진: ' + escText(d.engine || '-') + ', HTTP ' + escText(d.status) + ')</div>'
                    + '<div class="text-[11px] text-emerald-700 mt-0.5">IndexNow 연합 프로토콜을 통해 네이버·Bing·Yandex 등 참여 검색엔진에 자동 공유됩니다.</div>'
                    + '</div>';
            } else if (is429) {
                bannerHtml = '<div class="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-amber-900 font-sans">'
                    + '<div class="font-black text-xs">일시 요청 제한 (HTTP 429) · 모든 엔드포인트 제한 감지</div>'
                    + '<div class="text-[11px] text-amber-800 mt-1 space-y-0.5">'
                    + '<div>Cloudflare Workers 공용 송신 IP의 일시적인 요청 제한으로 인해 거절되었습니다. (키 파일 오류 아님)</div>'
                    + '<div>• 1~2분 후 다시 시도하거나, 개별 URL 입력란에 신규/변경 URL만 소량 제출해 보세요.</div>'
                    + '<div>• Cloudflare 대시보드 &gt; <strong>Caching &gt; Configuration &gt; Crawler Hints</strong> 활성화 시 엣지 단에서 자동 통보됩니다.</div>'
                    + '</div></div>';
            } else {
                bannerHtml = '<div class="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-rose-800 font-sans">'
                    + '<div class="font-black text-xs">제출 실패 (' + escText(d.error || ('HTTP ' + d.status)) + ')</div>'
                    + '</div>';
            }

            var attempts = Array.isArray(d.attempts) ? d.attempts : [];
            var badgesHtml = '';
            if (attempts.length) {
                badgesHtml = '<div class="flex flex-wrap gap-1.5 mt-2.5 font-sans">'
                    + attempts.map(function(a) {
                        var cls = a.ok
                            ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                            : (Number(a.status) === 429 ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-rose-100 text-rose-800 border-rose-200');
                        var label = a.ok ? ('HTTP ' + a.status) : (a.error || ('HTTP ' + a.status));
                        return '<span class="px-2 py-0.5 rounded-full border text-[10px] font-bold ' + cls + '">'
                            + escText(a.engine) + ': ' + escText(label) + '</span>';
                    }).join('')
                    + '</div>';
            }

            box.innerHTML = bannerHtml + badgesHtml
                + '<pre class="mt-2.5 p-2.5 rounded-xl bg-white border border-slate-200 overflow-x-auto text-[11px] leading-relaxed text-slate-600">'
                + escText(JSON.stringify(d, null, 2))
                + '</pre>';
        }

        async function submitIndexNowReq(mode) {
            var box = document.getElementById('indexNowResultBox');
            var btnCore = document.getElementById('btnIndexNowCore');
            var btnCustom = document.getElementById('btnIndexNowCustom');
            var payload = { mode: mode };
            if (mode === 'custom') {
                var raw = (document.getElementById('customIndexNowUrls').value || '').trim();
                var urls = raw.split(/\\r?\\n/).map(function(u) { return u.trim(); }).filter(Boolean);
                if (!urls.length) {
                    alert('제출할 URL을 한 줄에 하나씩 입력해 주세요.');
                    return;
                }
                payload.urls = urls;
            }
            if (btnCore) btnCore.disabled = true;
            if (btnCustom) btnCustom.disabled = true;
            if (btnCore) btnCore.classList.add('opacity-60', 'cursor-not-allowed');
            if (btnCustom) btnCustom.classList.add('opacity-60', 'cursor-not-allowed');
            box.classList.remove('hidden');
            box.textContent = 'IndexNow 전송 중... (네이버 → Bing → IndexNow → Yandex 순차 시도)';
            try {
                var res = await fetch('/api/admin/seo/indexnow', {
                    method: 'POST',
                    headers: getAuthHeaders(),
                    body: JSON.stringify(payload),
                });
                var json = await res.json();
                if (!json.success) {
                    box.textContent = '실패: ' + (json.error || res.status);
                    return;
                }
                renderIndexNowResult(box, json.data);
                loadSeoOverview();
            } catch (e) {
                box.textContent = '요청 오류: ' + (e && e.message ? e.message : e);
            } finally {
                if (btnCore) btnCore.disabled = false;
                if (btnCustom) btnCustom.disabled = false;
                if (btnCore) btnCore.classList.remove('opacity-60', 'cursor-not-allowed');
                if (btnCustom) btnCustom.classList.remove('opacity-60', 'cursor-not-allowed');
            }
        }

        async function saveSeoSettings(ev) {
            ev.preventDefault();
            var policyEl = document.querySelector('input[name="ai_train_policy"]:checked');
            var payload = {
                google_site_verification: document.getElementById('setGoogle').value.trim(),
                naver_site_verification: document.getElementById('setNaver').value.trim(),
                bing_site_verification: document.getElementById('setBing').value.trim(),
                indexnow_key: document.getElementById('setIndexNowKey').value.trim(),
                ai_train_policy: policyEl ? policyEl.value : 'allow',
            };
            try {
                var res = await fetch('/api/admin/seo/settings', {
                    method: 'POST',
                    headers: getAuthHeaders(),
                    body: JSON.stringify(payload),
                });
                var json = await res.json();
                if (!json.success) {
                    alert(json.error || '저장에 실패했습니다.');
                    return;
                }
                alert('SEO·GEO 설정이 저장되었습니다. 즉시 반영됩니다.');
                loadSeoOverview();
            } catch (e) {
                alert('저장 중 오류가 발생했습니다.');
            }
        }

        document.addEventListener('DOMContentLoaded', loadSeoOverview);
    </script>
</body>
</html>
`;
