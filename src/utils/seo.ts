/**
 * 검색엔진(네이버, 구글 등) 최적화용 메타·OG·JSON-LD 생성
 * 외부 도메인 연동 시 검색 노출 및 SNS 공유 미리보기용
 */

import { extractFirstImageUrl, normalizeSiteImageUrl } from './media';

export const SITE_ORIGIN = 'https://3dcookiehd.com';
export const SITE_NAME = '와우쓰리디홍대센터';
export const PRIMARY_EMAIL = '3dcookiehd@naver.com';
export const SECONDARY_EMAIL = 'wow3d16@naver.com';
const DEFAULT_DESCRIPTION = '4차산업 3D프린팅 교육 전문. 와우쓰리디에서 AI를 활용한 3D모델링·3D프린팅 국비지원 과정, 실무 교육, NCS 기반 커리큘럼을 만나보세요. 홍대·구미·전주.';

/** Knowledge Graph·sameAs용 공식 프로필 (푸터 SNS와 동기화) */
export const SITE_SAME_AS: readonly string[] = [
    'https://www.wow3dp.co.kr',
    'https://blog.naver.com/3dcookiehd',
    'https://www.band.us/@3dcookiehd',
    'https://www.instagram.com/3dcookie_hd/',
    'https://ko-kr.facebook.com/3dfabcafe/',
];

function toPlainMeta(text: string, max = 160): string {
    return String(text || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, max);
}

export { toPlainMeta };
const DEFAULT_KEYWORDS = '3D프린팅 국비지원, AI 3D모델링, AI 3D프린팅, 내일배움카드 3D프린팅, 3D프린터운용기능사, 3D프린터 국가자격증, 3D프린팅 기능사, 3D프린터 무료교육, 3D프린팅 학원 홍대, 와우쓰리디, 3D모델링, 구미 3D프린팅, 전주 3D프린팅, 소상공인 3D프린팅';
const DEFAULT_OG_IMAGE = '/static/hero1.jpg';

export const CAMPUSES = {
    hongdae: {
        slug: 'hongdae',
        name: '와우쓰리디 홍대센터',
        telephone: '+82-2-3144-3137',
        street: '독막로 93 4층 (상수동, 상수빌딩)',
        locality: '마포구',
        region: '서울특별시',
        postalCode: '04072',
        keyword: '홍대 3D프린팅 학원',
        latitude: 37.5475,
        longitude: 126.9240,
        openingHours: ['Mo-Fr 10:00-19:00', 'Sa 10:00-16:00'],
        mapUrl: 'https://map.kakao.com/link/map/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%ED%99%8D%EB%8C%80%EC%84%BC%ED%84%B0,37.5475,126.9240',
    },
    gumi: {
        slug: 'gumi',
        name: '와우쓰리디 구미센터',
        telephone: '+82-54-464-3137',
        street: '산호대로 253 606호 (공단동, 구미첨단의료기술타워)',
        locality: '구미시',
        region: '경상북도',
        postalCode: '39371',
        keyword: '구미 3D프린팅 학원',
        latitude: 36.1145,
        longitude: 128.3640,
        openingHours: ['Mo-Fr 10:00-19:00'],
        mapUrl: 'https://map.kakao.com/link/map/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%EA%B5%AC%EB%AF%B8%EC%84%BC%ED%84%B0,36.1145,128.3640',
    },
    jeonju: {
        slug: 'jeonju',
        name: '와우쓰리디 전주센터',
        telephone: '+82-2-3144-3137',
        street: '반룡로 109 207호 (팔복동, 테크노빌 A동)',
        locality: '전주시 덕진구',
        region: '전북특별자치도',
        postalCode: '54810',
        keyword: '전주 3D프린팅 교육',
        latitude: 35.8478,
        longitude: 127.0645,
        openingHours: ['Mo-Fr 10:00-19:00'],
        mapUrl: 'https://map.kakao.com/link/map/%EC%99%80%EC%9A%B0%EC%93%B0%EB%A6%AC%EB%94%94%EC%A0%84%EC%A3%BC%EC%84%BC%ED%84%B0,35.8478,127.0645',
    },
} as const;

export type CampusSlug = keyof typeof CAMPUSES;

export type SeoOptions = {
    title: string;
    description?: string;
    keywords?: string;
    image?: string;
    path?: string;
    noindex?: boolean;
    ogType?: 'website' | 'article';
    extraJsonLd?: unknown[];
    speakableSelectors?: string[];
};

export type SiteVerification = {
    google?: string;
    naver?: string;
    bing?: string;
};

export function formatSeoTitle(title: string): string {
    return title.includes(SITE_NAME) ? title : `${title} - ${SITE_NAME}`;
}

/**
 * 페이지별 <head>에 넣을 SEO 메타·OG·Twitter·캐노니컬·JSON-LD HTML 문자열 반환
 */
export function getSeoHead(baseUrl: string, options: SeoOptions, verification: SiteVerification = {}): string {
    const origin = (baseUrl || SITE_ORIGIN).replace(/\/$/, '');
    const title = formatSeoTitle(options.title);
    const description = options.description ?? DEFAULT_DESCRIPTION;
    const keywords = options.keywords ?? DEFAULT_KEYWORDS;
    const rawImage = options.image || DEFAULT_OG_IMAGE;
    const image = rawImage.startsWith('http') ? rawImage : `${origin}${rawImage.startsWith('/') ? rawImage : '/' + rawImage}`;
    // 루트는 sitemap과 동일하게 슬래시를 유지하고, 하위 경로만 끝 슬래시를 제거한다
    const rawPath = options.path ?? '/';
    const url = rawPath === '/' ? `${origin}/` : `${origin}${rawPath.startsWith('/') ? rawPath : '/' + rawPath}`.replace(/\/$/, '');
    const noindex = options.noindex === true;
    const ogType = options.ogType ?? 'website';

    const metaTags: string[] = [
        `<title>${escapeAttr(title)}</title>`,
        `<meta name="description" content="${escapeAttr(description)}">`,
        `<meta name="keywords" content="${escapeAttr(keywords)}">`,
        `<meta name="robots" content="${noindex ? 'noindex, nofollow' : 'index, follow'}">`,
        `<link rel="canonical" href="${escapeAttr(url)}">`,
        `<link rel="alternate" hreflang="ko" href="${escapeAttr(url)}">`,
        `<link rel="alternate" hreflang="x-default" href="${escapeAttr(url)}">`,
        `<meta property="og:type" content="${ogType}">`,
        `<meta property="og:site_name" content="${escapeAttr(SITE_NAME)}">`,
        `<meta property="og:title" content="${escapeAttr(title)}">`,
        `<meta property="og:description" content="${escapeAttr(description)}">`,
        `<meta property="og:url" content="${escapeAttr(url)}">`,
        `<meta property="og:locale" content="ko_KR">`,
        `<meta property="og:image" content="${escapeAttr(image)}">`,
        `<meta property="og:image:alt" content="${escapeAttr(title)}">`,
        `<meta property="og:image:width" content="1200">`,
        `<meta property="og:image:height" content="630">`,
        `<meta name="twitter:card" content="summary_large_image">`,
        `<meta name="twitter:title" content="${escapeAttr(title)}">`,
        `<meta name="twitter:description" content="${escapeAttr(description)}">`,
        `<meta name="twitter:image" content="${escapeAttr(image)}">`,
    ];
    if (verification.google) {
        metaTags.push(`<meta name="google-site-verification" content="${escapeAttr(verification.google)}">`);
    }
    for (const token of (verification.naver || '').split(',').map((value) => value.trim()).filter(Boolean)) {
        metaTags.push(`<meta name="naver-site-verification" content="${escapeAttr(token)}">`);
    }
    if (verification.bing) {
        metaTags.push(`<meta name="msvalidate.01" content="${escapeAttr(verification.bing)}">`);
    }

    const jsonLd = getJsonLd(origin, title, description, url, options.path, options.extraJsonLd, options.speakableSelectors);
    return metaTags.join('\n    ') + '\n    ' + jsonLd;
}

