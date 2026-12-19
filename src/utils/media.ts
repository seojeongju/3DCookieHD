/**
 * 이미지 URL 정규화 및 HTML 본문 첫 번째 이미지 추출 공용 유틸리티
 * - 상대경로(../api/upload/..., ./api/upload/...)를 사이트 루트 절대경로(/api/upload/...)로 변환
 * - data: URI 이미지는 썸네일 후보에서 제외
 */

export function normalizeSiteImageUrl(raw: string | null | undefined): string {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^data:/i.test(s)) return '';
    if (/^https?:\/\//i.test(s)) return s;
    if (s.startsWith('//')) return `https:${s}`;
    const cleaned = s.replace(/^(?:\.\.\/|\.\/)+/, '');
    if (!cleaned) return '';
    return cleaned.startsWith('/') ? cleaned : `/${cleaned}`;
}

export function extractFirstImageUrl(html: string | null | undefined): string {
    const source = String(html || '');
    if (!source) return '';
    const imgTagRegex = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
    let match: RegExpExecArray | null;
    while ((match = imgTagRegex.exec(source)) !== null) {
        const candidate = match[1] ?? match[2] ?? match[3] ?? '';
        const normalized = normalizeSiteImageUrl(candidate);
        if (normalized) return normalized;
    }
    return '';
}

export function normalizeRelativeUploadSrcsInHtml(html: string | null | undefined): string {
    const source = String(html || '');
    if (!source) return '';
    return source
        .replace(/(\bsrc\s*=\s*")(?:\.\.\/|\.\/)+(api\/upload\/)/gi, '$1/$2')
        .replace(/(\bsrc\s*=\s*')(?:\.\.\/|\.\/)+(api\/upload\/)/gi, '$1/$2')
        .replace(/(\bsrc\s*=\s*)(?:\.\.\/|\.\/)+(api\/upload\/)/gi, '$1/$2');
}
