/**
 * IndexNow 즉시 색인 프로토콜 유틸리티
 * 네이버·Bing·Yandex 등에 신규/변경 URL을 즉시 통보하여 색인 지연을 줄입니다.
 */

export const DEFAULT_INDEXNOW_KEY = 'w3dcookiehd2026indexnowkey898280';
const INDEXNOW_ENDPOINTS: ReadonlyArray<{ name: string; url: string }> = [
    { name: 'naver', url: 'https://searchadvisor.naver.com/indexnow' },
    { name: 'bing', url: 'https://www.bing.com/indexnow' },
    { name: 'indexnow', url: 'https://api.indexnow.org/indexnow' },
    { name: 'yandex', url: 'https://yandex.com/indexnow' },
];
const MAX_URLS_PER_REQUEST = 100;
const REQUEST_TIMEOUT_MS = 4500;

export type IndexNowAttempt = {
    engine: string;
    endpoint: string;
    status: number;
    ok: boolean;
    error?: string;
};

export type IndexNowSubmitResult = {
    ok: boolean;
    status: number;
    submittedCount: number;
    engine?: string;
    endpoint?: string;
    attempts?: IndexNowAttempt[];
    error?: string;
};

/**
 * 우선순위: env.INDEXNOW_KEY -> site_settings('indexnow_key') -> DEFAULT_INDEXNOW_KEY
 */
export async function resolveIndexNowKey(
    env?: { INDEXNOW_KEY?: string },
    db?: D1Database,
): Promise<string> {
    const envKey = String(env?.INDEXNOW_KEY || '').trim();
    if (envKey && /^[a-zA-Z0-9-]{8,128}$/.test(envKey)) {
        return envKey;
    }
    if (db) {
        try {
            const row = await db
                .prepare('SELECT value FROM site_settings WHERE key = ?')
                .bind('indexnow_key')
                .first<{ value?: string | null }>();
            const dbKey = String(row?.value || '').trim();
            if (dbKey && /^[a-zA-Z0-9-]{8,128}$/.test(dbKey)) {
                return dbKey;
            }
        } catch {
            // DB 조회 실패 시 기본 키로 폴백
        }
    }
    return DEFAULT_INDEXNOW_KEY;
}

/**
 * 지정된 경로/URL 목록을 IndexNow API에 일괄 제출합니다.
 * 로컬/프리뷰(.pages.dev) 환경에서는 네트워크 요청을 생략하며, 예외를 외부로 전파하지 않습니다.
 */
export async function submitIndexNow(
    origin: string,
    key: string,
    pathsOrUrls: string[],
): Promise<IndexNowSubmitResult> {
    try {
        const base = String(origin || '').trim().replace(/\/$/, '');
        if (!base) {
            return { ok: false, status: 0, submittedCount: 0, error: 'missing_origin' };
        }
        let parsedOrigin: URL;
        try {
            parsedOrigin = new URL(base);
        } catch {
            return { ok: false, status: 0, submittedCount: 0, error: 'invalid_origin' };
        }

        const host = parsedOrigin.hostname.toLowerCase();
        if (
            host === 'localhost' ||
            host === '127.0.0.1' ||
            host.endsWith('.pages.dev') ||
            host.endsWith('.local')
        ) {
            return { ok: false, status: 0, submittedCount: 0, error: 'skipped_non_production' };
        }

        const cleanKey = String(key || '').trim();
        if (!/^[a-zA-Z0-9-]{8,128}$/.test(cleanKey)) {
            return { ok: false, status: 0, submittedCount: 0, error: 'invalid_key' };
        }

        const seen = new Set<string>();
        const urlList: string[] = [];
        for (const item of pathsOrUrls) {
            const raw = String(item || '').trim();
            if (!raw) continue;
            let fullUrl: string;
            if (/^https?:\/\//i.test(raw)) {
                fullUrl = raw;
            } else {
                fullUrl = `${base}${raw.startsWith('/') ? raw : `/${raw}`}`;
            }
            try {
                const u = new URL(fullUrl);
                if (u.hostname.toLowerCase() !== host) continue;
                const normalized = u.toString();
                if (!seen.has(normalized)) {
                    seen.add(normalized);
                    urlList.push(normalized);
                }
            } catch {
                continue;
            }
            if (urlList.length >= MAX_URLS_PER_REQUEST) break;
        }

        if (urlList.length === 0) {
            return { ok: false, status: 0, submittedCount: 0, error: 'empty_urls' };
        }

        const payloadBody = JSON.stringify({
            host: parsedOrigin.host,
            key: cleanKey,
            keyLocation: `${base}/${cleanKey}.txt`,
            urlList,
        });

        const attempts: IndexNowAttempt[] = [];
        let lastStatus = 0;
        let lastError = 'all_endpoints_failed';
        let saw429 = false;

        for (const ep of INDEXNOW_ENDPOINTS) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
            try {
                const response = await fetch(ep.url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json; charset=utf-8',
                        'User-Agent': '3DCookieHD-IndexNow/1.0 (+https://3dcookiehd.com)',
                    },
                    body: payloadBody,
                    signal: controller.signal,
                });
                const ok = response.status >= 200 && response.status < 300;
                attempts.push({
                    engine: ep.name,
                    endpoint: ep.url,
                    status: response.status,
                    ok,
                    ...(ok ? {} : { error: `http_${response.status}` }),
                });
                if (ok) {
                    return {
                        ok: true,
                        status: response.status,
                        submittedCount: urlList.length,
                        engine: ep.name,
                        endpoint: ep.url,
                        attempts,
                    };
                }
                if (response.status === 429) {
                    saw429 = true;
                }
                lastStatus = response.status;
                lastError = `http_${response.status}`;
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                attempts.push({
                    engine: ep.name,
                    endpoint: ep.url,
                    status: 0,
                    ok: false,
                    error: message,
                });
                lastStatus = 0;
                lastError = message;
            } finally {
                clearTimeout(timer);
            }
        }

        return {
            ok: false,
            status: saw429 ? 429 : lastStatus,
            submittedCount: 0,
            attempts,
            error: saw429 ? 'http_429' : lastError,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return { ok: false, status: 0, submittedCount: 0, error: message };
    }
}
