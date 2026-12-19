/**
 * 관리자 전용 SEO · AEO · GEO 통합 관제 API
 * - GET  /api/admin/seo/overview : 색인 자산 통계, 누락 감사, 설정값 조회
 * - POST /api/admin/seo/settings : 인증키·IndexNow 키·AI 크롤러 정책 무배포 저장
 * - POST /api/admin/seo/indexnow : 핵심/커스텀 URL IndexNow 즉시 제출 및 로그 기록
 */
import { Hono } from 'hono';
import type { Bindings, Variables } from '../types';
import { authMiddleware, requireAdmin } from '../middleware/auth';
import { resolveIndexNowKey, submitIndexNow } from '../utils/indexnow';
import {
    extractFirstImageUrl,
    normalizeRelativeUploadSrcsInHtml,
    normalizeSiteImageUrl,
} from '../utils/media';
import { PUBLIC_PATHS, SITE_ORIGIN, toPlainMeta } from '../utils/seo';
import { sqlWhereEffectiveActive, sqlOrderHomeCourses } from '../utils/course_session_status';

const seoAdmin = new Hono<{ Bindings: Bindings; Variables: Variables }>();

const ALLOWED_SETTING_KEYS = [
    'google_site_verification',
    'naver_site_verification',
    'bing_site_verification',
    'indexnow_key',
    'ai_train_policy',
] as const;

type AllowedSettingKey = (typeof ALLOWED_SETTING_KEYS)[number];

seoAdmin.use('*', authMiddleware, requireAdmin);

async function loadSeoSettingsMap(DB: D1Database): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    try {
        const res = await DB.prepare(
            `SELECT key, value FROM site_settings WHERE key IN (
                'google_site_verification',
                'naver_site_verification',
                'bing_site_verification',
                'indexnow_key',
                'ai_train_policy',
                'indexnow_last_log'
            )`,
        ).all<{ key: string; value: string | null }>();
        for (const row of res.results || []) {
            if (row?.key) out[row.key] = String(row.value ?? '');
        }
    } catch {
        // 테이블 미존재 등 예외 시 빈 맵 반환
    }
    return out;
}

