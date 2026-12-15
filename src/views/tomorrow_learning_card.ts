import { footerHtml } from './footer';
import { navigationHtml } from './components/navigation';

const TLC_FAQ = [
    {
        q: '내일배움카드로 3D프린팅을 배울 수 있나요?',
        a: '가능합니다. 와우쓰리디는 국민내일배움카드(국비지원) 3D프린팅·3D모델링 직업훈련을 홍대·구미·전주센터에서 운영합니다. 모집 회차는 교육과정 목록에서 확인하세요.',
    },
    {
        q: '국민내일배움카드는 누가 신청할 수 있나요?',
        a: '원칙적으로 국민 누구나 신청할 수 있습니다(구직자·재직자·자영업자·졸업예정자 등). 다만 공무원·사립학교 교직원, 만 75세 이상, 일정 소득·매출 이상 재직자·자영업자, 졸업까지 2년 초과 남은 대학생 등은 제외 대상입니다. (2026년 고용노동부 기준, 고용24 공지 우선)',
    },
    {
        q: '내일배움카드는 어떻게 발급받나요?',
        a: '고용24(work24.go.kr)에서 회원가입·로그인 후 온라인 신청(또는 관할 고용센터 방문) 및 심사 절차를 거쳐 발급받습니다. 지원 한도(5년 300만 원, 특정 대상 최대 500만 원)와 자부담은 연도별 고시와 개인 심사 결과에 따릅니다.',
    },
    {
        q: '내일배움카드로 3D프린터 무료교육이 가능한가요?',
        a: '완전 무료 여부는 회차·자격에 따라 다릅니다. 국민내일배움카드로 훈련비 부담을 크게 줄일 수 있으며(일반 훈련 자부담 0~55%), 실제 자기부담금은 고용24 수강신청 화면과 상담 시 해당 회차 기준으로 안내합니다.',
    },
    {
        q: '기능사·국가자격 과정도 내일배움카드로 들을 수 있나요?',
        a: '개설 회차에 따라 다릅니다. 3D프린터운용기능사(3D프린터 국가자격증) 대비 과정 중 국비 적용 회차가 있으면 내일배움카드로 수강할 수 있습니다.',
    },
] as const;

