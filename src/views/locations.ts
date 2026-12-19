
import { footerHtml } from './footer';

import { navigationHtml } from './components/navigation';
import { publicBreadcrumbNavHtml } from '../utils/seo';

/** 옵션: kakaoMapAppKey 있으면 지도 표시 (Cloudflare Pages에서는 Secrets에 KAKAO_MAP_APPKEY 설정) */
export type CampusSessionLink = {
    id: number;
    name: string;
    startDate?: string | null;
    endDate?: string | null;
    status?: string | null;
};

function escLoc(v: unknown): string {
    return String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function renderCampusSessionsBox(campusLabel: string, sessions: CampusSessionLink[] = []): string {
    const itemsHtml = sessions.length
        ? `<div class="grid sm:grid-cols-2 gap-3 mt-4">${sessions.slice(0, 6).map((s) => {
            const dates = [String(s.startDate || '').slice(0, 10), String(s.endDate || '').slice(0, 10)].filter(Boolean).join(' ~ ');
            return `<a href="/course-sessions/${s.id}" class="block rounded-xl border border-slate-200 bg-slate-50/70 hover:border-primary-400 hover:bg-white p-4 transition">
                <div class="text-sm font-black text-slate-900 line-clamp-1">${escLoc(s.name)}</div>
                <div class="mt-1 text-xs text-slate-500">${dates ? `교육기간 ${escLoc(dates)}` : '모집 일정 상담 안내'}</div>
            </a>`;
        }).join('')}</div>`
        : `<p class="mt-3 text-sm text-slate-600">현재 ${escLoc(campusLabel)} 개설 일정은 수시 업데이트됩니다. <a href="/course-sessions" class="font-bold text-primary-700 underline">전체 모집 과정</a> 또는 전화(02-3144-3137)로 최신 개강 일정을 확인하세요.</p>`;
    return `<section class="mt-8 rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm" aria-label="${escLoc(campusLabel)} 개설 과정">
        <div class="flex flex-wrap items-center justify-between gap-2">
            <h2 class="text-xl font-black text-slate-900">${escLoc(campusLabel)} 모집·진행 중인 교육과정</h2>
            <a href="/course-sessions" class="text-sm font-bold text-primary-700 hover:underline">전체 과정 보기 &rarr;</a>
        </div>
        ${itemsHtml}
    </section>`;
}

export function locationsHtml(options?: {
    kakaoMapAppKey?: string;
    initialTab?: 'hongdae' | 'gumi' | 'jeonju';
    hub?: boolean;
    campusSessions?: CampusSessionLink[];
}) {
    const appKey = (options && options.kakaoMapAppKey) ? options.kakaoMapAppKey : '';
    const isHub = options?.hub === true || !options?.initialTab;
    const initialTab = options?.initialTab || 'hongdae';
    const campusSessions = options?.campusSessions || [];
    const breadcrumbPath = isHub ? '/locations' : `/locations/${initialTab}`;
    const campusCopy = {
        hongdae: {
            title: '홍대 3D프린팅 학원 오시는 길',
            lead: '서울 마포 상수역 인근 와우쓰리디홍대센터에서 3D프린팅 국비지원·내일배움카드·기능사 교육을 운영합니다.',
            faqs: [
                { q: '홍대에서 3D프린팅을 배울 수 있는 곳은 어디인가요?', a: '서울 마포구 독막로 93 4층(상수역 2번 출구) 와우쓰리디홍대센터입니다. 전화 02-3144-3137. 상세 안내는 /locations/hongdae 페이지를 보세요.' },
                { q: '홍대센터에서 내일배움카드로 수강할 수 있나요?', a: '가능합니다. 국민내일배움카드(국비지원) 3D프린팅·3D모델링 과정을 운영하며, 모집 회차는 교육과정 목록(/course-sessions)에서 확인하세요.' },
                { q: '3D프린터운용기능사 과정도 홍대에서 하나요?', a: '네. 3D프린터 국가자격증(3D프린터운용기능사) 실기 대비 과정(주말반·평일저녁반)을 홍대센터에서 운영합니다. 시험 구성은 기능사 가이드(/guides/craftsman-license)를 참고하세요.' },
            ],
        },
        gumi: {
            title: '구미 3D프린팅 학원 오시는 길',
            lead: '경북 구미시 산호대로 와우쓰리디 구미센터에서 3D프린팅 국비지원·실무 교육을 안내합니다.',
            faqs: [
                { q: '구미에서 3D프린팅 교육을 받을 수 있나요?', a: '경북 구미시 산호대로 253 606호 와우쓰리디 구미센터에서 3D프린팅 교육을 운영합니다. 전화 054-464-3137. 상세는 /locations/gumi.' },
                { q: '구미센터도 내일배움카드 과정이 있나요?', a: '개설 회차에 따라 국민내일배움카드(국비지원) 과정이 있습니다. 일정은 교육과정 목록과 상담으로 확인하세요.' },
                { q: '구미센터 위치는 어디인가요?', a: '구미첨단의료기술타워 606호(공단동)입니다. 오시는 길 구미 페이지(/locations/gumi)에서 지도를 확인할 수 있습니다.' },
            ],
        },
        jeonju: {
            title: '전주 3D프린팅 교육 오시는 길',
            lead: '전북 전주시 덕진구 와우쓰리디 전주센터에서 3D프린팅 직업훈련·국비지원 교육을 운영합니다.',
            faqs: [
                { q: '전주에서 3D프린팅을 배울 수 있나요?', a: '전북 전주시 덕진구 반룡로 109 207호 와우쓰리디 전주센터에서 3D프린팅 교육을 운영합니다. 상세는 /locations/jeonju.' },
                { q: '전주센터도 국비지원이 되나요?', a: '개설 회차에 따라 내일배움카드(국비지원) 적용이 가능합니다. 상담 시 해당 회차 기준으로 안내합니다.' },
                { q: '전주센터 연락처는?', a: '대표 상담 전화 02-3144-3137, 이메일 3dcookiehd@naver.com (보조: wow3d16@naver.com)으로 문의하시면 전주센터 일정을 안내합니다.' },
            ],
        },
    } as const;
    const hubFaqs = [
        { q: '와우쓰리디는 어디에 있나요?', a: '홍대(서울 마포 상수)·구미(경북)·전주(전북) 3개 센터에서 3D프린팅 교육을 운영합니다. 센터별 주소·지도는 <a href="/locations/hongdae" class="font-bold text-primary-700 hover:underline">홍대</a>·<a href="/locations/gumi" class="font-bold text-primary-700 hover:underline">구미</a>·<a href="/locations/jeonju" class="font-bold text-primary-700 hover:underline">전주</a> 페이지를 보세요.' },
        { q: '홍대·구미·전주 중 어디서 배워야 하나요?', a: '거주·통학 편의가 가까운 센터를 고르면 됩니다. 과정 개설 여부는 센터·회차마다 다르므로 <a href="/course-sessions" class="font-bold text-primary-700 hover:underline">교육과정 목록</a>과 전화 02-3144-3137로 확인하세요.' },
        { q: '모든 센터에서 내일배움카드·기능사 과정이 있나요?', a: '국민내일배움카드(국비지원)와 3D프린터운용기능사 대비 과정은 개설 회차에 따라 센터별로 안내합니다. 제도 설명은 <a href="/guides/national-support" class="font-bold text-primary-700 hover:underline">국비지원 가이드</a>·<a href="/guides/craftsman-license" class="font-bold text-primary-700 hover:underline">기능사 가이드</a>를 참고하세요.' },
        { q: '오시는 길·연락처 요약은?', a: '홍대 02-3144-3137(독막로 93 4층), 구미 054-464-3137(산호대로 253), 전주는 대표 전화로 일정 안내. 이메일 3dcookiehd@naver.com (보조: wow3d16@naver.com).' },
    ];
    const copy = isHub
        ? {
            title: '오시는 길 | 홍대·구미·전주 3D프린팅 학원',
            pageTitle: '오시는 길 | 홍대·구미·전주 3D프린팅 학원 - 와우쓰리디',
            lead: '와우쓰리디 홍대·구미·전주 3D프린팅 교육센터 주소, 전화, 대중교통을 안내합니다. 아래 탭에서 센터별 지도를 확인하세요.',
        }
        : {
            ...campusCopy[initialTab],
            pageTitle: initialTab === 'hongdae'
                ? '홍대 3D프린팅 학원 오시는 길 - 상수역 | 와우쓰리디홍대센터'
                : initialTab === 'gumi'
                ? '구미 3D프린팅 학원 오시는 길 | 와우쓰리디 구미센터'
                : '전주 3D프린팅 교육 오시는 길 | 와우쓰리디 전주센터',
        };
    const allFaqs = isHub ? hubFaqs : campusCopy[initialTab].faqs;
    const faqJsonLd = {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: allFaqs.map((item) => ({
            '@type': 'Question',
            name: item.q,
            acceptedAnswer: {
                '@type': 'Answer',
                text: item.a.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
            },
        })),
    };
    const faqCards = allFaqs.map((item, index) => `
        <details class="group rounded-2xl border border-slate-200/60 bg-white shadow-sm overflow-hidden">
            <summary class="flex cursor-pointer list-none items-center justify-between gap-4 p-5 font-black tracking-tight text-slate-900">
                <span><span class="mr-2 text-primary-600">Q${index + 1}.</span>${item.q}</span>
                <i class="fas fa-chevron-down text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true"></i>
            </summary>
            <div class="border-t border-slate-100 px-5 py-4 text-slate-700 leading-7">${item.a}</div>
        </details>`).join('');

    return `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${copy.pageTitle}</title>
    <meta name="description" content="${copy.lead}">
    <meta name="kakao-map-appkey" content="${appKey.replace(/"/g, '&quot;')}">
    <link rel="stylesheet" href="/static/tailwind-app.css">
<link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    <script type="application/ld+json">${JSON.stringify(faqJsonLd).replace(/</g, '\\u003c')}</script>
    <style>
        .tab-btn.active {
            background-color: #4a90e2;
            color: white;
            border-color: #4a90e2;
        }
    </style>
</head>
<body class="bg-gray-50">
    <!-- 네비게이션 (공통) -->
    ${navigationHtml('locations')}


    <!-- 헤더 -->
    <div class="bg-gradient-to-r from-gray-700 to-gray-900 text-white py-16">
        <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
            ${publicBreadcrumbNavHtml(breadcrumbPath, { light: true })}
            <h1 class="text-3xl sm:text-4xl font-bold mb-4">${copy.title}</h1>
            <p class="text-lg sm:text-xl text-gray-300 max-w-3xl mx-auto">${copy.lead}</p>
            <div class="mt-6 flex flex-wrap justify-center gap-2">
                <a href="/locations/hongdae" class="inline-flex rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white hover:bg-white/25">홍대센터</a>
                <a href="/locations/gumi" class="inline-flex rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white hover:bg-white/25">구미센터</a>
                <a href="/locations/jeonju" class="inline-flex rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white hover:bg-white/25">전주센터</a>
                <a href="/course-sessions" class="inline-flex rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white hover:bg-white/25">모집 과정</a>
                <a href="/guides/national-support" class="inline-flex rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white hover:bg-white/25">국비지원</a>
                <a href="/faq" class="inline-flex rounded-full bg-white/15 px-4 py-2 text-sm font-bold text-white hover:bg-white/25">FAQ</a>
            </div>
        </div>
    </div>

    <!-- 메인 컨텐츠 -->
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12">

        <section class="mb-10 space-y-3" aria-label="센터 자주 묻는 질문">
            <h2 class="text-xl font-black tracking-tight text-slate-900 px-1">자주 묻는 질문</h2>
            ${faqCards}
        </section>
        
        <!-- 탭 메뉴 (허브 페이지에서만 3개 탭 전환, 개별 센터 페이지에서는 다른 센터 바로가기 링크 제공) -->
        ${isHub ? `
        <div class="flex justify-center mb-12">
            <div class="inline-flex rounded-md shadow-sm" role="group">
                <button type="button" onclick="switchTab('hongdae')" id="tab-hongdae" class="tab-btn ${initialTab === 'hongdae' ? 'active' : ''} px-6 py-3 text-sm font-medium text-gray-900 bg-white border border-gray-200 rounded-l-lg hover:bg-gray-100 hover:text-primary-700 focus:z-10 focus:ring-2 focus:ring-primary-700 focus:text-primary-700">
                    서울 홍대센터
                </button>
                <button type="button" onclick="switchTab('gumi')" id="tab-gumi" class="tab-btn ${initialTab === 'gumi' ? 'active' : ''} px-6 py-3 text-sm font-medium text-gray-900 bg-white border-t border-b border-gray-200 hover:bg-gray-100 hover:text-primary-700 focus:z-10 focus:ring-2 focus:ring-primary-700 focus:text-primary-700">
                    경북 구미센터
                </button>
                <button type="button" onclick="switchTab('jeonju')" id="tab-jeonju" class="tab-btn ${initialTab === 'jeonju' ? 'active' : ''} px-6 py-3 text-sm font-medium text-gray-900 bg-white border border-gray-200 rounded-r-lg hover:bg-gray-100 hover:text-primary-700 focus:z-10 focus:ring-2 focus:ring-primary-700 focus:text-primary-700">
                    전북 전주센터
                </button>
            </div>
        </div>` : ''}

        <!-- 홍대센터 컨텐츠 -->
        ${isHub || initialTab === 'hongdae' ? `
        <div id="content-hongdae" class="center-content ${isHub && initialTab !== 'hongdae' ? 'hidden' : ''}">
            <div class="bg-white rounded-lg shadow-lg overflow-hidden">
                <!-- 지도 영역 (카카오맵 또는 기본 임베드 지도) -->
                <div class="relative w-full h-96 bg-slate-100" style="min-height: 24rem;">
                    <div id="map-hongdae" class="absolute inset-0 w-full h-full" style="z-index: 0;"></div>
                    <div id="map-hongdae-placeholder" class="absolute inset-0 w-full h-full bg-slate-100" style="z-index: 1;">
                        <iframe
                            title="와우쓰리디 홍대센터 위치 지도"
                            src="https://maps.google.com/maps?q=%EC%84%9C%EC%9A%B8%ED%8A%B9%EB%B3%84%EC%8B%9C+%EB%A7%88%ED%8F%AC%EA%B5%AC+%EB%8F%85%EB%A7%89%EB%A1%9C+93&hl=ko&z=17&output=embed"
                            class="w-full h-full border-0"
                            loading="lazy"
                            referrerpolicy="no-referrer-when-downgrade"
                        ></iframe>
                    </div>
                </div>
                <div class="px-4 py-3 sm:px-6 bg-slate-50 border-b border-slate-100 flex flex-wrap gap-2 justify-center sm:justify-start">
                    <a id="dir-hongdae" href="https://map.kakao.com/link/to/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%ED%99%8D%EB%8C%80%EC%84%BC%ED%84%B0,37.5475,126.9240" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#FEE500] text-slate-900 font-black text-sm hover:brightness-95 transition shadow-sm min-h-[44px]">
                        <i class="fas fa-directions"></i> 카카오맵 길찾기
                    </a>
                    <a id="maplink-hongdae" href="https://map.kakao.com/link/map/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%ED%99%8D%EB%8C%80%EC%84%BC%ED%84%B0,37.5475,126.9240" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-100 transition min-h-[44px]">
                        <i class="fas fa-external-link-alt"></i> 지도 크게 보기
                    </a>
                    <a href="https://map.naver.com/p/search/%EC%84%9C%EC%9A%B8%ED%8A%B9%EB%B3%84%EC%8B%9C%20%EB%A7%88%ED%8F%AC%EA%B5%AC%20%EB%8F%85%EB%A7%89%EB%A1%9C%2093" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#03C75A] text-white font-bold text-sm hover:brightness-95 transition min-h-[44px]">
                        <i class="fas fa-map-pin"></i> 네이버 지도
                    </a>
                </div>
                
                <div class="p-8">
                    <div class="grid md:grid-cols-2 gap-8">
                        <div>
                            <h3 class="text-xl font-bold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-building text-primary-600 mr-2"></i> 주소 및 연락처
                            </h3>
                            <ul class="space-y-4 text-gray-600">
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">주소</span>
                                    <span>서울특별시 마포구 독막로 93 4층 (상수동, 상수빌딩)</span>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">전화</span>
                                    <a href="tel:02-3144-3137" class="font-semibold text-primary-700 hover:underline">02-3144-3137</a>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">팩스</span>
                                    <span>02-6455-3144</span>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">이메일</span>
                                    <span>3dcookiehd@naver.com <span class="text-xs text-gray-400">(보조: wow3d16@naver.com)</span></span>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">상담시간</span>
                                    <span>평일 10:00~19:00 · 토요일 10:00~16:00 (일·공휴일 휴무)</span>
                                </li>
                            </ul>
                        </div>
                        <div>
                            <h3 class="text-xl font-bold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-subway text-primary-600 mr-2"></i> 대중교통 안내
                            </h3>
                            <ul class="space-y-4 text-gray-600">
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0 text-green-600"><i class="fas fa-subway"></i> 지하철</span>
                                    <div>
                                        <p><span class="inline-block px-2 py-0.5 bg-green-100 text-green-800 text-xs font-bold rounded mr-1">6호선</span> 상수역 2번 출구 전방 50m (도보 1분)</p>
                                    </div>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0 text-blue-600"><i class="fas fa-bus"></i> 버스</span>
                                    <div>
                                        <p>상수역 2번 출구 정류장 하차 후 전방 100m</p>
                                    </div>
                                </li>
                            </ul>
                        </div>
                    </div>
                </div>
            </div>
            ${!isHub ? renderCampusSessionsBox('홍대센터', campusSessions) : ''}
        </div>` : ''}

        <!-- 구미센터 컨텐츠 -->
        ${isHub || initialTab === 'gumi' ? `
        <div id="content-gumi" class="center-content ${isHub && initialTab !== 'gumi' ? 'hidden' : ''}">
            <div class="bg-white rounded-lg shadow-lg overflow-hidden">
                <div class="relative w-full h-96 bg-slate-100" style="min-height: 24rem;">
                    <div id="map-gumi" class="absolute inset-0 w-full h-full" style="z-index: 0;"></div>
                    <div id="map-gumi-placeholder" class="absolute inset-0 w-full h-full bg-slate-100" style="z-index: 1;">
                        <iframe
                            title="와우쓰리디 구미센터 위치 지도"
                            src="https://maps.google.com/maps?q=%EA%B2%BD%EC%83%81%EB%B6%81%EB%8F%84+%EA%B5%AC%EB%AF%B8%EC%8B%9C+%EC%82%B0%ED%98%B8%EB%8C%80%EB%A1%9C+253&hl=ko&z=16&output=embed"
                            class="w-full h-full border-0"
                            loading="lazy"
                            referrerpolicy="no-referrer-when-downgrade"
                        ></iframe>
                    </div>
                </div>
                <div class="px-4 py-3 sm:px-6 bg-slate-50 border-b border-slate-100 flex flex-wrap gap-2 justify-center sm:justify-start">
                    <a id="dir-gumi" href="https://map.kakao.com/link/to/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%EA%B5%AC%EB%AF%B8%EC%84%BC%ED%84%B0,36.1145,128.3640" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#FEE500] text-slate-900 font-black text-sm hover:brightness-95 transition shadow-sm min-h-[44px]">
                        <i class="fas fa-directions"></i> 카카오맵 길찾기
                    </a>
                    <a id="maplink-gumi" href="https://map.kakao.com/link/map/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%EA%B5%AC%EB%AF%B8%EC%84%BC%ED%84%B0,36.1145,128.3640" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-100 transition min-h-[44px]">
                        <i class="fas fa-external-link-alt"></i> 지도 크게 보기
                    </a>
                    <a href="https://map.naver.com/p/search/%EA%B2%BD%EC%83%81%EB%B6%81%EB%8F%84%20%EA%B5%AC%EB%AF%B8%EC%8B%9C%20%EC%82%B0%ED%98%B8%EB%8C%80%EB%A1%9C%20253" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#03C75A] text-white font-bold text-sm hover:brightness-95 transition min-h-[44px]">
                        <i class="fas fa-map-pin"></i> 네이버 지도
                    </a>
                </div>
                
                <div class="p-8">
                    <div class="grid md:grid-cols-2 gap-8">
                        <div>
                            <h3 class="text-xl font-bold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-building text-green-600 mr-2"></i> 주소 및 연락처
                            </h3>
                            <ul class="space-y-4 text-gray-600">
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">주소</span>
                                    <span>경상북도 구미시 산호대로 253 606호 (공단동, 구미첨단의료기술타워)</span>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">전화</span>
                                    <a href="tel:054-464-3137" class="font-semibold text-green-700 hover:underline">054-464-3137</a>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">이메일</span>
                                    <span>3dcookiehd@naver.com <span class="text-xs text-gray-400">(보조: wow3d16@naver.com)</span></span>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">상담시간</span>
                                    <span>평일 10:00~19:00 (주말·공휴일 사전 예약)</span>
                                </li>
                            </ul>
                        </div>
                        <div>
                            <h3 class="text-xl font-bold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-info-circle text-green-600 mr-2"></i> 센터 소개
                            </h3>
                            <p class="text-gray-600 leading-relaxed">
                                경북 구미 지역의 3D프린팅·3D모델링 실무 및 국비지원 교육을 운영하는 와우쓰리디 구미센터입니다.
                                구미첨단의료기술타워 내 실습실과 3D프린팅 장비, 전문 강사진을 통해 제조·제품설계·자격증 대비 실무 교육을 제공합니다.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
            ${!isHub ? renderCampusSessionsBox('구미센터', campusSessions) : ''}
        </div>` : ''}

        <!-- 전주센터 컨텐츠 -->
        ${isHub || initialTab === 'jeonju' ? `
        <div id="content-jeonju" class="center-content ${isHub && initialTab !== 'jeonju' ? 'hidden' : ''}">
            <div class="bg-white rounded-lg shadow-lg overflow-hidden">
                <div class="relative w-full h-96 bg-slate-100" style="min-height: 24rem;">
                    <div id="map-jeonju" class="absolute inset-0 w-full h-full" style="z-index: 0;"></div>
                    <div id="map-jeonju-placeholder" class="absolute inset-0 w-full h-full bg-slate-100" style="z-index: 1;">
                        <iframe
                            title="와우쓰리디 전주센터 위치 지도"
                            src="https://maps.google.com/maps?q=%EC%A0%84%EB%B6%81%ED%8A%B9%EB%B3%84%EC%9E%90%EC%B9%98%EB%8F%84+%EC%A0%84%EC%A3%BC%EC%8B%9C+%EB%8D%95%EC%A7%84%EA%B5%AC+%EB%B0%98%EB%A3%A1%EB%A1%9C+109&hl=ko&z=16&output=embed"
                            class="w-full h-full border-0"
                            loading="lazy"
                            referrerpolicy="no-referrer-when-downgrade"
                        ></iframe>
                    </div>
                </div>
                <div class="px-4 py-3 sm:px-6 bg-slate-50 border-b border-slate-100 flex flex-wrap gap-2 justify-center sm:justify-start">
                    <a id="dir-jeonju" href="https://map.kakao.com/link/to/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%EC%A0%84%EC%A3%BC%EC%84%BC%ED%84%B0,35.8478,127.0645" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#FEE500] text-slate-900 font-black text-sm hover:brightness-95 transition shadow-sm min-h-[44px]">
                        <i class="fas fa-directions"></i> 카카오맵 길찾기
                    </a>
                    <a id="maplink-jeonju" href="https://map.kakao.com/link/map/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%EC%A0%84%EC%A3%BC%EC%84%BC%ED%84%B0,35.8478,127.0645" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-sm hover:bg-slate-100 transition min-h-[44px]">
                        <i class="fas fa-external-link-alt"></i> 지도 크게 보기
                    </a>
                    <a href="https://map.naver.com/p/search/%EC%A0%84%EB%B6%81%ED%8A%B9%EB%B3%84%EC%9E%90%EC%B9%98%EB%8F%84%20%EC%A0%84%EC%A3%BC%EC%8B%9C%20%EB%8D%95%EC%A7%84%EA%B5%AC%20%EB%B0%98%EB%A3%A1%EB%A1%9C%20109" target="_blank" rel="noopener noreferrer"
                        class="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#03C75A] text-white font-bold text-sm hover:brightness-95 transition min-h-[44px]">
                        <i class="fas fa-map-pin"></i> 네이버 지도
                    </a>
                </div>
                
                <div class="p-8">
                    <div class="grid md:grid-cols-2 gap-8">
                        <div>
                            <h3 class="text-xl font-bold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-building text-orange-600 mr-2"></i> 주소 및 연락처
                            </h3>
                            <ul class="space-y-4 text-gray-600">
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">주소</span>
                                    <span>전북특별자치도 전주시 덕진구 반룡로 109 207호 (팔복동, 테크노빌 A동)</span>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">상담전화</span>
                                    <span><a href="tel:02-3144-3137" class="font-semibold text-orange-700 hover:underline">02-3144-3137</a> <span class="text-xs text-gray-400">(대표 상담전화 연결)</span></span>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">이메일</span>
                                    <span>3dcookiehd@naver.com <span class="text-xs text-gray-400">(보조: wow3d16@naver.com)</span></span>
                                </li>
                                <li class="flex items-start">
                                    <span class="font-bold w-20 flex-shrink-0">상담시간</span>
                                    <span>평일 10:00~19:00 (주말·공휴일 사전 예약)</span>
                                </li>
                            </ul>
                        </div>
                        <div>
                            <h3 class="text-xl font-bold text-gray-800 mb-4 flex items-center">
                                <i class="fas fa-info-circle text-orange-600 mr-2"></i> 센터 소개
                            </h3>
                            <p class="text-gray-600 leading-relaxed">
                                전북특별자치도 지역의 3D 프린팅 교육 거점, 전주센터입니다.
                                지역 산업과 연계한 맞춤형 교육 프로그램을 운영하고 있습니다.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
            ${!isHub ? renderCampusSessionsBox('전주센터', campusSessions) : ''}
        </div>` : ''}

    </div>

    <!-- 푸터 -->
    <!-- 푸터 -->
    ${footerHtml()}

    <script>
        var locationMaps = {}; // centerId -> { map, marker }
        var CENTERS = {
            hongdae: { lat: 37.5475, lng: 126.9240, name: '와우쓰리디홍대센터', address: '서울특별시 마포구 독막로 93 4층 (상수동, 상수빌딩)' },
            gumi:     { lat: 36.1194, lng: 128.3442, name: '와우쓰리디구미센터', address: '경상북도 구미시 산호대로 253 606호 (공단동, 구미첨단의료기술타워)' },
            jeonju:   { lat: 35.8242, lng: 127.1480, name: '와우쓰리디전주센터', address: '전북 전주시 덕진구 반룡로 109 207호 (팔복동, 테크노빌 A동)' }
        };

        function kakaoDirectionsUrl(name, lat, lng) {
            return 'https://map.kakao.com/link/to/' + encodeURIComponent(name) + ',' + lat + ',' + lng;
        }
        function kakaoMapUrl(name, lat, lng) {
            return 'https://map.kakao.com/link/map/' + encodeURIComponent(name) + ',' + lat + ',' + lng;
        }
        function bindDirectionLinks(centerId, lat, lng) {
            var c = CENTERS[centerId];
            if (!c) return;
            var dir = document.getElementById('dir-' + centerId);
            var maplink = document.getElementById('maplink-' + centerId);
            if (dir) dir.href = kakaoDirectionsUrl(c.name, lat, lng);
            if (maplink) maplink.href = kakaoMapUrl(c.name, lat, lng);
        }
        function infoWindowHtml(centerId, lat, lng) {
            var c = CENTERS[centerId];
            var dirUrl = kakaoDirectionsUrl(c.name, lat, lng);
            return '<div style="padding:10px 12px;min-width:180px;line-height:1.4;">' +
                '<div style="font-size:13px;font-weight:800;color:#111;margin-bottom:8px;">' + c.name + '</div>' +
                '<a href="' + dirUrl + '" target="_blank" rel="noopener noreferrer" ' +
                'style="display:inline-flex;align-items:center;gap:6px;padding:8px 12px;border-radius:10px;background:#FEE500;color:#111;font-size:12px;font-weight:800;text-decoration:none;">' +
                '카카오맵 길찾기</a></div>';
        }

        // 지도 로드 전에도 버튼이 동작하도록 기본 좌표로 연결
        Object.keys(CENTERS).forEach(function(id) {
            bindDirectionLinks(id, CENTERS[id].lat, CENTERS[id].lng);
        });

        function switchTab(center) {
            const targetContent = document.getElementById('content-' + center);
            if (!targetContent) return;
            document.querySelectorAll('.tab-btn').forEach(btn => {
                btn.classList.remove('active');
                btn.classList.remove('bg-primary-600', 'text-white');
                btn.classList.add('bg-white', 'text-gray-900');
            });
            const activeBtn = document.getElementById('tab-' + center);
            if (activeBtn) activeBtn.classList.add('active');
            document.querySelectorAll('.center-content').forEach(content => content.classList.add('hidden'));
            targetContent.classList.remove('hidden');
            if (window.kakao && window.kakao.maps && !locationMaps[center]) initMap(center);
            if (locationMaps[center] && locationMaps[center].map) locationMaps[center].map.relayout();
        }

        function renderMap(centerId, coords) {
            var el = document.getElementById('map-' + centerId);
            var ph = document.getElementById('map-' + centerId + '-placeholder');
            var kakao = window.kakao;
            var lat = coords.getLat();
            var lng = coords.getLng();
            bindDirectionLinks(centerId, lat, lng);
            var map = new kakao.maps.Map(el, { center: coords, level: 3 });
            var marker = new kakao.maps.Marker({ position: coords });
            marker.setMap(map);
            var iw = new kakao.maps.InfoWindow({ content: infoWindowHtml(centerId, lat, lng) });
            iw.open(map, marker);
            kakao.maps.event.addListener(marker, 'click', function() {
                iw.open(map, marker);
            });
            locationMaps[centerId] = { map: map, marker: marker, lat: lat, lng: lng };
            if (ph) ph.style.display = 'none';
        }

        function initMap(centerId) {
            if (locationMaps[centerId]) return;
            var el = document.getElementById('map-' + centerId);
            if (!el) return;
            var c = CENTERS[centerId];
            if (!c) return;
            var kakao = window.kakao;
            if (!kakao || !kakao.maps) return;
            var geocoder = kakao.maps.services && new kakao.maps.services.Geocoder();
            if (geocoder) {
                geocoder.addressSearch(c.address, function(result, status) {
                    var coords = (status === kakao.maps.services.Status.OK && result && result[0])
                        ? new kakao.maps.LatLng(result[0].y, result[0].x)
                        : new kakao.maps.LatLng(c.lat, c.lng);
                    renderMap(centerId, coords);
                });
            } else {
                renderMap(centerId, new kakao.maps.LatLng(c.lat, c.lng));
            }
        }

        function loadKakaoMapIfConfigured() {
            var meta = document.querySelector('meta[name="kakao-map-appkey"]');
            var appkey = (meta && meta.getAttribute('content')) ? meta.getAttribute('content').trim() : '';
            if (!appkey) return;
            var s = document.createElement('script');
            s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?appkey=' + encodeURIComponent(appkey) + '&autoload=false&libraries=services';
            s.async = true;
            s.onload = function() {
                if (typeof window.kakao === 'undefined' || !window.kakao.maps) return;
                window.kakao.maps.load(function() {
                    initMap(${JSON.stringify(initialTab)});
                });
            };
            document.head.appendChild(s);
        }
        loadKakaoMapIfConfigured();
        switchTab(${JSON.stringify(initialTab)});
    </script>
</body>
</html>
`;
}

