// ============================================
// TypeScript 타입 정의
// ============================================

// Cloudflare Bindings
export type Bindings = {
  DB: D1Database;
  // KV: KVNamespace; // 추후 추가
  R2: R2Bucket; // 파일 스토리지
  /** 검색엔진 canonical·sitemap에 사용하는 공식 사이트 주소 */
  SITE_URL?: string;
  /** Google Search Console HTML 메타태그 인증 코드 */
  GOOGLE_SITE_VERIFICATION?: string;
  /** 네이버 서치어드바이저 HTML 메타태그 인증 코드 */
  NAVER_SITE_VERIFICATION?: string;
  /** Bing Webmaster Tools HTML 메타태그 인증 코드 */
  BING_SITE_VERIFICATION?: string;
  /** IndexNow 즉시 색인 제출 키 */
  INDEXNOW_KEY?: string;
  /** 공공데이터포털 NCS API 인증키 (선택). 설정 시 /api/ncs/search 에서 실제 API 호출 */
  NCS_API_KEY?: string;
  /** NCS 기준정보조회 API base URL (선택). 미설정 시 api.data.go.kr/openapi/15128213/v1 사용 */
  NCS_CLASSIFICATION_API_BASE?: string;
  /** 카카오맵 JavaScript 키 (오시는길 페이지). 미설정 시 site_settings.kakao_map_appkey 사용 */
  KAKAO_MAP_APPKEY?: string;
  /** 로그인 토큰 서명 키 (Pages secret). 미설정 시 토큰 발급·검증이 모두 실패한다 */
  JWT_SECRET?: string;
};

export type Variables = {
  user: JWTPayload;
};

// User 관련 타입
export type UserRole = 'student' | 'teacher' | 'admin' | 'instructor';
export type SocialProvider = 'naver' | 'kakao' | 'google' | null;

export interface User {
  id: number;
  email: string;
  password?: string;
  name: string;
  phone?: string;
  role: UserRole;
  social_provider?: SocialProvider;
  social_id?: string;
  profile_image?: string;
  status: 'active' | 'pending' | 'suspended';
  created_at: string;
  updated_at: string;
}

// Campus 관련 타입
export interface Campus {
  id: number;
  name: string;
  region: string;
  address?: string;
  phone?: string;
  email?: string;
  lat?: number;
  lng?: number;
  description?: string;
  facilities?: string; // JSON
  certifications?: string; // JSON
  images?: string; // JSON
  created_at: string;
  updated_at: string;
}

// Course 관련 타입
export type CourseStatus =
  | 'active'
  | 'closed'
  | 'full'
  | 'open'
  | 'upcoming'
  | 'recruiting'
  | 'in_progress'
  | 'always_open'
  | 'completed';

export interface Course {
  id: number;
  title: string;
  subtitle?: string;
  category: string;
  description?: string;
  curriculum?: string; // JSON
  duration_months?: number;
  duration_hours?: number;
  price: number;
  discount_price?: number;
  thumbnail_url?: string;
  detail_images?: string; // JSON
  campus_id?: number;
  teacher_id?: number;
  status: CourseStatus;
  max_students: number;
  current_students: number;
  start_date?: string;
  end_date?: string;
  schedule?: string;
  tags?: string; // JSON
  class_days?: string; // JSON (Selected dates array)
  rating: number;
  review_count: number;
  view_count: number;
  created_at: string;
  updated_at: string;
}

// Enrollment 관련 타입
export type EnrollmentStatus = 'pending' | 'approved' | 'rejected' | 'completed' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'paid' | 'refunded';
export type PaymentMethod = 'card' | 'transfer' | 'gov_support';

export interface Enrollment {
  id: number;
  user_id: number;
  course_id: number;
  status: EnrollmentStatus;
  payment_status: PaymentStatus;
  payment_amount?: number;
  payment_method?: PaymentMethod;
  payment_date?: string;
  progress: number;
  attendance: number;
  grade?: string;
  certificate_url?: string;
  enrolled_at: string;
  completed_at?: string;
}

// Review 관련 타입
export interface Review {
  id: number;
  user_id: number;
  course_id: number;
  enrollment_id?: number;
  rating: number; // 1-5
  title?: string;
  content?: string;
  images?: string; // JSON
  approved: boolean;
  helpful_count: number;
  created_at: string;
  updated_at: string;
}

// Post 관련 타입
export type PostCategory = 'notice' | 'faq' | 'portfolio' | 'prototype' | 'qna' | 'review';
export type PostStatus = 'draft' | 'published' | 'hidden';

export interface Post {
  id: number;
  category: PostCategory;
  title: string;
  content?: string;
  author_id?: number;
  author_name?: string;
  sub_category?: string; // 포트폴리오용: 세부 카테고리 (3d_modeling, design 등)
  course_id?: number; // 포트폴리오/리뷰용: 연관 과정 ID
  content_url?: string; // 포트폴리오용: 외부 작품 링크
  teacher_feedback?: string; // 포트폴리오용: 강사 피드백
  images?: string; // JSON
  videos?: string; // JSON
  views: number;
  likes: number;
  pinned: boolean; // 포트폴리오용: 추천 여부 (is_featured)
  status: PostStatus;
  created_at: string;
  updated_at: string;
  // Review specific
  enrollment_id?: number;
  rating?: number;
}

// Comment 관련 타입
export interface Comment {
  id: number;
  post_id: number;
  user_id?: number;
  user_name?: string;
  content: string;
  parent_id?: number;
  likes: number;
  created_at: string;
  updated_at: string;
}

// Consultation 관련 타입
export type ConsultationStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled' | 'noshow';

export interface Consultation {
  id: number;
  user_id?: number;
  name: string;
  phone: string;
  email?: string;
  campus_id?: number;
  course_id?: number;
  preferred_date?: string;
  preferred_time?: string;
  message?: string;
  status: ConsultationStatus;
  memo?: string;
  created_at: string;
  updated_at: string;
}

// Bookmark 관련 타입
export interface Bookmark {
  id: number;
  user_id: number;
  course_id: number;
  created_at: string;
}

// API Response 타입
export interface ApiResponse<T = any> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

// JWT Payload 타입
export interface JWTPayload {
  userId: number;
  email: string;
  role: UserRole;
  iat?: number;
  exp?: number;
}

// Request Body 타입들
export interface LoginRequest {
  email: string;
  password: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  name: string;
  phone?: string;
  role?: UserRole;
}

export interface CourseFilter {
  category?: string;
  region?: string;
  campus_id?: number;
  status?: CourseStatus | 'running';
  min_price?: number;
  max_price?: number;
  search?: string;
  sort?: 'latest' | 'popular' | 'price_asc' | 'price_desc' | 'rating';
  page?: number;
  limit?: number;
}

export interface EnrollmentRequest {
  course_id: number;
  payment_method?: PaymentMethod;
}

export interface ReviewRequest {
  course_id: number;
  rating: number;
  title?: string;
  content?: string;
}

export interface ConsultationRequest {
  name: string;
  phone: string;
  email?: string;
  campus_id?: number;
  course_id?: number;
  preferred_date?: string;
  preferred_time?: string;
  message?: string;
}