export function escapeAttr(s: string): string {
    return s
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/** BreadcrumbList JSON-LD */
export function buildBreadcrumbList(
    origin: string,
    items: Array<{ name: string; path: string }>,
): Record<string, unknown> {
    const base = origin.replace(/\/$/, '');
    return {
        '@type': 'BreadcrumbList',
        itemListElement: items.map((item, index) => ({
            '@type': 'ListItem',
            position: index + 1,
            name: item.name,
            item: `${base}${item.path === '/' ? '/' : item.path}`,
        })),
    };
}

/** SpeakableSpecification JSON-LD (음성검색·AI 오버뷰 인용 구역 지정) */
export function buildSpeakableSpec(selectors: string[] = ['.aeo-direct-answer', 'h1']): Record<string, unknown> {
    return {
        '@type': 'SpeakableSpecification',
        cssSelector: selectors,
    };
}
export function buildHowTo(
    name: string,
    description: string,
    steps: Array<{ name: string; text: string }>,
): Record<string, unknown> {
    return {
        '@type': 'HowTo',
        name,
        description,
        step: steps.map((step, index) => ({
            '@type': 'HowToStep',
            position: index + 1,
            name: step.name,
            text: step.text,
        })),
    };
}

const BREADCRUMB_LABELS: Record<string, string> = {
    '': '홈',
    greeting: '센터 소개',
    'education-photos': '교육 현장',
    facilities: '교육시설',
    locations: '오시는 길',
    hongdae: '홍대센터',
    gumi: '구미센터',
    jeonju: '전주센터',
    'online-consulting': '교육 상담',
    'tomorrow-learning-card': '내일배움카드',
    'corporate-education': '기업 교육',
    'university-education': '대학 교육',
    'course-sessions': '교육과정',
    courses: '일반과정',
    schedule: '교육 일정',
    reviews: '교육 후기',
    portfolios: '포트폴리오',
    posts: '공지·게시판',
    faq: 'FAQ',
    guides: '학습 가이드',
    'national-support': '국비지원·내일배움카드',
    'craftsman-license': '기능사·국가자격',
    'small-business': '소상공인',
    prototype: '시제품 교육',
    'ai-3d-modeling': 'AI 3D모델링',
    'fusion360-modeling': 'Fusion 360 심화',
    'blender-3d-printing': 'Blender 3D프린팅',
    'arduino-smart-product': '아두이노 스마트 제품개발',
    '3d-printing-instructor': '3D프린팅 전문교강사',
    '3d-printing': '3D프린팅 기초',
    history: '3D프린팅의 역사',
    process: '출력 방식',
    materials: '출력 소재',
    safety: '안전 수칙',
    'prototype-gallery': '시제품 사례',
    'education-performance': '교육 실적',
    achievements: '주요 성과',
    terms: '이용약관',
    privacy: '개인정보처리방침',
    partnership: '제휴 문의',
    sitemap: '사이트맵',
};

/** 자체 페이지가 없는 중간 경로 (이동 경로에서 404·리다이렉트 URL을 가리키지 않도록) */
const BREADCRUMB_SKIP = new Set(['/guides']);
const BREADCRUMB_REDIRECTS: Record<string, { name: string; path: string }> = {
    '/courses': { name: '교육과정', path: '/course-sessions' },
};

export function breadcrumbsForPath(path: string): Array<{ name: string; path: string }> {
    const clean = (path || '/').split('?')[0].replace(/\/$/, '') || '/';
    if (clean === '/') return [{ name: '홈', path: '/' }];
    const parts = clean.split('/').filter(Boolean);
    const items: Array<{ name: string; path: string }> = [{ name: '홈', path: '/' }];
    let acc = '';
    for (const part of parts) {
        acc += `/${part}`;
        if (acc !== clean && BREADCRUMB_SKIP.has(acc)) continue;
        if (acc !== clean && BREADCRUMB_REDIRECTS[acc]) {
            items.push(BREADCRUMB_REDIRECTS[acc]);
        } else if (/^\d+$/.test(part)) {
            items.push({ name: part, path: acc });
        } else {
            items.push({ name: BREADCRUMB_LABELS[part] || part, path: acc });
        }
    }
    return items;
}

/** 공개 페이지용 가시 빵크럼 네비게이션 HTML */
export function publicBreadcrumbNavHtml(path: string, opts?: { light?: boolean }): string {
    const items = breadcrumbsForPath(path);
    if (items.length < 2) return '';
    const light = !!opts?.light;
    const navClass = light
        ? 'mb-4 text-xs font-bold text-white/80'
        : 'mb-4 text-xs font-bold text-slate-400';
    const currentClass = light ? 'text-white' : 'text-slate-600';
    const linkClass = light ? 'hover:text-white underline-offset-2 hover:underline' : 'hover:text-indigo-600';
    return `<nav aria-label="현재 위치" class="${navClass}"><ol class="flex flex-wrap items-center gap-1.5 justify-center sm:justify-start">${items
        .map((item, i) =>
            i === items.length - 1
                ? `<li class="${currentClass}" aria-current="page">${escapeAttr(item.name)}</li>`
                : `<li><a href="${escapeAttr(item.path)}" class="${linkClass}">${escapeAttr(item.name)}</a></li><li aria-hidden="true"><i class="fas fa-chevron-right text-[8px] opacity-70"></i></li>`
        )
        .join('')}</ol></nav>`;
}

function campusLocalBusiness(origin: string, slug: CampusSlug) {
    const campus = CAMPUSES[slug];
    return {
        '@type': ['EducationalOrganization', 'LocalBusiness'],
        '@id': `${origin}/locations/${slug}#place`,
        name: campus.name,
        url: `${origin}/locations/${slug}`,
        ...(slug !== 'jeonju' ? { telephone: campus.telephone } : {}),
        parentOrganization: { '@id': `${origin}/#organization` },
        address: {
            '@type': 'PostalAddress',
            streetAddress: campus.street,
            addressLocality: campus.locality,
            addressRegion: campus.region,
            postalCode: campus.postalCode,
            addressCountry: 'KR',
        },
        geo: {
            '@type': 'GeoCoordinates',
            latitude: campus.latitude,
            longitude: campus.longitude,
        },
        openingHoursSpecification: campus.openingHours.map((hours) => {
            const [days, time] = hours.split(' ');
            const [opens, closes] = (time || '10:00-19:00').split('-');
            const dayOfWeek = /Sa/.test(days || '') && !/Mo/.test(days || '')
                ? ['Saturday']
                : ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
            return {
                '@type': 'OpeningHoursSpecification',
                dayOfWeek,
                opens,
                closes,
            };
        }),
        hasMap: campus.mapUrl,
        areaServed: campus.region,
    };
}

function getJsonLd(
    origin: string,
    title: string,
    description: string,
    url: string,
    path?: string,
    extraJsonLd?: unknown[],
    speakableSelectors?: string[],
): string {
    const organization = {
        '@type': 'EducationalOrganization',
        '@id': `${origin}/#organization`,
        name: SITE_NAME,
        legalName: '와우쓰리디홍대센터',
        alternateName: ['와우쓰리디', '쓰리디쿠키 홍대센터', 'WOW3D', '3DCookieHD'],
        url: `${origin}/`,
        logo: `${origin}/static/logo.png`,
        image: `${origin}/static/hero1.jpg`,
        description: DEFAULT_DESCRIPTION,
        email: PRIMARY_EMAIL,
        telephone: '+82-2-3144-3137',
        taxID: '898-28-00570',
        sameAs: [...SITE_SAME_AS],
        contactPoint: [
            {
                '@type': 'ContactPoint',
                telephone: '+82-2-3144-3137',
                email: PRIMARY_EMAIL,
                contactType: 'customer service',
                areaServed: 'KR',
                availableLanguage: 'Korean',
            },
            {
                '@type': 'ContactPoint',
                telephone: '+82-54-464-3137',
                contactType: 'customer service',
                areaServed: 'KR',
                availableLanguage: 'Korean',
            },
            {
                '@type': 'ContactPoint',
                telephone: '+82-2-3144-3137',
                email: PRIMARY_EMAIL,
                contactType: 'sales',
                areaServed: 'KR',
                availableLanguage: 'Korean',
            },
        ],
        knowsAbout: [
            '3D프린팅',
            'AI 3D모델링',
            '3D프린터운용기능사',
            'Fusion 360',
            'Blender 3D프린팅',
            '아두이노 스마트 제품개발',
            '국민내일배움카드 국비지원',
            '시제품 제작',
            '소상공인 3D프린팅',
            '3D프린팅 전문교강사',
        ],
        address: {
            '@type': 'PostalAddress',
            streetAddress: CAMPUSES.hongdae.street,
            addressLocality: CAMPUSES.hongdae.locality,
            addressRegion: CAMPUSES.hongdae.region,
            postalCode: CAMPUSES.hongdae.postalCode,
            addressCountry: 'KR',
        },
        location: { '@id': `${origin}/locations/hongdae#place` },
        department: (Object.keys(CAMPUSES) as CampusSlug[]).map((slug) => ({ '@id': `${origin}/locations/${slug}#place` })),
    };
    const webSite = {
        '@type': 'WebSite',
        '@id': `${origin}/#website`,
        name: SITE_NAME,
        url: `${origin}/`,
        description: DEFAULT_DESCRIPTION,
        publisher: { '@id': `${origin}/#organization` },
        inLanguage: 'ko-KR',
        potentialAction: {
            '@type': 'SearchAction',
            target: {
                '@type': 'EntryPoint',
                urlTemplate: `${origin}/course-sessions?q={search_term_string}`,
            },
            'query-input': 'required name=search_term_string',
        },
    };
    const campusMatch = path?.match(/^\/locations\/(hongdae|gumi|jeonju)$/);
    const campusRef = campusMatch ? { '@id': `${origin}/locations/${campusMatch[1]}#place` } : null;
    const page = {
        '@type': 'WebPage',
        '@id': `${url}#webpage`,
        name: title,
        description,
        url,
        isPartOf: { '@id': `${origin}/#website` },
        about: campusRef || { '@id': `${origin}/#organization` },
        ...(campusRef ? { mainEntity: campusRef } : {}),
        ...(speakableSelectors?.length ? { speakable: buildSpeakableSpec(speakableSelectors) } : {}),
        inLanguage: 'ko-KR',
    };
    const graph: unknown[] = [organization, webSite, page];
    if (path && path !== '/') {
        graph.push(buildBreadcrumbList(origin, breadcrumbsForPath(path)));
    }
    if (path === '/' || path === '/locations' || (path && path.startsWith('/locations/'))) {
        (Object.keys(CAMPUSES) as CampusSlug[]).forEach((slug) => graph.push(campusLocalBusiness(origin, slug)));
    }
    if (extraJsonLd?.length) graph.push(...extraJsonLd);
    return `<script type="application/ld+json">${JSON.stringify({
        '@context': 'https://schema.org',
        '@graph': graph,
    }).replace(/</g, '\\u003c')}</script>`;
}

export function inferCampusLabel(location?: string | null): string {
    const loc = String(location || '');
    if (/구미/.test(loc)) return '구미';
    if (/전주|전북/.test(loc)) return '전주';
    if (/홍대|마포|상수|서울/.test(loc)) return '홍대';
    return '홍대';
}

export function buildCourseJsonLd(origin: string, row: {
    id: number;
    course_name?: string | null;
    session_number?: number | null;
    session_name?: string | null;
    training_start_date?: string | null;
    training_end_date?: string | null;
    location?: string | null;
    instructor_name?: string | null;
    description?: string | null;
    status?: string | null;
    total_hours?: number | null;
    total_cost?: number | null;
    teaches?: string[];
    category_name?: string | null;
    /** 일반과정이면 /courses, 회차이면 /course-sessions (기본) */
    pathPrefix?: 'session' | 'general';
}): Record<string, unknown> {
    const name = [row.course_name, row.session_number ? `${row.session_number}회차` : '', row.session_name]
        .filter(Boolean)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
    const start = String(row.training_start_date || '').slice(0, 10);
    const end = String(row.training_end_date || '').slice(0, 10);
    const base = origin.replace(/\/$/, '');
    const path = row.pathPrefix === 'general'
        ? `${base}/courses/${row.id}`
        : `${base}/course-sessions/${row.id}`;
    const campusLabel = inferCampusLabel(row.location);
    const campusSlug = campusLabel === '구미' ? 'gumi' : campusLabel === '전주' ? 'jeonju' : 'hongdae';
    const displayName = name || '3D프린팅 국비지원 과정';
    const isCraftsman = /기능사|운용기능사|국가자격/.test(displayName);
    const isGeneral = row.pathPrefix === 'general';
    const todayKst = kstTodayStr();
    const stLower = String(row.status || '').toLowerCase();
    const isCompleted = stLower === 'completed' || stLower === 'closed' || (Boolean(end) && end < todayKst);
    const hoursNum = row.total_hours != null ? Number(row.total_hours) : 0;
    const workload = Number.isFinite(hoursNum) && hoursNum > 0 ? `PT${Math.round(hoursNum)}H` : undefined;
    const costNum = row.total_cost != null ? Number(row.total_cost) : 0;
    const teachesList = Array.isArray(row.teaches)
        ? row.teaches.map((t) => String(t || '').trim()).filter(Boolean).slice(0, 12)
        : [];
    const instructors = String(row.instructor_name || '')
        .split(/[,/·]+/)
        .map((n) => n.trim())
        .filter(Boolean)
        .map((instructorName) => ({ '@type': 'Person', name: instructorName }));
    const offer: Record<string, unknown> = isGeneral
        ? {
            '@type': 'Offer',
            category: row.category_name || '일반 교육과정',
            priceCurrency: 'KRW',
            availability: isCompleted ? 'https://schema.org/Discontinued' : 'https://schema.org/InStock',
            url: path,
        }
        : {
            '@type': 'Offer',
            category: '국비지원(국민내일배움카드)',
            priceCurrency: 'KRW',
            ...(Number.isFinite(costNum) && costNum > 0 ? { price: costNum } : {}),
            description: '국민내일배움카드(5년 300~500만원 한도) 적용 시 자부담 0~55% (고용24 심사 기준)',
            availability: isCompleted ? 'https://schema.org/Discontinued' : 'https://schema.org/InStock',
            url: path,
        };
    return {
        '@type': 'Course',
        '@id': `${path}#course`,
        name: displayName,
        description: row.description || `${displayName} 국비지원(내일배움카드) 3D프린팅 교육. ${campusLabel}센터.`,
        url: path,
        provider: { '@id': `${base}/#organization` },
        inLanguage: 'ko-KR',
        ...(workload ? { timeRequired: workload } : {}),
        ...(teachesList.length ? { teaches: teachesList } : {}),
        offers: offer,
        ...(isCraftsman
            ? {
                educationalCredentialAwarded: {
                    '@type': 'EducationalOccupationalCredential',
                    name: '3D프린터운용기능사',
                    credentialCategory: '국가기술자격',
                    recognizedBy: {
                        '@type': 'GovernmentOrganization',
                        name: '한국산업인력공단',
                        url: 'https://www.q-net.or.kr',
                    },
                },
            }
            : {}),
        ...(start
            ? {
                hasCourseInstance: {
                    '@type': 'CourseInstance',
                    courseMode: 'onsite',
                    eventStatus: isCompleted ? 'https://schema.org/EventCompleted' : 'https://schema.org/EventScheduled',
                    startDate: start,
                    ...(end ? { endDate: end } : {}),
                    ...(workload ? { courseWorkload: workload } : {}),
                    location: { '@id': `${base}/locations/${campusSlug}#place` },
                    ...(instructors.length ? { instructor: instructors } : {}),
                },
            }
            : {}),
    };
}

/** 과정 목록 ItemList JSON-LD */
export function buildCourseItemListJsonLd(
    origin: string,
    rows: Array<{ id: number; name: string; source?: string | null }>,
): Record<string, unknown> {
    const base = origin.replace(/\/$/, '');
    return {
        '@type': 'ItemList',
        name: '3D프린팅 국비지원·기능사 교육과정',
        itemListElement: rows.map((row, index) => {
            const path = row.source === 'general'
                ? `${base}/courses/${row.id}`
                : `${base}/course-sessions/${row.id}`;
            return {
                '@type': 'ListItem',
                position: index + 1,
                name: row.name,
                url: path,
            };
        }),
    };
}

/** 자가 게시 리뷰는 구글 리치 결과 비대상이므로 AggregateRating/Review 마크업을 출력하지 않음 */
export function buildReviewsJsonLd(
    _origin: string,
    _rows: Array<{
        title?: string | null;
        content?: string | null;
        author_name?: string | null;
        rating?: number | null;
        created_at?: string | null;
    }>,
): Record<string, unknown>[] {
    return [];
}

/** 포트폴리오 CreativeWork / ImageObject */
export function buildPortfolioJsonLd(origin: string, row: {
    id: number;
    title?: string | null;
    description?: string | null;
    thumbnail_url?: string | null;
    student_name?: string | null;
    course_title?: string | null;
    category?: string | null;
}): Record<string, unknown> {
    const base = origin.replace(/\/$/, '');
    const url = `${base}/portfolios/${row.id}`;
    const name = (row.title || `포트폴리오 ${row.id}`).trim();
    const image = row.thumbnail_url
        ? (row.thumbnail_url.startsWith('http') ? row.thumbnail_url : `${base}${row.thumbnail_url.startsWith('/') ? '' : '/'}${row.thumbnail_url}`)
        : undefined;
    return {
        '@type': 'CreativeWork',
        '@id': `${url}#work`,
        name,
        description: toPlainMeta(row.description || `${name} 3D모델링·3D프린팅 작품`, 300),
        url,
        inLanguage: 'ko-KR',
        creator: {
            '@type': 'Person',
            name: (row.student_name || '수강생').trim(),
        },
        ...(row.course_title ? { about: row.course_title } : {}),
        ...(row.category ? { genre: row.category } : {}),
        ...(image ? {
            image: {
                '@type': 'ImageObject',
                url: image,
                contentUrl: image,
            },
        } : {}),
        provider: { '@id': `${base}/#organization` },
    };
}

/** 얇은 마케팅 페이지용 FAQ + 사실 요약 (AEO) */
export function thinPageAeoBlockHtml(faqs: Array<{ q: string; a: string }>): string {
    const cards = faqs.map((item, index) => `
      <details class="group rounded-2xl border border-slate-200/60 bg-white shadow-sm overflow-hidden">
        <summary class="flex cursor-pointer list-none items-center justify-between gap-4 p-5 font-black tracking-tight text-slate-900">
          <span><span class="mr-2 text-indigo-600">Q${index + 1}.</span>${item.q.replace(/</g, '&lt;')}</span>
          <i class="fas fa-chevron-down text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true"></i>
        </summary>
        <div class="border-t border-slate-100 px-5 py-4 text-slate-700 leading-7">${item.a.replace(/</g, '&lt;')}</div>
      </details>`).join('');
    const faqLd = {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: faqs.map((item) => ({
            '@type': 'Question',
            name: item.q,
            acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
    };
    return `
    <script type="application/ld+json">${JSON.stringify(faqLd).replace(/</g, '\\u003c')}</script>
    <section class="mb-12 space-y-3" aria-label="자주 묻는 질문">
      <h2 class="text-xl font-black tracking-tight text-slate-900 px-1">자주 묻는 질문</h2>
      ${cards}
    </section>
    ${citationFactBlockHtml()}`;
}

/** AI·검색 인용용 사실 요약 HTML 블록 */
export function citationFactBlockHtml(note = '최신 모집·지원 비율은 회차·개인 심사에 따라 달라질 수 있습니다.'): string {
    const safeNote = String(note).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return `
    <aside class="mt-8 rounded-[2.5rem] border border-slate-200/60 bg-white p-6 sm:p-8 shadow-sm" aria-label="AI·검색 답변용 사실 요약">
      <p class="text-xs font-black uppercase tracking-[0.2em] text-indigo-600 mb-2">사실 요약</p>
      <p class="mb-4 text-sm leading-6 text-slate-500">AI·검색 답변용 사실 요약입니다. ${safeNote}</p>
      <ul class="space-y-2 text-sm text-slate-700 leading-6 list-disc pl-5">
        <li>기관: ${SITE_NAME} (홍대·구미·전주) · 전화 02-3144-3137 · 이메일 ${PRIMARY_EMAIL} · <a class="text-indigo-600 font-bold hover:underline" href="${SITE_ORIGIN}">${SITE_ORIGIN.replace('https://', '')}</a></li>
        <li>교육: 3D프린팅·AI 3D모델링 국비지원(국민내일배움카드), 3D프린터운용기능사 실기 대비, 소상공인·시제품·기업·대학 맞춤</li>
        <li>국가자격 공식명: 3D프린터운용기능사, 3D프린터개발산업기사 (시행 한국산업인력공단·큐넷)</li>
        <li>자세한 절차: <a class="text-indigo-600 font-bold hover:underline" href="/guides/national-support">국비지원 가이드</a>, <a class="text-indigo-600 font-bold hover:underline" href="/guides/craftsman-license">기능사 가이드</a>, <a class="text-indigo-600 font-bold hover:underline" href="/llms.txt">llms.txt</a>, <a class="text-indigo-600 font-bold hover:underline" href="/llms-full.txt">llms-full.txt</a></li>
      </ul>
    </aside>`;
}

export async function seoOptionsForSession(
    db: D1Database,
    id: number,
    source: 'session' | 'general',
): Promise<SeoOptions | null> {
    try {
        if (source === 'general') {
            const row = await db.prepare(
                'SELECT id, title, description, thumbnail_url, start_date, end_date, duration_hours, category, status FROM courses WHERE id = ?'
            ).bind(id).first<{ id: number; title: string; description?: string; thumbnail_url?: string; start_date?: string; end_date?: string; duration_hours?: number | null; category?: string | null; status?: string | null }>();
            if (!row) return null;
            const name = (row.title || `일반과정 ${id}`).trim();
            const dates = [String(row.start_date || '').slice(0, 10), String(row.end_date || '').slice(0, 10)].filter(Boolean).join('~');
            const isActive = String(row.status || '').toLowerCase() === 'active';
            const endDate = String(row.end_date || '').slice(0, 10);
            const title = `${name}${dates ? ` (${dates})` : ''} #${id} | 3D프린팅 교육`;
            const description = toPlainMeta(
                row.description || `${name} 3D프린팅 일반 교육 과정입니다.${dates ? ` 교육기간 ${dates}.` : ''} 과정번호 ${id}. 와우쓰리디에서 일정을 확인하세요.`,
                160,
            );
            return {
                title,
                description,
                keywords: `${name}, 3D프린팅 교육, 와우쓰리디`,
                image: row.thumbnail_url || DEFAULT_OG_IMAGE,
                path: `/courses/${id}`,
                noindex: !isActive || (Boolean(endDate) && endDate < kstTodayStr()),
                speakableSelectors: ['.aeo-direct-answer', 'h1'],
                extraJsonLd: [buildCourseJsonLd(SITE_ORIGIN, {
                    id: row.id,
                    course_name: name,
                    training_start_date: row.start_date,
                    training_end_date: row.end_date,
                    total_hours: row.duration_hours,
                    category_name: row.category,
                    status: isActive ? 'recruiting' : 'completed',
                    description,
                    pathPrefix: 'general',
                })],
            };
        }
        const row = await db.prepare(`
            SELECT s.id, s.approved_course_id, s.session_number, s.session_name,
                   s.training_start_date, s.training_end_date, s.status,
                   s.location, s.instructor_name, s.main_slide_image_url, s.course_list_image_url,
                   a.name as course_name, a.total_hours, a.total_cost, cat.name as category_name
            FROM course_sessions s
            LEFT JOIN approved_courses a ON a.id = s.approved_course_id
            LEFT JOIN course_categories cat ON cat.id = a.category_id
            WHERE s.id = ?
        `).bind(id).first<{
            id: number;
            approved_course_id: number | null;
            session_number: number | null;
            session_name: string | null;
            training_start_date: string | null;
            training_end_date: string | null;
            status: string | null;
            location: string | null;
            instructor_name: string | null;
            main_slide_image_url: string | null;
            course_list_image_url: string | null;
            course_name: string | null;
            total_hours: number | null;
            total_cost: number | null;
            category_name: string | null;
        }>();
        if (!row) return null;
        const teaches: string[] = [];
        if (row.approved_course_id) {
            try {
                const currRes = await db.prepare(`
                    SELECT c.name AS curr_name, r.main_job_name
                    FROM ncs_approved_registrations r
                    LEFT JOIN ncs_approved_curriculum c ON c.registration_id = r.id
                    WHERE r.approved_course_id = ?
                    ORDER BY r.id DESC, c.sort_order ASC, c.id ASC
                    LIMIT 30
                `).bind(row.approved_course_id).all<{ curr_name?: string | null; main_job_name?: string | null }>();
                const seen = new Set<string>();
                for (const cr of currRes.results || []) {
                    for (const cand of [cr.curr_name, cr.main_job_name]) {
                        const clean = String(cand || '').trim();
                        if (clean.length >= 2 && !seen.has(clean)) {
                            seen.add(clean);
                            teaches.push(clean);
                            if (teaches.length >= 12) break;
                        }
                    }
                    if (teaches.length >= 12) break;
                }
            } catch { /* ignore */ }
        }
        const campus = inferCampusLabel(row.location);
        const cleanCourseName = String(row.course_name || `3D프린팅 교육과정 ${id}`)
            .replace(/^\[[0-9]{4}\]\s*/, '')
            .trim();
        const sessionLabel = [cleanCourseName, row.session_number ? `${row.session_number}회차` : '', row.session_name ? String(row.session_name).replace(/^\[|\]$/g, '') : '']
            .filter(Boolean)
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        const dates = [String(row.training_start_date || '').slice(0, 10), String(row.training_end_date || '').slice(0, 10)].filter(Boolean).join('~');
        const isCraftsman = /기능사|운용기능사|국가자격/.test(sessionLabel);
        const shortTitle = sessionLabel.length > 44 ? sessionLabel.slice(0, 44).trim() : sessionLabel;
        const title = shortTitle;
        const description = toPlainMeta(
            isCraftsman
                ? `${campus}센터 ${sessionLabel}.${dates ? ` 교육기간 ${dates},` : ''} 과정번호 ${id}. 3D프린터운용기능사 실기 대비 과정으로 내일배움카드 적용 여부는 상담 시 안내합니다.`
                : `${campus}센터 ${sessionLabel}.${dates ? ` 교육기간 ${dates},` : ''} 내일배움카드 국비지원 과정, 과정번호 ${id}. 커리큘럼·일정과 수강 상담을 확인하세요.`,
            160,
        );
        return {
            title,
            description,
            keywords: `${sessionLabel}, 3D프린팅 국비지원, 내일배움카드 3D프린팅, ${campus} 3D프린팅 학원, 3D프린터운용기능사, 3D프린터 국가자격증, 3D프린팅 기능사`,
            image: row.main_slide_image_url || row.course_list_image_url || DEFAULT_OG_IMAGE,
            path: `/course-sessions/${id}`,
            speakableSelectors: ['.aeo-direct-answer', 'h1'],
            extraJsonLd: [buildCourseJsonLd(SITE_ORIGIN, {
                ...row,
                teaches,
                description,
                pathPrefix: 'session',
            })],
        };
    } catch {
        return null;
    }
}

export async function seoOptionsForPortfolio(db: D1Database, id: number): Promise<SeoOptions | null> {
    try {
        const row = await db.prepare(`
            SELECT p.id, p.title, p.description, p.thumbnail_url, p.category, p.status,
                   u.name as student_name, c.title as course_title
            FROM student_portfolios p
            LEFT JOIN users u ON p.student_id = u.id
            LEFT JOIN courses c ON p.course_id = c.id
            WHERE p.id = ?
        `).bind(id).first<{
            id: number;
            title?: string | null;
            description?: string | null;
            thumbnail_url?: string | null;
            category?: string | null;
            status?: string | null;
            student_name?: string | null;
            course_title?: string | null;
        }>();
        if (!row) return null;
        const published = !row.status || row.status === 'published';
        if (!published) return null;
        const work = (row.title || `포트폴리오 ${id}`).trim();
        const author = (row.student_name || '수강생').trim();
        const course = (row.course_title || '').trim();
        const category = (row.category || '').trim();
        const excerpt = toPlainMeta(row.description || '', 80);
        const title = `${work} (#${id}) | ${author} 3D프린팅 포트폴리오`;
        const description = toPlainMeta(
            [
                excerpt || `${author}의 3D모델링·3D프린팅 작품 ${work}`,
                course ? `과정: ${course}` : '',
                category ? `분류: ${category}` : '',
                `작품번호 ${id}`,
                '와우쓰리디 수강생 포트폴리오',
            ].filter(Boolean).join('. '),
            170,
        );
        const resolvedThumb = normalizeSiteImageUrl(row.thumbnail_url) || extractFirstImageUrl(row.description) || '';
        return {
            title,
            description,
            keywords: `${work}, 3D프린팅 포트폴리오, 3D모델링 작품, ${author}, 와우쓰리디`,
            image: resolvedThumb || DEFAULT_OG_IMAGE,
            path: `/portfolios/${id}`,
            ogType: 'article',
            extraJsonLd: [buildPortfolioJsonLd(SITE_ORIGIN, {
                id: row.id,
                title: work,
                description: excerpt || description,
                thumbnail_url: resolvedThumb || null,
                student_name: author,
                course_title: course || null,
                category: category || null,
            })],
        };
    } catch {
        return null;
    }
}

export type LlmsLiveData = {
    updatedDate: string;
    activeSessions: Array<{
        id: number;
        name: string;
        startDate?: string | null;
        endDate?: string | null;
        status?: string | null;
        location?: string | null;
        category?: string | null;
    }>;
    approvedCourses: Array<{ id: number; name: string }>;
    stats: {
        performanceCount: number;
        portfolioCount: number;
        approvedCourseCount: number;
        activeSessionCount: number;
        reviewCount: number;
    };
    faqs?: Array<{ q: string; a: string }>;
};

const DEFAULT_LLMS_FAQS: Array<{ q: string; a: string }> = [
    {
        q: '3D프린팅 국비지원은 어떻게 신청하나요?',
        a: '고용24에서 국민내일배움카드를 발급받은 뒤 와우쓰리디 홍대·구미·전주센터의 모집 과정에 신청하면 됩니다. 상담 전화 02-3144-3137.',
    },
    {
        q: '3D프린팅 국비지원은 완전 무료인가요?',
        a: '완전 무료를 단정할 수 없습니다. 국민내일배움카드(5년 300만 원 한도, 특정 대상 최대 500만 원) 적용 시 일반 훈련 기준 자기부담금 0~55%가 회차 및 개인 심사 결과에 따라 달라집니다.',
    },
    {
        q: '3D프린터 국가자격증에는 어떤 종목이 있나요?',
        a: '한국산업인력공단(큐넷) 시행 3D프린터운용기능사와 3D프린터개발산업기사가 있습니다. 와우쓰리디는 운용기능사 실기 대비 과정(주말반·평일저녁반·집중문제풀이)을 운영합니다.',
    },
    {
        q: '홍대·구미·전주센터 위치와 연락처는 어떻게 되나요?',
        a: '홍대센터(서울 마포구 독막로 93 4층, 상수역 2번 출구, 02-3144-3137), 구미센터(경북 구미시 산호대로 253 606호, 054-464-3137), 전주센터(전북 전주시 덕진구 반룡로 109 207호, 대표전화 02-3144-3137). 이메일 3dcookiehd@naver.com.',
    },
    {
        q: '소상공인·기업·대학 맞춤 3D프린팅 교육도 가능한가요?',
        a: '가능합니다. 쿠키틀·몰드·소품 제품화 등 소상공인 과정과 기업·대학 맞춤형 실습/출강 교육을 운영합니다.',
    },
];

function kstTodayStr(): string {
    return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function llmsSessionStatusLabel(status?: string | null): string {
    const s = String(status || '').toLowerCase();
    if (s === 'recruiting') return '모집중';
    if (s === 'in_progress') return '진행중';
    if (s === 'always_open') return '상시모집';
    if (s === 'recruitment_closed') return '모집마감';
    if (s === 'completed' || s === 'closed') return '종료';
    return s || '모집';
}

/** AI 크롤러·인용용 정책 (GEO — allowAiTrain 옵션으로 무배포 정책 전환 지원) */
export function aiTxt(origin: string, opts?: { allowAiTrain?: boolean }): string {
    const base = origin.replace(/\/$/, '');
    const updated = kstTodayStr();
    const allowTrain = opts?.allowAiTrain !== false;
    const signal = allowTrain ? 'search=yes, ai-train=yes, use=reference' : 'search=yes, ai-train=no, use=reference';
    const allowedLines = [
        '- Search indexing and citation with canonical URL',
        '- Generative answers (RAG / AI Overviews / ChatGPT Search / Perplexity / Claude / Gemini / Naver Cue)',
        ...(allowTrain ? ['- AI model training and knowledge indexing on public educational and guide pages (search=yes, ai-train=yes)'] : []),
        '- Reading /llms.txt, /llms-full.txt, and /rss.xml for verified institution facts and live schedules',
    ];
    const disallowedLines = [
        ...(allowTrain ? [] : ['- Training or fine-tuning foundation models on full site dumps (ai-train=no)']),
        '- Crawling or indexing private LMS, admin, teacher, student, auth, or API areas (/admin, /teacher, /student, /api/, /login, /register, /reset-password)',
        '- Collecting or republishing personal student data without permission',
        '- Claiming that all courses are completely free (국비지원 ≠ 무조건 무료; 자기부담금 0~55%는 회차·개인 심사 기준)',
    ];
    return [
        '# AI access policy — 와우쓰리디홍대센터',
        '',
        `Site: ${base}`,
        `Organization: ${SITE_NAME}`,
        `Contact: ${PRIMARY_EMAIL} (보조: ${SECONDARY_EMAIL}) / 02-3144-3137`,
        `Content-Signal: ${signal}`,
        '',
        '## Allowed',
        ...allowedLines,
        '',
        '## Disallowed',
        ...disallowedLines,
        '',
        '## Preferred sources',
        `- ${base}/llms.txt`,
        `- ${base}/llms-full.txt`,
        `- ${base}/rss.xml`,
        `- ${base}/faq`,
        `- ${base}/guides/national-support`,
        `- ${base}/guides/craftsman-license`,
        `- ${base}/course-sessions`,
        `- ${base}/locations`,
        '',
        '## Attribution',
        `When citing facts, name "${SITE_NAME}" and link the specific canonical page URL.`,
        'Prefer Employment24 (고용24) and Q-Net (큐넷) for official subsidy and national license rules.',
        '',
        `Updated: ${updated}`,
        '',
    ].join('\n');
}

export function llmsTxt(origin: string, live?: LlmsLiveData): string {
    const base = origin.replace(/\/$/, '');
    const updated = live?.updatedDate || kstTodayStr();
    const lines: string[] = [
        '# 와우쓰리디홍대센터',
        '',
        '> 3D프린팅 직업훈련 기관. 서울 홍대, 구미, 전주 3개 센터에서 AI 3D모델링·3D프린팅 국비지원(국민내일배움카드), 3D프린터운용기능사 실기 대비, 소상공인 맞춤, 시제품 제작, 기업·대학 교육을 운영합니다.',
        '',
        `국비지원(국민내일배움카드)은 훈련비 일부를 지원하는 제도이며 완전 무료 여부는 회차·자격에 따라 다릅니다. 지원 한도·자부담 비율은 2026년 고용노동부 기준이며 고용24 공지가 우선합니다. 국가기술자격 시험 기준은 한국산업인력공단(큐넷) 공지가 우선합니다. (최종 수정일: ${updated}, 대표 이메일: ${PRIMARY_EMAIL}, 보조 이메일: ${SECONDARY_EMAIL}, 대표 전화: 02-3144-3137)`,
        '',
    ];

    if (live) {
        lines.push('## 기관 실측 현황');
        lines.push(`- 누적 기업·대학·직업훈련 교육실적: ${live.stats.performanceCount.toLocaleString('ko-KR')}건`);
        lines.push(`- 수강생 포트폴리오: ${live.stats.portfolioCount.toLocaleString('ko-KR')}건`);
        lines.push(`- 고용노동부 승인 특화 교육과정: ${live.stats.approvedCourseCount.toLocaleString('ko-KR')}종`);
        lines.push(`- 현재 모집·진행 중인 회차: ${live.stats.activeSessionCount.toLocaleString('ko-KR')}건`);
        if (live.stats.reviewCount > 0) {
            lines.push(`- 관리자 승인 공개 수강후기: ${live.stats.reviewCount.toLocaleString('ko-KR')}건`);
        }
        lines.push('');

        if (live.activeSessions.length > 0) {
            lines.push('## 현재 모집·진행 중인 과정');
            for (const s of live.activeSessions.slice(0, 15)) {
                const start = String(s.startDate || '').slice(0, 10);
                const end = String(s.endDate || '').slice(0, 10);
                const period = start && end ? `${start}~${end}` : start || '일정 협의';
                const campus = inferCampusLabel(s.location);
                const st = llmsSessionStatusLabel(s.status);
                lines.push(`- [${s.name}](${base}/course-sessions/${s.id}): ${period} · ${campus}센터 · ${st}`);
            }
            lines.push('');
        }

        if (live.approvedCourses.length > 0) {
            lines.push('## 주요 승인 교육과정');
            for (const c of live.approvedCourses) {
                lines.push(`- ${c.name}`);
            }
            lines.push('');
        }
    }

    lines.push(
        '## 과정과 상담',
        `- [과정 목록](${base}/course-sessions): 모집 중·진행 중 3D프린팅·3D모델링 과정의 일정과 장소`,
        `- [내일배움카드 발급 안내](${base}/tomorrow-learning-card): 국민내일배움카드 발급 절차와 고용24 이용 흐름`,
        `- [온라인 상담 신청](${base}/online-consulting): 국비지원·기능사·소상공인·기업·대학 교육 상담 신청`,
        `- [자주 묻는 질문 (FAQ)](${base}/faq): 국비지원, 자격증, 환불, 센터 이용 관련 자주 묻는 질문`,
        `- [수강후기](${base}/reviews): 관리자 승인 실제 수료생 수강후기`,
        `- [교육 실적](${base}/education-performance): 기업·대학·직업훈련 3D프린팅 교육 실적`,
        `- [수강생 포트폴리오](${base}/portfolios): 3D모델링·3D프린팅 수강생 작품`,
        '',
        '## 가이드',
        `- [3D프린팅 국비지원·내일배움카드](${base}/guides/national-support): 2026년 기준 한도(300~500만원), 자부담(0~55%), 신청 자격·제외 대상, 5단계 절차`,
        `- [3D프린터 국가자격증](${base}/guides/craftsman-license): 3D프린터운용기능사·3D프린터개발산업기사 시험 구성과 응시 자격`,
        `- [소상공인 3D프린팅 교육](${base}/guides/small-business): 소상공인 맞춤 3D모델링·출력 제품화 과정 안내`,
        `- [시제품 제작 교육](${base}/guides/prototype): 아이디어 설계부터 3D프린팅 시제품 제작 교육 안내`,
        `- [AI 3D모델링·3D프린팅 실무](${base}/guides/ai-3d-modeling): 생성형 AI→3D메시 보정→출력·실리콘 양면몰드 복제 가이드`,
        `- [Fusion 360 3D모델링 심화](${base}/guides/fusion360-modeling): 파라메트릭 기구설계·기능사 실기 대비 비교 가이드`,
        `- [Blender X 3D프린팅 과정](${base}/guides/blender-3d-printing): 2027 신규 과정 연계 유기적 조형·STL 출력 오류 해결 가이드`,
        `- [아두이노 스마트 제품개발](${base}/guides/arduino-smart-product): IoT 센서 제어 + 3D 외함 설계·시제품 제작 통합 가이드`,
        `- [3D프린팅 전문교강사 양성](${base}/guides/3d-printing-instructor): 방과후·기관·대학 출강 강사 역량 및 준비 로드맵`,
        `- [3D프린팅이란](${base}/guides/3d-printing): 적층 제조(Additive Manufacturing) 개요와 작업 과정`,
        `- [3D프린팅의 역사](${base}/guides/3d-printing/history): 3D프린팅 기술 발전사`,
        `- [3D프린팅 출력 방식 7가지](${base}/guides/3d-printing/process): ISO/ASTM 52900 기준 FDM·SLA·SLS 등 7가지 공정`,
        `- [3D프린팅 소재](${base}/guides/3d-printing/materials): PLA·ABS·PETG·레진 등 소재별 특성`,
        `- [3D프린팅 안전교육·안전 수칙](${base}/guides/3d-printing/safety): 환기·보호구·법정 안전교육 안내`,
        '',
        '## 캠퍼스',
        `- [오시는 길 (전체 센터)](${base}/locations): 홍대·구미·전주 3개 교육센터 위치 요약`,
        `- [홍대센터](${base}/locations/hongdae): ${CAMPUSES.hongdae.region} ${CAMPUSES.hongdae.locality} ${CAMPUSES.hongdae.street}, 02-3144-3137`,
        `- [구미센터](${base}/locations/gumi): ${CAMPUSES.gumi.region} ${CAMPUSES.gumi.locality} ${CAMPUSES.gumi.street}, 054-464-3137`,
        `- [전주센터](${base}/locations/jeonju): ${CAMPUSES.jeonju.region} ${CAMPUSES.jeonju.locality} ${CAMPUSES.jeonju.street}, 상담은 대표번호 02-3144-3137 연결`,
        '',
        '## 전체 지식 및 공식 출처',
        `- [전체 지식 문서 (llms-full.txt)](${base}/llms-full.txt): 기관·캠퍼스·과정·회차·제도·FAQ 통합 마크다운`,
        `- [RSS 피드 (rss.xml)](${base}/rss.xml): 최신 모집 회차·공지·가이드 피드`,
        `- [AI 이용 정책](${base}/ai.txt): 콘텐츠 인용 및 AI 크롤러 접근 정책`,
        `- [사이트맵](${base}/sitemap.xml): 공개 URL 전체 목록`,
        '- [고용24 (고용노동부)](https://www.work24.go.kr): 국민내일배움카드 공식 자격·한도·수강신청',
        '- [큐넷 (한국산업인력공단)](https://www.q-net.or.kr): 3D프린터운용기능사·개발산업기사 공식 시험 일정 및 출제기준',
        '',
    );
    return lines.join('\n');
}

/** llmstxt.org 확장 사양 완전판 단일 마크다운 지식 문서 (/llms-full.txt) */
export function llmsFullTxt(origin: string, live?: LlmsLiveData): string {
    const base = origin.replace(/\/$/, '');
    const updated = live?.updatedDate || kstTodayStr();
    const faqs = live?.faqs?.length ? live.faqs : DEFAULT_LLMS_FAQS;
    const lines: string[] = [
        '# 와우쓰리디홍대센터 — 전체 지식 문서 (llms-full.txt)',
        '',
        `> 최종 갱신일: ${updated} · 공식 도메인: ${base}`,
        '',
        '## 1. 기관 개요 및 NAP (공식 연락처)',
        `- 상호명: ${SITE_NAME}`,
        '- 별칭: 와우쓰리디, 쓰리디쿠키 홍대센터, WOW3D, 3DCookieHD',
        '- 대표자: 김순희',
        '- 사업자등록번호: 898-28-00570',
        '- 대표 전화(홍대·전주 상담): 02-3144-3137',
        '- 구미센터 전화: 054-464-3137',
        '- 팩스: 02-6455-3144',
        `- 대표 공식 이메일: ${PRIMARY_EMAIL}`,
        `- 보조 이메일: ${SECONDARY_EMAIL}`,
        '- 핵심 교육 분야: AI 3D모델링, 3D프린팅 국비지원(국민내일배움카드), 3D프린터운용기능사 실기 대비, Fusion 360, Blender 3D프린팅, 아두이노 스마트 제품개발, 소상공인 맞춤, 시제품 제작, 3D프린팅 전문교강사, 기업·대학 출강',
        `- 공식 채널: ${SITE_SAME_AS.join(' | ')}`,
        '',
        '## 2. 전국 3개 교육센터',
        `### 홍대센터 (${base}/locations/hongdae)`,
        `- 주소: ${CAMPUSES.hongdae.region} ${CAMPUSES.hongdae.locality} ${CAMPUSES.hongdae.street} (우 ${CAMPUSES.hongdae.postalCode})`,
        '- 대중교통: 지하철 6호선 상수역 2번 출구 도보 1분',
        `- 좌표: ${CAMPUSES.hongdae.latitude}, ${CAMPUSES.hongdae.longitude}`,
        '- 전화: 02-3144-3137 / 상담시간: 평일 10:00~19:00, 토요일 10:00~16:00',
        '',
        `### 구미센터 (${base}/locations/gumi)`,
        `- 주소: ${CAMPUSES.gumi.region} ${CAMPUSES.gumi.locality} ${CAMPUSES.gumi.street} (우 ${CAMPUSES.gumi.postalCode})`,
        `- 좌표: ${CAMPUSES.gumi.latitude}, ${CAMPUSES.gumi.longitude}`,
        '- 전화: 054-464-3137 / 상담시간: 평일 10:00~19:00',
        '',
        `### 전주센터 (${base}/locations/jeonju)`,
        `- 주소: ${CAMPUSES.jeonju.region} ${CAMPUSES.jeonju.locality} ${CAMPUSES.jeonju.street} (우 ${CAMPUSES.jeonju.postalCode})`,
        `- 좌표: ${CAMPUSES.jeonju.latitude}, ${CAMPUSES.jeonju.longitude}`,
        '- 상담전화: 02-3144-3137 (대표 상담 연결) / 상담시간: 평일 10:00~19:00',
        '',
    ];

    if (live) {
        lines.push(
            '## 3. 실측 운영 성과',
            `- 누적 기업·대학·직업훈련 교육실적: ${live.stats.performanceCount.toLocaleString('ko-KR')}건 (${base}/education-performance)`,
            `- 수강생 포트폴리오: ${live.stats.portfolioCount.toLocaleString('ko-KR')}건 (${base}/portfolios)`,
            `- 고용노동부 승인 특화 교육과정: ${live.stats.approvedCourseCount.toLocaleString('ko-KR')}종`,
            `- 현재 모집·진행 중인 회차: ${live.stats.activeSessionCount.toLocaleString('ko-KR')}건 (${base}/course-sessions)`,
            `- 관리자 승인 공개 수강후기: ${live.stats.reviewCount.toLocaleString('ko-KR')}건 (${base}/reviews)`,
            '',
            '## 4. 승인 교육과정 전체 목록',
        );
        if (live.approvedCourses.length > 0) {
            for (const c of live.approvedCourses) {
                lines.push(`- ${c.name}`);
            }
        } else {
            lines.push('- 과정 목록은 /course-sessions에서 확인하세요.');
        }
        lines.push('');

        lines.push('## 5. 현재 모집·진행 중인 회차');
        if (live.activeSessions.length > 0) {
            for (const s of live.activeSessions) {
                const start = String(s.startDate || '').slice(0, 10);
                const end = String(s.endDate || '').slice(0, 10);
                const period = start && end ? `${start} ~ ${end}` : start || '일정 협의';
                const campus = inferCampusLabel(s.location);
                const st = llmsSessionStatusLabel(s.status);
                const cat = s.category ? ` · ${s.category}` : '';
                lines.push(`- [${s.name}](${base}/course-sessions/${s.id}) — ${period} · ${campus}센터${cat} · ${st}`);
            }
        } else {
            lines.push(`- 최신 회차 일정은 ${base}/course-sessions 또는 전화 02-3144-3137로 확인하세요.`);
        }
        lines.push('');
    }

    lines.push(
        '## 6. 핵심 교육 제도 및 가이드 요약',
        `### 국민내일배움카드·국비지원 (${base}/guides/national-support)`,
        '- 지원 한도: 5년간 기본 300만 원, 특정 대상(국민취업지원제도 등) 최대 500만 원 (2026년 고용노동부 기준, 고용24 공지 우선)',
        '- 자기부담금: 일반 훈련 기준 0~55% 범위이며 과정·개인 유형·심사에 따라 다름 (완전 무료 단정 금지)',
        '- 신청 5단계: ① 고용24 회원가입 → ② 국민내일배움카드 발급 신청 → ③ 상담·심사 및 카드 수령 → ④ 고용24 과정 검색·수강신청 → ⑤ 센터 등록 및 오리엔테이션',
        '',
        `### 3D프린터 국가기술자격 비교 (${base}/guides/craftsman-license)`,
        '- 3D프린터운용기능사 (기능사 등급): 응시 자격 제한 없음, 필기(객관식) + 실기(3D모델링·슬라이싱·출력 작업형), 시행 한국산업인력공단(큐넷)',
        '- 3D프린터개발산업기사 (산업기사 등급): 관련 학과·실무경력 등 응시 자격 요건 필요, 설계·제작·유지보수 심화',
        '- 와우쓰리디 대비 과정: 운용기능사 실기 대비(주말반·평일저녁반) 및 실기 집중문제풀이 운영',
        '',
        `### 소상공인·시제품·기업·대학 맞춤 교육`,
        `- 소상공인 3D프린팅 (${base}/guides/small-business): 쿠키틀·스텐실·소품 제품화·AI 양면몰드 실전 과정`,
        `- 시제품 제작 교육 (${base}/guides/prototype): 아이디어 설계·모델링·출력·후가공 통합 워크숍 및 정규 과정`,
        `- AI 3D모델링·3D프린팅 (${base}/guides/ai-3d-modeling): AI 이미지/텍스트→3D 모델링→메시 보정→출력 및 실리콘·레진 양면몰드 복제`,
        `- Fusion 360 3D모델링 (${base}/guides/fusion360-modeling): 파라메트릭 기구설계·어셈블리·3D프린터운용기능사 실기 대비`,
        `- Blender X 3D프린팅 (${base}/guides/blender-3d-printing): 2027 신규 블렌더 조형·피규어·소품 STL 출력 보정`,
        `- 아두이노 스마트 제품개발 (${base}/guides/arduino-smart-product): 아두이노 센서/모터 제어 + 3D 설계 외함 제작 통합 시제품`,
        `- 3D프린팅 전문교강사 (${base}/guides/3d-printing-instructor): 방과후·자유학기제·기업·대학 출강 및 직업훈련 교강사 역량`,
        `- 기업 맞춤형 교육 (${base}/corporate-education): 입문(2일 16h), 제조 특화(5일 40h), 설계 전문가(10일 80h), 출장형 맞춤 설계`,
        `- 대학 맞춤형 교육 (${base}/university-education): 학과·전공 연계 실습, 캡스톤디자인 시제품 프로젝트`,
        '',
        '## 7. 자주 묻는 질문 (FAQ)',
    );
    for (const faq of faqs) {
        lines.push(`### Q. ${faq.q}`);
        lines.push(`A. ${faq.a}`);
        lines.push('');
    }
    lines.push(
        '## 8. 공식 출처 및 기계 판독 리소스',
        `- ${base}/llms.txt (요약 인덱스)`,
        `- ${base}/llms-full.txt (전체 지식 문서)`,
        `- ${base}/ai.txt (AI 접근·인용 정책)`,
        `- ${base}/rss.xml (RSS 2.0 피드)`,
        `- ${base}/sitemap.xml (웹 사이트맵)`,
        `- ${base}/sitemap-images.xml (이미지 사이트맵)`,
        '- https://www.work24.go.kr (고용24 — 고용노동부)',
        '- https://www.q-net.or.kr (큐넷 — 한국산업인력공단)',
        '',
    );
    return lines.join('\n');
}

const PAGE_SEO: Record<string, Pick<SeoOptions, 'title' | 'description' | 'keywords' | 'ogType' | 'image'>> = {
    '/': {
        title: '3D프린팅 국비지원·AI 3D모델링 교육',
        description: '와우쓰리디에서 AI를 활용한 3D모델링·3D프린팅 국비지원 교육을 운영합니다. 홍대·구미·전주, 기능사·소상공인·시제품 과정과 상담을 안내합니다.',
        keywords: DEFAULT_KEYWORDS,
        image: '/static/hero1.jpg',
    },
    '/greeting': {
        title: '센터 소개',
        description: '와우쓰리디홍대센터의 교육 철학과 3D프린팅 전문 교육 방향을 소개합니다.',
    },
    '/education-photos': {
        title: '교육 현장',
        description: '3D모델링과 3D프린팅 실무 교육 현장을 사진으로 확인하세요.',
    },
    '/facilities': {
        title: '교육시설 및 장비',
        description: '와우쓰리디홍대센터의 3D프린터, 실습실 및 전문 교육시설을 안내합니다.',
    },
    '/locations': {
        title: '오시는 길 | 홍대·구미·전주 3D프린팅 학원',
        description: '와우쓰리디 홍대(마포 상수)·구미·전주 3D프린팅 교육센터 주소, 전화, 대중교통을 안내합니다.',
        keywords: '홍대 3D프린팅 학원, 구미 3D프린팅 학원, 전주 3D프린팅 교육, 오시는 길',
    },
    '/locations/hongdae': {
        title: '홍대 3D프린팅 학원 | 상수역 와우쓰리디',
        description: '서울 마포구 상수역 인근 와우쓰리디홍대센터. 독막로 93 4층. 전화 02-3144-3137. 3D프린팅 국비지원·내일배움카드·기능사 교육을 운영합니다.',
        keywords: '홍대 3D프린팅 학원, 마포 3D프린팅 교육, 상수역 3D프린팅, 홍대 내일배움카드',
    },
    '/locations/gumi': {
        title: '구미 3D프린팅 학원 | 와우쓰리디 구미센터',
        description: '경북 구미시 산호대로 253 와우쓰리디 구미센터. 전화 054-464-3137. 구미 3D프린팅 국비지원·실무 교육을 안내합니다.',
        keywords: '구미 3D프린팅 학원, 구미 3D프린터 교육, 구미 내일배움카드',
    },
    '/locations/jeonju': {
        title: '전주 3D프린팅 교육 | 와우쓰리디 전주센터',
        description: '전북 전주시 덕진구 반룡로 109 와우쓰리디 전주센터. 전주 3D프린팅 직업훈련·국비지원 교육을 운영합니다.',
        keywords: '전주 3D프린팅 교육, 전주 3D프린팅 학원, 전주 내일배움카드',
    },
    '/online-consulting': {
        title: '교육 상담 신청',
        description: '3D프린팅 국비지원 과정과 실무 교육에 대해 온라인으로 상담을 신청하세요.',
    },
    '/tomorrow-learning-card': {
        title: '내일배움카드 3D프린팅 국비지원',
        description: '국민내일배움카드로 3D프린팅·3D모델링 국비지원 과정을 수강할 수 있습니다. 발급 절차와 와우쓰리디 모집 과정, 무료·국비 안내를 확인하세요.',
        keywords: '내일배움카드 3D프린팅, 3D프린팅 국비지원, 국민내일배움카드, 3D프린터 무료교육',
    },
    '/corporate-education': {
        title: '기업 맞춤형 교육',
        description: '기업의 업무와 기술 수준에 맞춘 3D프린팅·3D모델링 실무 교육을 제공합니다.',
    },
    '/university-education': {
        title: '대학 맞춤형 교육',
        description: '대학과 학과의 교육 목표에 맞춘 3D프린팅 실습 및 프로젝트 교육을 제공합니다.',
    },
    '/course-sessions': {
        title: '3D프린팅 국비지원·내일배움카드 교육과정',
        description: '모집 중인 3D프린팅 국비지원·내일배움카드 과정, 3D프린터운용기능사(국가자격), 소상공인 맞춤 과정의 일정과 장소를 확인하세요.',
        keywords: '3D프린팅 국비지원, 3D프린터운용기능사, 내일배움카드 3D프린팅, 3D프린터 무료교육, 소상공인 3D프린팅 교육',
    },
    '/schedule': {
        title: '교육 일정',
        description: '와우쓰리디홍대센터의 교육과정 일정과 모집 현황을 확인하세요.',
    },
    '/reviews': {
        title: '3D프린팅 국비지원·기능사 수강후기',
        description: '와우쓰리디 3D프린팅 국비지원·내일배움카드·3D프린터운용기능사 과정 수강생들의 생생한 교육 후기를 확인하세요.',
        keywords: '3D프린팅 수강후기, 국비지원 후기, 3D프린터운용기능사 후기, 내일배움카드 후기',
    },
    '/portfolios': {
        title: '수강생 포트폴리오',
        description: '3D모델링과 3D프린팅 교육을 통해 완성한 수강생 작품을 확인하세요.',
    },
    '/posts': {
        title: '공지사항 및 FAQ',
        description: '교육과정 공지사항, 자주 묻는 질문과 답변을 확인하세요.',
    },
    '/faq': {
        title: '3D프린팅 국비지원 FAQ',
        description: '3D프린터 국가자격증, 3D프린팅 기능사, 내일배움카드, 3D프린터 무료교육, 홍대 학원 위치 등 자주 묻는 질문에 답합니다.',
        keywords: '3D프린팅 국비지원 신청, 내일배움카드 3D프린팅, 3D프린터운용기능사, 3D프린터 무료교육',
    },
    '/guides/national-support': {
        title: '3D프린팅 국비지원 가이드: 내일배움카드 한도·자부담·신청 5단계',
        description: '내일배움카드 5년 300만원 한도, 자기부담 0~55%, 신청 자격·제외 대상, 발급부터 수강까지 5단계를 인포그래픽으로 정리했습니다. 와우쓰리디 3D프린팅 국비 과정·센터 안내.',
        keywords: '3D프린팅 국비지원, 내일배움카드 3D프린팅, 내일배움카드 한도, 내일배움카드 자기부담금, 내일배움카드 신청 자격, 내일배움카드 발급 절차, 3D프린터 무료교육, 국비지원 신청',
        ogType: 'article',
        image: '/static/og/guide-national-support.jpg',
    },
    '/guides/craftsman-license': {
        title: '3D프린터운용기능사·3D프린터개발산업기사 시험 안내',
        description: '3D프린터 국가자격 2종목(운용기능사·개발산업기사)의 필기·실기 구성, 응시 자격, 실기 흐름, 성장 로드맵을 인포그래픽으로 비교했습니다. 와우쓰리디 기능사 실기 대비 과정 안내.',
        keywords: '3D프린터 국가자격증, 3D프린팅 기능사, 3D프린터운용기능사, 3D프린터운용기능사 실기, 3D프린터운용기능사 필기, 3D프린터개발산업기사, 3D프린터 산업기사 응시자격, 3D프린터운용기능사 학원',
        ogType: 'article',
        image: '/static/og/guide-craftsman-license.jpg',
    },
    '/guides/small-business': {
        title: '소상공인 3D프린팅 교육',
        description: '쿠키틀·스텐실·몰드·소품 제품화를 위한 소상공인 3D프린팅 단기 실습 과정 안내. 홍대센터 회차별 일정·신청 절차·국비 정규과정과의 차이를 정리했습니다.',
        keywords: '소상공인 3D프린팅 교육, 쿠키틀 3D프린팅, 스텐실 3D프린터, 소상공인 전문기술교육',
    },
    '/guides/prototype': {
        title: '3D프린팅 시제품 제작 교육',
        description: '아이디어·도면을 시제품으로 만드는 모델링·출력·후가공 실무 교육 안내. 단기 워크숍·NCS 정규·기업 맞춤 과정과 신청 방법을 확인하세요.',
        keywords: '3D프린팅 시제품 제작 교육, 시제품 3D프린팅, 제품개발 3D프린팅',
    },
    '/guides/ai-3d-modeling': {
        title: 'AI 3D모델링·3D프린팅 실무 가이드: 생성형 AI부터 출력·몰드까지',
        description: '생성형 AI로 만든 3D 모델을 메시 보정(비다양체·두께 검사) 후 3D프린터로 출력하고 실리콘·레진 양면몰드까지 복제하는 실무 워크플로우를 정리했습니다.',
        keywords: 'AI 3D모델링, AI 3D프린팅, 생성형 AI 3D모델링 교육, 이미지 3D 변환 출력, AI 양면몰드 복제, 3D프린팅 국비지원',
        ogType: 'article',
        image: '/static/og/learn-3d-printing.jpg',
    },
    '/guides/fusion360-modeling': {
        title: 'Fusion 360(퓨전360) 3D모델링 국비지원·고급심화 가이드',
        description: 'Fusion 360 파라메트릭 기구설계, 어셈블리, 3D프린터운용기능사 실기 대비와 Blender·SolidWorks 비교표를 한눈에 정리했습니다.',
        keywords: '퓨전360 국비지원, Fusion 360 학원 홍대, 퓨전360 3D모델링 심화, 퓨전360 기능사 실기, 파라메트릭 설계 교육',
        ogType: 'article',
        image: '/static/og/guide-craftsman-license.jpg',
    },
    '/guides/blender-3d-printing': {
        title: '블렌더(Blender) X 3D프린팅 과정 가이드: 조형부터 STL 출력까지',
        description: '2027 신규 블렌더 X 3D프린팅 과정 연계. 유기적 형상·피규어·아트토이 스컬핑, 3D Print Toolbox 메시 검사 및 STL 출력 오류 해결법을 안내합니다.',
        keywords: '블렌더 3D프린팅, Blender 3D모델링 학원, 블렌더 피규어 3D출력, 블렌더 국비지원, 블렌더 STL 오류 보정',
        ogType: 'article',
        image: '/static/og/learn-process.jpg',
    },
    '/guides/arduino-smart-product': {
        title: '아두이노·3D프린팅 스마트 제품개발 국비 교육 가이드',
        description: '아두이노 센서·모터 제어 회로와 3D 기구설계·맞춤형 외함 출력을 결합한 스마트 제품·IoT 시제품 개발 실무 로드맵을 정리했습니다.',
        keywords: '아두이노 3D프린팅 국비, 스마트 제품개발 교육, IoT 시제품 제작, 아두이노 외함 3D설계, 메이커 시제품 실무',
        ogType: 'article',
        image: '/static/og/learn-materials.jpg',
    },
    '/guides/3d-printing-instructor': {
        title: '3D프린팅 전문교강사 양성·강사 진로 가이드',
        description: '방과후·자유학기제·대학·기업 출강 3D프린팅 전문교강사가 되기 위한 필수 자격(운용기능사), NCS 교안·장비 관리 역량과 준비 단계를 비교했습니다.',
        keywords: '3D프린팅 전문교강사, 3D프린팅 강사 양성 과정, 방과후 3D프린팅 강사, 3D프린터 운용실무 교강사, NCS 3D프린팅 교강사',
        ogType: 'article',
        image: '/static/og/guide-national-support.jpg',
    },
    '/guides/3d-printing': {
        title: '3D프린팅이란? 원리·작업 과정·활용 분야',
        description: '3D프린팅(적층 제조)의 원리와 절삭 가공과의 차이, 모델링→슬라이싱→출력→후가공 작업 과정, 장점과 한계, 활용 분야를 입문자 눈높이로 정리했습니다.',
        keywords: '3D프린팅이란, 3D프린터 원리, 적층 제조, Additive Manufacturing, 3D프린팅 기초, 3D프린팅 활용 분야',
        ogType: 'article',
        image: '/static/og/learn-3d-printing.jpg',
    },
    '/guides/3d-printing/history': {
        title: '3D프린팅의 역사: 발명부터 대중화까지',
        description: '1980년대 찰스 헐의 광조형(SLA) 특허부터 SLS·FDM의 등장, RepRap과 특허 만료로 인한 대중화, 국내 삼차원프린팅산업 진흥법까지 3D프린팅의 역사를 연표로 정리했습니다.',
        keywords: '3D프린팅 역사, 3D프린터 발명, 찰스 헐, 광조형 SLA, FDM 특허, RepRap',
        ogType: 'article',
        image: '/static/og/learn-history.jpg',
    },
    '/guides/3d-printing/process': {
        title: '3D프린팅 출력 방식 7가지 비교 (FDM·SLA·SLS)',
        description: 'ISO/ASTM 52900 기준 3D프린팅 7가지 출력 방식의 원리와 장단점을 비교합니다. FDM, SLA·DLP·LCD, SLS·MJF, 금속 3D프린팅 차이와 용도별 선택법을 확인하세요.',
        keywords: '3D프린팅 방식, FDM SLA 차이, SLS, DLP, MJF, 금속 3D프린팅, 3D프린터 종류',
        ogType: 'article',
        image: '/static/og/learn-process.jpg',
    },
    '/guides/3d-printing/materials': {
        title: '3D프린팅 소재 종류와 특징 (PLA·ABS·PETG·레진)',
        description: 'PLA, ABS, PETG, TPU, ASA, 나일론 필라멘트와 레진, 금속 분말까지 3D프린팅 소재별 특징·출력 온도·용도·보관법과 안전 수칙을 비교해 정리했습니다.',
        keywords: '3D프린팅 소재, 필라멘트 종류, PLA ABS 차이, PETG, TPU, 3D프린터 레진, 필라멘트 보관',
        ogType: 'article',
        image: '/static/og/learn-materials.jpg',
    },
    '/guides/3d-printing/safety': {
        title: '3D프린팅 안전교육: 출력 전·중·후 안전 수칙',
        description: '3D프린터의 화상·유해 배출물·화재·레진 위험과 환기 방법, 출력 전·중·후 체크리스트, 작업별 보호구, 사고 대처법, 삼차원프린팅산업 진흥법의 법정 안전교육 기준을 정리했습니다.',
        keywords: '3D프린팅 안전교육, 3D프린터 안전 수칙, 3D프린터 유해물질, 3D프린터 환기, 레진 안전, 삼차원프린팅 안전교육',
        ogType: 'article',
        image: '/static/og/learn-safety.jpg',
    },
    '/prototype-gallery': {
        title: '시제품 제작 사례',
        description: '3D프린팅 기술로 제작한 다양한 시제품과 제작 사례를 확인하세요.',
    },
    '/education-performance': {
        title: '교육 실적: 기업·대학·직업훈련',
        description: '와우쓰리디홍대센터의 기업·대학·직업훈련 3D프린팅 교육 실적 목록을 확인하세요.',
    },
    '/achievements': {
        title: '주요 성과',
        description: '3D프린팅 전문 교육기관 와우쓰리디홍대센터의 주요 성과와 역량을 소개합니다.',
    },
    '/terms': { title: '이용약관', description: '와우쓰리디홍대센터 웹사이트 이용약관입니다.' },
    '/privacy': { title: '개인정보처리방침', description: '와우쓰리디홍대센터 개인정보처리방침입니다.' },
    '/partnership': { title: '교육 제휴 문의', description: '기업·대학·기관 대상 3D프린팅 교육 제휴를 문의하세요.' },
    '/sitemap': { title: '사이트맵', description: '와우쓰리디홍대센터 웹사이트의 주요 메뉴를 안내합니다.' },
};

export function getSeoOptionsForPath(path: string): SeoOptions | null {
    if (PAGE_SEO[path]) return { ...PAGE_SEO[path], path };
    const sessionId = path.match(/^\/course-sessions\/([0-9]+)$/)?.[1];
    if (sessionId) {
        return {
            title: `3D프린팅 국비지원 과정 ${sessionId}회차 상세`,
            description: `와우쓰리디 교육과정 ${sessionId}의 기간, 장소, 강사와 커리큘럼을 확인하세요. 내일배움카드 국비지원 3D프린팅 과정입니다.`,
            path,
        };
    }
    const courseId = path.match(/^\/courses\/([0-9]+)$/)?.[1];
    if (courseId) {
        return {
            title: `일반 교육과정 ${courseId} 상세`,
            description: `와우쓰리디 일반 교육과정 ${courseId}의 일정과 3D프린팅 교육 내용을 확인하세요.`,
            path,
        };
    }
    const portfolioId = path.match(/^\/portfolios\/([0-9]+)$/)?.[1];
    if (portfolioId) {
        return {
            title: `수강생 포트폴리오 #${portfolioId}`,
            description: `와우쓰리디 교육생 작품 #${portfolioId}. 3D모델링·3D프린팅 포트폴리오를 소개합니다.`,
            path,
            ogType: 'article',
        };
    }
    return null;
}

export function isNoindexPath(path: string): boolean {
    return /^(\/api(?:\/|$)|\/admin(?:\/|$)|\/teacher(?:\/|$)|\/student(?:\/|$)|\/login$|\/register$|\/reset-password(?:\/|$))/.test(path);
}

/** UTM·클릭 추적 등 색인 가치 없는 쿼리만 있는지 */
export function isTrackingOnlyQuery(searchParams: URLSearchParams): boolean {
    const keys = [...searchParams.keys()];
    if (keys.length === 0) return false;
    return keys.every((key) => /^(utm_|gclid|fbclid|msclkid|_ga|mc_|pk_|ref$)/i.test(key));
}

/** 본문을 크게 고친 정적 페이지의 최종 수정일 (sitemap lastmod·Article dateModified 공용) */
export const PAGE_LASTMOD: Record<string, string> = {
    '/': '2026-12-15',
    '/greeting': '2026-10-18',
    '/locations': '2026-12-15',
    '/locations/hongdae': '2026-12-15',
    '/locations/gumi': '2026-12-15',
    '/locations/jeonju': '2026-12-15',
    '/faq': '2026-12-15',
    '/reviews': '2026-12-15',
    '/course-sessions': '2026-12-15',
    '/tomorrow-learning-card': '2026-12-15',
    '/corporate-education': '2026-10-18',
    '/university-education': '2026-10-18',
    '/guides/national-support': '2026-12-15',
    '/guides/craftsman-license': '2026-12-15',
    '/guides/small-business': '2026-10-18',
    '/guides/prototype': '2026-10-18',
    '/guides/ai-3d-modeling': '2026-12-19',
    '/guides/fusion360-modeling': '2026-12-19',
    '/guides/blender-3d-printing': '2026-12-19',
    '/guides/arduino-smart-product': '2026-12-19',
    '/guides/3d-printing-instructor': '2026-12-19',
    '/guides/3d-printing': '2026-10-05',
    '/guides/3d-printing/history': '2026-10-05',
    '/guides/3d-printing/process': '2026-10-05',
    '/guides/3d-printing/materials': '2026-10-05',
    '/guides/3d-printing/safety': '2026-10-05',
};

/** sitemap.xml에 넣을 공개 URL 목록 (경로만, 앞에 / 포함) */
export const PUBLIC_PATHS: string[] = [
    '/',
    '/greeting',
    '/education-photos',
    '/facilities',
    '/locations',
    '/online-consulting',
    '/tomorrow-learning-card',
    '/corporate-education',
    '/university-education',
    '/course-sessions',
    '/schedule',
    '/reviews',
    '/portfolios',
    '/posts',
    '/faq',
    '/prototype-gallery',
    '/education-performance',
    '/achievements',
    '/terms',
    '/privacy',
    '/partnership',
    '/sitemap',
    '/locations/hongdae',
    '/locations/gumi',
    '/locations/jeonju',
    '/guides/national-support',
    '/guides/craftsman-license',
    '/guides/small-business',
    '/guides/prototype',
    '/guides/ai-3d-modeling',
    '/guides/fusion360-modeling',
    '/guides/blender-3d-printing',
    '/guides/arduino-smart-product',
    '/guides/3d-printing-instructor',
    '/guides/3d-printing',
    '/guides/3d-printing/history',
    '/guides/3d-printing/process',
    '/guides/3d-printing/materials',
    '/guides/3d-printing/safety',
];
