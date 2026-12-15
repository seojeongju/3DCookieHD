import { footerHtml } from './footer';
import { navigationHtml } from './components/navigation';
import { publicBreadcrumbNavHtml } from '../utils/seo';

const _navigationHtml = navigationHtml;
const _footerHtml = footerHtml;

/** 서버에서 미리 그려 둘 과정 카드 데이터 (검색엔진이 JS 없이 읽을 수 있도록) */
export type PublicSessionCard = {
    source?: string | null;
    id: number;
    course_name?: string | null;
    category_name?: string | null;
    status?: string | null;
    training_start_date?: string | null;
    training_end_date?: string | null;
    instructor_name?: string | null;
    image_url?: string | null;
    session_number?: number | null;
    session_name?: string | null;
};

function esc(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function statusLabel(status?: string | null): string {
    const map: Record<string, string> = {
        recruiting: '모집중',
        in_progress: '진행중',
        completed: '종료',
        always_open: '상시모집',
        closed: '폐강',
        recruitment_closed: '모집 마감',
    };
    return map[String(status || '')] || String(status || '');
}

function statusColor(status?: string | null): string {
    const map: Record<string, string> = {
        recruiting: 'bg-green-500',
        in_progress: 'bg-blue-500',
        always_open: 'bg-emerald-500',
        recruitment_closed: 'bg-amber-600',
        completed: 'bg-slate-500',
    };
    return map[String(status || '')] || 'bg-gray-500';
}

/** 클라이언트 JS와 동일한 "2026. 10. 7." 표기 */
function formatKoDate(value?: string | null): string {
    const m = String(value || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    return `${m[1]}. ${Number(m[2])}. ${Number(m[3])}.`;
}

function periodText(start?: string | null, end?: string | null): string {
    const s = formatKoDate(start);
    const e = formatKoDate(end);
    if (s && e) return `${s} ~ ${e}`;
    if (s) return `${s}~`;
    return '일정 미정';
}

function topicBadgeHtml(name: string, category?: string | null): string {
    const text = `${name} ${category || ''}`;
    let html = '';
    if (/기능사|운용기능사|국가자격/.test(text)) html += '<span class="px-2 py-0.5 text-[10px] font-black rounded-full bg-violet-100 text-violet-700">기능사</span>';
    if (/국비|내일배움|NCS/.test(text)) html += '<span class="px-2 py-0.5 text-[10px] font-black rounded-full bg-emerald-100 text-emerald-700">국비</span>';
    if (/소상공인|쿠키|몰드/.test(text)) html += '<span class="px-2 py-0.5 text-[10px] font-black rounded-full bg-amber-100 text-amber-800">소상공인</span>';
    return html;
}

export function sessionDisplayName(row: PublicSessionCard): string {
    return [row.course_name, row.session_number ? `${row.session_number}회차` : '', row.session_name]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** 과정 목록 카드를 서버에서 HTML로 렌더링 */
export function renderSessionCards(rows: PublicSessionCard[]): string {
    if (!rows.length) {
        return '<div class="col-span-full text-center py-16 bg-white rounded-lg shadow-sm">'
            + '<p class="text-gray-600">현재 개설된 과정이 없습니다. 개강 예정 일정은 상담으로 안내해 드립니다.</p></div>';
    }
    return rows.map((row) => {
        const detailUrl = row.source === 'general' ? `/courses/${row.id}` : `/course-sessions/${row.id}`;
        const name = sessionDisplayName(row) || `3D프린팅 교육과정 ${row.id}`;
        const image = (row.image_url || '').trim() || '/static/course_placeholder.svg';
        const sourceBadge = row.source === 'general'
            ? '<span class="absolute top-3 left-3 px-2 py-0.5 text-[10px] font-bold rounded bg-black/50 text-white backdrop-blur-sm shadow-sm">일반과정</span>'
            : '';
        const meta = [row.session_number ? `${row.session_number}회차` : '', row.instructor_name || '']
            .filter(Boolean)
            .join(' · ');
        return '<a href="' + detailUrl + '" class="bg-white rounded-lg shadow-sm hover:shadow-xl transition border border-gray-100 overflow-hidden flex flex-col h-full group">'
            + '<div class="relative h-48 overflow-hidden bg-white/50 border-b border-gray-50">'
            + '<img src="' + esc(image) + '" alt="' + esc(name) + ' 과정 이미지" loading="lazy" class="w-full h-full object-contain group-hover:scale-105 transition duration-300">'
            + '<span class="absolute top-3 right-3 px-2.5 py-1 text-xs font-bold rounded-full text-white ' + statusColor(row.status) + '">' + esc(statusLabel(row.status)) + '</span>'
            + sourceBadge + '</div>'
            + '<div class="p-5 flex-1 flex flex-col"><div class="flex flex-wrap items-center gap-1.5 mb-2">'
            + '<span class="text-xs text-primary-600 font-medium">' + esc(row.category_name || '과정') + '</span>'
            + topicBadgeHtml(name, row.category_name) + '</div>'
            + '<h3 class="text-lg font-bold text-gray-800 mb-2 line-clamp-2 group-hover:text-primary-600">' + esc(name) + '</h3>'
            + '<p class="text-sm text-gray-500 mb-3">' + esc(meta) + '</p>'
            + '<div class="mt-auto pt-3 border-t border-gray-100 text-sm text-gray-500">'
            + '<i class="far fa-calendar-alt mr-2"></i>' + esc(periodText(row.training_start_date, row.training_end_date))
            + '</div></div></a>';
    }).join('');
}

/** 검색엔진·AI 크롤러가 읽을 과정 요약 목록 (JS 없이도 본문에 남는다) */
export function renderSessionSummaryList(rows: PublicSessionCard[]): string {
    if (!rows.length) return '';
    const items = rows.map((row) => {
        const detailUrl = row.source === 'general' ? `/courses/${row.id}` : `/course-sessions/${row.id}`;
        const name = sessionDisplayName(row) || `3D프린팅 교육과정 ${row.id}`;
        const parts = [
            statusLabel(row.status),
            periodText(row.training_start_date, row.training_end_date),
            row.category_name || '',
            row.instructor_name ? `담당 ${row.instructor_name}` : '',
        ].filter(Boolean).join(' · ');
        return '<li class="py-2.5 border-b border-slate-100 last:border-0">'
            + '<a href="' + detailUrl + '" class="font-bold text-slate-800 hover:text-primary-700">' + esc(name) + '</a>'
            + '<span class="block text-sm text-slate-500 mt-0.5">' + esc(parts) + '</span></li>';
    }).join('');
    return '<section class="mt-12 rounded-[2.5rem] border border-slate-200/60 bg-white p-6 sm:p-8 shadow-sm" aria-label="개설 과정 요약">'
        + '<h2 class="text-lg font-black tracking-tight text-slate-900 mb-2">개설 과정 한눈에 보기</h2>'
        + '<p class="text-sm text-slate-500 mb-4">모집 중이거나 진행 예정인 3D프린팅 국비지원·기능사·소상공인 과정 목록입니다.</p>'
        + '<ul class="divide-y-0">' + items + '</ul></section>';
}

/** 연동 홈페이지용 회차별 과정 목록 */
export const courseSessionsListTemplate = `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>교육 과정 안내 - 와우쓰리디홍대센터</title>
    <link rel="stylesheet" href="/static/tailwind-app.css">
<link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    </head>
<body class="bg-gray-50">
    ` + _navigationHtml('course-sessions') + `

    <div class="bg-gradient-to-r from-blue-600 to-blue-800 text-white py-16">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
            ` + publicBreadcrumbNavHtml('/course-sessions', { light: true }) + `
            <h1 class="text-4xl font-bold mb-4">3D프린팅 국비지원·내일배움카드 교육과정</h1>
            <p class="text-xl text-blue-100 max-w-3xl mx-auto">모집 중인 3D프린터운용기능사, 국비지원, 소상공인 맞춤 과정의 일정과 장소를 확인하세요.</p>
        </div>
    </div>

    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">
        <section class="mb-10 rounded-[2.5rem] border border-slate-200/60 bg-white p-6 sm:p-8 shadow-sm" aria-label="교육과정 안내 요약">
            <h2 class="text-lg font-black tracking-tight text-slate-900 mb-3">자주 찾는 안내</h2>
            <p class="text-slate-600 text-[15px] leading-relaxed mb-5">
                와우쓰리디는 국민내일배움카드(국비지원)로 3D프린팅을 배울 수 있는 과정을 홍대·구미·전주에서 운영합니다.
                3D프린터 국가자격증(3D프린터운용기능사) 대비와 국비지원(내일배움카드) 문의도 상담으로 안내합니다.
            </p>
            <div class="flex flex-wrap gap-2">
                <a href="/guides/national-support" class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-700 hover:border-primary-300 hover:text-primary-700">국비지원·내일배움카드</a>
                <a href="/guides/craftsman-license" class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-700 hover:border-primary-300 hover:text-primary-700">기능사·국가자격</a>
                <a href="/tomorrow-learning-card" class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-700 hover:border-primary-300 hover:text-primary-700">내일배움카드 발급</a>
                <a href="/faq" class="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-700 hover:border-primary-300 hover:text-primary-700">FAQ</a>
            </div>
        </section>

        <div class="flex flex-wrap gap-2 mb-3">
            <button onclick="loadList('')" class="filter-session px-5 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 bg-primary-600 text-white shadow-md active:scale-95" data-status="">전체</button>
            <button onclick="loadList('recruiting')" class="filter-session px-5 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 bg-white text-gray-600 border border-gray-200 hover:border-primary-400 hover:text-primary-600 active:scale-95" data-status="recruiting">모집중</button>
            <button onclick="loadList('in_progress')" class="filter-session px-5 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 bg-white text-gray-600 border border-gray-200 hover:border-primary-400 hover:text-primary-600 active:scale-95" data-status="in_progress">진행중</button>
            <button onclick="loadList('always_open')" class="filter-session px-5 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 bg-white text-gray-600 border border-gray-200 hover:border-primary-400 hover:text-primary-600 active:scale-95" data-status="always_open">상시모집</button>
        </div>
        <div class="flex flex-wrap gap-2 mb-8" aria-label="과정 주제 필터">
            <button type="button" onclick="setTopic('')" class="filter-topic px-4 py-2 rounded-full text-sm font-bold border border-slate-200 bg-white text-slate-600 hover:border-primary-400 hover:text-primary-700" data-topic="">주제 전체</button>
            <button type="button" onclick="setTopic('기능사')" class="filter-topic px-4 py-2 rounded-full text-sm font-bold border border-slate-200 bg-white text-slate-600 hover:border-primary-400 hover:text-primary-700" data-topic="기능사">3D프린터운용기능사</button>
            <button type="button" onclick="setTopic('국비')" class="filter-topic px-4 py-2 rounded-full text-sm font-bold border border-slate-200 bg-white text-slate-600 hover:border-primary-400 hover:text-primary-700" data-topic="국비">국비·내일배움카드</button>
            <button type="button" onclick="setTopic('소상공인')" class="filter-topic px-4 py-2 rounded-full text-sm font-bold border border-slate-200 bg-white text-slate-600 hover:border-primary-400 hover:text-primary-700" data-topic="소상공인">소상공인</button>
        </div>

        <div id="sessionsList" class="grid md:grid-cols-2 lg:grid-cols-3 gap-8 min-h-[400px] transition-opacity duration-300">
            {{SSR_CARDS}}
        </div>

        <div id="sessionsPagination" class="mt-8 flex justify-center gap-2"></div>

        {{SSR_SUMMARY}}
    </div>

    ` + _footerHtml() + `

    <script>
        var currentPage = 1;
        var currentStatus = '';
        var currentCategory = new URLSearchParams(window.location.search).get('category') || '';
        var currentTopic = '';
        var lastRequestId = 0;

        function statusText(s) {
            return { recruiting: '모집중', in_progress: '진행중', completed: '종료', always_open: '상시모집', closed: '폐강', recruitment_closed: '모집 마감' }[s] || s;
        }

        function topicBadges(name, category) {
            var text = String(name || '') + ' ' + String(category || '');
            var badges = '';
            if (/기능사|운용기능사|국가자격/.test(text)) badges += '<span class="px-2 py-0.5 text-[10px] font-black rounded-full bg-violet-100 text-violet-700">기능사</span>';
            if (/국비|내일배움|NCS/.test(text)) badges += '<span class="px-2 py-0.5 text-[10px] font-black rounded-full bg-emerald-100 text-emerald-700">국비</span>';
            if (/소상공인|쿠키|몰드/.test(text)) badges += '<span class="px-2 py-0.5 text-[10px] font-black rounded-full bg-amber-100 text-amber-800">소상공인</span>';
            return badges;
        }

        function updatePageHead() {
            var titleEl = document.querySelector('h1');
            var subEl = document.querySelector('p.text-xl');
            if (currentCategory && titleEl) {
                titleEl.innerText = currentCategory + ' 안내';
                if (subEl) subEl.innerText = '와우쓰리디홍대센터의 ' + currentCategory + ' 목록입니다.';
            }
        }

        function updateTabStyles() {
            document.querySelectorAll('.filter-session').forEach(function(btn) {
                var active = (btn.dataset.status || '') === currentStatus;
                if (active) {
                    btn.className = 'filter-session px-5 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 bg-primary-600 text-white shadow-md active:scale-95';
                } else {
                    btn.className = 'filter-session px-5 py-2.5 rounded-full text-sm font-semibold transition-all duration-300 bg-white text-gray-600 border border-gray-200 hover:border-primary-400 hover:text-primary-600 active:scale-95';
                }
            });
            document.querySelectorAll('.filter-topic').forEach(function(btn) {
                var active = (btn.dataset.topic || '') === currentTopic;
                btn.className = active
                    ? 'filter-topic px-4 py-2 rounded-full text-sm font-bold border border-primary-500 bg-primary-50 text-primary-700'
                    : 'filter-topic px-4 py-2 rounded-full text-sm font-bold border border-slate-200 bg-white text-slate-600 hover:border-primary-400 hover:text-primary-700';
            });
        }

        function setTopic(topic) {
            currentTopic = topic || '';
            currentPage = 1;
            loadList();
        }

        function loadList(status) {
            if (status !== undefined) { 
                currentStatus = status || ''; 
                currentPage = 1; 
            }
            
            updateTabStyles();
            updatePageHead();

            var requestId = ++lastRequestId;
            var listEl = document.getElementById('sessionsList');
            var paginationEl = document.getElementById('sessionsPagination');

            listEl.style.opacity = '0.5';
            
            var url = '/api/course-sessions/public?page=' + currentPage + '&limit=12';
            if (currentStatus) url += '&status=' + encodeURIComponent(currentStatus);
            if (currentCategory) url += '&category=' + encodeURIComponent(currentCategory);
            if (currentTopic) url += '&q=' + encodeURIComponent(currentTopic);

            fetch(url)
                .then(function(r) { return r.json(); })
                .then(function(res) {
                    if (requestId !== lastRequestId) return;
                    listEl.style.opacity = '1';
                    if (!res.success) {
                        listEl.innerHTML = '<div class="col-span-full text-center py-12 bg-white rounded-lg shadow-sm"><p class="text-gray-600">목록을 불러올 수 없습니다.</p></div>';
                        paginationEl.innerHTML = '';
                        return;
                    }

                    var list = res.data || [];
                    if (list.length === 0) {
                        listEl.innerHTML = '<div class="col-span-full text-center py-16 bg-white rounded-lg shadow-sm"><i class="fas fa-calendar-check text-4xl text-gray-300 mb-4"></i><p class="text-gray-600">해당 조건의 개설 과정이 없습니다.</p></div>';
                        paginationEl.innerHTML = '';
                        return;
                    }

                        listEl.innerHTML = list.map(function(s) {
                            var imgUrl = (s.image_url || '').trim() || '/static/course_placeholder.svg';
                            var start = (s.training_start_date || '').trim();
                            var end = (s.training_end_date || '').trim();
                            var dateStr = start && end ? (new Date(start).toLocaleDateString('ko-KR') + ' ~ ' + new Date(end).toLocaleDateString('ko-KR')) : (start ? new Date(start).toLocaleDateString('ko-KR') + '~' : '일정 미정');
                            var statusClass = s.status === 'recruiting' ? 'bg-green-500' : s.status === 'in_progress' ? 'bg-blue-500' : s.status === 'always_open' ? 'bg-emerald-500' : s.status === 'recruitment_closed' ? 'bg-amber-600' : s.status === 'completed' ? 'bg-slate-500' : 'bg-gray-500';
                            
                            var detailUrl = s.source === 'session' ? '/course-sessions/' + s.id : '/courses/' + s.id;
                            var sourceBadge = s.source === 'session' ? '' : '<span class="absolute top-3 left-3 px-2 py-0.5 text-[10px] font-bold rounded bg-black/50 text-white backdrop-blur-sm shadow-sm">일반과정</span>';

                            var dn = (s.course_name || '').trim();
                            if (s.session_number) dn += ' + ' + s.session_number + '회차';
                            if (s.session_name) dn += ' + ' + s.session_name;
                            var nameEsc = dn.replace(/</g, '&lt;').replace(/"/g, '&quot;');
                            var badges = topicBadges(dn, s.category_name);

                            return '<a href="' + detailUrl + '" class="bg-white rounded-lg shadow-sm hover:shadow-xl transition border border-gray-100 overflow-hidden flex flex-col h-full group">' +
                                '<div class="relative h-48 overflow-hidden bg-white/50 border-b border-gray-50">' +
                                '<img src="' + imgUrl.replace(/"/g, '&quot;') + '" alt="" class="w-full h-full object-contain group-hover:scale-105 transition duration-300" onerror="this.src=\\'/static/course_placeholder.svg\\'">' +
                                '<span class="absolute top-3 right-3 px-2.5 py-1 text-xs font-bold rounded-full text-white ' + statusClass + '">' + statusText(s.status) + '</span>' + 
                                sourceBadge + '</div>' +
                                '<div class="p-5 flex-1 flex flex-col"><div class="flex flex-wrap items-center gap-1.5 mb-2"><span class="text-xs text-primary-600 font-medium">' + (s.category_name || '과정') + '</span>' + badges + '</div>' +
                                '<h3 class="text-lg font-bold text-gray-800 mb-2 line-clamp-2 group-hover:text-primary-600">' + nameEsc + '</h3>' +
                                '<p class="text-sm text-gray-500 mb-3">' + (s.session_number ? s.session_number + '회차' : '') + (s.instructor_name ? ' · ' + s.instructor_name : '') + '</p>' +
                                '<div class="mt-auto pt-3 border-t border-gray-100 text-sm text-gray-500"><i class="far fa-calendar-alt mr-2"></i>' + dateStr + '</div></div></a>';
                        }).join('');

                    var p = res.pagination || {};
                    var totalPages = p.totalPages || 1;
                    if (totalPages <= 1) paginationEl.innerHTML = '';
                    else {
                        var html = '';
                        if (currentPage > 1) html += '<a href="#" onclick="setPage(' + (currentPage - 1) + '); return false;" class="px-3 py-1 rounded bg-gray-200 hover:bg-gray-300 text-gray-700 text-sm">이전</a>';
                        html += '<span class="px-3 py-1 text-sm text-gray-600">' + currentPage + ' / ' + totalPages + '</span>';
                        if (currentPage < totalPages) html += '<a href="#" onclick="setPage(' + (currentPage + 1) + '); return false;" class="px-3 py-1 rounded bg-gray-200 hover:bg-gray-300 text-gray-700 text-sm">다음</a>';
                        paginationEl.innerHTML = html;
                    }
                })
                .catch(function(err) {
                    if (requestId !== lastRequestId) return;
                    listEl.style.opacity = '1';
                    listEl.innerHTML = '<div class="col-span-full text-center py-12 bg-white rounded-lg shadow-sm"><p class="text-gray-600">연결에 실패했습니다.</p></div>';
                    paginationEl.innerHTML = '';
                });
        }

        function setPage(p) { 
            currentPage = p; 
            window.scrollTo({ top: document.getElementById('sessionsList').offsetTop - 100, behavior: 'smooth' });
            loadList(); 
        }

        document.addEventListener('DOMContentLoaded', function() {
            // 서버가 이미 첫 페이지를 그려 둔 경우 초기 재요청을 생략한다
            var prerendered = document.getElementById('sessionsList');
            if (prerendered && prerendered.dataset.ssr === '1' && !currentCategory) {
                updateTabStyles();
                return;
            }
            loadList();
        });
    </script>
</body>
</html>
`;

/**
 * 과정 목록 페이지 HTML.
 * rows가 있으면 서버에서 카드를 그려 JS 없이도 본문이 남도록 한다.
 */
export function courseSessionsListHtml(rows: PublicSessionCard[] = [], headExtra = ''): string {
    const hasRows = rows.length > 0;
    const cards = hasRows
        ? renderSessionCards(rows)
        : '<div class="col-span-full text-center py-12">'
            + '<i class="fas fa-spinner fa-spin text-4xl text-primary-500 mb-4"></i>'
            + '<p class="text-gray-500">과정을 불러오는 중입니다...</p></div>';
    const aeoBlock = `
        <section class="mt-10 rounded-[2.5rem] border border-slate-200/60 bg-white p-6 sm:p-8 shadow-sm" aria-label="과정 선택 안내">
            <h2 class="text-lg font-black tracking-tight text-slate-900 mb-2">어떤 과정을 고르면 되나요?</h2>
            <p class="text-sm text-slate-600 leading-7 mb-3">국민내일배움카드(국비지원)로 훈련비 부담을 줄이려면 모집 중인 회차를 확인하세요. 3D프린터운용기능사 실기 대비는 기능사·국가자격 표기가 있는 과정을, 쿠키틀·몰드 제품화는 소상공인 과정을 고르면 됩니다. 일정·지원 여부는 회차마다 다르므로 상담으로 확인합니다.</p>
            <p class="text-sm text-slate-500">관련: <a href="/guides/national-support" class="text-primary-700 font-bold">국비지원 가이드</a> · <a href="/guides/craftsman-license" class="text-primary-700 font-bold">기능사 가이드</a> · <a href="/faq" class="text-primary-700 font-bold">FAQ</a></p>
        </section>`;
    return courseSessionsListTemplate
        .replace('</head>', `${headExtra}\n</head>`)
        .replace('{{SSR_CARDS}}', cards)
        .replace('{{SSR_SUMMARY}}', (hasRows ? renderSessionSummaryList(rows) : '') + aeoBlock)
        .replace('<div id="sessionsList" class="grid', `<div id="sessionsList" data-ssr="${hasRows ? '1' : '0'}" class="grid`);
}

/** 연동 홈페이지용 과전 상세 (id는 클라이언트에서 채움) */
export type CourseDetailSsr = {
    title: string;
    summary: string;
    /** 서버에서 미리 보여 줄 과정 정보 (검색엔진이 JS 없이 읽는 본문) */
    courseName?: string | null;
    categoryName?: string | null;
    status?: string | null;
    startDate?: string | null;
    endDate?: string | null;
    location?: string | null;
    instructorName?: string | null;
    totalHours?: number | string | null;
    timeStart?: string | null;
    timeEnd?: string | null;
    daysOfWeek?: string | null;
    targetAudience?: string | null;
    detailDescription?: string | null;
};

/** 상세 페이지 본문에 남길 과정 정보 표 + 설명 */
function renderDetailFacts(ssr: CourseDetailSsr | undefined, source: 'session' | 'general'): string {
    if (!ssr) return '';
    const facts: Array<[string, string]> = [];
    const period = periodText(ssr.startDate, ssr.endDate);
    if (period !== '일정 미정') facts.push(['교육 기간', period]);
    if (ssr.status) facts.push(['모집 상태', statusLabel(ssr.status)]);
    if (ssr.timeStart && ssr.timeEnd) facts.push(['교육 시간', `${ssr.timeStart} ~ ${ssr.timeEnd}`]);
    if (ssr.daysOfWeek) facts.push(['교육 요일', String(ssr.daysOfWeek)]);
    if (ssr.totalHours) facts.push(['총 훈련시간', `${ssr.totalHours}시간`]);
    if (ssr.location) facts.push(['교육 장소', String(ssr.location)]);
    if (ssr.instructorName) facts.push(['담당 강사', String(ssr.instructorName)]);
    if (ssr.categoryName) facts.push(['과정 분류', String(ssr.categoryName)]);
    if (ssr.targetAudience) facts.push(['교육 대상', String(ssr.targetAudience)]);

    const factsHtml = facts.length
        ? '<dl class="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 mb-8">'
            + facts.map(([label, value]) =>
                '<div class="flex gap-3 py-2 border-b border-slate-100">'
                + '<dt class="w-28 shrink-0 text-sm font-bold text-slate-500">' + esc(label) + '</dt>'
                + '<dd class="text-sm text-slate-800 font-semibold">' + esc(value) + '</dd></div>').join('')
            + '</dl>'
        : '';

    const plain = String(ssr.detailDescription || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 1200);
    const descHtml = plain
        ? '<section class="mb-8" aria-label="과정 소개">'
            + '<h2 class="text-lg font-black tracking-tight text-slate-900 mb-2">과정 소개</h2>'
            + '<p class="text-slate-600 leading-relaxed">' + esc(plain) + '</p></section>'
        : '';

    const guideText = source === 'general'
        ? '이 과정은 와우쓰리디홍대센터에서 운영하는 3D프린팅·3D모델링 교육입니다. '
            + '모델링 설계와 슬라이싱, 출력, 후가공까지 실습 중심으로 진행하며 수강 인원과 장비 여건에 따라 일정이 조정될 수 있습니다. '
            + '국민내일배움카드(국비지원) 적용 여부와 수강료는 회차별로 다르므로 상담 시 안내해 드립니다. '
            + '모집 중인 다른 과정은 교육과정 안내에서 확인할 수 있고, 문의는 전화(02-3144-3137) 또는 온라인 상담으로 받습니다.'
        : '이 과정은 국민내일배움카드(국비지원)로 수강 가능 여부를 상담받을 수 있습니다. '
            + '자기부담금과 지원율은 회차와 개인 심사 결과에 따라 달라지며, 고용24(워크넷) 공고가 기준입니다. '
            + '3D프린터운용기능사 등 국가자격 대비 과정은 실기 중심으로 운영합니다. '
            + '자세한 일정과 준비물은 전화(02-3144-3137) 또는 온라인 상담으로 안내해 드립니다.';
    const guide = '<section class="mb-2" aria-label="수강 안내">'
        + '<h2 class="text-lg font-black tracking-tight text-slate-900 mb-2">수강 안내</h2>'
        + '<p class="text-slate-600 leading-relaxed">' + guideText + '</p>'
        + '<p class="mt-3 text-sm text-slate-500">'
        + '관련 안내: <a href="/guides/national-support" class="text-primary-700 font-bold">국비지원·내일배움카드</a>'
        + ' · <a href="/guides/craftsman-license" class="text-primary-700 font-bold">3D프린터운용기능사</a>'
        + ' · <a href="/faq" class="text-primary-700 font-bold">자주 묻는 질문</a></p></section>';

    return factsHtml + descHtml + guide;
}

function escapeHtmlText(value: string): string {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

export function courseSessionDetailHtml(
    id: string,
    source: 'session' | 'general' = 'session',
    ssr?: CourseDetailSsr,
) {
    const fallbackTitle = source === 'general' ? `일반 교육과정 ${id}` : `3D프린팅 국비지원 과정 ${id}`;
    const ssrTitle = escapeHtmlText(ssr?.title || fallbackTitle);
    const ssrSummary = escapeHtmlText(
        ssr?.summary ||
            '와우쓰리디에서 운영하는 3D프린팅·3D모델링 교육 과정입니다. 내일배움카드(국비지원)·기능사 대비 일정과 장소를 확인하세요.',
    );
    let html = `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${ssrTitle} - 와우쓰리디홍대센터</title>
    <meta name="description" content="${ssrSummary}">
    <link rel="stylesheet" href="/static/tailwind-app.css">
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" media="print" onload="this.media='all'">
    <noscript><link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css"></noscript>
    <style>
        .glass-card { background: rgba(255, 255, 255, 0.85); backdrop-filter: blur(10px); }
        .info-grid-icon { width: 36px; height: 36px; display: flex; align-items: center; justify-content: center; border-radius: 10px; background: #f0f7ff; color: #4a90e2; }
        .prose img { border-radius: 1rem; margin: 2rem 0; box-shadow: 0 10px 25px -5px rgba(0,0,0,0.1); }
        .course-badge { padding: 4px 12px; border-radius: 99px; font-size: 12px; font-weight: 800; text-transform: uppercase; }
        footer { margin-top: 0 !important; }
    </style>
</head>
<body class="bg-slate-50 font-sans leading-relaxed text-slate-900">
    ` + _navigationHtml('course-sessions') + `

    <div id="detailContent">
        <div class="max-w-6xl mx-auto px-4 py-12" id="ssrCourseDetail">
            ${publicBreadcrumbNavHtml(source === 'general' ? `/courses/${id}` : `/course-sessions/${id}`)}
            <p class="text-xs font-black uppercase tracking-wider text-primary-600 mb-3">${source === 'general' ? '일반 교육과정' : '국비지원·내일배움카드 과정'}</p>
            ${(ssr?.status === 'completed' || ssr?.status === 'closed') ? `
            <div class="mb-6 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                <div class="text-sm text-amber-900">
                    <strong class="font-black"><i class="fas fa-info-circle mr-1.5" aria-hidden="true"></i>이 회차는 교육이 종료되었습니다.</strong>
                    <span class="ml-1">현재 모집 중인 최신 회차 일정을 확인하거나 상담을 신청해 주세요.</span>
                </div>
                <a href="/course-sessions" class="inline-flex items-center rounded-xl bg-amber-600 hover:bg-amber-700 px-4 py-2 text-xs font-black text-white transition">모집 중 과정 보기</a>
            </div>` : ''}
            <h1 class="text-2xl sm:text-3xl font-black tracking-tight text-slate-900 mb-4">${ssrTitle}</h1>
            <p class="text-slate-600 leading-relaxed max-w-3xl mb-6">${ssrSummary}</p>
            <div class="flex flex-wrap gap-2.5 text-sm mb-8">
                <a href="/online-consulting" class="inline-flex items-center gap-2 rounded-xl bg-primary-700 hover:bg-primary-800 px-5 py-3 font-bold text-white shadow-sm transition"><i class="fas fa-comments text-xs" aria-hidden="true"></i>온라인 상담 신청</a>
                <a href="tel:02-3144-3137" class="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-5 py-3 font-bold text-white shadow-sm transition"><i class="fas fa-phone text-xs" aria-hidden="true"></i>전화 상담 02-3144-3137</a>
                <a href="https://www.work24.go.kr" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 px-5 py-3 font-bold text-indigo-800 transition"><i class="fas fa-external-link-alt text-xs" aria-hidden="true"></i>고용24 수강신청</a>
                <a href="/course-sessions" class="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-4 py-3 font-bold text-slate-700 transition">과정 목록</a>
            </div>
            ${renderDetailFacts(ssr, source)}
            <section class="mt-8 rounded-[2.5rem] border border-slate-200/60 bg-white p-6 shadow-sm" aria-label="수강료·국비지원 및 신청 절차">
                <h2 class="text-lg font-black tracking-tight text-slate-900 mb-3">수강료·국비지원 및 신청 3단계</h2>
                <div class="grid md:grid-cols-2 gap-6 text-sm text-slate-700 leading-7">
                    <div class="rounded-2xl bg-slate-50 p-4 border border-slate-100">
                        <h3 class="font-black text-slate-900 mb-2">수강료 및 자기부담금 안내</h3>
                        <p>${source === 'general'
                            ? '일반 교육과정 수강료는 커리큘럼·실습 재료 구성에 따라 다르며, 전화(02-3144-3137) 또는 온라인 상담 시 상세 견적을 안내해 드립니다.'
                            : '국민내일배움카드(5년 300만 원 한도, 특정 대상 최대 500만 원) 적용 시 일반 훈련 기준 자부담 0~55%로 수강할 수 있습니다. 회차별 정확한 훈련비·지원율·자부담은 <a href="https://www.work24.go.kr" target="_blank" rel="noopener noreferrer" class="text-primary-700 font-bold underline">고용24</a> 및 <a href="/guides/national-support" class="text-primary-700 font-bold underline">국비지원 가이드</a>에서 확인하세요.'
                        }</p>
                    </div>
                    <div class="rounded-2xl bg-indigo-50/60 p-4 border border-indigo-100">
                        <h3 class="font-black text-slate-900 mb-2">수강 신청 3단계</h3>
                        <ol class="list-decimal list-inside space-y-1">
                            <li><strong>카드 발급</strong>: 고용24에서 국민내일배움카드 신청·발급</li>
                            <li><strong>고용24 수강신청</strong>: 과정 검색 후 신청 및 센터 전화·온라인 상담</li>
                            <li><strong>개강 등록</strong>: 수강 확정 안내 및 오리엔테이션 참석</li>
                        </ol>
                    </div>
                </div>
            </section>
            <section class="mt-8 rounded-[2.5rem] border border-slate-200/60 bg-white p-6 shadow-sm" aria-label="자주 묻는 질문">
                <h2 class="text-lg font-black tracking-tight text-slate-900 mb-3">이 과정, 자주 묻는 질문</h2>
                <div class="space-y-3 text-sm text-slate-700 leading-7">
                    <p><strong class="text-slate-900">내일배움카드로 수강할 수 있나요?</strong> 회차·개인 심사에 따라 국민내일배움카드(국비지원) 적용이 가능할 수 있습니다. 정확한 여부는 고용24 공지 및 상담 시 해당 회차 기준으로 안내합니다.</p>
                    <p><strong class="text-slate-900">기능사 자격과 관련이 있나요?</strong> 과정명에 기능사·운용기능사·국가자격이 포함되면 3D프린터운용기능사 실기 대비 성격이 강합니다. 자세한 시험 안내는 <a href="/guides/craftsman-license" class="text-primary-700 font-bold">기능사 가이드</a>를 보세요.</p>
                    <p><strong class="text-slate-900">수강 신청은 어떻게 하나요?</strong> <a href="/online-consulting" class="text-primary-700 font-bold">온라인 상담</a>, 전화 <a href="tel:02-3144-3137" class="text-primary-700 font-bold">02-3144-3137</a> 또는 <a href="https://www.work24.go.kr" target="_blank" rel="noopener noreferrer" class="text-primary-700 font-bold">고용24</a>에서 신청할 수 있습니다.</p>
                </div>
            </section>
        </div>
    </div>

    ` + _footerHtml() + `

    <script>
        var sessionId = ` + JSON.stringify(id) + `;
        var source = ` + JSON.stringify(source) + `;
        
        function formatDetail() {
            fetch('/api/course-sessions/public/' + sessionId + '?source=' + source)
                .then(function(r) { return r.json(); })
                .then(function(res) {
                    var container = document.getElementById('detailContent');
                    if (!res.success || !res.data) {
                        container.innerHTML = '<div class="min-h-[60vh] flex items-center justify-center"><div class="text-center"><div class="bg-white p-10 rounded-3xl shadow-lg inline-block"><i class="fas fa-exclamation-triangle text-5xl text-amber-500 mb-4"></i><p class="text-xl font-bold text-slate-800">과정 정보를 찾을 수 없습니다.</p><a href="/course-sessions" class="inline-block mt-6 px-6 py-2 bg-primary-600 text-white rounded-xl shadow-md hover:bg-primary-700 transition">목록으로 돌아가기</a></div></div></div>';
                        return;
                    }
                    
                    var s = res.data;
                    var dn = (s.course_name || '').trim();
                    if (s.session_number) dn += ' + ' + s.session_number + '회차';
                    if (s.session_name) dn += ' + ' + s.session_name;
                    var nameEsc = dn.replace(/</g, '&lt;').replace(/"/g, '&quot;');
                    
                    document.title = dn + ' #' + sessionId + ' - 와우쓰리디홍대센터';
                    
                    var statusMap = {
                        recruiting: { label: '모집중', color: 'bg-emerald-500' },
                        in_progress: { label: '진행중', color: 'bg-blue-500' },
                        completed: { label: '종료', color: 'bg-slate-500' },
                        always_open: { label: '상시모집', color: 'bg-indigo-500' },
                        closed: { label: '폐강', color: 'bg-red-500' },
                        recruitment_closed: { label: '모집 마감', color: 'bg-amber-600' }
                    };
                    var status = statusMap[s.status] || { label: s.status, color: 'bg-slate-500' };
                    var imgUrl = (s.image_url || s.main_slide_image_url || s.course_list_image_url || '').trim() || '/static/hero1.jpg';
                    
                    var start = (s.training_start_date || '').trim();
                    var end = (s.training_end_date || '').trim();
                    var dateStr = start && end ? (new Date(start).toLocaleDateString('ko-KR') + ' ~ ' + new Date(end).toLocaleDateString('ko-KR')) : (start ? new Date(start).toLocaleDateString('ko-KR') + ' 시작' : '상시 모집');
                    
                    var syllabusBtn = (s.syllabus_exposure === 'expose' && (s.url_plan || s.url_detail_plan)) ? 
                        '<a href="' + (s.url_plan || s.url_detail_plan || '#').replace(/"/g, '&quot;') + '" target="_blank" class="w-full sm:w-auto inline-flex items-center justify-center px-8 py-4 bg-white border-2 border-primary-600 text-primary-600 font-bold rounded-2xl hover:bg-primary-50 transition shadow-sm">' +
                        '<i class="fas fa-file-pdf mr-2"></i>수업계획서 확인하기</a>' : '';

                    var inner = "";
                    inner += "<!-- Hero Section -->";
                    inner += "<div class='relative h-[180px] sm:h-[220px] overflow-hidden'>";
                    inner += "<img src='/static/hero1.jpg' alt='' class='w-full h-full object-cover brightness-50 transition duration-700'>";
                    inner += "<div class='absolute inset-0 bg-gradient-to-t from-slate-50 via-slate-50/20 to-transparent'></div>";
                    inner += "<div class='absolute inset-x-0 bottom-0 max-w-6xl mx-auto px-4 mb-8 sm:mb-12'>";
                    inner += "<div class='mb-2'>"; // 네비게이션 제거 및 여백 축소
                    inner += "<div class='flex flex-wrap items-center gap-2 mb-2'>";
                    inner += "<span class='course-badge text-white " + status.color + " font-extrabold text-[10px]'>" + status.label + "</span>";
                    inner += "<span class='course-badge bg-white/20 backdrop-blur-md text-white border border-white/30 font-extrabold font-black text-[10px]'>" + (source === "general" ? "일반직무" : "국비지원") + "</span>";
                    inner += "</div>";
                    inner += "<h1 class='text-xl sm:text-2xl font-black text-slate-800 leading-tight drop-shadow-sm line-clamp-1'>" + nameEsc + "</h1>";
                    inner += "</div>";
                    inner += "</div>";
                    inner += "</div>";
                    inner += "<!-- Main Content Container -->";
                    inner += "<div class='max-w-6xl mx-auto px-4 py-12 relative z-10 grid grid-cols-1 lg:grid-cols-3 gap-8'>";
                    inner += "<!-- 1. Info Summary Card -->";
                    inner += "<div class='lg:col-span-2'>";
                    inner += "<div class='bg-white rounded-[2.5rem] shadow-xl shadow-slate-200/50 p-6 sm:p-8 border border-slate-100 overflow-hidden h-full flex flex-col'>";
                    inner += "<h2 class='text-xl font-black text-slate-800 mb-8 flex items-center gap-2'>";
                    inner += "<span class='w-2 h-6 bg-primary-600 rounded-full'></span>주요 교육 정보</h2>";
                    inner += "<div class='grid grid-cols-1 md:grid-cols-2 gap-y-8 gap-x-12'>";
                    inner += "<!-- 기간 --><div class='flex items-start gap-4'><div class='info-grid-icon'><i class='far fa-calendar-check'></i></div><div><dt class='text-sm font-bold text-slate-400 uppercase tracking-wider mb-1'>교육기간</dt><dd class='text-base font-bold text-slate-800 font-black font-extrabold font-bold'>" + dateStr + "</dd></div></div>";
                    inner += "<!-- 시간 --><div class='flex items-start gap-4'><div class='info-grid-icon'><i class='far fa-clock'></i></div><div><dt class='text-sm font-bold text-slate-400 uppercase tracking-wider mb-1'>총 교육시간</dt><dd class='text-base font-bold text-slate-800 mr-2 font-black font-extrabold font-bold font-black'>" + (s.total_hours ? s.total_hours + "시간" : "-") + "</dd></div></div>";
                    inner += "<!-- 장소 --><div class='flex items-start gap-4'><div class='info-grid-icon'><i class='fas fa-map-marker-alt'></i></div><div><dt class='text-sm font-bold text-slate-400 uppercase tracking-wider mb-1'>교육장소</dt><dd class='text-base font-bold text-slate-800 font-bold italic font-black font-bold'>" + (s.location || "와우쓰리디홍대센터").replace(/</g, "&lt;") + "</dd></div></div>";
                    inner += "<!-- 강사 --><div class='flex items-start gap-4'><div class='info-grid-icon'><i class='fas fa-user-tie'></i></div><div><dt class='text-sm font-bold text-slate-400 uppercase tracking-wider mb-1'>담당강사</dt><dd class='text-base font-bold text-slate-800 font-black italic font-bold'>" + (s.instructor_name || "전임 강사").replace(/</g, "&lt;") + "</dd></div></div>";
                    inner += "</div>";
                    inner += "<div class='mt-auto flex flex-wrap gap-3 border-t border-slate-50 pt-8'>";
                    inner += "<a href='/online-consulting' class='w-full sm:w-auto inline-flex items-center justify-center px-7 py-4 bg-primary-700 text-white font-black rounded-2xl hover:bg-primary-800 transition shadow-lg'><i class='fas fa-paper-plane mr-2'></i>수강 신청 / 온라인 상담</a>";
                    inner += "<a href='tel:02-3144-3137' class='w-full sm:w-auto inline-flex items-center justify-center px-6 py-4 bg-emerald-600 text-white font-black rounded-2xl hover:bg-emerald-700 transition shadow-sm'><i class='fas fa-phone mr-2'></i>전화 02-3144-3137</a>";
                    inner += "<a href='https://www.work24.go.kr' target='_blank' rel='noopener noreferrer' class='w-full sm:w-auto inline-flex items-center justify-center px-6 py-4 bg-indigo-50 text-indigo-800 border border-indigo-200 font-black rounded-2xl hover:bg-indigo-100 transition'><i class='fas fa-external-link-alt mr-2'></i>고용24 신청</a>";
                    inner += syllabusBtn;
                    inner += "</div></div></div>";
                    inner += "<!-- 2. Representative Image Card -->";
                    inner += "<div class='lg:col-span-1'>";
                    inner += "<div class='bg-white rounded-3xl shadow-xl shadow-slate-200/50 overflow-hidden border border-slate-100 h-full flex flex-col'>";
                    inner += "<div class='relative group cursor-zoom-in bg-slate-50 flex-1' onclick=\\"window.open('" + imgUrl + "', '_blank')\\"><img src='" + imgUrl + "' alt='" + nameEsc + "' width='600' height='400' class='w-full h-full object-contain group-hover:scale-105 transition duration-500'><div class='absolute inset-0 bg-black/0 group-hover:bg-black/20 transition flex items-center justify-center'><i class='fas fa-search-plus text-white text-3xl opacity-0 group-hover:opacity-100 transition duration-300'></i></div></div>";
                    inner += "<div class='p-4'><div class='flex items-center justify-between mb-1'><span class='text-[10px] font-bold text-slate-400 uppercase tracking-tighter'>대표이미지</span><span class='text-[10px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded'>VIEW</span></div><h4 class='font-bold text-slate-800 text-xs line-clamp-1'>" + nameEsc + "</h4></div></div></div>";
                    inner += "<!-- 3. Description Section -->";
                    inner += "<div class='lg:col-span-2 space-y-8'>";
                    inner += "<div class='bg-white rounded-[2.5rem] shadow-xl shadow-slate-200/50 p-6 sm:p-10 border border-slate-100'>";
                    inner += "<h2 class='text-xl font-black text-slate-800 mb-8 flex items-center gap-2'>";
                    inner += "<span class='w-2 h-6 bg-primary-600 rounded-full'></span>과정 상세 커리큘럼</h2>";
                    inner += "<div class='prose prose-slate max-w-none prose-img:rounded-3xl prose-headings:font-black prose-p:leading-relaxed prose-strong:text-slate-900 prose-a:text-primary-600 font-medium'>" + (s.course_detail_description || "<div class='py-12 text-center text-slate-400 tracking-tight'><i class='fas fa-info-circle text-4xl mb-4 block opacity-20'></i>등록된 상세 설명이 없습니다. 자세한 사항은 상담문의 바랍니다.</div>") + "</div>";
                    inner += "</div><div class='flex justify-start pt-4'><a href='/course-sessions' class='inline-flex items-center gap-2 px-6 py-3 bg-slate-200 text-slate-600 font-bold rounded-2xl hover:bg-primary-500 hover:text-white transition group font-bold'><i class='fas fa-arrow-left transition group-hover:-translate-x-1'></i> 목록으로 돌아가기</a></div></div>";
                    inner += "<!-- 4. Floating Contact Sidebar -->";
                    inner += "<div class='lg:col-span-1'>";
                    inner += "<div class='sticky top-24 space-y-6'>";
                    inner += "<div class='bg-gradient-to-br from-primary-600 to-blue-700 rounded-3xl shadow-xl shadow-primary-500/20 p-8 text-white relative overflow-hidden'><i class='fas fa-phone-alt absolute -right-4 -bottom-4 text-7xl opacity-10'></i><h3 class='text-lg font-black mb-2 tracking-tight'>상담이 필요하신가요?</h3><p class='text-white/80 text-sm mb-6 leading-normal font-medium font-bold'>망설이지 말고 문의주세요.<br>전문 상담원이 과정을 안내해드립니다.</p><div class='space-y-3'>";
                    inner += "<a href='tel:02-3144-3137' class='flex items-center gap-3 bg-white/10 hover:bg-white/20 transition p-3 rounded-2xl border border-white/20'><div class='w-10 h-10 rounded-xl bg-white flex items-center justify-center text-primary-600'><i class='fas fa-phone-alt'></i></div><div><p class='text-[10px] font-bold text-white/60 font-black'>홍대센터 직통</p><p class='text-sm font-black tracking-wider'>02-3144-3137</p></div></a>";
                    inner += "<a href='/online-consulting' class='flex items-center gap-3 bg-white text-primary-600 p-3 rounded-2xl font-black text-sm justify-center hover:bg-slate-100 transition shadow-lg font-black font-extrabold'>온라인 신청하기</a>";
                    inner += "</div></div></div></div></div>";
                    
                    container.innerHTML = inner;
                })
                .catch(function(err) {
                    console.error(err);
                    document.getElementById('detailContent').innerHTML = '<div class="min-h-[60vh] flex items-center justify-center"><div class="text-center bg-white p-12 rounded-3xl shadow-lg border border-red-50"><i class="fas fa-times-circle text-5xl text-red-400 mb-4"></i><p class="text-gray-600 font-bold">오류가 발생했습니다. 잠시 후 다시 시도해주세요.</p><a href="/course-sessions" class="inline-block mt-6 text-primary-600 font-medium">과정 목록 보기</a></div></div>';
                });
        }
        
        document.addEventListener('DOMContentLoaded', formatDetail);
    </script>
</body>
</html>
`;
    return html;
}