seoAdmin.get('/overview', async (c) => {
    const DB = c.env.DB;
    const origin = (c.env.SITE_URL || SITE_ORIGIN).replace(/\/$/, '');

    const [
        activeSessionsCnt,
        approvedCoursesCnt,
        portfoliosCnt,
        performanceCnt,
        reviewsCnt,
        faqCnt,
        noticeCnt,
        activeSessionsList,
        portfoliosList,
        settingsMap,
        resolvedKey,
    ] = await Promise.allSettled([
        DB.prepare(`
            SELECT COUNT(*) AS cnt FROM course_sessions s
            WHERE (s.homepage_exposed = 1 OR s.homepage_exposed IS NULL)
              AND ${sqlWhereEffectiveActive('s')}
        `).first<{ cnt?: number }>(),
        DB.prepare('SELECT COUNT(*) AS cnt FROM approved_courses').first<{ cnt?: number }>(),
        DB.prepare("SELECT COUNT(*) AS cnt FROM student_portfolios WHERE status IS NULL OR status = 'published'").first<{ cnt?: number }>(),
        DB.prepare('SELECT COUNT(*) AS cnt FROM education_performance').first<{ cnt?: number }>(),
        DB.prepare("SELECT COUNT(*) AS cnt FROM posts WHERE category = 'review' AND status = 'published' AND author_id IS NOT NULL").first<{ cnt?: number }>(),
        DB.prepare("SELECT COUNT(*) AS cnt FROM posts WHERE category = 'faq' AND status = 'published'").first<{ cnt?: number }>(),
        DB.prepare("SELECT COUNT(*) AS cnt FROM posts WHERE category = 'notice' AND status = 'published'").first<{ cnt?: number }>(),
        DB.prepare(`
            SELECT s.id, a.name AS course_name, s.session_number, s.session_name,
                   s.training_start_date, s.main_slide_image_url, s.course_list_image_url,
                   s.course_detail_description
            FROM course_sessions s
            INNER JOIN approved_courses a ON a.id = s.approved_course_id
            WHERE (s.homepage_exposed = 1 OR s.homepage_exposed IS NULL)
              AND ${sqlWhereEffectiveActive('s')}
            ORDER BY ${sqlOrderHomeCourses('s')}
            LIMIT 100
        `).all<any>(),
        DB.prepare(`
            SELECT id, title, thumbnail_url, description
            FROM student_portfolios
            WHERE status IS NULL OR status = 'published'
            ORDER BY id DESC
            LIMIT 500
        `).all<any>(),
        loadSeoSettingsMap(DB),
        resolveIndexNowKey(c.env, DB),
    ]);

    const settings = settingsMap.status === 'fulfilled' ? settingsMap.value : {};
    const indexNowKey = resolvedKey.status === 'fulfilled' ? resolvedKey.value : '';

    const sessionsMissingDesc: Array<{ id: number; name: string; startDate: string; descLength: number; hasImage: boolean }> = [];
    const sessionsMissingImage: Array<{ id: number; name: string; startDate: string; descLength: number }> = [];
    if (activeSessionsList.status === 'fulfilled') {
        for (const r of activeSessionsList.value.results || []) {
            const name = [r.course_name, r.session_number ? `${r.session_number}회차` : '', r.session_name || '']
                .filter(Boolean).join(' ').replace(/\s+/g, ' ').trim() || `회차 #${r.id}`;
            const startDate = String(r.training_start_date || '').slice(0, 10);
            const hasImage = Boolean(String(r.main_slide_image_url || '').trim() || String(r.course_list_image_url || '').trim());
            const descLength = toPlainMeta(String(r.course_detail_description || ''), 500).length;
            if (descLength < 40 && sessionsMissingDesc.length < 20) {
                sessionsMissingDesc.push({ id: Number(r.id), name, startDate, descLength, hasImage });
            }
            if (!hasImage && sessionsMissingImage.length < 20) {
                sessionsMissingImage.push({ id: Number(r.id), name, startDate, descLength });
            }
        }
    }

    const portfoliosMissingThumb: Array<{
        id: number;
        title: string;
        descLength: number;
        canAutoFix: boolean;
        candidateThumb: string;
    }> = [];
    const portfoliosWeakDesc: Array<{ id: number; title: string; descLength: number; hasThumb: boolean }> = [];
    let portfoliosAutoFixable = 0;
    let portfoliosRelHtml = 0;
    let portfoliosWeakDescCount = 0;
    if (portfoliosList.status === 'fulfilled') {
        for (const p of portfoliosList.value.results || []) {
            const rawThumb = String(p.thumbnail_url || '').trim();
            const isRelThumb = /^(?:\.\.\/|\.\/)+/.test(rawThumb);
            const descHtml = String(p.description || '');
            const descLength = toPlainMeta(descHtml, 500).length;
            const title = String(p.title || `포트폴리오 #${p.id}`).trim();
            if (/\bsrc\s*=\s*["']?(?:\.\.\/|\.\/)+api\/upload\//i.test(descHtml)) {
                portfoliosRelHtml++;
            }
            if (!rawThumb || isRelThumb) {
                const candidateThumb = isRelThumb
                    ? normalizeSiteImageUrl(rawThumb)
                    : extractFirstImageUrl(descHtml);
                const canAutoFix = Boolean(candidateThumb);
                if (canAutoFix) portfoliosAutoFixable++;
                portfoliosMissingThumb.push({
                    id: Number(p.id),
                    title,
                    descLength,
                    canAutoFix,
                    candidateThumb,
                });
            } else if (descLength < 40) {
                portfoliosWeakDescCount++;
                if (portfoliosWeakDesc.length < 20) {
                    portfoliosWeakDesc.push({
                        id: Number(p.id),
                        title,
                        descLength,
                        hasThumb: true,
                    });
                }
            }
        }
    }

    let lastIndexNowLog: Record<string, unknown> | null = null;
    if (settings.indexnow_last_log) {
        try {
            lastIndexNowLog = JSON.parse(settings.indexnow_last_log);
        } catch {
            lastIndexNowLog = null;
        }
    }

    const aiTrainPolicy = settings.ai_train_policy === 'deny' ? 'deny' : 'allow';

    return c.json({
        success: true,
        data: {
            origin,
            stats: {
                staticPathsCount: PUBLIC_PATHS.length,
                activeSessionsCount: activeSessionsCnt.status === 'fulfilled' ? Number(activeSessionsCnt.value?.cnt || 0) : 0,
                approvedCoursesCount: approvedCoursesCnt.status === 'fulfilled' ? Number(approvedCoursesCnt.value?.cnt || 0) : 0,
                portfoliosCount: portfoliosCnt.status === 'fulfilled' ? Number(portfoliosCnt.value?.cnt || 0) : 0,
                performanceCount: performanceCnt.status === 'fulfilled' ? Number(performanceCnt.value?.cnt || 0) : 0,
                approvedReviewsCount: reviewsCnt.status === 'fulfilled' ? Number(reviewsCnt.value?.cnt || 0) : 0,
                faqCount: faqCnt.status === 'fulfilled' ? Number(faqCnt.value?.cnt || 0) : 0,
                noticeCount: noticeCnt.status === 'fulfilled' ? Number(noticeCnt.value?.cnt || 0) : 0,
            },
            audit: {
                sessionsMissingDesc,
                sessionsMissingImage,
                portfoliosMissingThumb,
                portfoliosWeakDesc,
                counts: {
                    sessionsMissingImage: sessionsMissingImage.length,
                    portfoliosMissingThumb: portfoliosMissingThumb.length,
                    portfoliosAutoFixable,
                    portfoliosRelHtml,
                    portfoliosWeakDesc: portfoliosWeakDescCount,
                },
            },
            settings: {
                google_site_verification: settings.google_site_verification || '',
                naver_site_verification: settings.naver_site_verification || '',
                bing_site_verification: settings.bing_site_verification || '',
                indexnow_key: settings.indexnow_key || '',
                ai_train_policy: aiTrainPolicy,
                envHasGoogle: Boolean(c.env.GOOGLE_SITE_VERIFICATION),
                envHasNaver: Boolean(c.env.NAVER_SITE_VERIFICATION),
                envHasBing: Boolean(c.env.BING_SITE_VERIFICATION),
                resolvedIndexNowKey: indexNowKey,
            },
            lastIndexNowLog,
            endpoints: [
                { label: 'robots.txt', path: '/robots.txt', desc: '검색·AI 크롤러 정책' },
                { label: 'sitemap.xml', path: '/sitemap.xml', desc: '전체 웹 사이트맵' },
                { label: 'sitemap-images.xml', path: '/sitemap-images.xml', desc: '이미지 사이트맵' },
                { label: 'rss.xml', path: '/rss.xml', desc: 'RSS 2.0 (네이버/AI 피드)' },
                { label: 'llms.txt', path: '/llms.txt', desc: 'LLM 요약 인덱스 (동적)' },
                { label: 'llms-full.txt', path: '/llms-full.txt', desc: 'LLM 전체 지식 문서' },
                { label: 'ai.txt', path: '/ai.txt', desc: 'AI 인용·접근 정책' },
                ...(indexNowKey ? [{ label: 'IndexNow Key', path: `/${indexNowKey}.txt`, desc: 'IndexNow 소유권 검증 파일' }] : []),
            ],
        },
    });
});

seoAdmin.post('/settings', async (c) => {
    try {
        const body = await c.req.json<Partial<Record<AllowedSettingKey, string>>>();
        const updates: Array<[string, string]> = [];

        for (const key of ALLOWED_SETTING_KEYS) {
            if (body[key] === undefined) continue;
            const val = String(body[key] ?? '').trim();
            if (key === 'indexnow_key' && val && !/^[a-zA-Z0-9-]{8,128}$/.test(val)) {
                return c.json({ success: false, error: 'IndexNow 키는 영문·숫자·하이픈 8~128자여야 합니다.' }, 400);
            }
            if (key === 'ai_train_policy') {
                if (val !== 'allow' && val !== 'deny') {
                    return c.json({ success: false, error: 'ai_train_policy 값은 allow 또는 deny 여야 합니다.' }, 400);
                }
            }
            updates.push([key, val]);
        }

        if (!updates.length) {
            return c.json({ success: false, error: '저장할 설정 항목이 없습니다.' }, 400);
        }

        const stmt = c.env.DB.prepare(`
            INSERT INTO site_settings (key, value, updated_at)
            VALUES (?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(key) DO UPDATE SET
                value = EXCLUDED.value,
                updated_at = CURRENT_TIMESTAMP
        `);
        await c.env.DB.batch(updates.map(([k, v]) => stmt.bind(k, v)));

        return c.json({ success: true, message: 'SEO·GEO 설정이 저장되었습니다.' });
    } catch (e) {
        console.error('POST /api/admin/seo/settings failed:', e);
        return c.json({ success: false, error: '설정 저장 중 오류가 발생했습니다.' }, 500);
    }
});

seoAdmin.post('/indexnow', async (c) => {
    try {
        const body = await c.req.json<{ mode?: 'core' | 'custom'; urls?: string[] }>().catch(() => ({} as { mode?: 'core' | 'custom'; urls?: string[] }));
        const mode = body.mode === 'custom' ? 'custom' : 'core';
        const origin = (c.env.SITE_URL || SITE_ORIGIN).replace(/\/$/, '');
        const key = await resolveIndexNowKey(c.env, c.env.DB);

        let targetUrls: string[] = [];
        if (mode === 'custom') {
            targetUrls = Array.isArray(body.urls)
                ? body.urls.map((u) => String(u || '').trim()).filter(Boolean)
                : [];
            if (!targetUrls.length) {
                return c.json({ success: false, error: '제출할 URL을 1개 이상 입력해 주세요.' }, 400);
            }
        } else {
            targetUrls = [...PUBLIC_PATHS];
            try {
                const sRes = await c.env.DB.prepare(`
                    SELECT s.id FROM course_sessions s
                    WHERE (s.homepage_exposed = 1 OR s.homepage_exposed IS NULL)
                      AND ${sqlWhereEffectiveActive('s')}
                    ORDER BY ${sqlOrderHomeCourses('s')}
                    LIMIT 30
                `).all<{ id: number }>();
                for (const row of sRes.results || []) {
                    targetUrls.push(`/course-sessions/${row.id}`);
                }
            } catch { /* ignore */ }
        }

        const uniqueRequested = [...new Set(targetUrls)];
        const result = await submitIndexNow(origin, key, uniqueRequested);
        const logEntry = {
            timestamp: new Date().toISOString(),
            mode,
            requestedCount: uniqueRequested.length,
            submittedCount: result.submittedCount,
            status: result.status,
            ok: result.ok,
            engine: result.engine || null,
            endpoint: result.endpoint || null,
            attempts: result.attempts || [],
            error: result.error || null,
        };

        try {
            await c.env.DB.prepare(`
                INSERT INTO site_settings (key, value, updated_at)
                VALUES ('indexnow_last_log', ?, CURRENT_TIMESTAMP)
                ON CONFLICT(key) DO UPDATE SET
                    value = EXCLUDED.value,
                    updated_at = CURRENT_TIMESTAMP
            `).bind(JSON.stringify(logEntry)).run();
        } catch { /* ignore */ }

        return c.json({ success: true, data: logEntry });
    } catch (e) {
        console.error('POST /api/admin/seo/indexnow failed:', e);
        return c.json({ success: false, error: 'IndexNow 요청 처리 중 오류가 발생했습니다.' }, 500);
    }
});

seoAdmin.post('/backfill-thumbnails', async (c) => {
    try {
        const DB = c.env.DB;
        let scannedPortfolios = 0;
        let updatedPortfolioThumbnails = 0;
        let normalizedPortfolioHtml = 0;
        let updatedSessionImages = 0;
        let skippedNoImage = 0;
        const updatedPortfolioIds: number[] = [];
        const updatedSessionIds: number[] = [];

        const pfRes = await DB.prepare(`
            SELECT id, thumbnail_url, description
            FROM student_portfolios
            WHERE thumbnail_url IS NULL
               OR TRIM(thumbnail_url) = ''
               OR thumbnail_url LIKE '..%'
               OR thumbnail_url LIKE './%'
               OR description LIKE '%../api/upload/%'
               OR description LIKE '%./api/upload/%'
            ORDER BY id ASC
        `).all<{ id: number; thumbnail_url?: string | null; description?: string | null }>();

        const pfRows = pfRes.results || [];
        scannedPortfolios = pfRows.length;

        for (const row of pfRows) {
            const origThumb = String(row.thumbnail_url || '').trim();
            const origDesc = String(row.description || '');
            const nextDesc = normalizeRelativeUploadSrcsInHtml(origDesc);
            const nextThumb = normalizeSiteImageUrl(origThumb) || extractFirstImageUrl(nextDesc) || '';

            const thumbChanged = Boolean(nextThumb) && nextThumb !== origThumb;
            const htmlChanged = nextDesc !== origDesc;

            if (!nextThumb && !origThumb) {
                skippedNoImage++;
            }

            if (thumbChanged || htmlChanged) {
                await DB.prepare(`
                    UPDATE student_portfolios
                    SET thumbnail_url = ?, description = ?, updated_at = datetime('now')
                    WHERE id = ?
                `).bind(
                    nextThumb || row.thumbnail_url || null,
                    htmlChanged ? nextDesc : (row.description ?? null),
                    row.id,
                ).run();

                if (thumbChanged) updatedPortfolioThumbnails++;
                if (htmlChanged) normalizedPortfolioHtml++;
                updatedPortfolioIds.push(Number(row.id));
            }
        }

        const sessRes = await DB.prepare(`
            SELECT id, course_detail_description
            FROM course_sessions
            WHERE (main_slide_image_url IS NULL OR TRIM(main_slide_image_url) = '')
              AND (course_list_image_url IS NULL OR TRIM(course_list_image_url) = '')
              AND course_detail_description LIKE '%<img%'
            ORDER BY id ASC
        `).all<{ id: number; course_detail_description?: string | null }>();

        for (const row of sessRes.results || []) {
            const candidate = extractFirstImageUrl(row.course_detail_description || '');
            if (!candidate) continue;
            await DB.prepare(`
                UPDATE course_sessions
                SET course_list_image_url = ?
                WHERE id = ?
            `).bind(candidate, row.id).run();
            updatedSessionImages++;
            updatedSessionIds.push(Number(row.id));
        }

        return c.json({
            success: true,
            data: {
                scannedPortfolios,
                updatedPortfolioThumbnails,
                normalizedPortfolioHtml,
                updatedSessionImages,
                skippedNoImage,
                updatedPortfolioIds,
                updatedSessionIds,
            },
        });
    } catch (e) {
        console.error('POST /api/admin/seo/backfill-thumbnails failed:', e);
        return c.json({ success: false, error: '썸네일 자동 보정 중 오류가 발생했습니다.' }, 500);
    }
});

export default seoAdmin;