/** 내일배움카드 발급 안내 (2026년 고용노동부 국민내일배움카드 기준) */
export function tomorrowLearningCardHtml() {
    const faqJsonLd = {
        '@context': 'https://schema.org',
        '@type': 'FAQPage',
        mainEntity: TLC_FAQ.map((item) => ({
            '@type': 'Question',
            name: item.q,
            acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
    };
    const faqCards = TLC_FAQ.map(
        (item, index) => `
            <details class="group rounded-2xl border border-slate-200/60 bg-white shadow-sm overflow-hidden bento-card">
                <summary class="flex cursor-pointer list-none items-center justify-between gap-4 p-5 sm:p-6 font-black tracking-tight text-slate-900">
                    <span><span class="mr-3 text-emerald-600">Q${index + 1}.</span>${item.q}</span>
                    <i class="fas fa-chevron-down text-slate-400 transition-transform group-open:rotate-180" aria-hidden="true"></i>
                </summary>
                <div class="border-t border-slate-100 px-5 py-5 sm:px-6 text-slate-700 leading-7">${item.a}</div>
            </details>`
    ).join('');

    return `
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>내일배움카드 발급 절차·고용24 안내 | 3D프린팅 국비지원</title>
    <meta name="description" content="내일배움카드 발급 절차와 고용24 이용 흐름을 요약했습니다. 한도·자부담은 국비지원 가이드와 고용24 공지 기준으로 확인하세요.">
    <link rel="stylesheet" href="/static/tailwind-app.css">
<link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
    <script type="application/ld+json">${JSON.stringify(faqJsonLd).replace(/</g, '\\u003c')}</script>
    <style>
      .dot-grid-bg {
        background-color: #f8fafc;
        background-image: radial-gradient(circle, #cbd5e1 1px, transparent 1px);
        background-size: 20px 20px;
      }
      .bento-card {
        transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
      }
      .bento-card:hover {
        transform: translateY(-2px);
        box-shadow: 0 12px 28px rgba(15, 23, 42, 0.08);
      }
      .hero-pattern {
        background-image: linear-gradient(135deg, rgba(255,255,255,0.08) 25%, transparent 25%),
          linear-gradient(225deg, rgba(255,255,255,0.08) 25%, transparent 25%);
        background-size: 24px 24px;
      }
    </style>
</head>
<body class="bg-slate-50 text-slate-800 min-h-screen flex flex-col dot-grid-bg custom-scrollbar">
    ${navigationHtml('consulting')}

    <header class="relative bg-gradient-to-br from-emerald-600 via-teal-700 to-cyan-800 text-white py-16 md:py-20 overflow-hidden">
        <div class="hero-pattern absolute inset-0 opacity-40"></div>
        <div class="absolute top-0 right-0 w-72 h-72 bg-white/10 rounded-full -translate-y-1/2 translate-x-1/3 blur-2xl"></div>
        <div class="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
            <p class="text-emerald-100/90 text-sm font-semibold tracking-widest uppercase mb-3">National Tomorrow Learning Card</p>
            <h1 class="text-3xl sm:text-4xl md:text-5xl font-black tracking-tight mb-4">
                <i class="fas fa-id-card-alt mr-3 opacity-90"></i>내일배움카드로 3D프린팅 배우기
            </h1>
            <p class="text-lg md:text-xl text-emerald-50/95 max-w-2xl mx-auto leading-relaxed">
                국민내일배움카드로 3D프린팅·3D모델링 국비지원 과정을 준비하는 분을 위한 발급·수강 안내입니다.
            </p>
        </div>
    </header>

    <main class="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-12 md:py-16">
        <div class="mb-6 flex flex-col gap-2 rounded-2xl border border-emerald-200/80 bg-emerald-50/90 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <p class="text-sm text-emerald-900"><i class="fas fa-id-card-alt mr-2"></i>이 페이지는 <strong>카드 발급·고용24 절차</strong> 안내입니다. 한도·자부담 상세는 <a href="/guides/national-support" class="font-bold underline hover:no-underline">3D프린팅 국비지원 가이드</a>를 참고하세요.</p>
            <span class="text-xs font-bold text-emerald-800 whitespace-nowrap">2026년 고용노동부 기준 · 최종 확인 2026.12.15</span>
        </div>
        <p class="text-center text-sm text-slate-500 mb-10 max-w-3xl mx-auto">
            아래 내용은 이해를 돕기 위한 요약이며, <strong class="text-slate-700">자격·한도·절차는 매년 고시 및 고용24(work24.go.kr) 공지가 우선</strong>합니다. 신청 전 반드시 최신 공지를 확인해 주세요.
        </p>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-8 mb-10">
            <section class="bento-card rounded-[2.5rem] border border-slate-200/60 bg-white shadow-sm p-8 md:p-10">
                <div class="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mb-6">
                    <i class="fas fa-lightbulb text-2xl"></i>
                </div>
                <h2 class="text-xl font-black tracking-tight text-slate-900 mb-4">국민내일배움카드란?</h2>
                <p class="text-slate-600 leading-relaxed text-[15px]">
                    고용노동부가 운영하는 <strong class="text-slate-800">전 국민 평생직업능력개발 훈련비 지원 제도</strong>입니다.
                    발급일로부터 5년간 <strong class="text-slate-800">300만 원 한도(특정 대상 최대 500만 원)</strong> 내에서 훈련기관의 국비지원 과정 수강에 활용할 수 있습니다.
                    와우쓰리디홍대센터의 <a href="/course-sessions" class="text-primary-600 font-semibold hover:underline">국비지원 과정</a>과 연계하여 상담·신청 준비를 도와드립니다.
                </p>
            </section>

            <section class="bento-card rounded-[2.5rem] border border-slate-200/60 bg-white shadow-sm p-8 md:p-10">
                <div class="w-14 h-14 rounded-2xl bg-sky-100 text-sky-700 flex items-center justify-center mb-6">
                    <i class="fas fa-user-check text-2xl"></i>
                </div>
                <h2 class="text-xl font-black tracking-tight text-slate-900 mb-4">신청 자격·제외 대상 (2026년 기준 요약)</h2>
                <ul class="space-y-3 text-slate-600 text-[15px] leading-relaxed">
                    <li class="flex gap-2"><span class="text-primary-500 font-bold">·</span> <strong class="text-slate-800">원칙적으로 국민 누구나</strong> 신청 가능 (구직자·재직자·자영업자·졸업예정자 등).</li>
                    <li class="flex gap-2"><span class="text-primary-500 font-bold">·</span> <strong class="text-slate-800">주요 제외 대상</strong>: 공무원·사립학교 교직원, 만 75세 이상, 일정 소득·매출 이상 재직자·자영업자, 졸업까지 2년 초과 남은 대학생 등.</li>
                    <li class="flex gap-2"><span class="text-primary-500 font-bold">·</span> 정확한 개인 자격 및 자부담 비율은 <a href="https://www.work24.go.kr" target="_blank" rel="noopener noreferrer" class="text-primary-600 font-semibold hover:underline">고용24(work24.go.kr)</a> 및 <a href="/guides/national-support" class="text-primary-600 font-semibold hover:underline">국비지원 가이드</a>에서 확인하세요.</li>
                </ul>
            </section>

            <section class="bento-card rounded-[2.5rem] border border-slate-200/60 bg-white shadow-sm p-8 md:p-10 md:col-span-2">
                <div class="flex flex-col lg:flex-row lg:items-start gap-8">
                    <div class="flex-1">
                        <div class="w-14 h-14 rounded-2xl bg-violet-100 text-violet-700 flex items-center justify-center mb-6">
                            <i class="fas fa-list-ol text-2xl"></i>
                        </div>
                        <h2 class="text-xl font-black tracking-tight text-slate-900 mb-4">발급·이용 절차 (일반적인 흐름)</h2>
                        <ol class="space-y-4 text-slate-600 text-[15px] leading-relaxed list-decimal list-inside marker:font-bold marker:text-primary-600">
                            <li><strong class="text-slate-800">고용24(work24.go.kr)</strong> 회원가입 및 로그인 (구직자는 구직등록 진행)</li>
                            <li>온라인 카드 발급 신청 및 <strong class="text-slate-800">자격 심사·상담</strong> (140시간 이상 장기 과정은 고용센터 상담 필요)</li>
                            <li>적격 판정 시 <strong class="text-slate-800">국민내일배움카드 발급</strong> 및 잔여 한도 확인</li>
                            <li>희망하는 <strong class="text-slate-800">훈련과정 신청·수강</strong> (고용24에서 과정 검색 후 수강신청)</li>
                        </ol>
                    </div>
                    <div class="lg:w-80 shrink-0 rounded-2xl border border-slate-200/80 bg-slate-50/80 p-6">
                        <h3 class="font-bold text-slate-800 mb-3 flex items-center gap-2"><i class="fas fa-link text-primary-500"></i> 공식 안내</h3>
                        <p class="text-sm text-slate-600 mb-4">카드 신청 메뉴·제외 대상·자부담 한도는 고용24에서 가장 정확합니다.</p>
                        <a href="https://www.work24.go.kr" target="_blank" rel="noopener noreferrer" class="inline-flex items-center justify-center w-full rounded-xl bg-primary-600 text-white font-semibold py-3 hover:bg-primary-700 transition shadow-sm">
                            고용24 바로가기 <i class="fas fa-external-link-alt ml-2 text-xs opacity-90"></i>
                        </a>
                    </div>
                </div>
            </section>

            <section class="bento-card rounded-[2.5rem] border border-slate-200/60 bg-white shadow-sm p-8 md:p-10 md:col-span-2">
                <h2 class="text-xl font-black tracking-tight text-slate-900 mb-2">자주 묻는 질문</h2>
                <p class="text-sm text-slate-500 mb-6">내일배움카드·3D프린팅 국비지원·무료교육에 대해 자주 묻는 내용입니다.</p>
                <div class="space-y-3" aria-label="내일배움카드 자주 묻는 질문">${faqCards}</div>
                <div class="mt-6 flex flex-wrap gap-3">
                    <a href="/guides/national-support" class="inline-flex items-center rounded-xl border border-emerald-200 bg-white px-4 py-2.5 text-sm font-bold text-emerald-800 hover:bg-emerald-50">국비지원·수강 등록 가이드</a>
                    <a href="/guides/craftsman-license" class="text-sm font-bold text-emerald-700 hover:underline">기능사·국가자격</a>
                    <a href="/faq" class="text-sm font-bold text-emerald-700 hover:underline">전체 FAQ</a>
                </div>
            </section>

            <section class="bento-card rounded-[2.5rem] border border-slate-200/60 bg-white shadow-sm p-8 md:p-10">
                <div class="w-14 h-14 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center mb-6">
                    <i class="fas fa-exclamation-circle text-2xl"></i>
                </div>
                <h2 class="text-xl font-black tracking-tight text-slate-900 mb-4">꼭 확인하세요</h2>
                <ul class="space-y-2.5 text-slate-600 text-[15px] leading-relaxed">
                    <li class="flex gap-2"><i class="fas fa-check text-amber-600 mt-1 shrink-0"></i> 훈련과정·훈련비 지원 한도는 <strong class="text-slate-800">연도·개인별 심사 결과</strong>에 따라 달라질 수 있습니다.</li>
                    <li class="flex gap-2"><i class="fas fa-check text-amber-600 mt-1 shrink-0"></i> 본 페이지는 법적 효력이 없으며, 분쟁 시 관계 법령·고시가 적용됩니다.</li>
                </ul>
            </section>

            <section class="bento-card rounded-[2.5rem] border border-slate-200/60 bg-gradient-to-br from-primary-50 to-white shadow-sm p-8 md:p-10 flex flex-col justify-center">
                <h2 class="text-xl font-black tracking-tight text-slate-900 mb-3">와우쓰리디에서 상담받기</h2>
                <p class="text-slate-600 text-[15px] leading-relaxed mb-6">
                    국비지원 과정 선택·일정·센터별 수강 문의는 온라인 상담 또는 유선으로 연락 주시면 안내해 드립니다.
                </p>
                <div class="flex flex-col sm:flex-row gap-3">
                    <a href="/online-consulting" class="inline-flex items-center justify-center rounded-xl bg-primary-600 text-white font-bold px-6 py-3.5 hover:bg-primary-700 transition shadow-sm">
                        <i class="fas fa-comments mr-2"></i> 온라인 상담 신청
                    </a>
                    <a href="/course-sessions" class="inline-flex items-center justify-center rounded-xl border-2 border-primary-200 bg-white text-primary-700 font-bold px-6 py-3.5 hover:border-primary-400 hover:bg-primary-50/80 transition">
                        과정 안내 보기
                    </a>
                </div>
            </section>
        </div>
    </main>

    ${footerHtml()}
</body>
</html>
`;
}
