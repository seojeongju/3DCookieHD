import { socialLinksDesktopNavHtml, socialLinksMobileNavHtml } from './social_links';

export const navigationHtml = (activeMenu = '') => `
    <!-- 네비게이션 -->
    <nav class="bg-white/95 backdrop-blur-md shadow-sm sticky top-0 z-50 border-b border-gray-100 safe-nav-top">
        <div class="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8">
            <div class="flex justify-between items-center min-h-[3.25rem] sm:min-h-[4rem] h-14 sm:h-16">
                <!-- 모바일 메뉴 버튼 (최소 44×44 터치 영역) -->
                <button type="button" id="navMobileToggle" aria-controls="navMobileMenu" aria-expanded="false" aria-label="메뉴 열기" class="lg:hidden shrink-0 min-w-[44px] min-h-[44px] flex items-center justify-center -ml-1 rounded-xl text-gray-600 hover:bg-gray-100 hover:text-gray-900 active:bg-gray-50 transition">
                    <i class="fas fa-bars text-xl" aria-hidden="true"></i>
                </button>

                <!-- 로고 -->
                <div class="min-w-0 shrink flex items-center">
                    <a href="/" class="flex flex-col items-start group max-w-[min(100%,11rem)] sm:max-w-none">
                        <img src="/static/logo.png" alt="와우쓰리디홍대센터 로고" width="120" height="36" class="h-7 sm:h-9 w-auto object-contain mb-0.5">
                        <span class="text-[11px] sm:text-xs md:text-sm text-gray-700 font-bold tracking-wider group-hover:text-primary-700 transition-colors truncate max-w-full">와우쓰리디홍대센터</span>
                    </a>
                </div>

                <!-- 메인 메뉴 (데스크톱) -->
                <div class="hidden lg:flex space-x-1 items-center">
                    <!-- 과정안내 -->
                    <div class="relative group shrink-0">
                        <a href="/course-sessions" class="px-3 py-2 ${['courses', 'course-sessions', 'guides', 'learn'].includes(activeMenu) ? 'text-primary-600 font-bold' : 'text-gray-600 font-medium'} hover:text-primary-600 text-sm flex items-center transition-colors">
                            <i class="fas fa-book-open mr-1.5 text-xs" aria-hidden="true"></i>
                            과정안내
                            <i class="fas fa-chevron-down ml-1 text-[10px] text-gray-400"></i>
                        </a>
                        <div class="absolute left-0 top-full z-50 mt-0 w-max min-w-[26rem] bg-white rounded-2xl shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 border border-gray-100">
                            <div class="flex">
                                <div class="w-52 shrink-0 py-2">
                                    <p class="px-4 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-gray-400 whitespace-nowrap"><i class="fas fa-bullseye mr-1.5" aria-hidden="true"></i>모집 과정</p>
                                    <a href="/course-sessions" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-hand-holding-dollar w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>국비지원과정</a>
                                    <a href="/course-sessions?category=일반과정" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-cube w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>일반과정</a>
                                    <a href="/course-sessions?category=학생" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-wand-magic-sparkles w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>체험과정</a>
                                    <a href="/corporate-education" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-briefcase w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>기업단체교육</a>
                                    <a href="/university-education" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-building-columns w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>대학맞춤교육</a>
                                </div>
                                <div class="w-56 shrink-0 py-2 border-l border-gray-100 bg-slate-50/60">
                                    <p class="px-4 pt-1 pb-1 text-[10px] font-bold uppercase tracking-wider text-gray-400 whitespace-nowrap"><i class="fas fa-compass mr-1.5" aria-hidden="true"></i>학습 가이드</p>
                                    <a href="/guides/3d-printing" class="block px-4 py-1.5 text-sm ${activeMenu === 'learn' ? 'bg-white text-primary-600 font-bold' : 'text-gray-700 hover:bg-white hover:text-primary-600'} whitespace-nowrap"><i class="fas fa-lightbulb w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>3D프린팅 기초</a>
                                    <a href="/guides/national-support" class="block px-4 py-1.5 text-sm ${activeMenu === 'guides' ? 'bg-white text-primary-600 font-bold' : 'text-gray-700 hover:bg-white hover:text-primary-600'} whitespace-nowrap"><i class="fas fa-id-card w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>국비지원·내일배움카드</a>
                                    <a href="/guides/craftsman-license" class="block px-4 py-1.5 text-sm text-gray-700 hover:bg-white hover:text-primary-600 whitespace-nowrap"><i class="fas fa-certificate w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>기능사·국가자격</a>
                                    <a href="/guides/ai-3d-modeling" class="block px-4 py-1.5 text-sm text-gray-700 hover:bg-white hover:text-primary-600 whitespace-nowrap"><i class="fas fa-wand-magic-sparkles w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>AI 3D모델링</a>
                                    <a href="/guides/fusion360-modeling" class="block px-4 py-1.5 text-sm text-gray-700 hover:bg-white hover:text-primary-600 whitespace-nowrap"><i class="fas fa-drafting-compass w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>Fusion 360 심화</a>
                                    <a href="/guides/blender-3d-printing" class="block px-4 py-1.5 text-sm text-gray-700 hover:bg-white hover:text-primary-600 whitespace-nowrap"><i class="fas fa-cubes w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>Blender 3D프린팅</a>
                                    <a href="/guides/arduino-smart-product" class="block px-4 py-1.5 text-sm text-gray-700 hover:bg-white hover:text-primary-600 whitespace-nowrap"><i class="fas fa-microchip w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>아두이노 스마트제품</a>
                                    <a href="/guides/3d-printing-instructor" class="block px-4 py-1.5 text-sm text-gray-700 hover:bg-white hover:text-primary-600 whitespace-nowrap"><i class="fas fa-chalkboard-teacher w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>전문교강사 양성</a>
                                    <a href="/guides/small-business" class="block px-4 py-1.5 text-sm text-gray-700 hover:bg-white hover:text-primary-600 whitespace-nowrap"><i class="fas fa-store w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>소상공인 활용</a>
                                    <a href="/guides/prototype" class="block px-4 py-1.5 text-sm text-gray-700 hover:bg-white hover:text-primary-600 whitespace-nowrap"><i class="fas fa-screwdriver-wrench w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>시제품 제작</a>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- 센터소개 -->
                    <div class="relative group shrink-0">
                        <button class="px-3 py-2 ${['greeting', 'photos', 'facilities', 'locations', 'center', 'education-performance', 'reviews', 'prototype'].includes(activeMenu) ? 'text-primary-600 font-bold' : 'text-gray-600 font-medium'} hover:text-primary-600 text-sm flex items-center transition-colors">
                            <i class="fas fa-building mr-1.5 text-xs" aria-hidden="true"></i>
                            센터소개
                            <i class="fas fa-chevron-down ml-1 text-[10px] text-gray-400"></i>
                        </button>
                        <div class="absolute left-0 top-full z-50 mt-0 w-max min-w-[13rem] bg-white rounded-lg shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 border border-gray-100">
                            <div class="py-1">
                                <a href="/greeting" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-handshake w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>인사말</a>
                                <a href="/education-photos" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-images w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>교육사진</a>
                                <a href="/education-performance" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-chart-line w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>교육실적</a>
                                <!-- 시설안내: 현재 비노출 (필요 시 hidden 제거) -->
                                <a href="/facilities" class="hidden block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-print w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>시설안내</a>
                                <a href="/locations" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-map-location-dot w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>오시는길</a>
                                <a href="/locations/hongdae" class="block px-4 py-2 pl-6 text-sm text-gray-600 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-location-dot w-4 text-center mr-2.5 text-[10px] text-gray-400" aria-hidden="true"></i>홍대센터</a>
                                <a href="/locations/gumi" class="block px-4 py-2 pl-6 text-sm text-gray-600 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-location-dot w-4 text-center mr-2.5 text-[10px] text-gray-400" aria-hidden="true"></i>구미센터</a>
                                <a href="/locations/jeonju" class="block px-4 py-2 pl-6 text-sm text-gray-600 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-location-dot w-4 text-center mr-2.5 text-[10px] text-gray-400" aria-hidden="true"></i>전주센터</a>
                                <a href="/reviews" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-star w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>수강후기</a>
                                <a href="/prototype-gallery" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-cubes w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>시제품 제작사진</a>
                            </div>
                        </div>
                    </div>

                    <!-- 게시판 (탭 순서: /posts 페이지와 동일) -->
                    <div class="relative group shrink-0">
                        <button class="px-3 py-2 ${['board', 'portfolios'].includes(activeMenu) ? 'text-primary-600 font-bold' : 'text-gray-600 font-medium'} hover:text-primary-600 text-sm flex items-center transition-colors">
                            <i class="fas fa-clipboard-list mr-1.5 text-xs" aria-hidden="true"></i>
                            게시판
                            <i class="fas fa-chevron-down ml-1 text-[10px] text-gray-400"></i>
                        </button>
                        <div class="absolute left-0 top-full z-50 mt-0 w-max min-w-[11rem] bg-white rounded-lg shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 border border-gray-100">
                            <div class="py-1">
                                <a href="/posts?category=notice" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-bullhorn w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>공지사항</a>
                                <a href="/faq" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-circle-question w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>FAQ</a>
                                <a href="/portfolios" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-palette w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>포트폴리오</a>
                            </div>
                        </div>
                    </div>

                    <!-- 상담센터 -->
                    <div class="relative group shrink-0">
                        <button class="px-3 py-2 ${activeMenu === 'consulting' ? 'text-primary-600 font-bold' : 'text-gray-600 font-medium'} hover:text-primary-600 text-sm flex items-center transition-colors">
                            <i class="fas fa-headset mr-1.5 text-xs" aria-hidden="true"></i>
                            상담센터
                            <i class="fas fa-chevron-down ml-1 text-[10px] text-gray-400"></i>
                        </button>
                        <div class="absolute left-0 top-full z-50 mt-0 w-max min-w-[16rem] bg-white rounded-lg shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 border border-gray-100">
                            <div class="py-1">
                                <a href="/online-consulting" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-comments w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>온라인상담신청</a>
                                <a href="/tomorrow-learning-card" class="block px-4 py-2 text-sm text-gray-700 hover:bg-gray-50 hover:text-primary-600 whitespace-nowrap"><i class="fas fa-credit-card w-4 text-center mr-2.5 text-[11px]" aria-hidden="true"></i>내일배움카드발급안내</a>
                            </div>
                        </div>
                    </div>

                    <!-- 학사관리 (보라색 버튼) -->
                    <div class="relative group ml-2 shrink-0">
                        <button class="px-4 py-1.5 bg-purple-600 hover:bg-purple-700 text-white font-medium text-sm rounded flex items-center transition-colors shadow-sm">
                            <i class="fas fa-graduation-cap mr-1.5 text-xs"></i>
                            학사관리
                            <i class="fas fa-chevron-down ml-1.5 text-[10px] text-purple-200"></i>
                        </button>
                        <div class="absolute left-0 top-full z-50 mt-1 w-max min-w-[11rem] bg-white rounded-lg shadow-xl opacity-0 invisible group-hover:opacity-100 group-hover:visible transition-all duration-200 border border-gray-100">
                            <div class="py-1 academic-menu-dropdown">
                                <a href="/login" class="block px-4 py-2 text-sm text-gray-700 hover:bg-purple-50 hover:text-purple-600 whitespace-nowrap"><i class="fas fa-sign-in-alt mr-2"></i>로그인하기</a>
                                <a href="/register" class="block px-4 py-2 text-sm text-gray-700 hover:bg-purple-50 hover:text-purple-600 whitespace-nowrap"><i class="fas fa-user-plus mr-2"></i>회원가입</a>
                            </div>
                        </div>
                    </div>
                </div>

                ${socialLinksDesktopNavHtml()}

                <!-- 우측 메뉴 (전화 상담 + 로그인/회원가입) -->
                <div class="flex items-center gap-1 sm:gap-2 shrink-0" id="authMenu">
                    <a href="tel:02-3144-3137" aria-label="전화 상담 02-3144-3137" class="px-2.5 sm:px-3 py-2 min-h-[44px] sm:min-h-0 flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-600 hover:text-white font-bold text-xs sm:text-sm transition-colors whitespace-nowrap">
                        <i class="fas fa-phone text-[11px]" aria-hidden="true"></i>
                        <span class="hidden md:inline">02-3144-3137</span>
                        <span class="md:hidden">전화</span>
                    </a>
                    <a href="/login" class="px-2 sm:px-3 py-2 min-h-[44px] sm:min-h-0 flex items-center text-gray-700 hover:text-primary-700 font-semibold text-xs sm:text-sm transition-colors whitespace-nowrap">로그인</a>
                    <a href="/register" class="px-2.5 sm:px-4 py-2 min-h-[44px] sm:min-h-0 flex items-center bg-primary-700 hover:bg-primary-800 text-white text-xs sm:text-sm font-semibold rounded-lg transition-colors shadow-sm whitespace-nowrap">회원가입</a>
                </div>
            </div>
        </div>
    </nav>

    <!-- 모바일 메뉴 (드로어) -->
    <div id="navMobileMenu" class="fixed inset-0 z-40 lg:hidden hidden" aria-hidden="true">
        <div class="absolute inset-0 bg-black/50 backdrop-blur-sm" id="navMobileMenuBackdrop" aria-label="메뉴 닫기"></div>
        <div class="absolute top-0 left-0 right-0 bg-white shadow-xl max-h-[min(92dvh,100%)] overflow-y-auto overscroll-contain rounded-b-2xl safe-pb-menu">
            <div class="flex items-center justify-between p-4 pt-[max(1rem,env(safe-area-inset-top,0px))] border-b border-gray-100">
                <span class="font-bold text-gray-800 text-lg">메뉴</span>
                <button type="button" id="navMobileMenuClose" aria-label="메뉴 닫기" class="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-xl text-gray-500 hover:bg-gray-100 active:bg-gray-50"><i class="fas fa-times text-lg"></i></button>
            </div>
            <div class="py-2 pb-6">
                <div class="mx-3 mt-1 mb-3 rounded-2xl border border-purple-100 bg-purple-50/60 overflow-hidden">
                    <div class="px-4 pt-3 pb-1 text-[11px] font-black text-purple-600 tracking-wider"><i class="fas fa-graduation-cap mr-1.5" aria-hidden="true"></i>학사관리</div>
                    <div class="academic-menu-mobile pb-2">
                        <a href="/login" class="flex items-center px-4 py-3 text-gray-700 hover:bg-purple-100/60 hover:text-purple-700"><i class="fas fa-sign-in-alt w-5 text-center mr-2.5 text-xs text-purple-500" aria-hidden="true"></i>로그인하기</a>
                        <a href="/register" class="flex items-center px-4 py-3 text-gray-700 hover:bg-purple-100/60 hover:text-purple-700"><i class="fas fa-user-plus w-5 text-center mr-2.5 text-xs text-purple-500" aria-hidden="true"></i>회원가입</a>
                    </div>
                </div>
                <a href="/course-sessions" class="block px-2 py-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider hover:text-primary-600 transition-colors"><i class="fas fa-book-open mr-1.5" aria-hidden="true"></i>과정안내 <i class="fas fa-chevron-right ml-1 text-[8px]"></i></a>
                <a href="/course-sessions" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-hand-holding-dollar w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>국비지원과정</a>
                <a href="/course-sessions?category=일반과정" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-cube w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>일반과정</a>
                <a href="/course-sessions?category=학생" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-wand-magic-sparkles w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>체험과정</a>
                <a href="/corporate-education" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-briefcase w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>기업단체교육</a>
                <a href="/university-education" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-building-columns w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>대학맞춤교육</a>
                <div class="px-2 py-1 mt-2 text-[11px] font-bold text-gray-400 uppercase tracking-wider"><i class="fas fa-compass mr-1.5" aria-hidden="true"></i>학습 가이드</div>
                <a href="/guides/3d-printing" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-lightbulb w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>3D프린팅 기초</a>
                <a href="/guides/national-support" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-id-card w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>국비지원·내일배움카드</a>
                <a href="/guides/craftsman-license" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-certificate w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>기능사·국가자격</a>
                <a href="/guides/ai-3d-modeling" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-wand-magic-sparkles w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>AI 3D모델링</a>
                <a href="/guides/fusion360-modeling" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-drafting-compass w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>Fusion 360 심화</a>
                <a href="/guides/blender-3d-printing" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-cubes w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>Blender 3D프린팅</a>
                <a href="/guides/arduino-smart-product" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-microchip w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>아두이노 스마트제품</a>
                <a href="/guides/3d-printing-instructor" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-chalkboard-teacher w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>전문교강사 양성</a>
                <a href="/guides/small-business" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-store w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>소상공인 활용</a>
                <a href="/guides/prototype" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-screwdriver-wrench w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>시제품 제작</a>
                <div class="px-2 py-1 mt-2 text-[11px] font-bold text-gray-400 uppercase tracking-wider"><i class="fas fa-building mr-1.5" aria-hidden="true"></i>센터소개</div>
                <a href="/greeting" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-handshake w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>인사말</a>
                <a href="/education-photos" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-images w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>교육사진</a>
                <a href="/education-performance" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-chart-line w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>교육실적</a>
                <a href="/locations" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-map-location-dot w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>오시는길</a>
                <a href="/locations/hongdae" class="block px-4 py-3 pl-6 text-gray-600 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-location-dot w-5 text-center mr-2.5 text-[11px] text-gray-400" aria-hidden="true"></i>홍대센터</a>
                <a href="/locations/gumi" class="block px-4 py-3 pl-6 text-gray-600 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-location-dot w-5 text-center mr-2.5 text-[11px] text-gray-400" aria-hidden="true"></i>구미센터</a>
                <a href="/locations/jeonju" class="block px-4 py-3 pl-6 text-gray-600 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-location-dot w-5 text-center mr-2.5 text-[11px] text-gray-400" aria-hidden="true"></i>전주센터</a>
                <a href="/reviews" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-star w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>수강후기</a>
                <a href="/prototype-gallery" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-cubes w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>시제품 제작사진</a>
                <div class="px-2 py-1 mt-2 text-[11px] font-bold text-gray-400 uppercase tracking-wider"><i class="fas fa-clipboard-list mr-1.5" aria-hidden="true"></i>게시판</div>
                <a href="/posts?category=notice" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-bullhorn w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>공지사항</a>
                <a href="/faq" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-circle-question w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>FAQ</a>
                <a href="/portfolios" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-palette w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>포트폴리오</a>
                <div class="px-2 py-1 mt-2 text-[11px] font-bold text-gray-400 uppercase tracking-wider"><i class="fas fa-headset mr-1.5" aria-hidden="true"></i>상담센터</div>
                <a href="/online-consulting" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-comments w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>온라인상담신청</a>
                <a href="/tomorrow-learning-card" class="block px-4 py-3 text-gray-700 hover:bg-gray-50 hover:text-primary-600"><i class="fas fa-credit-card w-5 text-center mr-2.5 text-xs" aria-hidden="true"></i>내일배움카드발급안내</a>
                ${socialLinksMobileNavHtml()}
                <div id="navMobileAuth" class="border-t border-gray-100 mt-2 pt-2">
                    <a href="/login" class="block px-4 py-3 text-gray-700 hover:bg-gray-50"><i class="fas fa-sign-in-alt mr-2 text-gray-400"></i>로그인</a>
                    <a href="/register" class="block px-4 py-3 text-primary-600 font-medium hover:bg-primary-50"><i class="fas fa-user-plus mr-2"></i>회원가입</a>
                </div>
            </div>
        </div>
    </div>
    <script>
    (function(){
        var toggle = document.getElementById('navMobileToggle');
        var menu = document.getElementById('navMobileMenu');
        var backdrop = document.getElementById('navMobileMenuBackdrop');
        var closeBtn = document.getElementById('navMobileMenuClose');
        function syncToggleState(isOpen) {
            if (toggle) {
                toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
                toggle.setAttribute('aria-label', isOpen ? '메뉴 닫기' : '메뉴 열기');
            }
        }
        function openMenu(){
            if (!menu) return;
            menu.classList.remove('hidden');
            menu.setAttribute('aria-hidden','false');
            document.body.style.overflow='hidden';
            syncToggleState(true);
        }
        function closeMenu(){
            if (!menu) return;
            menu.classList.add('hidden');
            menu.setAttribute('aria-hidden','true');
            document.body.style.overflow='';
            syncToggleState(false);
        }
        function toggleMenu(){
            if (!menu) return;
            if (menu.classList.contains('hidden')) openMenu();
            else closeMenu();
        }
        if (toggle) toggle.addEventListener('click', function(e){ e.preventDefault(); toggleMenu(); });
        if (backdrop) backdrop.addEventListener('click', closeMenu);
        if (closeBtn) closeBtn.addEventListener('click', closeMenu);
        if (menu) menu.querySelectorAll('a').forEach(function(a){ a.addEventListener('click', closeMenu); });
    })();
    </script>
    <script src="/static/academic-menu.js"></script>
`;
