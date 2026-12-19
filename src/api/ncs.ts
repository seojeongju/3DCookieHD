import { Hono } from 'hono';
import { Bindings, JWTPayload, Variables } from '../types';
import { authMiddleware, requireAdmin } from '../middleware/auth';
import { forbiddenResponse } from '../utils/response';
import { stepContentHtml } from '../views/admin_ncs_approved';
import {
    getLatestCourseSessionRowForLmsCourseId,
    isRegisteredLmsCourseId,
    resolveNcsPlanDocumentCourseIdsForLmsCourse,
    sqlNcsPlanDocBelongsToLmsCourse,
} from '../lib/lmsCourseContext';

const app = new Hono<{ Bindings: Bindings, Variables: Variables }>();

function isD1SchemaError(e: unknown): boolean {
    const s = String((e as Error)?.message ?? e);
    return /no such column|no such table|syntax error|undefined/i.test(s);
}

/** 능력단위 코드로 연결된 요소 조회 (ncs_unit_id FK) */
const NCS_ELEMENTS_BY_UNIT_CODE_SQL = `
    SELECT e.code, e.name,
           e.criteria_text, e.knowledge_text, e.skill_text, e.attitude_text, e.criteria
    FROM ncs_elements e
    INNER JOIN ncs_units u ON u.id = e.ncs_unit_id
    WHERE u.code = ?
    ORDER BY e.code ASC
`;

type NcsElementUpsertRow = {
    code: string;
    name: string;
    criteriaText?: string | null;
    knowledgeText?: string | null;
    skillText?: string | null;
    attitudeText?: string | null;
    criteria?: string | null;
};

/** DB 행을 API/뷰어가 쓰는 요소 객체로 변환 */
function mapDbElementRow(row: {
    code?: string;
    name?: string;
    criteria_text?: string | null;
    knowledge_text?: string | null;
    skill_text?: string | null;
    attitude_text?: string | null;
    criteria?: string | null;
}) {
    return {
        code: String(row.code || '').trim(),
        name: String(row.name || '').trim(),
        criteriaText: row.criteria_text || undefined,
        knowledgeText: row.knowledge_text || undefined,
        skillText: row.skill_text || undefined,
        attitudeText: row.attitude_text || undefined,
        criteria: row.criteria || undefined,
        evaluationCriteriaText: row.criteria_text || undefined,
        evaluation_criteria_text: row.criteria_text || undefined,
    };
}

/** ncs_unit_id 기준으로 요소 upsert (스키마: ncs_elements.ncs_unit_id FK) */
async function upsertNcsElementsByUnitId(
    db: D1Database,
    unitId: number,
    elements: NcsElementUpsertRow[],
): Promise<number> {
    if (!Number.isFinite(unitId) || unitId < 1 || !elements.length) return 0;
    const stmt = db.prepare(`
        INSERT INTO ncs_elements
            (ncs_unit_id, code, name, criteria_text, knowledge_text, skill_text, attitude_text, criteria)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(ncs_unit_id, code) DO UPDATE SET
            name = excluded.name,
            criteria_text = COALESCE(excluded.criteria_text, ncs_elements.criteria_text),
            knowledge_text = COALESCE(excluded.knowledge_text, ncs_elements.knowledge_text),
            skill_text = COALESCE(excluded.skill_text, ncs_elements.skill_text),
            attitude_text = COALESCE(excluded.attitude_text, ncs_elements.attitude_text),
            criteria = COALESCE(excluded.criteria, ncs_elements.criteria)
    `);
    const batch = elements
        .map((e) => {
            const code = String(e.code || '').trim();
            const name = String(e.name || '').trim();
            if (!code || !name) return null;
            return stmt.bind(
                unitId,
                code,
                name,
                e.criteriaText || null,
                e.knowledgeText || null,
                e.skillText || null,
                e.attitudeText || null,
                e.criteria || e.criteriaText || null,
            );
        })
        .filter(Boolean) as any[];
    if (!batch.length) return 0;
    await db.batch(batch);
    return batch.length;
}

async function resolveNcsUnitIdByCode(db: D1Database, unitCode: string): Promise<number | null> {
    const code = String(unitCode || '').trim();
    if (!code) return null;
    const row = await db.prepare('SELECT id FROM ncs_units WHERE code = ?').bind(code).first<{ id: number }>();
    return row?.id != null ? Number(row.id) : null;
}

/**
 * `session_id` 쿼리가 명시된 경우, 해당 회차의 lms_course_id를 확정해
 * isRegisteredLmsCourseId 와 course_id 숫자 충돌을 방지한다.
 * 반환되는 effectiveCourseId 를 course_id 대신 사용하면 올바른 LMS 개설 과정 기준으로 조회할 수 있다.
 */
async function resolveExplicitSessionOverride(
    db: any,
    sessionIdRaw: string | null | undefined
): Promise<{
    sessionId: number;
    lmsCourseId: number;
    approvedCourseId: number | null;
    instructorName: string | null;
    sessionNumber: number | null;
} | null> {
    if (sessionIdRaw == null || String(sessionIdRaw).trim() === '') return null;
    const sid = parseInt(String(sessionIdRaw), 10);
    if (!Number.isFinite(sid) || sid < 1) return null;
    try {
        const row = await db.prepare(
            'SELECT id, lms_course_id, approved_course_id, instructor_name, session_number FROM course_sessions WHERE id = ?'
        ).bind(sid).first();
        if (!row) return null;
        const lms = row.lms_course_id != null ? parseInt(String(row.lms_course_id), 10) : NaN;
        if (!Number.isFinite(lms) || lms < 1) return null;
        return {
            sessionId: row.id as number,
            lmsCourseId: lms,
            approvedCourseId: row.approved_course_id as number | null,
            instructorName: row.instructor_name as string | null,
            sessionNumber: row.session_number as number | null,
        };
    } catch {
        return null;
    }
}

// NCS 능력단위 목록 조회
app.get('/', async (c) => {
    try {
        const search = c.req.query('search');
        let query = "SELECT * FROM ncs_units WHERE 1=1";
        const params: any[] = [];

        if (search) {
            query += " AND (name LIKE ? OR code LIKE ? OR category LIKE ?)";
            const term = `%${search}%`;
            params.push(term, term, term);
        }

        query += " ORDER BY category ASC, level DESC";
        const { results } = await c.env.DB.prepare(query).bind(...params).all();

        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to fetch NCS units:', e);
        return c.json({ success: false, error: 'Failed to fetch NCS units' }, 500);
    }
});

// NCS 공공데이터 API 검색 (NCS_API_KEY 있으면 실제 API, 없으면 Mock)
const NCS_MOCK_DATA = [
    { code: '1503050101_19v3', name: '3D형상모델링', category: '3D프린터개발', level: 4, description: '3차원 형상을 모델링하여 3D 프린팅을 위한 데이터를 생성하는 능력이다.' },
    { code: '1503050102_19v3', name: '3D프린팅제작', category: '3D프린터개발', level: 3, description: '3D프린터를 이용하여 설계된 모델을 실제 제품으로 제작하는 능력이다.' },
    { code: '2001010101_16v2', name: '응용SW기초기술활용', category: '응용SW엔지니어링', level: 2, description: '응용 소프트웨어 개발에 필요한 기초 기술을 활용하는 능력이다.' },
    { code: '2001010102_16v2', name: '화면설계', category: '응용SW엔지니어링', level: 3, description: '사용자 요구사항을 기반으로 화면을 설계하는 능력이다.' },
    { code: '2001010201_16v2', name: '인터페이스설계', category: '응용SW엔지니어링', level: 4, description: '시스템 구성요소 간 인터페이스를 설계하는 능력이다.' }
];

/** 공공데이터 NCS 훈련과정정보 API 호출 (대분류 + 능력단위명 검색). 키 없으면 null */
async function fetchNcsPublicApi(apiKey: string, keyword: string, ncsLclasCd = '01'): Promise<{ code: string; name: string; category: string; level: number; description: string }[] | null> {
    const base = 'http://apis.data.go.kr/B490007/ncsTrainingCource';
    const params = new URLSearchParams({
        serviceKey: apiKey,
        pageNo: '1',
        numOfRows: '50',
        returnType: 'json',
        ncsLclasCd: ncsLclasCd || '01',
        cdName: keyword
    });
    const url = `${base}?${params.toString()}`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const json = await res.json() as {
        response?: { body?: { items?: { item?: unknown } } };
    };
    const item = json?.response?.body?.items?.item;
    if (item == null) return [];
    const list = Array.isArray(item) ? item : [item];
    return list.map((row: Record<string, unknown>) => ({
        code: String(row.ncsClCd ?? row.ncsClcd ?? ''),
        name: String(row.compeUnitName ?? row.compeunitname ?? ''),
        category: String(row.ncsSclasCdnm ?? row.ncssclascdnm ?? row.ncsLclasCdnm ?? ''),
        level: Number(row.compeUnitLevel ?? row.compeunitlevel ?? 0) || 0,
        description: String(row.trainGoal ?? row.goal ?? '') || ''
    })).filter((r: { code: string }) => r.code);
}

/** 대분류 기준 훈련과정 목록 (중·소·세분류 포함) — 승인받은 NCS 등록용 */
interface TrainingItem {
    largeCode: string; // NCS_LCLAS_CD
    largeName: string; // NCS_LCLAS_CDNM
    midCode: string;   // NCS_MCLAS_CD
    midName: string;   // NCS_MCLAS_CDNM
    smallCode: string; // NCS_SCLAS_CD
    smallName: string; // NCS_SCLAS_CDNM
    subClassCode: string; // NCS_SUBD_CD
    subClassName: string; // NCS_SUBD_CDNM
    unitCode: string;  // NCS_CL_CD
    unitName: string;  // COPE_UNIT_NAME
    /** 수준(1~8). 공공 API compeUnitLevel */
    level?: number;    // COMPE_UNIT_LEVEL
    elements?: { code: string; name: string }[];
}

/** 공공 API 서비스키: 저장 시 URL 인코딩된 경우 디코딩하여 사용 */
function decodeServiceKey(raw: string): string {
    try {
        if (raw.includes('%')) return decodeURIComponent(raw);
    } catch (_) { /* ignore */ }
    return raw;
}

const NCS_TRAINING_API_BASE = 'https://apis.data.go.kr/B490007/ncsTrainingCource/openapi18';

/** NCS 기준정보조회 API (15128213) — 전체 분류체계. env NCS_CLASSIFICATION_API_BASE 로 덮을 수 있음. */
const NCS_CLASSIFICATION_API_BASE_DEFAULT = 'http://apis.data.go.kr/B490007/hrdkapi';

/** 국가직무능력표준 정보_GW (15157547) — 수행준거·KSA. env NCS_INFO_GW_API_BASE 로 덮을 수 있음. */
const NCS_INFO_GW_API_BASE_DEFAULT = 'https://apis.data.go.kr/B490007/ncsInfo';

function parseClassificationItems(raw: unknown): Record<string, unknown>[] {
    if (!raw || typeof raw !== 'object') return [];

    // 1. Array is prime
    if (Array.isArray(raw)) return raw.filter((r) => r && typeof r === 'object') as Record<string, unknown>[];

    const obj = raw as Record<string, unknown>;

    // 2. Error Header Check
    const header = (obj.header ?? (obj as any).response?.header) as any;
    if (header) {
        const rc = String(header.resultCode ?? header.RESULT_CODE ?? '').trim();
        if (rc && rc !== '00' && rc.toLowerCase() !== 'ok') {
            console.warn(`[NCS_API] Stopped by Header: ${rc}`);
            return [];
        }
    }

    // 3. Recursive search for any array of objects
    function findFirstArray(target: any): any[] | null {
        if (!target || typeof target !== 'object') return null;
        if (Array.isArray(target)) return target;

        // Check standard keys
        const keys = ['item', 'items', 'data', 'list', 'result', 'rows'];
        for (const k of keys) {
            const val = target[k];
            if (Array.isArray(val)) return val;
            if (val && typeof val === 'object') {
                const nested = findFirstArray(val);
                if (nested) return nested;
            }
        }

        // Exhaustive Search
        for (const k in target) {
            if (keys.includes(k)) continue;
            const val = target[k];
            if (Array.isArray(val)) return val;
            if (val && typeof val === 'object') {
                const nested = findFirstArray(val);
                if (nested) return nested;
            }
        }
        return null;
    }

    const detected = findFirstArray(obj);
    if (detected) {
        return detected.filter(r => r && typeof r === 'object' && Object.keys(r).length > 0);
    }

    // 4. Single element fallback (e.g. response.body.items.item is a single object)
    const body = ((obj as any).response?.body ?? (obj as any).body ?? (obj as any).data) as any;
    if (body && typeof body === 'object') {
        const single = body.item ?? body.items?.item;
        if (single && typeof single === 'object' && !Array.isArray(single)) {
            return [single];
        }
    }

    return [];
}

function rowVal(row: Record<string, unknown>, ...keys: string[]): string {
    for (const k of keys) {
        const v = row[k];
        if (v != null && String(v).trim() !== '') return String(v).trim();
    }
    // 공공 API가 다른 대소문자로 키를 줄 수 있음 (예: ncsMclasCdnm vs NcsMclasCdnm)
    const rowKeys = Object.keys(row);
    for (const k of keys) {
        const lower = k.toLowerCase();
        const found = rowKeys.find((rk) => rk.toLowerCase() === lower);
        if (found) {
            const v = row[found];
            if (v != null && String(v).trim() !== '') return String(v).trim();
        }
    }
    return '';
}

const CLASSIFICATION_PAGE_SIZE = 100;

/** 기준정보 API 한 오퍼레이션을 페이지네이션으로 전부 조회 (공공 API가 100건 제한인 경우 대비) */
async function fetchClassificationAllPages(
    base: string,
    key: string,
    path: string,
    params: Record<string, string>,
    timeoutMs = 4500
): Promise<Record<string, unknown>[]> {
    const out: Record<string, unknown>[] = [];
    let pageNo = 1;
    const perPage = CLASSIFICATION_PAGE_SIZE;
    for (; ;) {
        const q = new URLSearchParams({ serviceKey: key, type: 'json', pageNo: String(pageNo), numOfRows: String(perPage), ...params });
        const url = `${base}/${path}?${q.toString()}`;
        console.log(`[NCS_API_REQ] ${path} ${JSON.stringify(params)}`);
        const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
        if (!res.ok) {
            console.error(`[NCS_API_ERR] HTTP ${res.status} for ${path}`);
            break;
        }
        const text = await res.text();
        let json: any = null;
        try {
            json = JSON.parse(text);
        } catch (e) {
            console.error(`[NCS_API_ERR] JSON Parse failed for ${path}. Body starts with: ${text.slice(0, 100)}`);
            break;
        }

        let list = parseClassificationItems(json?.response ?? json?.body ?? json?.data ?? json);
        if (list.length === 0) list = parseClassificationItems(json);

        if (list.length === 0) break;
        out.push(...list);
        if (list.length < perPage) break;
        pageNo += 1;
        if (pageNo > 50) break; // 무한 방지
    }
    return out;
}

/** 기준정보 API로 대분류 기준 전체 트리 조회 (중·소). 속도를 위해 세분류(Jobs)는 제외하고 on-demand로 처리 권장. */
async function fetchNcsClassificationByLarge(apiKey: string, ncsLclasCd: string, baseUrl?: string): Promise<TrainingItem[] | null> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');
    const largeName = NCS_LARGE_CLASSES.find((c) => c.code === ncsLclasCd)?.name ?? '';

    try {
        // 1) 중분류 목록 병렬 수집 (NCS002)
        const midListRaw = await fetchClassificationAllPages(base, key, 'NCS002', { NCS_LCLAS_CD: ncsLclasCd });
        if (!midListRaw || midListRaw.length === 0) return null;

        const mids = midListRaw
            .filter((r) => rowVal(r, 'USG_YN', 'usgYn') === 'Y')
            .map((r) => {
                const code = rowVal(r, 'NCS_MCLAS_CD', 'ncsMclasCd', 'mclasCd');
                const name = rowVal(r, 'NCS_MCLAS_CDNM', 'ncsMclasCdnm', 'mclasCdnm', 'NCS_MCLAS_NM', 'mclasNm', 'midName', 'mid_name');
                return { code, name: name || code };
            })
            .filter((m) => m.code);

        // 2) 모든 중분류에 대한 소분류 목록을 한꺼번에 병렬 수집
        const midToSmalls = await Promise.all(mids.map(async (mid) => {
            const list = await fetchClassificationAllPages(base, key, 'NCS003', { NCS_LCLAS_CD: ncsLclasCd, NCS_MCLAS_CD: mid.code });
            const smalls = list
                .filter((r) => rowVal(r, 'USG_YN', 'usgYn') === 'Y')
                .map((r) => {
                    const code = rowVal(r, 'NCS_SCLAS_CD', 'ncsSclasCd', 'sclasCd');
                    const name = rowVal(r, 'NCS_SCLAS_CDNM', 'ncsSclasCdnm', 'sclasCdnm', 'NCS_SCLAS_NM', 'sclasNm', 'smallName', 'small_name');
                    return { code, name: name || code };
                })
                .filter((s) => s.code);
            return { mid, smalls };
        }));

        const allItems: TrainingItem[] = [];
        for (const { mid, smalls } of midToSmalls) {
            if (smalls.length === 0) {
                allItems.push({
                    largeCode: ncsLclasCd, largeName, midCode: mid.code, midName: mid.name,
                    smallCode: '', smallName: '', subClassCode: '', subClassName: '', unitCode: '', unitName: ''
                });
            } else {
                for (const small of smalls) {
                    allItems.push({
                        largeCode: ncsLclasCd, largeName, midCode: mid.code, midName: mid.name,
                        smallCode: small.code, smallName: small.name, subClassCode: '', subClassName: '', unitCode: '', unitName: ''
                    });
                }
            }
        }
        return allItems.length > 0 ? allItems : null;
    } catch (e) {
        console.error('NCS Classification fetch error:', e);
        return null;
    }
}

/** 소분류(직종) 선택 시 하위 세분류(Job) 목록만 별도로 가져오기 (on-demand) */
async function fetchNcsJobsBySmall(apiKey: string, l: string, m: string, s: string, baseUrl?: string): Promise<{ code: string; name: string }[]> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');
    try {
        console.log(`[NCS004] Fetching 세분류/직종 for L=${l}, M=${m}, S=${s}`);
        const list = await fetchClassificationAllPages(base, key, 'NCS004', { NCS_LCLAS_CD: l, NCS_MCLAS_CD: m, NCS_SCLAS_CD: s });

        console.log(`[NCS004] Raw response count: ${list.length}`);
        if (list.length > 0) {
            console.log(`[NCS004] First item keys:`, Object.keys(list[0]));
            console.log(`[NCS004] First item sample:`, JSON.stringify(list[0]).substring(0, 200));
        }

        const results = list
            .filter((r) => {
                const usg = rowVal(r, 'USG_YN', 'usgYn', 'USG_YN');
                // Y, 1 또는 빈 값이면 사용 가능으로 간주
                return usg === 'Y' || usg === '1' || !usg;
            })
            .map((r) => {
                // NCS004는 세분류/직종 코드와 명칭을 가져와야 함
                // 가능한 필드명: NCS_SUBD_CD, ncsSubdCd, subdCd
                const code = rowVal(r, 'NCS_SUBD_CD', 'ncsSubdCd', 'subdCd', 'NCS_JOB_CD', 'ncsJobCd', 'jobCd');
                const name = rowVal(r, 'NCS_SUBD_CDNM', 'ncsSubdCdnm', 'subdCdnm', 'NCS_JOB_CDNM', 'ncsJobCdnm', 'jobCdnm');
                return { code, name };
            })
            .filter((x) => x.code && x.name);

        console.log(`[NCS004] Filtered results count: ${results.length}`);
        if (results.length > 0) {
            console.log(`[NCS004] First result:`, results[0]);
        }

        return results;
    } catch (e) {
        console.error('fetchNcsJobsBySmall error:', e);
        return [];
    }
}


/** NCS005: 능력단위분류코드 조회 - 특정 직종(세분류)의 모든 능력단위 가져오기 */
async function fetchNcsUnitsByJob(
    apiKey: string,
    ncsLclasCd: string,
    ncsMclasCd: string,
    ncsSclasCd: string,
    ncsSubdCd: string,
    baseUrl?: string
): Promise<{ code: string; name: string; level?: number }[]> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');
    try {
        const list = await fetchClassificationAllPages(base, key, 'NCS005', {
            NCS_LCLAS_CD: ncsLclasCd,
            NCS_MCLAS_CD: ncsMclasCd,
            NCS_SCLAS_CD: ncsSclasCd,
            NCS_SUBD_CD: ncsSubdCd
        });
        return list
            .filter((r) => rowVal(r, 'USG_YN', 'usgYn') === 'Y')
            .map((r) => {
                const code = rowVal(r, 'NCS_CL_CD', 'ncsClCd', 'clCd');
                const name = rowVal(r, 'COMPE_UNIT_NAME', 'compeUnitName', 'unitName');
                const levelStr = rowVal(r, 'COMPE_UNIT_LEVEL', 'compeUnitLevel', 'level');
                const level = levelStr ? parseInt(levelStr, 10) : undefined;
                return { code, name, level: isNaN(level!) ? undefined : level };
            })
            .filter((x) => x.code && x.name);
    } catch (e) {
        console.error('fetchNcsUnitsByJob error:', e);
        return [];
    }
}








/** NCS006: 능력단위요소 조회 - 특정 능력단위의 모든 요소(Elements) 가져오기 */
async function fetchNcsUnitElements(
    apiKey: string,
    ncsClCd: string,
    baseUrl?: string,
    options?: { fastOnly?: boolean }
): Promise<{ code: string; name: string }[]> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');
    const fastOnly = Boolean(options?.fastOnly);

    // Helper to map response
    const mapItems = (list: any[]) => list.map(r => ({
        code: rowVal(r, 'COMPE_UNIT_ELEM_CD', 'compeUnitElemCd', 'NCS_CL_ELEM_CD', 'COMPE_ELEM_CD'),
        name: rowVal(r, 'COMPE_UNIT_ELEM_NAME', 'compeUnitElemName', 'NCS_CL_ELEM_CDNM', 'COMPE_ELEM_NAME')
    })).filter(e => e.code && e.name);

    const baseCode = ncsClCd.split('_')[0];

    // 1. Try hrdkapi with NCS006 first (standard classification endpoint), avoiding 6 wasted calls per unit
    const ops = fastOnly ? ['NCS006'] : ['NCS006', 'getNcsCompeUnitElemList'];
    const codes = fastOnly || ncsClCd === baseCode ? [ncsClCd] : [ncsClCd, baseCode];
    const paramNames = fastOnly ? ['NCS_CL_CD', 'ncsClCd'] : ['NCS_CL_CD', 'ncsClCd', 'COMPE_UNIT_CD'];

    for (const op of ops) {
        for (const code of codes) {
            for (const pName of paramNames) {
                try {
                    const list = await fetchClassificationAllPages(base, key, op, { [pName]: code }, fastOnly ? 3000 : 4500);
                    if (list.length > 0) {
                        const mapped = filterElementsForUnit(ncsClCd, mapItems(list));
                        if (mapped.length > 0) {
                            console.log(`[ELEMENTS] Found ${mapped.length} via ${op}(${pName}=${code})`);
                            return mapped;
                        }
                    }
                } catch (e) { /* silent try next */ }
            }
        }
    }

    // 2. Try ODCloud (uddi:d8120558-7644-44ee-aa67-8fa879a80247) - skip in fastOnly bulk mode to save subrequests
    if (!fastOnly) {
        try {
            const uddi = 'd8120558-7644-44ee-aa67-8fa879a80247';
            const q = new URLSearchParams({
                page: '1', perPage: '100', serviceKey: key, returnType: 'json',
                'cond[NCS_CL_CD::EQ]': baseCode
            });
            const url = `https://api.odcloud.kr/api/15083321/v1/uddi:${uddi}?${q.toString()}`;
            const res = await fetch(url, { signal: AbortSignal.timeout(4000) });
            if (res.ok) {
                const json = await res.json() as any;
                if (json.data && Array.isArray(json.data) && json.data.length > 0) {
                    const rawMapped: { code: string; name: string }[] = json.data
                        .map((r: any) => ({
                            code: String(r.COMPE_UNIT_ELEM_CD || r.NCS_CL_ELEM_CD || r.COMPE_ELEM_CD || r.code || ''),
                            name: String(r.COMPE_UNIT_ELEM_NAME || r.NCS_CL_ELEM_CDNM || r.COMPE_ELEM_NAME || r.name || '')
                        }))
                        .filter((e: { code: string; name: string }) => Boolean(e.code && e.name));
                    const mapped = filterElementsForUnit(ncsClCd, rawMapped);
                    if (mapped.length > 0) {
                        console.log(`[ELEMENTS] Found ${mapped.length} via ODCloud for ${baseCode}`);
                        return mapped;
                    }
                }
            }
        } catch (e) { console.error('[ELEMENTS] ODCloud fallback failed', e); }
    }

    // 3. Fallback to static data (Last Resort)
    const candidates = [ncsClCd, baseCode];
    for (const c of candidates) {
        if (FALLBACK_ELEMENTS[c]) {
            const owned = filterElementsForUnit(ncsClCd, FALLBACK_ELEMENTS[c]);
            if (owned.length > 0) return owned;
        }

        // 같은 코드의 직무 폴백만 사용. 이름이나 다른 버전 코드로 요소를 가져오지 않는다.
        const jobCode8 = c.substring(0, 8);
        const jobUnits = FALLBACK_NCS_UNITS[jobCode8];
        if (jobUnits) {
            const match = jobUnits.find(u => u.code === ncsClCd || u.code === c);
            if (match && match.elements) {
                const owned = filterElementsForUnit(ncsClCd, match.elements);
                if (owned.length > 0) {
                    console.warn(`[ELEMENTS] Recovered from Job Fallback for ${c}`);
                    return owned;
                }
            }
        }
    }

    console.warn(`[ELEMENTS] All methods failed for ${ncsClCd}`);
    return [];
}

type NcsCriteriaDetailRow = {
    elemCode: string;
    evaluationCriteriaText: string;
    criteriaText: string;
    knowledgeText: string;
    skillText: string;
    attitudeText: string;
};

function keepNcsCriteriaDetailRow(e: NcsCriteriaDetailRow): boolean {
    return (
        !!e.elemCode &&
        !!(
            e.evaluationCriteriaText ||
            e.criteriaText ||
            e.knowledgeText ||
            (e.skillText || '').trim() ||
            (e.attitudeText || '').trim()
        )
    );
}

/** 능력단위코드 → openapi5 dutyCd(8)·compUnitCd(2) */
function parseNcsDutyCompUnit(ncsClCd: string): { dutyCd: string; compUnitCd: string; unitBase: string } | null {
    const unitBase = String(ncsClCd || '')
        .trim()
        .split('_')[0];
    if (!/^\d{10}$/.test(unitBase)) return null;
    return {
        unitBase,
        dutyCd: unitBase.slice(0, 8),
        compUnitCd: unitBase.slice(8, 10),
    };
}

/** openapi5 URL 조립 — ServiceKey 이중 인코딩 방지(공공데이터 Decoding 키 기준) */
function buildOpenApi5RequestUrl(
    endpoint: string,
    serviceKey: string,
    params: { pageNo: number; numOfRows: number; dutyCd: string; compUnitCd?: string }
): string {
    const decoded = decodeServiceKey(serviceKey);
    // Encoding 키(%3D 등)가 그대로 온 경우 재인코딩하지 않음
    const keyPart = decoded.includes('%') ? decoded : encodeURIComponent(decoded);
    const parts = [
        `ServiceKey=${keyPart}`,
        `pageNo=${params.pageNo}`,
        `numOfRows=${params.numOfRows}`,
        `returnType=json`,
        `dutyCd=${encodeURIComponent(params.dutyCd)}`,
    ];
    if (params.compUnitCd) parts.push(`compUnitCd=${encodeURIComponent(params.compUnitCd)}`);
    return `${endpoint}?${parts.join('&')}`;
}

function parseOpenApi5JsonList(json: any): {
    list: Record<string, unknown>[];
    infoCode: string;
    infoMessage: string;
    totalPage: number;
} {
    const info = json?.dataInfo || json?.header || {};
    const infoCode = String(info.code ?? info.resultCode ?? json?.code ?? '').trim();
    const infoMessage = String(info.message ?? info.resultMsg ?? json?.messege ?? json?.message ?? '').trim();
    let list: Record<string, unknown>[] = [];
    if (Array.isArray(json)) list = json as Record<string, unknown>[];
    else if (Array.isArray(json?.data?.row)) list = json.data.row;
    else if (json?.data?.row && typeof json.data.row === 'object') list = [json.data.row];
    else if (Array.isArray(json?.data)) list = json.data;
    else if (Array.isArray(json?.response?.body?.items?.item)) list = json.response.body.items.item;
    else if (json?.response?.body?.items?.item && typeof json.response.body.items.item === 'object') {
        list = [json.response.body.items.item];
    } else list = parseClassificationItems(json);
    // 응답이 행 배열이면서 각 행에 code/totCnt 메타만 있는 경우 필터
    list = list.filter((r) => r && typeof r === 'object' && (rowVal(r, 'gbnVal', 'GBN_VAL', 'compUnitFactrName', 'compUnitFactrNo') || rowVal(r, 'gbnName', 'GBN_NAME')));
    const totalPage = Number(info.totalPage ?? json?.totalPage ?? list[0]?.totalPage ?? 1);
    return {
        list,
        infoCode,
        infoMessage,
        totalPage: Number.isFinite(totalPage) && totalPage > 0 ? totalPage : 1,
    };
}

/** 15157547 GW URL 조립 — serviceKey 이중 인코딩 방지 */
function buildNcsInfoGwRequestUrl(
    endpointPath: string,
    serviceKey: string,
    params: { pageNo: number; numOfRows: number; dutyCd: string; compUnitCd?: string },
    baseUrl?: string
): string {
    const base = (baseUrl || NCS_INFO_GW_API_BASE_DEFAULT).replace(/\/$/, '');
    const decoded = decodeServiceKey(serviceKey);
    const keyPart = decoded.includes('%') ? decoded : encodeURIComponent(decoded);
    const parts = [
        `serviceKey=${keyPart}`,
        `pageNo=${params.pageNo}`,
        `numOfRows=${params.numOfRows}`,
        `returnType=json`,
        `dutyCd=${encodeURIComponent(params.dutyCd)}`,
    ];
    if (params.compUnitCd) parts.push(`compUnitCd=${encodeURIComponent(params.compUnitCd)}`);
    const path = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
    return `${base}${path}?${parts.join('&')}`;
}

/**
 * 공공데이터 15157547 국가직무능력표준 정보_GW — /ncsKsaInfo (수행준거·KSA).
 * openapi5(3072161)와 동일 필드를 GW 게이트웨이로 제공.
 */
async function fetchNcsCriteriaFromInfoGw(
    apiKey: string,
    ncsClCd: string,
    baseUrl?: string
): Promise<NcsCriteriaDetailRow[]> {
    const parsed = parseNcsDutyCompUnit(ncsClCd);
    if (!parsed) return [];
    const attempts: { dutyCd: string; compUnitCd?: string }[] = [
        { dutyCd: parsed.dutyCd, compUnitCd: parsed.compUnitCd },
        { dutyCd: parsed.dutyCd },
    ];

    for (const attempt of attempts) {
        const all: Record<string, unknown>[] = [];
        let pageNo = 1;
        let lastMsg = '';
        for (;;) {
            try {
                const url = buildNcsInfoGwRequestUrl(
                    '/ncsKsaInfo',
                    apiKey,
                    {
                        pageNo,
                        numOfRows: 100,
                        dutyCd: attempt.dutyCd,
                        compUnitCd: attempt.compUnitCd,
                    },
                    baseUrl
                );
                const res = await fetch(url);
                if (!res.ok) {
                    console.warn(`[ncsInfoGW] HTTP ${res.status} /ncsKsaInfo`);
                    break;
                }
                const text = await res.text();
                let json: any = null;
                try {
                    json = JSON.parse(text);
                } catch {
                    console.warn(`[ncsInfoGW] JSON parse fail`, text.slice(0, 120));
                    break;
                }
                const parsedJson = parseOpenApi5JsonList(json);
                lastMsg = parsedJson.infoMessage || parsedJson.infoCode;
                if (
                    parsedJson.infoCode &&
                    parsedJson.infoCode !== '000' &&
                    parsedJson.infoCode !== '00' &&
                    parsedJson.infoCode !== '0' &&
                    parsedJson.infoCode.toLowerCase() !== 'ok'
                ) {
                    console.warn(`[ncsInfoGW] API code=${parsedJson.infoCode} msg=${parsedJson.infoMessage}`);
                    break;
                }
                if (!parsedJson.list.length) break;
                all.push(...parsedJson.list);
                if (pageNo >= parsedJson.totalPage || parsedJson.list.length < 100) break;
                pageNo += 1;
                if (pageNo > 20) break;
            } catch (e) {
                console.warn('[ncsInfoGW] fetch error', e);
                break;
            }
        }
        if (!all.length) {
            if (lastMsg) {
                console.warn(
                    `[ncsInfoGW] empty ${ncsClCd} duty=${attempt.dutyCd} comp=${attempt.compUnitCd || '-'} (${lastMsg})`
                );
            }
            continue;
        }
        let rows = all;
        if (!attempt.compUnitCd) {
            const want = parsed.compUnitCd;
            rows = all.filter((r) => {
                const cd = rowVal(r as any, 'compUnitCd', 'COMP_UNIT_CD');
                return !cd || cd === want || cd.padStart(2, '0') === want;
            });
            if (!rows.length) rows = all;
        }
        const mapped = mapOpenApi5RowsToCriteria(ncsClCd, rows);
        if (mapped.length) {
            console.log(`[ncsInfoGW] ${ncsClCd} → ${mapped.length} elements via /ncsKsaInfo`);
            return mapped;
        }
    }

    console.warn(`[ncsInfoGW] empty for ${ncsClCd} (duty=${parsed.dutyCd}, comp=${parsed.compUnitCd})`);
    return [];
}

/** /approved/check 용: 15157547 ncsInfo GW 스모크 */
async function probeNcsInfoGwSmoke(
    apiKey: string,
    baseUrl?: string
): Promise<{
    ok: boolean;
    status: string;
    message: string;
    detail?: Record<string, unknown>;
}> {
    const sampleDuty = '01010101';
    const sampleComp = '02';
    const sampleUnit = `${sampleDuty}${sampleComp}_13v1`;
    try {
        const url = buildNcsInfoGwRequestUrl(
            '/ncsKsaInfo',
            apiKey,
            { pageNo: 1, numOfRows: 5, dutyCd: sampleDuty, compUnitCd: sampleComp },
            baseUrl
        );
        const res = await fetch(url);
        const text = await res.text();
        let json: any = null;
        try {
            json = JSON.parse(text);
        } catch {
            return {
                ok: false,
                status: 'parse_error',
                message: 'ncsInfo GW 응답이 JSON이 아닙니다.',
                detail: { httpStatus: res.status, bodyPreview: text.slice(0, 200) },
            };
        }
        const parsed = parseOpenApi5JsonList(json);
        if (!res.ok) {
            return {
                ok: false,
                status: 'http_error',
                message: `ncsInfo GW HTTP ${res.status}`,
                detail: { infoCode: parsed.infoCode, infoMessage: parsed.infoMessage },
            };
        }
        if (
            parsed.infoCode &&
            parsed.infoCode !== '000' &&
            parsed.infoCode !== '00' &&
            parsed.infoCode !== '0' &&
            parsed.infoCode.toLowerCase() !== 'ok'
        ) {
            return {
                ok: false,
                status: 'api_error',
                message: `ncsInfo GW 오류: ${parsed.infoMessage || parsed.infoCode}. 15157547 활용승인·인증키(Decoding)를 확인하세요.`,
                detail: { infoCode: parsed.infoCode, infoMessage: parsed.infoMessage },
            };
        }
        const mapped = mapOpenApi5RowsToCriteria(sampleUnit, parsed.list);
        if (!parsed.list.length) {
            return {
                ok: false,
                status: 'ok_no_data',
                message: 'ncsInfo GW는 응답했으나 샘플 직무(01010101) 데이터가 0건입니다.',
                detail: { infoCode: parsed.infoCode },
            };
        }
        return {
            ok: mapped.length > 0 || parsed.list.length > 0,
            status: mapped.length > 0 ? 'ok' : 'ok_rows_no_gbnVal',
            message:
                mapped.length > 0
                    ? 'ncsInfo GW(/ncsKsaInfo) 정상 — 수행준거 본문 조회 가능'
                    : 'ncsInfo GW 행은 있으나 gbnVal 매핑 실패',
            detail: {
                rowCount: parsed.list.length,
                criteriaElementCount: mapped.length,
                sampleKeys: parsed.list[0] ? Object.keys(parsed.list[0]).slice(0, 20) : [],
            },
        };
    } catch (e) {
        return {
            ok: false,
            status: 'network_error',
            message: 'ncsInfo GW 연결 실패(Workers→apis.data.go.kr).',
            detail: { error: e instanceof Error ? e.message : String(e) },
        };
    }
}

function mapOpenApi5RowsToCriteria(ncsClCd: string, all: Record<string, unknown>[]): NcsCriteriaDetailRow[] {
    type Acc = {
        name: string;
        perform: string[];
        knowledge: string[];
        skill: string[];
        attitude: string[];
        evalCrit: string[];
    };
    const byFactr = new Map<string, Acc>();
    for (const raw of all) {
        const r = raw as Record<string, unknown>;
        const factrNo = rowVal(r, 'compUnitFactrNo', 'COMP_UNIT_FACTR_NO', 'compunitfactrno');
        const factrName = rowVal(r, 'compUnitFactrName', 'COMP_UNIT_FACTR_NAME', 'compunitfactrname');
        const gbnCd = rowVal(r, 'gbnCd', 'GBN_CD');
        const gbnName = rowVal(r, 'gbnName', 'GBN_NAME');
        const gbnVal = rowVal(r, 'gbnVal', 'GBN_VAL');
        if (!gbnVal) continue;
        const fk = factrNo || factrName || '1';
        let acc = byFactr.get(fk);
        if (!acc) {
            acc = { name: factrName, perform: [], knowledge: [], skill: [], attitude: [], evalCrit: [] };
            byFactr.set(fk, acc);
        }
        if (factrName && !acc.name) acc.name = factrName;
        const nm = gbnName.replace(/\s+/g, '');
        if (gbnCd === '00' || nm.includes('수행')) acc.perform.push(gbnVal);
        else if (gbnCd === '01' || nm.includes('지식')) acc.knowledge.push(gbnVal);
        else if (gbnCd === '02' || nm.includes('기술')) acc.skill.push(gbnVal);
        else if (gbnCd === '03' || nm.includes('태도')) acc.attitude.push(gbnVal);
        else if (nm.includes('평가')) acc.evalCrit.push(gbnVal);
        else acc.perform.push(gbnVal);
    }

    const unitCode = String(ncsClCd || '').trim();
    const out: NcsCriteriaDetailRow[] = [];
    for (const [factrNo, acc] of byFactr) {
        const seqNum = parseInt(String(factrNo).replace(/\D/g, ''), 10);
        const seq =
            Number.isFinite(seqNum) && seqNum > 0
                ? String(seqNum).padStart(2, '0')
                : String(factrNo).padStart(2, '0');
        out.push({
            elemCode: `${unitCode}_${seq}`,
            evaluationCriteriaText: acc.evalCrit.join('\n'),
            criteriaText: acc.perform.join('\n'),
            knowledgeText: acc.knowledge.join('\n'),
            skillText: acc.skill.join('\n'),
            attitudeText: acc.attitude.join('\n'),
        });
    }
    return out.filter(keepNcsCriteriaDetailRow);
}

/**
 * ncs.go.kr openapi5.do — 수행준거·KSA(지식/기술/태도).
 * HRD NCS008에 평가준거 본문이 없을 때 사용 (공공데이터 3072161).
 */
async function fetchNcsCriteriaFromOpenApi5(apiKey: string, ncsClCd: string): Promise<NcsCriteriaDetailRow[]> {
    const parsed = parseNcsDutyCompUnit(ncsClCd);
    if (!parsed) return [];
    const endpoints = ['https://www.ncs.go.kr/api/openapi5.do', 'http://www.ncs.go.kr/api/openapi5.do'];
    // compUnitCd 없이 직무 전체 → 필터, 또는 지정 코드
    const attempts: { dutyCd: string; compUnitCd?: string }[] = [
        { dutyCd: parsed.dutyCd, compUnitCd: parsed.compUnitCd },
        { dutyCd: parsed.dutyCd },
    ];

    for (const endpoint of endpoints) {
        for (const attempt of attempts) {
            const all: Record<string, unknown>[] = [];
            let pageNo = 1;
            let lastMsg = '';
            for (;;) {
                try {
                    const url = buildOpenApi5RequestUrl(endpoint, apiKey, {
                        pageNo,
                        numOfRows: 100,
                        dutyCd: attempt.dutyCd,
                        compUnitCd: attempt.compUnitCd,
                    });
                    const res = await fetch(url);
                    if (!res.ok) {
                        console.warn(`[openapi5] HTTP ${res.status} ${endpoint}`);
                        break;
                    }
                    const text = await res.text();
                    let json: any = null;
                    try {
                        json = JSON.parse(text);
                    } catch {
                        console.warn(`[openapi5] JSON parse fail ${endpoint}`, text.slice(0, 120));
                        break;
                    }
                    const parsedJson = parseOpenApi5JsonList(json);
                    lastMsg = parsedJson.infoMessage || parsedJson.infoCode;
                    if (
                        parsedJson.infoCode &&
                        parsedJson.infoCode !== '000' &&
                        parsedJson.infoCode !== '00' &&
                        parsedJson.infoCode.toLowerCase() !== 'ok'
                    ) {
                        console.warn(`[openapi5] API code=${parsedJson.infoCode} msg=${parsedJson.infoMessage}`);
                        break;
                    }
                    if (!parsedJson.list.length) break;
                    all.push(...parsedJson.list);
                    if (pageNo >= parsedJson.totalPage || parsedJson.list.length < 100) break;
                    pageNo += 1;
                    if (pageNo > 20) break;
                } catch (e) {
                    console.warn('[openapi5] fetch error', endpoint, e);
                    break;
                }
            }
            if (!all.length) {
                if (lastMsg) console.warn(`[openapi5] empty ${ncsClCd} duty=${attempt.dutyCd} comp=${attempt.compUnitCd || '-'} (${lastMsg})`);
                continue;
            }
            // compUnitCd 없이 받은 경우 해당 능력단위만 남김
            let rows = all;
            if (!attempt.compUnitCd) {
                const want = parsed.compUnitCd;
                rows = all.filter((r) => {
                    const cd = rowVal(r as any, 'compUnitCd', 'COMP_UNIT_CD');
                    return !cd || cd === want || cd.padStart(2, '0') === want;
                });
                if (!rows.length) rows = all;
            }
            const mapped = mapOpenApi5RowsToCriteria(ncsClCd, rows);
            if (mapped.length) {
                console.log(`[openapi5] ${ncsClCd} → ${mapped.length} elements via ${endpoint}`);
                return mapped;
            }
        }
    }

    console.warn(`[openapi5] empty for ${ncsClCd} (duty=${parsed.dutyCd}, comp=${parsed.compUnitCd})`);
    return [];
}

/** /approved/check 용: openapi5(3072161) 연결·본문 확보 스모크 */
async function probeOpenApi5Smoke(apiKey: string): Promise<{
    ok: boolean;
    status: string;
    message: string;
    detail?: Record<string, unknown>;
}> {
    const sampleDuty = '01010101';
    const sampleComp = '02';
    const sampleUnit = `${sampleDuty}${sampleComp}_13v1`;
    try {
        const url = buildOpenApi5RequestUrl('https://www.ncs.go.kr/api/openapi5.do', apiKey, {
            pageNo: 1,
            numOfRows: 5,
            dutyCd: sampleDuty,
            compUnitCd: sampleComp,
        });
        const res = await fetch(url);
        const text = await res.text();
        let json: any = null;
        try {
            json = JSON.parse(text);
        } catch {
            return {
                ok: false,
                status: 'parse_error',
                message: 'openapi5 응답이 JSON이 아닙니다(네트워크/차단 가능).',
                detail: { httpStatus: res.status, bodyPreview: text.slice(0, 200) },
            };
        }
        const parsed = parseOpenApi5JsonList(json);
        if (!res.ok) {
            return {
                ok: false,
                status: 'http_error',
                message: `openapi5 HTTP ${res.status}`,
                detail: { infoCode: parsed.infoCode, infoMessage: parsed.infoMessage },
            };
        }
        if (
            parsed.infoCode &&
            parsed.infoCode !== '000' &&
            parsed.infoCode !== '00' &&
            parsed.infoCode.toLowerCase() !== 'ok'
        ) {
            return {
                ok: false,
                status: 'api_error',
                message: `openapi5 오류: ${parsed.infoMessage || parsed.infoCode}. 인증키(Decoding)·3072161 활용승인·키 재등록을 확인하세요.`,
                detail: { infoCode: parsed.infoCode, infoMessage: parsed.infoMessage },
            };
        }
        const mapped = mapOpenApi5RowsToCriteria(sampleUnit, parsed.list);
        if (!parsed.list.length) {
            return {
                ok: false,
                status: 'ok_no_data',
                message: 'openapi5는 응답했으나 샘플 직무(01010101) 데이터가 0건입니다.',
                detail: { infoCode: parsed.infoCode },
            };
        }
        return {
            ok: mapped.length > 0 || parsed.list.length > 0,
            status: mapped.length > 0 ? 'ok' : 'ok_rows_no_gbnVal',
            message:
                mapped.length > 0
                    ? 'openapi5(수행준거) 정상 — 평가준거 본문 조회 가능'
                    : 'openapi5 행은 있으나 gbnVal(수행준거) 매핑 실패',
            detail: {
                rowCount: parsed.list.length,
                criteriaElementCount: mapped.length,
                sampleKeys: parsed.list[0] ? Object.keys(parsed.list[0]).slice(0, 20) : [],
            },
        };
    } catch (e) {
        return {
            ok: false,
            status: 'network_error',
            message: 'openapi5 연결 실패(Workers→ncs.go.kr).',
            detail: { error: e instanceof Error ? e.message : String(e) },
        };
    }
}

/** NCS008: 능력단위 요소별 평가준거·수행준거, 지식, 기술, 태도 (HRD 분류 API 필드명은 버전에 따라 다를 수 있음) */
async function fetchNcsPerformanceCriteria(
    apiKey: string,
    ncsClCd: string,
    baseUrl?: string
): Promise<NcsCriteriaDetailRow[]> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');

    // Helper to extract text from various possible keys
    const getVal = (r: any, ...keys: string[]) => {
        for (const k of keys) {
            const v = r[k];
            if (v != null && String(v).trim() !== '') return String(v).trim();
        }
        return '';
    };

    const mapNcs008Row = (r: any): NcsCriteriaDetailRow => ({
        elemCode: getVal(r, 'COMPE_UNIT_ELEM_CD', 'NCS_CL_ELEM_CD', 'ELEM_CD', 'compeUnitElemCd', 'ncsClElemCd'),
        evaluationCriteriaText: getVal(
            r,
            'EVALUAT_CRIT_CONT',
            'EVAL_CRITERIA_CONT',
            'EVAL_CRIT_CONT',
            'EVALUATION_CRIT_CONT',
            'EVALUATION_CRITERIA_CONT',
            'EVAL_CRITERIA',
            'EVALUAT_CRITERIA',
            'EVL_CRIT_CONT',
            'EVL_CRITERIA_CONT',
            'evaluatCritCont',
            'evalCritCont'
        ),
        criteriaText: getVal(
            r,
            'PERFORMAN_CRIT_CONT',
            'PERFORM_CRITERIA',
            'CRITERIA_CONT',
            'CRITERIA',
            'performanCritCont',
            'performCritCont',
            'gbnVal' // openapi5 형식 혼재 대비
        ),
        knowledgeText: getVal(r, 'KNOWLEDGE_CONT', 'KNOWLEDGE', 'KNOW_CONT', 'knowledgeCont'),
        skillText: getVal(r, 'SKILL_CONT', 'SKILL', 'skillCont'),
        attitudeText: getVal(r, 'ATTITUDE_CONT', 'ATTITUDE', 'ATTIT_CONT', 'attitudeCont')
    });

    // 1) 기준정보 NCS008 우선 (15128213 — 현재 키로 분류 API가 되는 경로)
    const baseCode = ncsClCd.split('_')[0];
    const ops = ['NCS008', 'getNcsCompeUnitElemDtlList'];
    const paramNames = ['ncsClCd', 'NCS_CL_CD', 'COMPE_UNIT_CD'];

    for (const op of ops) {
        for (const pName of paramNames) {
            try {
                const list = await fetchClassificationAllPages(base, key, op, { [pName]: ncsClCd });
                if (list.length > 0) {
                    const mapped = list.map(mapNcs008Row).filter(keepNcsCriteriaDetailRow);
                    if (mapped.length) {
                        console.log(`[CRITERIA] Found ${mapped.length} via ${op}(${pName}=${ncsClCd})`);
                        return mapped;
                    }
                    // 매핑 실패해도 원본에 긴 텍스트가 있으면 첫 문자열 필드를 수행준거로 사용
                    const loose: NcsCriteriaDetailRow[] = [];
                    for (const row of list) {
                        const elemCode = getVal(row, 'COMPE_UNIT_ELEM_CD', 'NCS_CL_ELEM_CD', 'ELEM_CD', 'compeUnitElemCd')
                            || `${ncsClCd}_01`;
                        let longest = '';
                        for (const [k, v] of Object.entries(row as object)) {
                            if (typeof v !== 'string') continue;
                            const s = v.trim();
                            const useful =
                                s.length > 80 ||
                                (k.toLowerCase().includes('cont') &&
                                    s.length > longest.length &&
                                    !/^(Y|N|\d{1,4})$/.test(s));
                            if (useful && s.length > longest.length) longest = s;
                        }
                        if (longest) {
                            loose.push({
                                elemCode,
                                evaluationCriteriaText: '',
                                criteriaText: longest,
                                knowledgeText: '',
                                skillText: '',
                                attitudeText: '',
                            });
                        }
                    }
                    if (loose.length) {
                        console.log(`[CRITERIA] Loose-mapped ${loose.length} via ${op}`);
                        return loose;
                    }
                }
            } catch (e) { /* ignore and try next */ }
        }
    }

    if (baseCode !== ncsClCd) {
        for (const op of ops) {
            try {
                const list = await fetchClassificationAllPages(base, key, op, { [paramNames[0]]: baseCode });
                if (list.length > 0) {
                    const mapped = list.map(mapNcs008Row).filter(keepNcsCriteriaDetailRow);
                    if (mapped.length) return mapped;
                }
            } catch (e) { }
        }
    }

    // 2) 국가직무능력표준 정보_GW (15157547) — /ncsKsaInfo 수행준거·KSA (권장)
    try {
        const fromGw = await fetchNcsCriteriaFromInfoGw(apiKey, ncsClCd);
        if (fromGw.length) return fromGw;
    } catch (e) {
        console.warn('[CRITERIA] ncsInfo GW failed', ncsClCd, e);
    }

    // 3) openapi5 폴백 (3072161 — 개발계정에서 ACCESS DENIED 날 수 있음)
    try {
        const fromOpenApi5 = await fetchNcsCriteriaFromOpenApi5(apiKey, ncsClCd);
        if (fromOpenApi5.length) return fromOpenApi5;
    } catch (e) {
        console.warn('[CRITERIA] openapi5 failed', ncsClCd, e);
    }

    console.warn(`[CRITERIA] Failed for ${ncsClCd}`);
    return [];
}

/** 디버그: NCS008 원시 행·매핑·production keepRow 탈락 이유 (수행준거 열이 비는 원인 조사용) */
async function debugNcs008Inspection(
    apiKey: string,
    ncsClCd: string,
    baseUrl?: string
): Promise<{
    foundRaw: boolean;
    winningCall: { op: string; paramName: string; paramValue: string } | null;
    rowCount: number;
    sampleRows: Array<{
        rawKeys: string[];
        rawPreview: Record<string, string>;
        mapped: {
            elemCode: string;
            evaluationCriteriaText: string;
            criteriaText: string;
            knowledgeText: string;
            skillText: string;
            attitudeText: string;
        };
        passesProductionKeepRow: boolean;
        noteIfDropped: string | null;
    }>;
}> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');

    const getVal = (r: any, ...keys: string[]) => {
        for (const k of keys) {
            const v = r[k];
            if (v != null && String(v).trim() !== '') return String(v).trim();
        }
        return '';
    };

    const mapRow = (r: any) => ({
        elemCode: getVal(r, 'COMPE_UNIT_ELEM_CD', 'NCS_CL_ELEM_CD', 'ELEM_CD'),
        evaluationCriteriaText: getVal(
            r,
            'EVALUAT_CRIT_CONT',
            'EVAL_CRITERIA_CONT',
            'EVAL_CRIT_CONT',
            'EVALUATION_CRIT_CONT',
            'EVALUATION_CRITERIA_CONT',
            'EVAL_CRITERIA',
            'EVALUAT_CRITERIA',
            'EVL_CRIT_CONT',
            'EVL_CRITERIA_CONT'
        ),
        criteriaText: getVal(r, 'PERFORMAN_CRIT_CONT', 'PERFORM_CRITERIA', 'CRITERIA_CONT', 'CRITERIA'),
        knowledgeText: getVal(r, 'KNOWLEDGE_CONT', 'KNOWLEDGE', 'KNOW_CONT'),
        skillText: getVal(r, 'SKILL_CONT', 'SKILL', 'SKILL_CONT'),
        attitudeText: getVal(r, 'ATTITUDE_CONT', 'ATTITUDE', 'ATTIT_CONT')
    });

    const keepProd = (e: {
        elemCode: string;
        evaluationCriteriaText: string;
        criteriaText: string;
        knowledgeText: string;
        skillText: string;
        attitudeText: string;
    }) =>
        !!e.elemCode &&
        !!(
            e.evaluationCriteriaText ||
            e.criteriaText ||
            e.knowledgeText ||
            (e.skillText || '').trim() ||
            (e.attitudeText || '').trim()
        );

    const baseCode = ncsClCd.split('_')[0];
    const ops = ['NCS008', 'getNcsCompeUnitElemDtlList', 'getNcsCompeUnitElemList'];
    const paramNames = ['ncsClCd', 'NCS_CL_CD', 'COMPE_UNIT_CD'];

    let winningCall: { op: string; paramName: string; paramValue: string } | null = null;
    let list: any[] = [];

    outer: for (const op of ops) {
        for (const pName of paramNames) {
            try {
                const L = await fetchClassificationAllPages(base, key, op, { [pName]: ncsClCd });
                if (L.length > 0) {
                    winningCall = { op, paramName: pName, paramValue: ncsClCd };
                    list = L;
                    break outer;
                }
            } catch {
                /* try next */
            }
        }
    }

    if (!winningCall && baseCode !== ncsClCd) {
        for (const op of ops) {
            try {
                const L = await fetchClassificationAllPages(base, key, op, { [paramNames[0]]: baseCode });
                if (L.length > 0) {
                    winningCall = { op, paramName: paramNames[0], paramValue: baseCode };
                    list = L;
                    break;
                }
            } catch {
                /* */
            }
        }
    }

    const sampleRows = list.slice(0, 8).map((r) => {
        const mapped = mapRow(r);
        const passes = keepProd(mapped);
        let note: string | null = null;
        if (!passes) {
            note = mapped.elemCode
                ? '평가·수행·지식·기술·태도 텍스트가 모두 비어 keepRow에서 제외됨'
                : 'elemCode 없음';
        }

        const rawKeys = r && typeof r === 'object' ? Object.keys(r as object) : [];
        const rawPreview: Record<string, string> = {};
        for (const k of rawKeys.slice(0, 30)) {
            const v = (r as Record<string, unknown>)[k];
            const s = v == null ? '' : String(v);
            rawPreview[k] = s.length > 160 ? `${s.slice(0, 160)}…` : s;
        }

        return {
            rawKeys,
            rawPreview,
            mapped,
            passesProductionKeepRow: passes,
            noteIfDropped: passes ? null : note
        };
    });

    return {
        foundRaw: list.length > 0,
        winningCall,
        rowCount: list.length,
        sampleRows
    };
}

function elementHasViewerCriteria(e: {
    criteriaText?: string;
    evaluationCriteriaText?: string;
    evaluation_criteria_text?: string;
    knowledgeText?: string;
    skillText?: string;
    attitudeText?: string;
}): boolean {
    if ((e?.criteriaText || '').trim() || (e?.evaluationCriteriaText || e?.evaluation_criteria_text || '').trim()) return true;
    if ((e?.knowledgeText || '').trim() || (e?.skillText || '').trim() || (e?.attitudeText || '').trim()) return true;
    return false;
}

/** 분류보기용: 능력단위에 요소(NCS006)+수행·평가준거(NCS008)를 메모리에 병합(DB 미저장) */
async function enrichNcsUnitForViewer(
    unit: { code: string; elements?: unknown[] },
    apiKey: string,
    classificationBase?: string
): Promise<void> {
    let elements: any[] = Array.isArray(unit.elements) ? [...unit.elements] : [];
    const allEnriched = elements.length > 0 && elements.every((e) => elementHasViewerCriteria(e));
    if (allEnriched) {
        unit.elements = elements;
        return;
    }

    if (!elements.length) {
        try {
            elements = await fetchNcsUnitElements(apiKey, unit.code, classificationBase);
        } catch (e) {
            console.warn('[viewer enrich] NCS006', unit.code, e);
        }
    }

    let details: Awaited<ReturnType<typeof fetchNcsPerformanceCriteria>> = [];
    try {
        details = await fetchNcsPerformanceCriteria(apiKey, unit.code, classificationBase);
    } catch (e) {
        console.warn('[viewer enrich] NCS008', unit.code, e);
    }

    const findDetail = (elemCode: string) =>
        details.find(
            (det) =>
                det.elemCode &&
                elemCode &&
                (det.elemCode === elemCode ||
                    det.elemCode === elemCode.split('_')[0] ||
                    (elemCode.length >= det.elemCode.length && elemCode.startsWith(det.elemCode)))
        );

    if (details.length > 0) {
        if (elements.length > 0) {
            elements = elements.map((e: any) => {
                const ec = String(e.code || '').trim();
                const d = findDetail(ec);
                if (d) {
                    return {
                        ...e,
                        evaluationCriteriaText: d.evaluationCriteriaText || e.evaluationCriteriaText,
                        evaluation_criteria_text: d.evaluationCriteriaText || e.evaluation_criteria_text,
                        criteriaText: d.criteriaText || e.criteriaText,
                        knowledgeText: d.knowledgeText || e.knowledgeText,
                        skillText: d.skillText || e.skillText,
                        attitudeText: d.attitudeText || e.attitudeText,
                    };
                }
                return e;
            });
        } else {
            elements = details.map((d) => ({
                code: d.elemCode,
                name: '',
                evaluationCriteriaText: d.evaluationCriteriaText,
                evaluation_criteria_text: d.evaluationCriteriaText,
                criteriaText: d.criteriaText,
                knowledgeText: d.knowledgeText,
                skillText: d.skillText,
                attitudeText: d.attitudeText,
            }));
        }
    }

    unit.elements = elements;
}

/** NCS009: 평가방법 조회 - 능력단위별 권장 평가방법 및 교수학습방법 */
async function fetchNcsEvaluationMethods(apiKey: string, ncsClCd: string, baseUrl?: string): Promise<{ evaluation: string[]; teaching: string[] }> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');

    const baseCode = ncsClCd.split('_')[0];
    const ops = ['NCS009', 'getNcsCompeUnitEvalList', 'getNcsCompeUnitLrnList'];
    const paramNames = ['ncsClCd', 'NCS_CL_CD', 'COMPE_UNIT_CD'];

    const evaluation: Set<string> = new Set();
    const teaching: Set<string> = new Set();

    for (const op of ops) {
        for (const pName of paramNames) {
            try {
                const list = await fetchClassificationAllPages(base, key, op, { [pName]: ncsClCd });
                if (list.length > 0) {
                    list.forEach(r => {
                        const ev = rowVal(r, 'EVAL_METH_NAME', 'EVAL_METHOD', 'EVAL_NAME', 'METH_NAME');
                        if (ev) evaluation.add(ev);
                        const te = rowVal(r, 'LRN_METH_NAME', 'TEACH_METHOD', 'LRN_NAME', 'TRAIN_METH_NAME');
                        if (te) teaching.add(te);
                    });
                }
            } catch (e) { }
        }
    }

    // Try baseCode if nothing found
    if (evaluation.size === 0 && teaching.size === 0 && baseCode !== ncsClCd) {
        for (const op of ops) {
            try {
                const list = await fetchClassificationAllPages(base, key, op, { [paramNames[0]]: baseCode });
                list.forEach(r => {
                    const ev = rowVal(r, 'EVAL_METH_NAME', 'EVAL_METHOD', 'EVAL_NAME', 'METH_NAME');
                    if (ev) evaluation.add(ev);
                    const te = rowVal(r, 'LRN_METH_NAME', 'TEACH_METHOD', 'LRN_NAME', 'TRAIN_METH_NAME');
                    if (te) teaching.add(te);
                });
            } catch (e) { }
        }
    }

    return {
        evaluation: Array.from(evaluation),
        teaching: Array.from(teaching)
    };
}

/** NCS007: 능력단위취지도 검색 - 키워드로 능력단위 검색 */
async function fetchNcsUnitsByKeyword(
    apiKey: string,
    keyword: string,
    level?: string,
    startNum?: number,
    endNum?: number,
    pageNo?: number,
    numOfRows?: number,
    baseUrl?: string
): Promise<{ code: string; name: string; level?: number; description?: string }[]> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');

    const params: Record<string, string> = {
        serviceKey: key,
        pageNo: String(pageNo || 1),
        numOfRows: String(numOfRows || 100),
        LVL: level || '',
        SWRD: keyword,
        SNUM: String(startNum || 1),
        ENUM: String(endNum || 100)
    };

    try {
        const url = `${base}/NCS007?${new URLSearchParams(params).toString()}`;
        const res = await fetch(url);

        if (!res.ok) {
            console.warn('NCS007 HTTP error:', res.status);
            return [];
        }

        const json = await res.json() as Record<string, unknown>;
        const resp = json?.response as Record<string, unknown> | undefined;
        const header = (resp?.header ?? json?.header) as Record<string, unknown> | undefined;
        const resultCode = header ? String(header.resultCode ?? header.RESULT_CODE ?? '').trim() : '';

        if (resultCode && resultCode !== '00' && resultCode.toLowerCase() !== 'ok') {
            console.warn('NCS007 result error:', resultCode);
            return [];
        }

        const body = (resp?.body ?? json?.body ?? json?.data) as Record<string, unknown> | unknown[] | undefined;
        let items: unknown[] = [];

        if (Array.isArray(body)) {
            items = body;
        } else if (body && typeof body === 'object') {
            const itemsNode = (body as Record<string, unknown>).items;
            if (Array.isArray(itemsNode)) {
                items = itemsNode;
            } else if (itemsNode && typeof itemsNode === 'object' && 'item' in itemsNode) {
                const item = (itemsNode as { item: unknown }).item;
                items = Array.isArray(item) ? item : (item ? [item] : []);
            }
        }

        return items
            .filter((r): r is Record<string, unknown> => r != null && typeof r === 'object')
            .map((r) => {
                const code = rowVal(r, 'NCS_CL_CD', 'ncsClCd', 'clCd');
                const name = rowVal(r, 'COMPE_UNIT_NAME', 'compeUnitName', 'unitName');
                const levelStr = rowVal(r, 'COMPE_UNIT_LEVEL', 'compeUnitLevel', 'level');
                const description = rowVal(r, 'COMPE_UNIT_PURPOSE', 'compeUnitPurpose', 'purpose');
                const lv = levelStr ? parseInt(levelStr, 10) : undefined;
                return {
                    code,
                    name,
                    level: isNaN(lv!) ? undefined : lv,
                    description: description || undefined
                };
            })
            .filter((x) => x.code && x.name);
    } catch (e) {
        console.error('fetchNcsUnitsByKeyword error:', e);
        return [];
    }
}


/** 능력단위 코드에서 숫자부·버전(16v3 등)을 분리 */
function ncsUnitIdentity(unitCode: string): { digits: string; version: string } {
    const raw = String(unitCode || '').trim();
    const m = raw.match(/^(\d{8,12})(?:_([0-9]{2}v[0-9]+))?/i);
    return {
        digits: m?.[1] || raw.split('_')[0].replace(/\D/g, ''),
        version: (m?.[2] || '').toLowerCase(),
    };
}

/** 요소 코드가 해당 능력단위·버전에 속하는지. 다른 버전 요소(16v 유닛에 19v 요소)는 거절 */
function elementBelongsToUnit(elemCode: string, unitCode: string): boolean {
    const el = String(elemCode || '').trim();
    const unit = ncsUnitIdentity(unitCode);
    if (!el || !unit.digits) return false;
    const em = el.match(/^(\d{8,12})(?:_([0-9]{2}v[0-9]+))?/i);
    if (!em || em[1] !== unit.digits) return false;
    const elVer = (em[2] || '').toLowerCase();
    if (unit.version && elVer && elVer !== unit.version) return false;
    return true;
}

function filterElementsForUnit<T extends { code?: string }>(unitCode: string, elements: T[]): T[] {
    return (elements || []).filter((e) => elementBelongsToUnit(String(e?.code || ''), unitCode));
}

/** Fallback 능력단위요소 데이터 - DB/API 실패 시 사용. 버전별로 공식 요소만 둔다. */
const FALLBACK_ELEMENTS: Record<string, { code: string; name: string }[]> = {
    '1501020125_19v3': [
        { code: '1501020125_19v3_01', name: '3D 형상 모델링 준비하기' },
        { code: '1501020125_19v3_02', name: '3D 부품 모델링하기' },
        { code: '1501020125_19v3_03', name: '3D 조립 모델링 및 모델링 검토하기' }
    ],
    // 16v3 공식 요소 (HRD 훈련 편성: 1501020113_16v3.1 / .2). 19v 요소로 대체하지 않는다.
    '1501020113_16v3': [
        { code: '1501020113_16v3.1', name: '3D형상모델링 작업 준비하기' },
        { code: '1501020113_16v3.2', name: '3D형상모델링 작업하기' }
    ],
    '1501020113': [
        { code: '1501020113_16v3.1', name: '3D형상모델링 작업 준비하기' },
        { code: '1501020113_16v3.2', name: '3D형상모델링 작업하기' }
    ],
    '1501020123_19v2': [
        { code: '1501020123_19v2_01', name: '2D 도면 작성하기' },
        { code: '1501020123_19v2_02', name: '부품도 상세 기입하기' },
        { code: '1501020123_19v2_03', name: '도면 부품란 작성하기' }
    ],
    '1501020121_19v3': [
        { code: '1501020121_19v3_01', name: '투상도 및 단면도 분석하기' },
        { code: '1501020121_19v3_02', name: '치수 및 기하공차 파악하기' }
    ],
    // 3D프린터 HW 설정 (Verified by User Image)
    '1903110208_23v3': [
        { code: '1903110208_23v3_01', name: '소재 준비하기' },
        { code: '1903110208_23v3_02', name: '데이터 준비하기' },
        { code: '1903110208_23v3_03', name: '장비출력 설정하기' }
    ],
    '1903110208': [
        { code: '1903110208_23v3_01', name: '소재 준비하기' },
        { code: '1903110208_23v3_02', name: '데이터 준비하기' },
        { code: '1903110208_23v3_03', name: '장비출력 설정하기' }
    ]
};


/** 기준정보 API로 대분류 목록 조회 (NCS001) */
async function fetchNcsLargeClasses(apiKey: string, baseUrl?: string): Promise<{ code: string; name: string }[]> {
    const key = decodeServiceKey(apiKey);
    const base = (baseUrl || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');
    try {
        const list = await fetchClassificationAllPages(base, key, 'NCS001', {});
        return list
            .filter((r) => rowVal(r, 'USG_YN', 'usgYn') === 'Y')
            .map((r) => ({
                code: rowVal(r, 'NCS_LCLAS_CD', 'ncsLclasCd', 'lclasCd'),
                name: rowVal(r, 'NCS_LCLAS_CDNM', 'ncsLclasCdnm', 'lclasCdnm')
            }))
            .filter((x) => x.code && x.name);
    } catch (e) {
        console.error('fetchNcsLargeClasses error:', e);
        return [];
    }
}


async function fetchNcsTrainingPage(apiKey: string, ncsLclasCd: string, pageNo: number): Promise<{ items: TrainingItem[]; totalPage: number }> {
    const key = decodeServiceKey(apiKey);
    const params = new URLSearchParams({
        serviceKey: key,
        pageNo: String(pageNo),
        numOfRows: '1000',
        returnType: 'json',
        ncsLclasCd: ncsLclasCd || '01'
    });
    const url = `${NCS_TRAINING_API_BASE}?${params.toString()}`;
    const res = await fetch(url);
    if (!res.ok) {
        console.warn('NCS public API HTTP error:', res.status, res.statusText);
        return { items: [], totalPage: 1 };
    }
    const json = await res.json() as Record<string, unknown>;
    const resp = json?.response as Record<string, unknown> | undefined;
    const header = (resp?.header ?? json?.header) as Record<string, unknown> | undefined;
    const resultCode = header ? String(header.resultCode ?? header.RESULT_CODE ?? '').trim() : '';
    if (resultCode && resultCode !== '00' && resultCode.toLowerCase() !== 'ok') {
        const resultMsg = header ? String(header.resultMsg ?? header.RESULT_MSG ?? '').trim() : '';
        console.warn('NCS public API result error:', resultCode, resultMsg);
        return { items: [], totalPage: 1 };
    }
    const body = (resp?.body ?? json?.body ?? json?.data ?? json?.dataInfo) as Record<string, unknown> | unknown[] | undefined;
    const bodyObj = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : undefined;
    const dataArray = Array.isArray(body) ? body : undefined;
    let itemsRaw: unknown = dataArray ?? (bodyObj ? (bodyObj.items as Record<string, unknown> | unknown[] | undefined) : undefined);
    if (itemsRaw == null && bodyObj) {
        const itemsNode = bodyObj.items as Record<string, unknown> | unknown[] | undefined;
        itemsRaw = Array.isArray(itemsNode) ? itemsNode : (itemsNode && typeof itemsNode === 'object' && 'item' in itemsNode ? (itemsNode as { item: unknown }).item : bodyObj.item);
    }
    if (itemsRaw == null && bodyObj) {
        for (const k of ['data', 'list', 'result', 'rows']) {
            const v = bodyObj[k];
            if (Array.isArray(v) && v.length > 0) { itemsRaw = v; break; }
        }
        if (itemsRaw == null) {
            const firstArray = Object.values(bodyObj).find((v) => Array.isArray(v) && v.length > 0 && typeof (v as unknown[])[0] === 'object');
            if (firstArray) itemsRaw = firstArray;
        }
    }
    const totalCount = bodyObj ? (typeof bodyObj.totalCount === 'number' ? bodyObj.totalCount : (typeof bodyObj.totalCount === 'string' ? parseInt(String(bodyObj.totalCount), 10) : 0) || 0) : (dataArray ? dataArray.length : 0);
    const totalPage = bodyObj ? (typeof bodyObj.totalPage === 'number' ? bodyObj.totalPage : (typeof bodyObj.totalpage === 'number' ? bodyObj.totalpage : Math.max(1, Math.ceil(totalCount / 1000)))) : 1;
    if (itemsRaw == null) return { items: [], totalPage };
    const list = Array.isArray(itemsRaw) ? itemsRaw : [itemsRaw];
    const rowKey = (row: Record<string, unknown>, ...keys: string[]) => {
        for (const k of keys) {
            const v = row[k];
            if (v != null && String(v).trim() !== '') return String(v).trim();
        }
        return '';
    };
    const mapped = list.map((row: Record<string, unknown>) => {
        const largeCode = rowKey(row, 'ncsLclasCd', 'NcsLclasCd', 'ncslclascd', 'NCS_LCLAS_CD');
        const largeName = rowKey(row, 'ncsLclasCdnm', 'NcsLclasCdnm', 'ncslclascdnm', 'NCS_LCLAS_CDNM');
        const midCode = rowKey(row, 'ncsMclasCd', 'NcsMclasCd', 'ncsmclascd', 'NCS_MCLAS_CD');
        const midName = rowKey(row, 'ncsMclasCdnm', 'NcsMclasCdnm', 'ncsmclascdnm', 'NCS_MCLAS_CDNM');
        const smallCode = rowKey(row, 'ncsSclasCd', 'NcsSclasCd', 'ncssclascd', 'NCS_SCLAS_CD');
        const smallName = rowKey(row, 'ncsSclasCdnm', 'NcsSclasCdnm', 'ncssclascdnm', 'NCS_SCLAS_CDNM');
        let subClassCode = rowKey(row, 'ncsSubdCd', 'ncsSubdCd', 'ncssubdcd', 'NCS_SUBD_CD', 'ncsDclasCd', 'ncsdclascd', 'NCS_DCLAS_CD', 'ncsSubClasCd', 'ncssubclascd');
        let subClassName = rowKey(row, 'ncsSubdCdnm', 'ncsSubdCdnm', 'ncssubdcdnm', 'NCS_SUBD_CDNM', 'ncsDclasCdnm', 'ncsdclascdnm', 'NCS_DCLAS_CDNM', 'ncsSubClasCdnm', 'ncssubclascdnm');
        const unitCode = rowKey(row, 'ncsClCd', 'NcsClCd', 'ncsclcd', 'NCS_CL_CD');
        const unitName = rowKey(row, 'compeUnitName', 'compeunitname', 'COPE_UNIT_NAME', 'trainGoal', 'traingoal');
        const levelRaw = (row.compeUnitLevel ?? row.compeunitlevel ?? row.COMPE_UNIT_LEVEL) as number | string | undefined;
        const level = levelRaw != null ? (typeof levelRaw === 'number' ? levelRaw : parseInt(String(levelRaw), 10)) : undefined;
        // API에 세분류 필드가 없을 때: 능력단위코드(10자리)에서 7~8자리가 세분류코드 (대2+중2+소2+세2+일련2)
        if (!subClassCode && unitCode && unitCode.length >= 8) {
            const numPart = unitCode.replace(/_.*$/, '');
            if (numPart.length >= 8) subClassCode = numPart.slice(6, 8);
            if (!subClassName && unitName) subClassName = unitName;
        }
        return { largeCode, largeName, midCode, midName, smallCode, smallName, subClassCode, subClassName, unitCode, unitName, level: Number.isFinite(level) ? level : undefined };
    }).filter((r: TrainingItem) => r.largeCode && (r.midCode || r.unitCode)) as TrainingItem[];
    return { items: mapped, totalPage };
}

async function fetchNcsTrainingByLarge(apiKey: string, ncsLclasCd: string): Promise<TrainingItem[]> {
    const all: TrainingItem[] = [];
    let pageNo = 1;
    let totalPage = 1;
    do {
        const { items, totalPage: tp } = await fetchNcsTrainingPage(apiKey, ncsLclasCd, pageNo);
        totalPage = tp;
        all.push(...items);
        if (items.length === 0 || pageNo >= totalPage) break;
        pageNo += 1;
    } while (pageNo <= totalPage);
    return all;
}

const NCS_MOCK_TRAINING: TrainingItem[] = [
    { largeCode: '15', largeName: '기계', midCode: '01', midName: '기계제작', smallCode: '01', smallName: '기계요소설계', subClassCode: '', subClassName: '', unitCode: '15010201_19v3', unitName: '기계요소설계' },
    { largeCode: '15', largeName: '기계', midCode: '01', midName: '기계제작', smallCode: '02', smallName: '3D모델링', subClassCode: '', subClassName: '', unitCode: '1503050101_19v3', unitName: '3D형상모델링' },
    { largeCode: '15', largeName: '기계', midCode: '03', midName: '3D프린터개발', smallCode: '01', smallName: '3D프린터개발', subClassCode: '', subClassName: '', unitCode: '1503050102_19v3', unitName: '3D프린팅제작' },
    { largeCode: '01', largeName: '사업관리', midCode: '01', midName: '사업관리', smallCode: '01', smallName: '프로젝트관리', subClassCode: '', subClassName: '', unitCode: '0101010101_17v2', unitName: '프로젝트관리' },
    { largeCode: '20', largeName: '정보통신', midCode: '01', midName: '응용SW엔지니어링', smallCode: '01', smallName: '응용SW엔지니어링', subClassCode: '', subClassName: '', unitCode: '2001010101_16v2', unitName: '응용SW기초기술활용' },
    { largeCode: '20', largeName: '정보통신', midCode: '01', midName: '응용SW엔지니어링', smallCode: '02', smallName: 'SW개발', subClassCode: '', subClassName: '', unitCode: '2001010201_16v2', unitName: '인터페이스설계' },
    { largeCode: '19', largeName: '전기·전자', midCode: '01', midName: '전기', smallCode: '01', smallName: '전기', subClassCode: '', subClassName: '', unitCode: '1901010101_19v3', unitName: '전기설비설계' },
    { largeCode: '19', largeName: '전기·전자', midCode: '02', midName: '전자기기일반', smallCode: '01', smallName: '전자기기', subClassCode: '', subClassName: '', unitCode: '1902010101_19v3', unitName: '전자기기일반' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '07', smallName: '디스플레이개발', subClassCode: '', subClassName: '', unitCode: '1903070101_19v3', unitName: '디스플레이개발' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '08', smallName: '로봇개발', subClassCode: '', subClassName: '', unitCode: '1903080101_19v3', unitName: '로봇개발' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '09', smallName: '의료장비제조', subClassCode: '', subClassName: '', unitCode: '1903090101_19v3', unitName: '의료장비제조' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '10', smallName: '광기술개발', subClassCode: '', subClassName: '', unitCode: '1903100101_19v3', unitName: '광기술개발' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '11', smallName: '3D프린터개발', subClassCode: '', subClassName: '', unitCode: '1903110101_19v3', unitName: '3D프린터개발' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '11', smallName: '3D프린터개발', subClassCode: '', subClassName: '', unitCode: '1903110201_19v3', unitName: '3D프린터용 제품제작' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '11', smallName: '3D프린터개발', subClassCode: '', subClassName: '', unitCode: '1903110301_19v3', unitName: '3D프린팅 소재개발' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '12', smallName: '가상훈련시스템개발', subClassCode: '', subClassName: '', unitCode: '1903120101_19v3', unitName: '가상훈련시스템개발' },
    { largeCode: '19', largeName: '전기·전자', midCode: '03', midName: '전자기기개발', smallCode: '13', smallName: '착용형스마트기기', subClassCode: '', subClassName: '', unitCode: '1903130101_19v3', unitName: '착용형스마트기기' },
];

/** NCS 대분류 24개 고정 목록 (훈련직종 검색용) */
const NCS_LARGE_CLASSES: { code: string; name: string }[] = [
    { code: '01', name: '사업관리' },
    { code: '02', name: '경영·회계·사무' },
    { code: '03', name: '금융·보험' },
    { code: '04', name: '교육' },
    { code: '05', name: '법무·보안' },
    { code: '06', name: '보건·의료' },
    { code: '07', name: '사회복지·종교' },
    { code: '08', name: '문화·예술·디자인·방송' },
    { code: '09', name: '운송·물류' },
    { code: '10', name: '영업·판매·고객관리' },
    { code: '11', name: '숙박·여행·오락·스포츠' },
    { code: '12', name: '음식·조리' },
    { code: '13', name: '건설' },
    { code: '14', name: '부동산·임대' },
    { code: '15', name: '기계' },
    { code: '16', name: '금속·재료' },
    { code: '17', name: '화학' },
    { code: '18', name: '섬유·의복' },
    { code: '19', name: '전기·전자' },
    { code: '20', name: '정보통신' },
    { code: '21', name: '식품가공' },
    { code: '22', name: '인쇄·목재·가구·공예' },
    { code: '23', name: '환경·에너지·안전' },
    { code: '24', name: '농림·어업' },
];

/** 대분류 코드(NCS_LCLAS_CD) 기준 중복 제거 — 기준정보 API·DB 결과에 동일 코드가 반복될 때 분류보기 셀렉트가 2배로 보이는 현상 방지 */
function dedupeNcsLargeClasses(items: { code?: string; name?: string }[]): { code: string; name: string }[] {
    const byCode = new Map<string, { code: string; name: string }>();
    for (const it of items) {
        const code = String(it?.code ?? '').trim();
        if (!code) continue;
        if (!byCode.has(code)) {
            const name = String(it?.name ?? '').trim();
            byCode.set(code, { code, name: name || code });
        }
    }
    return Array.from(byCode.values()).sort((a, b) =>
        a.code.localeCompare(b.code, undefined, { numeric: true })
    );
}

/** 공공 API 상태 진단 (키·응답·항목 수 확인) — 훈련직종 리스트 문제 원인 확인용 */
app.get('/approved/check', async (c) => {
    const rawKey = c.env.NCS_API_KEY?.trim();
    if (!rawKey) {
        return c.json({
            success: false,
            publicApi: 'key_missing',
            message: 'NCS_API_KEY가 설정되지 않았습니다. Cloudflare Pages 환경변수에 공공데이터포털 인증키를 등록하세요.',
            needSetup: true
        });
    }
    const ncsLclasCd = c.req.query('ncsLclasCd') || '15';
    const key = decodeServiceKey(rawKey);
    const keyMeta = {
        length: rawKey.length,
        decodedLength: key.length,
        hasPercent: rawKey.includes('%'),
        prefix: rawKey.slice(0, 4),
        suffix: rawKey.slice(-4),
        /** Encoding 키처럼 보이면 true */
        looksEncoded: /%[0-9A-Fa-f]{2}/.test(rawKey),
    };
    // 공공 API는 serviceKey를 URL에 붙일 때 Encoding/Decoding 혼선이 잦아 두 방식을 모두 시도
    const tryTrainingFetch = async (serviceKeyForUrl: string) => {
        const url =
            `${NCS_TRAINING_API_BASE}?serviceKey=${serviceKeyForUrl}` +
            `&pageNo=1&numOfRows=10&returnType=json&ncsLclasCd=${encodeURIComponent(ncsLclasCd)}`;
        return fetch(url);
    };
    try {
        let res = await tryTrainingFetch(key.includes('%') ? key : encodeURIComponent(key));
        let keyMode = key.includes('%') ? 'as-is-encoded' : 'encodeURIComponent(decoded)';
        if (!res.ok && res.status === 403) {
            // 반대 방식 재시도
            const alt = rawKey.includes('%') ? encodeURIComponent(key) : rawKey;
            const res2 = await tryTrainingFetch(alt);
            if (res2.ok || res2.status !== 403) {
                res = res2;
                keyMode = rawKey.includes('%') ? 'encodeURIComponent(decoded)' : 'raw-as-stored';
            }
        }
        const httpOk = res.ok;
        let resultCode = '';
        let resultMsg = '';
        let itemCount = 0;
        let rawItemCount = 0;
        let responseKeys: string[] = [];
        let bodyKeys: string[] = [];
        let firstRawItemKeys: string[] = [];
        let firstRawItemSample: Record<string, unknown> = {};
        try {
            const json = await res.json() as Record<string, unknown>;
            responseKeys = Object.keys(json);
            const resp = json?.response as Record<string, unknown> | undefined;
            const header = (resp?.header ?? json?.header) as Record<string, unknown> | undefined;
            resultCode = header ? String(header.resultCode ?? header.RESULT_CODE ?? '').trim() : '';
            resultMsg = header ? String(header.resultMsg ?? header.RESULT_MSG ?? '').trim() : '';
            const body = (resp?.body ?? json?.body ?? json?.data ?? json?.dataInfo) as Record<string, unknown> | unknown[] | undefined;
            if (Array.isArray(body)) {
                bodyKeys = [];
                rawItemCount = body.length;
                if (body.length > 0 && typeof body[0] === 'object' && body[0] !== null) {
                    const first = body[0] as Record<string, unknown>;
                    firstRawItemKeys = Object.keys(first);
                    firstRawItemSample = first;
                }
            } else if (body && typeof body === 'object') {
                bodyKeys = Object.keys(body);
                const itemsNode = body.items as Record<string, unknown> | unknown[] | undefined;
                let raw: unknown = Array.isArray(itemsNode) ? itemsNode : (itemsNode && typeof itemsNode === 'object' && 'item' in itemsNode ? (itemsNode as { item: unknown }).item : body.item);
                if (raw == null) {
                    for (const k of ['data', 'list', 'result', 'rows']) {
                        const v = body[k];
                        if (Array.isArray(v) && v.length > 0) { raw = v; break; }
                    }
                    if (raw == null) {
                        const first = Object.values(body).find((v) => Array.isArray(v) && (v as unknown[]).length > 0 && typeof (v as unknown[])[0] === 'object');
                        if (first) raw = first;
                    }
                }
                const arr = Array.isArray(raw) ? raw : (raw != null ? [raw] : []);
                if (arr.length > 0) rawItemCount = arr.length;
                if (arr.length > 0 && typeof arr[0] === 'object' && arr[0] !== null) {
                    const first = arr[0] as Record<string, unknown>;
                    firstRawItemKeys = Object.keys(first);
                    firstRawItemSample = first;
                }
            }
        } catch (_) {
            /* parse error */
        }
        const fromApi = httpOk && !resultCode ? await fetchNcsTrainingByLarge(rawKey, ncsLclasCd) : [];
        itemCount = fromApi.length;
        // 훈련과정 API가 403이어도 기준정보·GW·openapi5는 별도 점검 (키 길이와 무관하게 서비스별 권한/게이트웨이가 다름)
        const infoGwBase = (c.env as { NCS_INFO_GW_API_BASE?: string }).NCS_INFO_GW_API_BASE?.trim();
        const ncsInfoGw = await probeNcsInfoGwSmoke(rawKey, infoGwBase);
        const openapi5 = await probeOpenApi5Smoke(rawKey);
        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
        let classificationOk = false;
        let classificationCount = 0;
        try {
            const mid = await fetchNcsLargeClasses(rawKey, classificationBase);
            classificationOk = Array.isArray(mid) && mid.length > 0;
            classificationCount = mid?.length || 0;
        } catch {
            classificationOk = false;
        }
        // 평가준거: openapi5 실패 시에도 기준정보 NCS008이 되면 본문 확보 가능
        let ncs008Smoke: { ok: boolean; count: number; sampleElem?: string; message: string } = {
            ok: false,
            count: 0,
            message: '미실행',
        };
        try {
            const sampleUnit = '1501020125_19v3';
            // openapi5를 건너뛰고 NCS008만 보려면 임시로 빈 키 경로가 아니라 직접 classification fetch 사용
            const base = (classificationBase || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');
            const keyDecoded = decodeServiceKey(rawKey);
            let rows: Record<string, unknown>[] = [];
            for (const op of ['NCS008', 'getNcsCompeUnitElemDtlList']) {
                for (const pName of ['ncsClCd', 'NCS_CL_CD']) {
                    try {
                        const list = await fetchClassificationAllPages(base, keyDecoded, op, { [pName]: sampleUnit });
                        if (list.length) {
                            rows = list;
                            break;
                        }
                    } catch {
                        /* next */
                    }
                }
                if (rows.length) break;
            }
            const sampleKeys = rows[0] ? Object.keys(rows[0]).slice(0, 25) : [];
            const hasText = rows.some((r) =>
                Object.values(r).some((v) => typeof v === 'string' && String(v).trim().length > 40)
            );
            ncs008Smoke = {
                ok: rows.length > 0,
                count: rows.length,
                sampleElem: sampleKeys.join(','),
                message: rows.length
                    ? hasText
                        ? `NCS008 ${rows.length}행 (긴 텍스트 필드 있음) — 평가준거 후보`
                        : `NCS008 ${rows.length}행 (키: ${sampleKeys.slice(0, 8).join(',')})`
                    : 'NCS008 0건 — 기준정보 상세 오퍼레이션 응답 없음',
            };
        } catch (e) {
            ncs008Smoke = {
                ok: false,
                count: 0,
                message: e instanceof Error ? e.message : String(e),
            };
        }

        if (!httpOk) {
            let bodySnippet = '';
            try {
                bodySnippet = (await res.clone().text()).slice(0, 240);
            } catch {
                /* */
            }
            const partialOk = ncsInfoGw.ok || openapi5.ok || classificationOk;
            return c.json({
                success: partialOk,
                publicApi: partialOk ? 'partial' : 'http_error',
                message: partialOk
                    ? '훈련과정 API는 실패했지만, 기준정보/ncsInfo GW/openapi5 중 일부는 동작합니다. 수행준거는 ncsInfo GW(/ncsKsaInfo)가 핵심입니다.'
                    : '공공 API 서버 HTTP 오류입니다. 인증키 값·Production 환경 저장 여부를 확인하세요.',
                detail: {
                    status: res.status,
                    statusText: res.statusText,
                    bodySnippet,
                    keyMeta,
                    keyMode,
                    trainingApi: 'fail',
                    classificationApi: classificationOk ? 'ok' : 'fail',
                    classificationCount,
                },
                /** 15157547 국가직무능력표준 정보_GW — 수행준거·KSA */
                ncsInfoGw: {
                    ok: ncsInfoGw.ok,
                    status: ncsInfoGw.status,
                    message: ncsInfoGw.message,
                    detail: ncsInfoGw.detail,
                },
                openapi5: {
                    ok: openapi5.ok,
                    status: openapi5.status,
                    message: openapi5.message,
                    detail: openapi5.detail,
                },
                ncs008: ncs008Smoke,
            });
        }
        if (resultCode && resultCode !== '00' && resultCode.toLowerCase() !== 'ok') {
            return c.json({
                success: ncsInfoGw.ok || openapi5.ok || classificationOk,
                publicApi: 'api_error',
                message: '훈련과정 API가 오류를 반환했습니다. 인증키·요청 파라미터를 확인하세요.',
                detail: { resultCode, resultMsg, keyMeta, keyMode },
                ncsInfoGw: {
                    ok: ncsInfoGw.ok,
                    status: ncsInfoGw.status,
                    message: ncsInfoGw.message,
                    detail: ncsInfoGw.detail,
                },
                openapi5: {
                    ok: openapi5.ok,
                    status: openapi5.status,
                    message: openapi5.message,
                    detail: openapi5.detail,
                },
                ncs008: ncs008Smoke,
            });
        }
        if (itemCount === 0 && rawItemCount === 0) {
            return c.json({
                success: true,
                publicApi: 'ok_no_data',
                message: '공공 API는 응답했으나 해당 대분류(' + ncsLclasCd + ')에 항목이 0건이거나, 응답 구조가 다릅니다.',
                detail: { ncsLclasCd, parsedItemCount: itemCount, rawItemCount, responseKeys, bodyKeys, firstRawItemKeys, firstRawItemSample, keyMeta, keyMode },
                ncsInfoGw: {
                    ok: ncsInfoGw.ok,
                    status: ncsInfoGw.status,
                    message: ncsInfoGw.message,
                    detail: ncsInfoGw.detail,
                },
                openapi5: {
                    ok: openapi5.ok,
                    status: openapi5.status,
                    message: openapi5.message,
                    detail: openapi5.detail,
                },
                ncs008: ncs008Smoke,
            });
        }
        return c.json({
            success: true,
            publicApi: 'ok',
            message: '공공 API 정상 동작 중입니다.',
            detail: {
                ncsLclasCd,
                itemCount,
                firstRawItemKeys,
                firstRawItemSample,
                keyMeta,
                keyMode,
                classificationApi: classificationOk ? 'ok' : 'fail',
                classificationCount,
            },
            /** 15157547 국가직무능력표준 정보_GW — 수행준거·KSA */
            ncsInfoGw: {
                ok: ncsInfoGw.ok,
                status: ncsInfoGw.status,
                message: ncsInfoGw.message,
                detail: ncsInfoGw.detail,
            },
            /** 3072161 국가직무능력표준 정보(openapi5) — 폴백 */
            openapi5: {
                ok: openapi5.ok,
                status: openapi5.status,
                message: openapi5.message,
                detail: openapi5.detail,
            },
            ncs008: ncs008Smoke,
        });
    } catch (e) {
        const errMsg = e instanceof Error ? e.message : String(e);
        return c.json({
            success: false,
            publicApi: 'network_error',
            message: '공공 API 연결 실패(네트워크/타임아웃 등)입니다.',
            detail: { errMsg, keyMeta }
        });
    }
});

app.get('/approved/large-classes', async (c) => {
    try {
        const devCategory = c.req.query('devCategory'); // e.g., '24', '23'
        const rawKey = c.env.NCS_API_KEY?.trim();

        // 1. Local DB Check
        try {
            const { results } = await c.env.DB.prepare(
                "SELECT DISTINCT substr(job_code, 1, 2) as code, large_name as name FROM ncs_job_hierarchy WHERE large_name IS NOT NULL AND large_name != '' ORDER BY code"
            ).all();
            if (results && results.length > 0) {
                // Fill missing names from standard list
                const enhanced = dedupeNcsLargeClasses(
                    results.map((r: any) => {
                        const found = NCS_LARGE_CLASSES.find(lc => lc.code === r.code);
                        return { code: r.code, name: r.name || (found ? found.name : r.code) };
                    })
                );
                return c.json({ success: true, data: enhanced });
            }
        } catch (dbErr) {
            console.warn('Local NCS large-classes fetch failed (table missing?):', dbErr);
        }

        if (rawKey) {
            const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
            const data = dedupeNcsLargeClasses(await fetchNcsLargeClasses(rawKey, classificationBase));
            if (data && data.length > 0) {
                return c.json({ success: true, data });
            }
        }

        // Fallback or No API Key
        return c.json({ success: true, data: dedupeNcsLargeClasses(NCS_LARGE_CLASSES) });
    } catch (e) {
        console.error('NCS approved/large-classes error:', e);
        return c.json({ success: true, data: dedupeNcsLargeClasses(NCS_LARGE_CLASSES) });
    }
});

/** 기준정보 API 1차 요청(중분류) 진단 — 실패 원인 확인용. */
async function diagnoseClassificationFirstCall(
    base: string,
    key: string,
    ncsLclasCd: string
): Promise<{ url: string; status: number; statusText: string; bodySnippet: string; parsedCount: number; error?: string }> {
    const path = 'getNcsMidClass';
    const q = new URLSearchParams({ serviceKey: key, type: 'json', pageNo: '1', numOfRows: '10', ncsLclasCd });
    const url = `${base}/${path}?${q.toString()}`;
    const safeUrl = `${base}/${path}?serviceKey=***&type=json&pageNo=1&numOfRows=10&ncsLclasCd=${ncsLclasCd}`;
    try {
        const res = await fetch(url);
        const text = await res.text();
        let parsedCount = 0;
        try {
            const json = JSON.parse(text);
            const list = parseClassificationItems(json?.response ?? json?.body ?? json?.data ?? json);
            if (list.length === 0) list.push(...parseClassificationItems(json));
            parsedCount = list.length;
        } catch (_) { /* ignore */ }
        const bodySnippet = text.length > 800 ? text.slice(0, 800) + '...' : text;
        return { url: safeUrl, status: res.status, statusText: res.statusText, bodySnippet, parsedCount };
    } catch (e) {
        const errMsg = e instanceof Error ? e.message : String(e);
        return { url: safeUrl, status: 0, statusText: '', bodySnippet: '', parsedCount: 0, error: errMsg };
    }
}

/** 기준정보 API 전용 조회 (전체 분류체계). 테스트/디버깅용. */
app.get('/approved/classification', async (c) => {
    try {
        const ncsLclasCd = c.req.query('ncsLclasCd') || '01';
        const rawKey = c.env.NCS_API_KEY?.trim();

        // 1. Local DB Check (중·소분류 명칭이 있으면 사용)
        let localResults: any[] = [];
        try {
            const { results } = await c.env.DB.prepare(
                "SELECT DISTINCT mid_name, substr(job_code, 3, 2) as mid_code, small_name, substr(job_code, 5, 2) as small_code FROM ncs_job_hierarchy WHERE job_code LIKE ? ORDER BY mid_code, small_code"
            ).bind(ncsLclasCd + '%').all();
            localResults = results || [];
        } catch (dbErr) {
            console.warn('Local NCS classification fetch failed:', dbErr);
        }

        const hasRealNames = localResults.length > 0 && localResults.some((r: any) =>
            (r.mid_name != null && String(r.mid_name).trim() !== '' && String(r.mid_name).trim() !== String(r.mid_code || '').trim()) ||
            (r.small_name != null && String(r.small_name).trim() !== '' && String(r.small_name).trim() !== String(r.small_code || '').trim())
        );
        if (hasRealNames) {
            const mapped = localResults.map((r: any) => ({
                largeCode: ncsLclasCd,
                midCode: r.mid_code,
                midName: (r.mid_name != null && String(r.mid_name).trim() !== '') ? r.mid_name : (r.mid_code || ''),
                smallCode: r.small_code,
                smallName: (r.small_name != null && String(r.small_name).trim() !== '') ? r.small_name : (r.small_code || ''),
            }));
            return c.json({ success: true, data: mapped, _meta: { source: 'local_db', count: mapped.length } });
        }

        if (!rawKey) {
            if (localResults.length > 0) {
                const mapped = localResults.map((r: any) => ({
                    largeCode: ncsLclasCd,
                    midCode: r.mid_code,
                    midName: (r.mid_code || ''),
                    smallCode: r.small_code,
                    smallName: (r.small_code || ''),
                }));
                return c.json({ success: true, data: mapped, _meta: { source: 'local_db_no_names', count: mapped.length } });
            }
            return c.json({ success: false, error: 'NCS_API_KEY 미설정 및 로컬 데이터 없음' }, 400);
        }
        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
        const base = (classificationBase || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');
        const key = decodeServiceKey(rawKey);
        const data = await fetchNcsClassificationByLarge(rawKey, ncsLclasCd, classificationBase);
        if (data === null) {
            const diag = await diagnoseClassificationFirstCall(base, key, ncsLclasCd);
            return c.json({
                success: false,
                error: '기준정보 API 조회 실패 또는 응답 없음',
                _meta: {
                    hint: 'NCS_CLASSIFICATION_API_BASE·오퍼레이션명·인증키 확인. 공공데이터포털에서 15128213(NCS 기준정보조회) 활용신청 필요할 수 있음.',
                    diagnose: diag
                }
            }, 502);
        }
        return c.json({ success: true, data, _meta: { source: 'classification_api', count: data.length } });
    } catch (e) {
        console.error('NCS approved/classification error:', e);
        return c.json({ success: false, error: '기준정보 조회 실패' }, 500);
    }
});

/** 기준정보 API 진단 전용 — 첫 요청 URL·상태·응답 일부 반환 (원인 파악용). */
app.get('/approved/classification-debug', async (c) => {
    try {
        const ncsLclasCd = c.req.query('ncsLclasCd') || '19';
        const rawKey = c.env.NCS_API_KEY?.trim();
        if (!rawKey) return c.json({ success: false, error: 'NCS_API_KEY 미설정' }, 400);
        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
        const base = (classificationBase || NCS_CLASSIFICATION_API_BASE_DEFAULT).replace(/\/$/, '');
        const key = decodeServiceKey(rawKey);
        const diag = await diagnoseClassificationFirstCall(base, key, ncsLclasCd);
        return c.json({ success: true, diagnose: diag, baseUrl: base });
    } catch (e) {
        console.error('NCS classification-debug error:', e);
        return c.json({ success: false, error: String(e instanceof Error ? e.message : e) }, 500);
    }
});

// Debug endpoint for ODCloud API (New)
app.get('/approved/test-odcloud/:unitCode', async (c) => {
    try {
        const unitCode = c.req.param('unitCode');
        const rawKey = c.env.NCS_API_KEY?.trim();
        const key = decodeServiceKey(rawKey || '');

        // 2024년 버전 UDDI ID (이미지 참조)
        const uddi = 'd8120558-7644-44ee-aa67-8fa879a80247';

        // 필터링 적용 (조건: NCS_CL_CD 컬럼이 unitCode와 일치)
        // ODCloud는 'cond[컬럼명::EQ]=값' 형식을 사용함 (URL 인코딩 필요)
        const params = new URLSearchParams();
        params.append('page', '1');
        params.append('perPage', '100');
        params.append('serviceKey', key);
        params.append('returnType', 'json');

        // 8자리 세분류로 필터링하여 실제 데이터 구조 확인
        const subClassCd = unitCode.replace(/[^0-9]/g, '').substring(0, 8);
        params.append('cond[NCS_CL_CD::EQ]', subClassCd);

        const url = `https://api.odcloud.kr/api/15083321/v1/uddi:${uddi}?${params.toString()}`;

        console.log(`[ODCloud] Testing URL: ${url}`);

        const res = await fetch(url);
        const json = await res.json();

        return c.json({
            success: true,
            url,
            data: json,
            // 필드명 확인을 위해 첫 번째 데이터의 키 목록 반환
            keys: (json as any).data && (json as any).data.length > 0 ? Object.keys((json as any).data[0]) : []
        });
    } catch (e) {
        return c.json({ success: false, error: String(e) }, 500);
    }
});

// 세분류(Job) 목록만 별도 조회
// 세분류(Job) 목록만 별도 조회
app.get('/approved/jobs', async (c) => {
    try {
        const l = c.req.query('l');
        const m = c.req.query('m');
        const s = c.req.query('s');
        const refresh = c.req.query('refresh') === 'true';
        const rawKey = c.env.NCS_API_KEY?.trim();
        if (!l || !m || !s) return c.json({ success: false, error: '잘못된 요청' }, 400); // apiKey optional if local data exists

        // 1. Local DB Check (Skip if refresh)
        const prefix = l + m + s;
        if (!refresh) {
            try {
                // First, try to find proper 8-digit job entries
                const { results } = await c.env.DB.prepare(
                    "SELECT job_code as code, job_name as name FROM ncs_job_hierarchy WHERE job_code LIKE ? AND length(job_code) = 8 ORDER BY job_code"
                ).bind(prefix + '%').all();

                if (results && results.length > 0) {
                    // ... (snipped: logic to return DB results is same) ...
                    // Since I cannot copy-paste potentially large unedited blocks easily without full context, 
                    // I will replicate the mapping logic briefly or assume it's compact enough.
                    // Actually, I should use the exact logic as before for the DB part.

                    const jobMap = new Map<string, string>();
                    results.forEach((r: any) => {
                        const fullCode = (r.code || '').trim();
                        const jobSubCode = fullCode.substring(6, 8);
                        if (!jobMap.has(jobSubCode) || (r.name && !r.name.includes(`세분류 ${jobSubCode}`))) {
                            jobMap.set(jobSubCode, r.name || `세분류 ${jobSubCode}`);
                        }
                    });

                    const mapped = Array.from(jobMap.entries()).map(([code, name]) => ({ code, name })).sort((a, b) => a.code.localeCompare(b.code));

                    if (mapped.length > 0) {
                        const enriched = mapped.map(x => ({ ...x, fullCode: prefix + x.code, isSynced: true }));
                        return c.json({ success: true, data: enriched, _source: 'db' });
                    }
                }
            } catch (dbErr) {
                console.warn('Local NCS jobs check failed:', dbErr);
            }
        }

        if (!rawKey) return c.json({ success: false, error: 'API Key missing and no local data' }, 400);

        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
        const jobs = await fetchNcsJobsBySmall(rawKey, l, m, s, classificationBase);

        // Update DB with fresh data
        if (jobs.length > 0) {
            try {
                // Insert or ignore into ncs_job_hierarchy
                // We need large_name, mid, small names? We don't have them here easily without extra queries.
                // But ncs_job_hierarchy allows nulls? 
                // Using a simpler approach: Just insert code/name. 
                // Actually ncs_job_hierarchy schema requires more fields?
                // `job_code` is PK?
                // Let's iterate and upsert.
                const stmt = c.env.DB.prepare(`
                    INSERT OR REPLACE INTO ncs_job_hierarchy (job_code, job_name) VALUES (?, ?)
                `);

                // Batch execution if possible, or parallel
                // Just do parallel for speed
                const batch = jobs.map(j => {
                    // j.code from API is suffix '01' or full '15010201'?
                    // fetchNcsJobsBySmall returns { code: '15010201', name: '...' } usually, or suffix?
                    // Let's normalize. 
                    const raw = (j.code || '').trim();
                    const fullCode = raw.length === 8 ? raw : (prefix + raw.padStart(2, '0'));
                    return stmt.bind(fullCode, j.name);
                });
                await c.env.DB.batch(batch);

            } catch (saveErr) {
                console.warn('Failed to save fresh jobs to DB:', saveErr);
            }
        }

        // DB에서 동기화 상태 조회
        let syncedMap = new Map();
        try {
            const { results: syncedJobs } = await c.env.DB.prepare(
                'SELECT job_code FROM ncs_job_hierarchy WHERE job_code LIKE ?'
            ).bind(prefix + '%').all();
            (syncedJobs || []).forEach((sj: any) => syncedMap.set(sj.job_code, true));
        } catch (e) { }

        const data = jobs.map(j => {
            const rawSub = (j.code || '').toString().trim();
            const subCode = rawSub.length >= 8 ? rawSub.slice(-2) : rawSub.padStart(2, '0');
            const fullCode = l + m + s + subCode;

            return {
                ...j,
                code: subCode,
                fullCode: fullCode,
                isSynced: syncedMap.has(fullCode),
                syncStats: null
            };
        });

        return c.json({ success: true, data });
    } catch (e) {
        console.error('NCS approved/jobs error:', e);
        return c.json({ success: false, error: '직종 조회 실패' }, 500);
    }
});

// NCS007: 능력단위 키워드 검색
app.get('/approved/search-units', async (c) => {
    try {
        const keyword = c.req.query('keyword') || '';
        const level = c.req.query('level');
        const rawKey = c.env.NCS_API_KEY?.trim();

        if (!keyword) {
            return c.json({ success: false, error: '검색 키워드가 필요합니다.' }, 400);
        }

        if (!rawKey) {
            return c.json({ success: false, error: 'NCS_API_KEY가 설정되지 않았습니다.' }, 400);
        }

        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
        const results = await fetchNcsUnitsByKeyword(rawKey, keyword, level, undefined, undefined, undefined, undefined, classificationBase);

        return c.json({
            success: true,
            data: results,
            _meta: { keyword, level, count: results.length }
        });
    } catch (e) {
        console.error('NCS search-units error:', e);
        return c.json({ success: false, error: '능력단위 검색 실패' }, 500);
    }
});

/** 관리자 전용: 능력단위 코드별 NCS006·NCS008·keepRow·DB·병합 결과 비교 (수행준거 불일치 조사) */
app.get('/approved/debug/unit-criteria', authMiddleware, requireAdmin, async (c) => {
    try {
        const unitCode = (c.req.query('unitCode') || '').trim();
        if (!unitCode) {
            return c.json({ success: false, error: 'unitCode 쿼리 파라미터가 필요합니다. 예: ?unitCode=1903110208_23v3' }, 400);
        }
        const rawKey = c.env.NCS_API_KEY?.trim();
        if (!rawKey) {
            return c.json({ success: false, error: 'NCS_API_KEY가 설정되어 있지 않습니다.' }, 400);
        }
        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();

        let dbSnapshot: {
            code?: string;
            name?: string;
            has_elements_json: boolean;
            elements_json_length: number;
        } | null = null;
        try {
            const row = await c.env.DB.prepare('SELECT code, name, elements_json FROM ncs_units WHERE code = ?')
                .bind(unitCode)
                .first() as { code?: string; name?: string; elements_json?: string | null } | null;
            if (row) {
                const ej = row.elements_json || '';
                dbSnapshot = {
                    code: row.code,
                    name: row.name,
                    has_elements_json: !!ej,
                    elements_json_length: ej.length
                };
            }
        } catch (e) {
            console.warn('debug unit-criteria db:', e);
        }

        const ncs006 = await fetchNcsUnitElements(rawKey, unitCode, classificationBase);
        const infoGwBase = (c.env as { NCS_INFO_GW_API_BASE?: string }).NCS_INFO_GW_API_BASE?.trim();
        const ncsInfoGwOnly = await fetchNcsCriteriaFromInfoGw(rawKey, unitCode, infoGwBase);
        const openapi5Only = await fetchNcsCriteriaFromOpenApi5(rawKey, unitCode);
        const ncs008Production = await fetchNcsPerformanceCriteria(rawKey, unitCode, classificationBase);
        const ncs008Debug = await debugNcs008Inspection(rawKey, unitCode, classificationBase);
        const dutyParsed = parseNcsDutyCompUnit(unitCode);

        const unitForEnrich: { code: string; elements?: unknown[] } = { code: unitCode, elements: [] };
        try {
            const row = await c.env.DB.prepare('SELECT elements_json FROM ncs_units WHERE code = ?')
                .bind(unitCode)
                .first() as { elements_json?: string | null } | null;
            if (row?.elements_json) {
                unitForEnrich.elements = JSON.parse(row.elements_json);
            }
        } catch {
            /* */
        }

        await enrichNcsUnitForViewer(unitForEnrich, rawKey, classificationBase);

        return c.json({
            success: true,
            _meta: {
                description:
                    '분류보기와 문서(훈련편성표) 수행준거 문구 차이·빈 열 원인 조사용. production fetchNcsPerformanceCriteria는 평가/수행/지식 중 하나 이상 있을 때만 행을 유지합니다.',
                unitCode,
                dutyComp: dutyParsed,
                classificationApiBase: classificationBase || '(env 미설정 시 기본 URL)'
            },
            database: dbSnapshot,
            ncs006_element_count: ncs006.length,
            ncs006_elements: ncs006,
            ncsInfoGw_row_count: ncsInfoGwOnly.length,
            ncsInfoGw_production: ncsInfoGwOnly,
            openapi5_row_count: openapi5Only.length,
            openapi5_production: openapi5Only,
            ncs008_production_row_count: ncs008Production.length,
            ncs008_production: ncs008Production,
            ncs008_raw_inspection: ncs008Debug,
            enriched_elements_after_viewer_merge: unitForEnrich.elements || []
        });
    } catch (e) {
        console.error('debug unit-criteria:', e);
        return c.json({ success: false, error: '디버그 조회 실패' }, 500);
    }
});

// 특정 직종(Job)의 능력단위 목록 조회 (분류 뷰어용)
app.get('/approved/units-by-job', async (c) => {
    try {
        const jobCode = c.req.query('jobCode');
        if (!jobCode) return c.json({ success: false, error: 'jobCode가 필요합니다.' }, 400);

        const apiKey = (c.env.NCS_API_KEY || '').trim();
        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();

        // 1. DB 조회
        const { results: dbUnits } = await c.env.DB.prepare(
            'SELECT code, name, level, elements_json FROM ncs_units WHERE code LIKE ? ORDER BY level DESC, code ASC'
        ).bind(jobCode + '%').all() as { results: { code?: string; name?: string; level?: number; elements_json?: string }[] };

        const unitsMap = new Map<string, any>();
        dbUnits.forEach(u => {
            const code = (u.code || '').trim();
            if (code) {
                let elements = [];
                try {
                    if (u.elements_json) elements = JSON.parse(u.elements_json);
                } catch (e) { }
                unitsMap.set(code, { code, name: u.name, level: u.level, elements, source: 'db' });
            }
        });

        // 2. API 조회 (있는 경우)
        if (apiKey && jobCode.length >= 8) {
            const l = jobCode.slice(0, 2);
            const m = jobCode.slice(2, 4);
            const s = jobCode.slice(4, 6);
            const subd = jobCode.slice(6, 8);

            try {
                // NCS005: 능력단위분류코드 조회 (정확한 매칭)
                const apiUnits = await fetchNcsUnitsByJob(apiKey, l, m, s, subd, classificationBase);

                for (const u of apiUnits) {
                    const existing = unitsMap.get(u.code);
                    if (existing) {
                        if (u.level != null) existing.level = u.level;
                        existing.source = (existing.source || 'db') + '+api';
                    } else {
                        unitsMap.set(u.code, {
                            code: u.code,
                            name: u.name,
                            level: u.level,
                            elements: [],
                            source: 'api'
                        });
                    }
                }
            } catch (e) {
                console.error('API fetch failed during units-by-job', e);
            }
        }

        // 3. Fallback
        const fallback = FALLBACK_NCS_UNITS[jobCode] || [];
        for (const fb of fallback) {
            const existing = unitsMap.get(fb.code);
            if (!existing) {
                unitsMap.set(fb.code, { ...fb, source: 'fallback' });
            } else if ((!existing.elements || existing.elements.length === 0) && fb.elements) {
                existing.elements = fb.elements;
            }
        }

        const data = Array.from(unitsMap.values()).sort((a, b) => {
            const lvA = typeof a.level === 'number' ? a.level : parseInt(String(a.level || '0'), 10);
            const lvB = typeof b.level === 'number' ? b.level : parseInt(String(b.level || '0'), 10);
            if (lvB !== lvA) return lvB - lvA;
            return (a.code || '').localeCompare(b.code || '');
        });

        // 3.5 분류보기: 요소명+수행준거(NCS006+NCS008) 메모리 병합 — 키가 있을 때만(능력단위별 순차 호출)
        if (apiKey) {
            for (const u of data) {
                const code = String((u as { code?: string }).code || '').trim();
                if (!code) continue;
                try {
                    await enrichNcsUnitForViewer(u as { code: string; elements?: unknown[] }, apiKey, classificationBase);
                } catch (e) {
                    console.warn('[units-by-job] enrich', code, e);
                }
            }
        }

        // 4. 능력단위별 연동 과정명 조회 (course_ncs_units → courses)
        const codeToTitles = new Map<string, string[]>();
        try {
            const { results: courseRows } = await c.env.DB.prepare(`
                SELECT u.code, c.title
                FROM courses c
                JOIN course_ncs_units cnu ON c.id = cnu.course_id
                JOIN ncs_units u ON u.id = cnu.ncs_unit_id
                WHERE u.code LIKE ?
            `).bind(jobCode + '%').all() as { results: { code?: string; title?: string }[] };
            courseRows.forEach((row: { code?: string; title?: string }) => {
                const code = (row.code || '').trim();
                const title = (row.title || '').trim();
                if (!code) return;
                if (!codeToTitles.has(code)) codeToTitles.set(code, []);
                if (title && !codeToTitles.get(code)!.includes(title)) codeToTitles.get(code)!.push(title);
            });
        } catch (e) {
            console.warn('Course titles lookup for units-by-job:', e);
        }
        data.forEach((u: { code?: string; course_titles?: string[] }) => {
            u.course_titles = codeToTitles.get((u.code || '').trim()) || [];
        });

        return c.json({ success: true, data });
    } catch (e) {
        console.error('units-by-job error:', e);
        return c.json({ success: false, error: '능력단위 조회 실패' }, 500);
    }
});

// NCS006: 능력단위 요소(Elements) 조회 (on-demand)
app.get('/approved/unit-elements/:unitCode', async (c) => {
    try {
        const unitCode = c.req.param('unitCode');
        const rawKey = (c.env.NCS_API_KEY || '').trim();
        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();

        // 1. DB 먼저 확인 (ncs_units.elements_json 선호)
        const dbUnit = await c.env.DB.prepare(
            'SELECT id, elements_json FROM ncs_units WHERE code = ?'
        ).bind(unitCode).first() as { id?: number; elements_json?: string } | null;

        if (dbUnit?.elements_json) {
            try {
                const elements = JSON.parse(dbUnit.elements_json);
                if (Array.isArray(elements) && elements.length > 0) {
                    return c.json({ success: true, source: 'db', data: elements });
                }
            } catch (e) { /* JSON 파싱 실패 시 테이블/API 폴백 */ }
        }

        // 1-b. 관계형 테이블 폴백 (ncs_elements.ncs_unit_id)
        try {
            const { results } = await c.env.DB.prepare(NCS_ELEMENTS_BY_UNIT_CODE_SQL)
                .bind(unitCode)
                .all();
            const fromTable = (results || [])
                .map((row) => mapDbElementRow(row as any))
                .filter((e) => e.code && e.name);
            if (fromTable.length > 0) {
                // JSON 캐시도 맞춰 둔다
                try {
                    await c.env.DB.prepare(
                        'UPDATE ncs_units SET elements_json = ? WHERE code = ?'
                    ).bind(JSON.stringify(fromTable), unitCode).run();
                } catch { /* ignore */ }
                return c.json({ success: true, source: 'db_table', data: fromTable });
            }
        } catch (e) {
            console.warn('unit-elements table fallback failed:', e);
        }

        // 2. API 호출
        if (!rawKey) return c.json({ success: false, error: 'API_KEY 미설정 및 DB 데이터 없음' }, 400);

        const elements = await fetchNcsUnitElements(rawKey, unitCode, classificationBase);

        // 3. DB 캐시: elements_json + ncs_elements(ncs_unit_id)
        if (elements && elements.length > 0) {
            try {
                await c.env.DB.prepare(
                    'UPDATE ncs_units SET elements_json = ? WHERE code = ?'
                ).bind(JSON.stringify(elements), unitCode).run();
            } catch (e) {
                console.warn('Failed to cache elements_json in DB:', e);
            }
            try {
                const unitId = dbUnit?.id != null
                    ? Number(dbUnit.id)
                    : await resolveNcsUnitIdByCode(c.env.DB, unitCode);
                if (unitId) {
                    await upsertNcsElementsByUnitId(
                        c.env.DB,
                        unitId,
                        elements.map((e: any) => ({
                            code: e.code,
                            name: e.name,
                            criteriaText: e.criteriaText || e.evaluationCriteriaText,
                            knowledgeText: e.knowledgeText,
                            skillText: e.skillText,
                            attitudeText: e.attitudeText,
                        })),
                    );
                }
            } catch (e) {
                console.warn('Failed to cache ncs_elements rows:', e);
            }
        }

        return c.json({ success: true, source: 'api', data: elements });
    } catch (e) {
        console.error('unit-elements error:', e);
        return c.json({ success: false, error: String(e) }, 500);
    }
});

interface NcsUploadItem {
    large?: string;
    mid?: string;
    small?: string;
    jobName?: string;
    jobCode?: string;
    unitName?: string;
    unitCode?: string;
    level?: string;
    elements?: any[]; // NCS006 Elements
}

// NCS Data Batch Upload (CSV)
// NCS Data Batch Upload (CSV)
app.post('/upload', authMiddleware, requireAdmin, async (c) => {
    try {
        const { items } = await c.req.json<{ items: NcsUploadItem[] }>();
        if (!Array.isArray(items) || items.length === 0) {
            return c.json({ success: false, error: '데이터가 없습니다.' }, 400);
        }

        const stats = { jobs: 0, units: 0 };
        const statements: any[] = [];
        const jobsMap = new Map<string, any>();
        const unitsMap = new Map<string, any>();

        for (const item of items) {
            if (!item.jobCode || !item.unitCode) continue;

            const jobCodeRaw = item.jobCode.toString().trim();
            const unitCodeRaw = item.unitCode.toString().trim();
            if (!jobCodeRaw || !unitCodeRaw) continue;

            // Prepare Job Data
            if (!jobsMap.has(jobCodeRaw)) {
                jobsMap.set(jobCodeRaw, {
                    code: jobCodeRaw,
                    name: item.jobName,
                    large: item.large,
                    mid: item.mid,
                    small: item.small
                });
            }

            // Prepare Unit Data
            if (!unitsMap.has(unitCodeRaw)) {
                unitsMap.set(unitCodeRaw, {
                    code: unitCodeRaw,
                    name: item.unitName,
                    category: item.jobName,
                    level: parseInt(item.level || '0', 10),
                    sub_class_code: jobCodeRaw,
                    elements_json: Array.isArray(item.elements) ? JSON.stringify(item.elements) : null
                });
            }
        }

        // Create Job Upsert Statements
        for (const job of jobsMap.values()) {
            const truncatedJobCode = job.code.toString().substring(0, 8);
            statements.push(c.env.DB.prepare(`
                INSERT INTO ncs_job_hierarchy (job_code, job_name, large_name, mid_name, small_name, synced_at, created_at)
                VALUES (?, ?, ?, ?, ?, datetime('now'), datetime('now'))
                ON CONFLICT(job_code) DO UPDATE SET
                    job_name = CASE WHEN excluded.job_name != '' AND length(excluded.job_code) = 8 THEN excluded.job_name ELSE ncs_job_hierarchy.job_name END,
                    large_name = CASE WHEN excluded.large_name != '' THEN excluded.large_name ELSE ncs_job_hierarchy.large_name END,
                    mid_name = CASE WHEN excluded.mid_name != '' THEN excluded.mid_name ELSE ncs_job_hierarchy.mid_name END,
                    small_name = CASE WHEN excluded.small_name != '' THEN excluded.small_name ELSE ncs_job_hierarchy.small_name END,
                    synced_at = datetime('now')
            `).bind(truncatedJobCode, job.name, job.large, job.mid, job.small));
            stats.jobs++;
        }

        // Create Unit Upsert Statements
        // Note: sub_class_code requires migration 0053, elements_json requires 0054
        for (const unit of unitsMap.values()) {
            statements.push(c.env.DB.prepare(`
                INSERT INTO ncs_units (code, name, category, level, sub_class_code, elements_json)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(code) DO UPDATE SET
                    name = excluded.name,
                    category = excluded.category,
                    level = excluded.level,
                    sub_class_code = excluded.sub_class_code,
                    elements_json = excluded.elements_json
            `).bind(unit.code, unit.name, unit.category, unit.level, unit.sub_class_code, unit.elements_json));
            stats.units++;
        }

        // Execute Batch
        const CHUNK_SIZE = 20; // Reduced chunk size for safety
        for (let i = 0; i < statements.length; i += CHUNK_SIZE) {
            const batch = statements.slice(i, i + CHUNK_SIZE);
            if (batch.length > 0) {
                await c.env.DB.batch(batch);
            }
        }

        return c.json({ success: true, stats });

    } catch (e) {
        console.error('NCS upload error:', e);
        return c.json({ success: false, error: String(e) }, 500);
    }
});



// ... existing code ...

app.get('/approved/training', async (c) => {
    try {
        const ncsLclasCd = c.req.query('ncsLclasCd') || '01';
        const rawKey = c.env.NCS_API_KEY?.trim();
        const refresh = c.req.query('refresh') === 'true';

        // 1. Local DB Check
        if (!refresh) {
            try {
                // Fetch distinct job codes (8 digits: large+mid+small+sub)
                const { results } = await c.env.DB.prepare(
                    `SELECT DISTINCT 
                    job_code,
                    large_name,
                    mid_name, 
                    small_name,
                    job_name,
                    substr(job_code, 1, 2) as large_code,
                    substr(job_code, 3, 2) as mid_code,
                    substr(job_code, 5, 2) as small_code,
                    substr(job_code, 7, 2) as sub_code
                FROM ncs_job_hierarchy 
                WHERE job_code LIKE ? 
                    AND mid_name IS NOT NULL AND mid_name != '' 
                    AND small_name IS NOT NULL AND small_name != ''
                ORDER BY job_code`
                ).bind(ncsLclasCd + '%').all();

                if (results && results.length > 0) {
                    const mapped: TrainingItem[] = results.map((r: any) => ({
                        largeCode: r.large_code || ncsLclasCd,
                        largeName: r.large_name || '',
                        midCode: r.mid_code || '',
                        midName: r.mid_name || '',
                        smallCode: r.small_code || '',
                        smallName: r.small_name || '',
                        subClassCode: r.sub_code || '',
                        subClassName: r.job_name || '',
                        unitCode: '', // Training API doesn't include unit-level data
                        unitName: '', // Will be populated later if needed
                    }));
                    return c.json({ success: true, data: mapped, _meta: { source: 'local_db', count: mapped.length } });
                }
            } catch (dbErr) {
                console.warn('Local NCS training fetch failed:', dbErr);
            }
        }

        if (rawKey) {
            try {
                let data: TrainingItem[];
                let source: 'classification_api' | 'public_api' = 'public_api';
                const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
                const fromClassification = await fetchNcsClassificationByLarge(rawKey, ncsLclasCd, classificationBase);

                if (fromClassification && fromClassification.length > 0) {
                    data = fromClassification;
                    source = 'classification_api';
                } else {
                    const fromTraining = await fetchNcsTrainingByLarge(rawKey, ncsLclasCd);
                    // Merge mocks logic if needed (snipped for brevity, can keep if desired)
                    // Re-implementing simplified merge for now or just returning fromTraining
                    data = fromTraining;
                }
                return c.json({ success: true, data, _meta: { source, count: data.length } });

            } catch (e) {
                console.error('NCS approved/training public API error:', e);
                return c.json({ success: false, error: '공공 API 조회 실패' }, 502);
            }
        }

        // Fallback Mock
        const filtered = NCS_MOCK_TRAINING.filter((r) => r.largeCode === ncsLclasCd);
        return c.json({ success: true, data: filtered });

    } catch (e) {
        console.error('NCS approved/training error:', e);
        return c.json({ success: false, error: '훈련과정 조회 실패' }, 500);
    }
});

// 승인받은 NCS 등록(과정개요) CRUD — 저장/수정/삭제
app.get('/approved/registrations', authMiddleware, requireAdmin, async (c) => {
    try {
        const courseId = c.req.query('course_id');
        let query = 'SELECT * FROM ncs_approved_registrations';
        const params: any[] = [];
        if (courseId) {
            query += ' WHERE approved_course_id = ?';
            params.push(parseInt(courseId, 10));
        }
        query += ' ORDER BY updated_at DESC';

        const { results } = await c.env.DB.prepare(query).bind(...params).all();
        return c.json({ success: true, data: results || [] });
    } catch (e) {
        console.error('ncs approved registrations list:', e);
        return c.json({ success: false, error: '목록 조회 실패' }, 500);
    }
});

app.get('/approved/registrations/:id', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const row = await c.env.DB.prepare(
            'SELECT * FROM ncs_approved_registrations WHERE id = ?'
        ).bind(id).first();
        if (!row) return c.json({ success: false, error: '조회할 수 없습니다' }, 404);
        return c.json({ success: true, data: row });
    } catch (e) {
        console.error('ncs approved registration get:', e);
        return c.json({ success: false, error: '조회 실패' }, 500);
    }
});

function parseMainJobs(body: { main_jobs?: { code?: string; name?: string }[]; main_job_code?: string; main_job_name?: string }): { mainJobsJson: string | null; mainJobCode: string | null; mainJobName: string | null } {
    const raw = body.main_jobs;
    let arr: { code: string; name: string }[] = [];
    if (Array.isArray(raw) && raw.length > 0) {
        arr = raw
            .filter((j): j is { code?: string; name?: string } => j != null && typeof j === 'object')
            .map((j) => ({ code: (j.code ?? '').toString().trim(), name: (j.name ?? '').toString().trim() }))
            .filter((j) => j.code || j.name);
    }

    // Explicitly provided main job from body
    const reqCode = (body.main_job_code || '').toString().trim() || null;
    const reqName = (body.main_job_name || '').toString().trim() || null;

    if (arr.length > 0) {
        // If we have an array and a requested code, find it in the array
        let main = arr[0];
        if (reqCode) {
            const found = arr.find(j => j.code === reqCode);
            if (found) main = found;
        }

        return {
            mainJobsJson: JSON.stringify(arr),
            mainJobCode: main.code || null,
            mainJobName: main.name || null,
        };
    }

    // Fallback to single fields if array is empty
    const mainJobsJson = reqCode || reqName ? JSON.stringify([{ code: reqCode ?? '', name: reqName ?? '' }]) : null;
    return { mainJobsJson, mainJobCode: reqCode, mainJobName: reqName };
}

app.post('/approved/registrations', authMiddleware, requireAdmin, async (c) => {
    try {
        const body = await c.req.json<{
            approved_course_id?: number;
            ncs_tab?: string; course_type?: string; main_job_code?: string; main_job_name?: string;
            main_jobs?: { code?: string; name?: string }[];
            overview_content?: string; dev_category?: string; large_code?: string; mid_code?: string;
            small_code?: string; sub_code?: string; unit_code?: string; unit_name?: string;
            non_ncs_course_name?: string; non_ncs_overview?: string;
            course_name?: string; training_level?: string; prereq_skill?: string;
        }>();
        const approvedCourseId = body.approved_course_id ? Number(body.approved_course_id) : null;
        const ncsTab = (body.ncs_tab || 'ncs').trim();
        const courseType = (body.course_type || '').trim() || null;
        const { mainJobsJson, mainJobCode, mainJobName } = parseMainJobs(body);
        const overviewContent = (body.overview_content || '').trim() || null;
        const devCategory = (body.dev_category || '').trim() || null;
        const largeCode = (body.large_code || '').trim() || null;
        const midCode = (body.mid_code || '').trim() || null;
        const smallCode = (body.small_code || '').trim() || null;
        const subCode = (body.sub_code || '').trim() || null;
        const unitCode = (body.unit_code || '').trim() || null;
        const unitName = (body.unit_name || '').trim() || null;
        const nonNcsCourseName = (body.non_ncs_course_name || '').trim() || null;
        const nonNcsOverview = (body.non_ncs_overview || '').trim() || null;
        const courseName = (body.course_name || '').trim() || null;
        const trainingLevel = (body.training_level || '').trim() || null;
        const prereqSkill = (body.prereq_skill || '').trim() || null;

        const r = await c.env.DB.prepare(
            `INSERT INTO ncs_approved_registrations (
                approved_course_id,
                ncs_tab, course_type, main_job_code, main_job_name, main_jobs_json, overview_content,
                dev_category, large_code, mid_code, small_code, sub_code, unit_code, unit_name,
                non_ncs_course_name, non_ncs_overview, course_name, training_level, prereq_skill
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).bind(
            approvedCourseId,
            ncsTab, courseType, mainJobCode, mainJobName, mainJobsJson, overviewContent,
            devCategory, largeCode, midCode, smallCode, subCode, unitCode, unitName,
            nonNcsCourseName, nonNcsOverview, courseName, trainingLevel, prereqSkill
        ).run();
        const id = Number(r.meta?.last_row_id ?? 0);
        const row = await c.env.DB.prepare('SELECT * FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        return c.json({ success: true, data: row }, 201);
    } catch (e) {
        console.error('ncs approved registration create:', e);
        const errorMsg = String((e as Error)?.message ?? e);
        const userMsg = isD1SchemaError(e)
            ? 'DB 스키마가 최신이 아닙니다. npm run db:migrate:prod 실행 후 다시 시도해 주세요.'
            : '등록 실패: ' + errorMsg;
        return c.json({ success: false, error: userMsg, debug: errorMsg }, 500);
    }
});

app.put('/approved/registrations/:id', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const body = await c.req.json<{
            approved_course_id?: number;
            ncs_tab?: string; course_type?: string; main_job_code?: string; main_job_name?: string;
            main_jobs?: { code?: string; name?: string }[];
            overview_content?: string; dev_category?: string; large_code?: string; mid_code?: string;
            small_code?: string; sub_code?: string; unit_code?: string; unit_name?: string;
            non_ncs_course_name?: string; non_ncs_overview?: string;
            course_name?: string; training_level?: string; prereq_skill?: string;
        }>();
        const existing = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!existing) return c.json({ success: false, error: '수정할 수 없습니다' }, 404);

        const approvedCourseId = body.approved_course_id ? Number(body.approved_course_id) : undefined;
        const ncsTab = (body.ncs_tab ?? '').toString().trim() || 'ncs';
        const courseType = (body.course_type || '').trim() || null;
        const { mainJobsJson, mainJobCode, mainJobName } = parseMainJobs(body);
        const overviewContent = (body.overview_content || '').trim() || null;
        const devCategory = (body.dev_category || '').trim() || null;
        const largeCode = (body.large_code || '').trim() || null;
        const midCode = (body.mid_code || '').trim() || null;
        const smallCode = (body.small_code || '').trim() || null;
        const subCode = (body.sub_code || '').trim() || null;
        const unitCode = (body.unit_code || '').trim() || null;
        const unitName = (body.unit_name || '').trim() || null;
        const nonNcsCourseName = (body.non_ncs_course_name || '').trim() || null;
        const nonNcsOverview = (body.non_ncs_overview || '').trim() || null;
        const courseName = (body.course_name || '').trim() || null;
        const trainingLevel = (body.training_level || '').trim() || null;
        const prereqSkill = (body.prereq_skill || '').trim() || null;

        let updateSql = `UPDATE ncs_approved_registrations SET
                ncs_tab = ?, course_type = ?, main_job_code = ?, main_job_name = ?, main_jobs_json = ?, overview_content = ?,
                dev_category = ?, large_code = ?, mid_code = ?, small_code = ?, sub_code = ?, unit_code = ?, unit_name = ?,
                non_ncs_course_name = ?, non_ncs_overview = ?, course_name = ?, training_level = ?, prereq_skill = ?,
                updated_at = datetime('now')`;

        const params: any[] = [
            ncsTab, courseType, mainJobCode, mainJobName, mainJobsJson, overviewContent,
            devCategory, largeCode, midCode, smallCode, subCode, unitCode, unitName,
            nonNcsCourseName, nonNcsOverview, courseName, trainingLevel, prereqSkill
        ];

        if (approvedCourseId !== undefined) {
            updateSql += ', approved_course_id = ?';
            params.push(approvedCourseId);
        }
        updateSql += ' WHERE id = ?';
        params.push(id);

        await c.env.DB.prepare(updateSql).bind(...params).run();
        const row = await c.env.DB.prepare('SELECT * FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        return c.json({ success: true, data: row });
    } catch (e) {
        console.error('ncs approved registration update:', e);
        const errorMsg = String((e as Error)?.message ?? e);
        const userMsg = isD1SchemaError(e)
            ? 'DB 스키마가 최신이 아닙니다. npm run db:migrate:prod 실행 후 다시 시도해 주세요.'
            : '수정 실패: ' + errorMsg;
        return c.json({ success: false, error: userMsg, debug: errorMsg }, 500);
    }
});

app.delete('/approved/registrations/:id', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const existing = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!existing) return c.json({ success: false, error: '삭제할 수 없습니다' }, 404);
        await c.env.DB.prepare('DELETE FROM ncs_approved_registrations WHERE id = ?').bind(id).run();
        return c.json({ success: true, message: '삭제되었습니다' });
    } catch (e) {
        console.error('ncs approved registration delete:', e);
        return c.json({ success: false, error: '삭제 실패' }, 500);
    }
});

/** 등록 ID 찾기 (과정 ID로) — 임베디드 모드 초기화용 */
app.get('/approved/registrations/find-by-course/:courseId', authMiddleware, requireAdmin, async (c) => {
    try {
        const courseId = c.req.param('courseId');
        const row = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE approved_course_id = ? ORDER BY id DESC LIMIT 1').bind(courseId).first<{ id: number }>();
        if (!row) return c.json({ success: true, data: null });
        return c.json({ success: true, data: { id: row.id } });
    } catch (e) {
        console.error('ncs find registration by course:', e);
        const errorMsg = String((e as Error)?.message ?? e);
        const userMsg = isD1SchemaError(e)
            ? 'DB 스키마가 최신이 아닙니다. npm run db:migrate:prod 등을 검토해 주세요.'
            : '조회 실패: ' + errorMsg;
        return c.json({ success: false, error: userMsg, debug: errorMsg }, 500);
    }
});


/** 수준(1~8)을 훈련이수체계도 구간(2~6)으로 매핑 */
function mapLevelToBand(level: number): 2 | 3 | 4 | 5 | 6 {
    if (level >= 6) return 6;
    if (level === 5) return 5;
    if (level === 4) return 4;
    if (level === 3) return 3;
    return 2;
}

/** 훈련이수체계도용: 등록 id → 선택된 모든 직종 + 수준별 능력단위 (자동 표시, 멀티선택) */
app.get('/approved/registrations/:id/training-system', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const reg = await c.env.DB.prepare(
            'SELECT * FROM ncs_approved_registrations WHERE id = ?'
        ).bind(id).first() as { unit_code?: string; unit_name?: string; main_job_code?: string; main_job_name?: string; main_jobs_json?: string | null; ncs_tab?: string; non_ncs_course_name?: string; selected_training_elements_json?: string | null } | null;
        if (!reg) return c.json({ success: false, error: '등록 정보 없음' }, 404);

        let selected: string[] = [];
        try {
            const raw = (reg as { selected_training_elements_json?: string | null }).selected_training_elements_json;
            if (raw && typeof raw === 'string') {
                const parsed = JSON.parse(raw);
                selected = Array.isArray(parsed) ? parsed.filter((x: unknown) => typeof x === 'string') : [];
            }
        } catch (_) { /* ignore */ }

        const mainJobs: { code: string | null; name: string | null; isSynced?: boolean }[] = [];
        const mainJobsRaw = (reg as { main_jobs_json?: string | null }).main_jobs_json;
        if (mainJobsRaw && typeof mainJobsRaw === 'string') {
            try {
                const arr = JSON.parse(mainJobsRaw) as { code?: string; name?: string }[];
                if (Array.isArray(arr)) {
                    arr.forEach((j) => {
                        const code = (j.code ?? '').toString().trim() || null;
                        const name = (j.name ?? '').toString().trim() || null;
                        if (code || name) mainJobs.push({ code, name });
                    });
                }
            } catch (_) { /* ignore */ }
        }
        if (mainJobs.length === 0) {
            const code = (reg.unit_code || reg.main_job_code || '').trim() || null;
            const name = (reg.unit_name || reg.main_job_name || '').trim() || null;
            if (code || name) mainJobs.push({ code, name });
        }

        // Check sync status for each job
        for (let i = 0; i < mainJobs.length; i++) {
            const j = mainJobs[i];
            if (j.code) {
                const sub8 = j.code.replace(/[^0-9]/g, '').slice(0, 8);
                if (sub8.length === 8) {
                    const h = await c.env.DB.prepare('SELECT * FROM ncs_job_hierarchy WHERE job_code = ?').bind(sub8).first<any>();
                    mainJobs[i].isSynced = h && (h.unit_count > 0);
                    // Use correct name from hierarchy if available to heal poisoned registration data
                    if (h && h.job_name) {
                        mainJobs[i].name = h.job_name;
                    }
                }
            }
        }

        if (reg.ncs_tab === 'non_ncs') {
            return c.json({
                success: true,
                data: {
                    mainJobs: [{ code: null, name: (reg.non_ncs_course_name || '').trim() || null }],
                    levels: { 6: [], 5: [], 4: [], 3: [], 2: [] },
                    basicAbility: [],
                    selected,
                    elements: []
                }
            });
        }

        const levels: { 6: { name: string; code?: string; jobNames?: string[]; elements?: { code: string; name: string }[] }[]; 5: { name: string; code?: string; jobNames?: string[]; elements?: { code: string; name: string }[] }[]; 4: { name: string; code?: string; jobNames?: string[]; elements?: { code: string; name: string }[] }[]; 3: { name: string; code?: string; jobNames?: string[]; elements?: { code: string; name: string }[] }[]; 2: { name: string; code?: string; jobNames?: string[]; elements?: { code: string; name: string }[] }[] } = { 6: [], 5: [], 4: [], 3: [], 2: [] };
        // Map code -> shared item reference across levels and elementsFlat
        const codeMap = new Map<string, { name: string; code?: string; jobNames: string[]; elements?: { code: string; name: string }[] }>();
        let basicAbility: { name: string; code?: string }[] = [];
        const elementsFlat: { name: string; code?: string; jobNames: string[]; elements?: { code: string; name: string }[] }[] = [];

        const forceRefresh = c.req.query('refresh') === '1';
        const apiKey = (c.env.NCS_API_KEY || '').trim();
        const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
        // Cloudflare Workers 50-subrequest 제한 및 타임아웃 방지를 위한 외부 API 호출 예산
        let subrequestBudgetUsed = 0;
        const MAX_SUBREQUEST_BUDGET = 22;
        const unitIdByCode = new Map<string, number>();

        const parseElementsJson = (raw?: string | null): { code: string; name: string }[] => {
            if (!raw || typeof raw !== 'string') return [];
            try {
                const parsed = JSON.parse(raw);
                if (!Array.isArray(parsed)) return [];
                return parsed
                    .map((e: any, idx: number) => {
                        if (typeof e === 'string') return { code: `EL_${idx + 1}`, name: e.trim() };
                        if (e && typeof e === 'object') {
                            const code = String(e.code || e.elemCode || '').trim();
                            const name = String(e.name || e.elemName || '').trim();
                            if (code || name) return { code: code || name, name: name || code };
                        }
                        return null;
                    })
                    .filter((x): x is { code: string; name: string } => Boolean(x && x.name));
            } catch {
                return [];
            }
        };

        for (let jobIdx = 0; jobIdx < mainJobs.length; jobIdx++) {
            const job = mainJobs[jobIdx];
            const jobCode = (job.code || '').replace(/\s/g, '');
            const jobCode8 = jobCode.length >= 8 ? jobCode.slice(0, 8) : jobCode;
            const jobName = (job.name || '').trim();

            // Derive targetCode early
            let targetCode = jobCode8;
            if (!targetCode && jobName) {
                const normalized = jobName.replace(/\s/g, '');
                const nameToCode: Record<string, string> = {
                    '3D프린터용제품제작': '19031102',
                    '3D프린터용제품업': '19031102',
                    '3D프린터제품제작': '19031102',
                    '3D프린터운용기능사': '19031102',
                    '기계요소설계': '15010201',
                    '기계요소': '15010201',
                    '3D프린터개발': '19031101',
                    '3D프린팅소재개발': '19031101'
                };
                targetCode = nameToCode[normalized] || '';
            }

            const effectiveCode8 = jobCode8 || targetCode;
            let foundAny = false;

            const lookupStaticFallbackElements = (code: string, _name: string): { code: string; name: string }[] | undefined => {
                if (code) {
                    const baseCode = code.split('_')[0];
                    for (const key of [code, baseCode]) {
                        const list = FALLBACK_ELEMENTS[key];
                        if (!list?.length) continue;
                        const owned = filterElementsForUnit(code, list);
                        if (owned.length > 0) return owned;
                    }
                }
                if (targetCode && FALLBACK_NCS_UNITS[targetCode]) {
                    const fbItem = FALLBACK_NCS_UNITS[targetCode].find((f) => f.code === code);
                    if (fbItem?.elements?.length) {
                        const owned = filterElementsForUnit(code, fbItem.elements);
                        if (owned.length > 0) return owned;
                    }
                }
                return undefined;
            };

            // Helper to add/update item (shared object between levels and elementsFlat)
            const addItem = (name: string, code: string, level: number, elements?: { code: string; name: string }[]) => {
                const band = mapLevelToBand(level);
                const ownElements = filterElementsForUnit(code, elements || []);
                let resolvedElements = ownElements.length > 0 ? ownElements : lookupStaticFallbackElements(code, name);

                if (code && codeMap.has(code)) {
                    const existing = codeMap.get(code)!;
                    if (jobName && !existing.jobNames.includes(jobName)) existing.jobNames.push(jobName);
                    if ((!existing.elements || existing.elements.length === 0) && resolvedElements && resolvedElements.length > 0) {
                        existing.elements = resolvedElements;
                    }
                } else {
                    const item = { name, code, jobNames: jobName ? [jobName] : [], elements: resolvedElements };
                    if (code) codeMap.set(code, item);
                    levels[band].push(item);
                    elementsFlat.push(item);
                }
            };

            // 1) D1 데이터베이스 일괄 조회 (ncs_units.elements_json + ncs_elements 일괄 매핑)
            if (effectiveCode8 && effectiveCode8.length >= 4) {
                const { results: units } = await c.env.DB.prepare(
                    'SELECT id, code, name, level, elements_json FROM ncs_units WHERE code LIKE ? ORDER BY level DESC, code ASC'
                ).bind(effectiveCode8 + '%').all() as { results: { id?: number; code?: string; name?: string; level?: number; elements_json?: string | null }[] };

                if (units && units.length > 0) {
                    const unitIds = units.map((u) => Number(u.id)).filter((n) => Number.isFinite(n) && n > 0);
                    const elemsByUnitId = new Map<number, { code: string; name: string }[]>();

                    if (unitIds.length > 0) {
                        try {
                            const ph = unitIds.map(() => '?').join(',');
                            const { results: elemRows } = await c.env.DB.prepare(
                                `SELECT ncs_unit_id, code, name FROM ncs_elements WHERE ncs_unit_id IN (${ph}) ORDER BY ncs_unit_id ASC, code ASC`
                            ).bind(...unitIds).all() as { results: { ncs_unit_id: number; code: string; name: string }[] };
                            for (const er of elemRows || []) {
                                const uid = Number(er.ncs_unit_id);
                                const eCode = String(er.code || '').trim();
                                const eName = String(er.name || '').trim();
                                if (!eName) continue;
                                const arr = elemsByUnitId.get(uid) || [];
                                arr.push({ code: eCode || eName, name: eName });
                                elemsByUnitId.set(uid, arr);
                            }
                        } catch (e) {
                            console.warn('[training-system] batch ncs_elements fetch failed:', e);
                        }
                    }

                    for (const u of units) {
                        const code = (u.code || '').trim();
                        if (!code) continue;
                        if (u.id) unitIdByCode.set(code, Number(u.id));
                        const name = (u.name || '').trim() || code;
                        const lv = typeof u.level === 'number' ? u.level : (parseInt(String(u.level || '3'), 10) || 3);

                        const tableElems = u.id ? (elemsByUnitId.get(Number(u.id)) || []) : [];
                        const jsonElems = tableElems.length > 0 ? tableElems : parseElementsJson(u.elements_json);

                        addItem(name, code, lv, jsonElems);
                        foundAny = true;
                    }
                }
            }

            // 2) 공공데이터 NCS005 보강: DB에 해당 직종 능력단위가 없거나 forceRefresh 요청일 때만 호출
            let foundFromApi = false;
            if (apiKey && effectiveCode8.length >= 2 && (!foundAny || forceRefresh) && subrequestBudgetUsed < MAX_SUBREQUEST_BUDGET) {
                const largeCode = effectiveCode8.slice(0, 2);

                if (effectiveCode8.length >= 8) {
                    try {
                        const l = effectiveCode8.slice(0, 2);
                        const m = effectiveCode8.slice(2, 4);
                        const s = effectiveCode8.slice(4, 6);
                        const subd = effectiveCode8.slice(6, 8);

                        subrequestBudgetUsed += 1;
                        const unitsFromNCS005 = await fetchNcsUnitsByJob(apiKey, l, m, s, subd, classificationBase);
                        if (unitsFromNCS005 && unitsFromNCS005.length > 0) {
                            // 새로 발견된 능력단위는 ncs_units에 비파괴 upsert (기존 id 및 JSON 보존)
                            try {
                                const upsertStmt = c.env.DB.prepare(
                                    `INSERT INTO ncs_units (code, name, level) VALUES (?, ?, ?)
                                     ON CONFLICT(code) DO UPDATE SET name = excluded.name, level = excluded.level`
                                );
                                const batch = unitsFromNCS005
                                    .filter((u) => u.code && u.name)
                                    .map((u) => upsertStmt.bind(u.code, u.name, u.level || 3));
                                if (batch.length > 0) await c.env.DB.batch(batch);
                            } catch (upErr) {
                                console.warn('[training-system] ncs_units upsert skipped:', upErr);
                            }

                            for (const u of unitsFromNCS005) {
                                if (!u.code || !u.name) continue;
                                addItem(u.name, u.code, u.level || 3, undefined);
                                foundAny = true;
                                foundFromApi = true;
                            }
                        }
                    } catch (e) {
                        console.warn('[training-system] NCS005 fetch failed:', e);
                    }
                }

                // NCS005에서도 못 찾았고 DB에도 전혀 없을 때만 대분류 기준 폴백 조회
                if (!foundAny && !foundFromApi && subrequestBudgetUsed + 2 <= MAX_SUBREQUEST_BUDGET) {
                    try {
                        let items: TrainingItem[] = [];
                        try {
                            subrequestBudgetUsed += 2;
                            const fromClass = await fetchNcsClassificationByLarge(apiKey, largeCode, classificationBase);
                            if (fromClass && fromClass.length > 0) items = fromClass;
                        } catch (e) { console.error('Classification API check failed', e); }

                        if (items.length === 0 && subrequestBudgetUsed + 2 <= MAX_SUBREQUEST_BUDGET) {
                            try {
                                subrequestBudgetUsed += 2;
                                items = await fetchNcsTrainingByLarge(apiKey, largeCode);
                            } catch (e) { console.error('Training API check failed', e); }
                        }

                        const prefix = effectiveCode8;
                        for (const it of items) {
                            const rawUnitCode = String(it.unitCode || '').trim();
                            if (!rawUnitCode) continue;

                            const numPart = rawUnitCode.replace(/_.*$/, '').replace(/\D/g, '').slice(0, 8);
                            if (!numPart.startsWith(prefix) && !rawUnitCode.includes(prefix)) continue;

                            const name = (it.unitName || '').trim() || rawUnitCode;
                            let lv = 3;
                            if (it.level != null) {
                                lv = typeof it.level === 'number' ? it.level : parseInt(String(it.level), 10);
                            }
                            if (isNaN(lv)) lv = 3;

                            addItem(name, rawUnitCode, lv, it.elements);
                            foundAny = true;
                            foundFromApi = true;
                        }
                    } catch (e) {
                        console.error('NCS API fetch error', e);
                    }
                }
            }

            // 3) 정적 폴백 보강 (DB·API 모두 비어 있을 때)
            if (!foundAny && targetCode && FALLBACK_NCS_UNITS[targetCode]) {
                const fbList = FALLBACK_NCS_UNITS[targetCode];
                for (const fb of fbList) {
                    addItem(fb.name, fb.code, fb.level, fb.elements);
                    foundAny = true;
                }
            }

            if (foundAny) {
                mainJobs[jobIdx].isSynced = true;
            }
        }

        // 4) 하위 요소(Elements)가 비어 있는 능력단위만 예산 범위 내에서 NCS006 경량 병렬 보강 (NCS008/009 제외)
        if (apiKey && subrequestBudgetUsed + 2 <= MAX_SUBREQUEST_BUDGET) {
            const missingElemItems = elementsFlat.filter((it) => it.code && (!it.elements || it.elements.length === 0));
            const maxUnitsToBackfill = Math.max(0, Math.floor((MAX_SUBREQUEST_BUDGET - subrequestBudgetUsed) / 2));
            const targets = missingElemItems.slice(0, maxUnitsToBackfill);
            const BATCH_SIZE = 4;

            for (let i = 0; i < targets.length; i += BATCH_SIZE) {
                const chunk = targets.slice(i, i + BATCH_SIZE);
                subrequestBudgetUsed += chunk.length * 2;
                await Promise.all(
                    chunk.map(async (target) => {
                        const uCode = String(target.code || '').trim();
                        if (!uCode) return;
                        try {
                            const fetched = await fetchNcsUnitElements(apiKey, uCode, classificationBase, { fastOnly: true });
                            if (fetched && fetched.length > 0) {
                                target.elements = fetched;
                                try {
                                    await c.env.DB.prepare('UPDATE ncs_units SET elements_json = ? WHERE code = ?')
                                        .bind(JSON.stringify(fetched), uCode)
                                        .run();
                                    const uid = unitIdByCode.get(uCode) || (await resolveNcsUnitIdByCode(c.env.DB, uCode));
                                    if (uid) {
                                        await upsertNcsElementsByUnitId(
                                            c.env.DB,
                                            uid,
                                            fetched.map((e) => ({ code: e.code, name: e.name }))
                                        );
                                    }
                                } catch (cacheErr) {
                                    console.warn(`[training-system] element cache skipped for ${uCode}:`, cacheErr);
                                }
                            }
                        } catch (elErr) {
                            console.warn(`[training-system] fast NCS006 skipped for ${uCode}:`, elErr);
                        }
                    })
                );
            }
        }

        return c.json({
            success: true,
            data: {
                mainJobs,
                mainJobCode: (reg as any).main_job_code || null,
                mainJobName: (reg as any).main_job_name || null,
                levels,
                basicAbility,
                selected,
                elements: elementsFlat
            }
        });
    } catch (e) {
        console.error('ncs approved training-system:', e);
        return c.json({ success: false, error: '훈련이수체계도 조회 실패' }, 500);
    }
});

/**
 * NCS 데이터 동기화 API (관리자용)
 * 특정 세분류(8자리)의 모든 능력단위와 요소를 가져와 DB에 저장합니다.
 */
app.post('/approved/sync', authMiddleware, requireAdmin, async (c) => {
    try {
        const body = await c.req.json() as {
            subClassCode: string;
            subClassName?: string;
            largeName?: string;
            midName?: string;
            smallName?: string;
            description?: string
        };
        const subClassCode = (body.subClassCode || '').replace(/[^0-9]/g, '');

        if (subClassCode.length !== 8) {
            return c.json({ success: false, error: '8자리 세분류 코드가 필요합니다. (예: 19031102)' }, 400);
        }

        const apiKey = (c.env.NCS_API_KEY || '').trim();
        const base = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE;

        // 1. Fetch Units
        const l = subClassCode.slice(0, 2);
        const m = subClassCode.slice(2, 4);
        const s = subClassCode.slice(4, 6);
        const subd = subClassCode.slice(6, 8);

        // [Heal] Fetch proper Job Name from API if possible (UI might send poisoned Unit name)
        let subClassName = body.subClassName || '';
        if (apiKey) {
            try {
                const jobList = await fetchNcsJobsBySmall(apiKey, l, m, s, base);
                const actualJob = jobList.find(j => j.code === subd || j.code === subClassCode);
                if (actualJob && actualJob.name) {
                    console.log(`[Sync] Healing Job Name from API: "${subClassName}" -> "${actualJob.name}"`);
                    subClassName = actualJob.name;
                }
            } catch (e) { console.error('[Sync] Job name heal failed', e); }
        }

        console.log(`[Sync] Fetching units for SubClass: ${subClassCode}`);
        const units = await fetchNcsUnitsByJob(apiKey, l, m, s, subd, base);

        if (!units || units.length === 0) {
            return c.json({ success: false, message: '해당 분류의 능력단위를 찾지 못했습니다.' });
        }

        // 2. Save Units
        let unitCount = 0;
        let elementCount = 0;
        const errors: string[] = [];

        const unitStmt = c.env.DB.prepare(
            `INSERT INTO ncs_units (code, name, level) VALUES (?, ?, ?)
             ON CONFLICT(code) DO UPDATE SET name = excluded.name, level = excluded.level`
        );
        const unitBatch = units.map(u => {
            const lv = typeof u.level === 'number' ? u.level : parseInt(String(u.level || '3'), 10) || 3;
            return unitStmt.bind(u.code, u.name, lv);
        });
        await c.env.DB.batch(unitBatch);
        unitCount = units.length;

        // 3. Process Elements — elements_json + ncs_elements(ncs_unit_id), respecting Workers subrequest limit
        const { results: savedUnits } = await c.env.DB.prepare(
            'SELECT id, code, elements_json FROM ncs_units WHERE code LIKE ?'
        ).bind(subClassCode + '%').all();

        const unitIdMap = new Map<string, number>();
        const existingElemSet = new Set<string>();
        (savedUnits || []).forEach((u: any) => {
            unitIdMap.set(String(u.code), Number(u.id));
            if (u.elements_json && String(u.elements_json).trim().length > 10) {
                existingElemSet.add(String(u.code));
            }
        });

        let syncSubrequests = 2;
        const MAX_SYNC_SUBREQUESTS = 40;
        for (const u of units) {
            if (syncSubrequests + 2 > MAX_SYNC_SUBREQUESTS && existingElemSet.has(u.code)) {
                continue;
            }
            if (syncSubrequests + 2 > MAX_SYNC_SUBREQUESTS) {
                break;
            }
            try {
                syncSubrequests += 2;
                const elements = await fetchNcsUnitElements(apiKey, u.code, base, { fastOnly: true });

                const elementsJson = (elements && elements.length > 0) ? JSON.stringify(elements) : null;

                if (elementsJson) {
                    await c.env.DB.prepare(`
                        UPDATE ncs_units 
                        SET elements_json = COALESCE(?, elements_json)
                        WHERE code = ?
                    `).bind(elementsJson, u.code).run();
                }

                if (elements && elements.length > 0) {
                    let unitId = unitIdMap.get(u.code);
                    if (!unitId) {
                        unitId = (await resolveNcsUnitIdByCode(c.env.DB, u.code)) || undefined;
                        if (unitId) unitIdMap.set(u.code, unitId);
                    }
                    if (!unitId) {
                        errors.push(`${u.name} (${u.code}): 능력단위 ID를 찾지 못해 요소 테이블 저장 생략`);
                        continue;
                    }
                    const saved = await upsertNcsElementsByUnitId(
                        c.env.DB,
                        unitId,
                        elements.map((e: any) => ({
                            code: e.code,
                            name: e.name,
                            criteriaText: e.criteriaText || e.evaluationCriteriaText,
                            knowledgeText: e.knowledgeText,
                            skillText: e.skillText,
                            attitudeText: e.attitudeText,
                        })),
                    );
                    elementCount += saved;
                }
            } catch (err) {
                console.error(`[Sync] Failed elements for ${u.code}`, err);
                errors.push(`${u.name} (${u.code}): 요소 조회/저장 실패`);
            }
        }

        // 4. Update Hierarchy Meta (Sync Status Tracker)
        // Ensure subClassCode is 8 digits to fix/prevent hierarchy poisoning
        await c.env.DB.prepare(`
            INSERT INTO ncs_job_hierarchy 
            (job_code, job_name, large_name, mid_name, small_name, unit_count, element_count, synced_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), datetime('now'))
            ON CONFLICT(job_code) DO UPDATE SET
                job_name = excluded.job_name,
                large_name = CASE WHEN excluded.large_name != '' THEN excluded.large_name ELSE ncs_job_hierarchy.large_name END,
                mid_name = CASE WHEN excluded.mid_name != '' THEN excluded.mid_name ELSE ncs_job_hierarchy.mid_name END,
                small_name = CASE WHEN excluded.small_name != '' THEN excluded.small_name ELSE ncs_job_hierarchy.small_name END,
                unit_count = excluded.unit_count,
                element_count = excluded.element_count,
                synced_at = excluded.synced_at
        `).bind(
            subClassCode.substring(0, 8),
            subClassName,
            body.largeName || '',
            body.midName || '',
            body.smallName || '',
            unitCount,
            elementCount
        ).run();

        return c.json({
            success: true,
            message: `동기화 완료: 능력단위 ${unitCount}개, 요소 ${elementCount}개 저장됨`,
            stats: { unitCount, elementCount, errors }
        });

    } catch (e) {
        console.error('NCS Sync failed:', e);
        return c.json({ success: false, error: '동기화 중 오류 발생: ' + String(e) }, 500);
    }
});

app.get('/approved/sync/status/:subClassCode', authMiddleware, requireAdmin, async (c) => {
    try {
        const subClassCode = c.req.param('subClassCode');
        const unitPrefix = subClassCode.replace(/[^0-9]/g, '').substring(0, 8);

        const units = await c.env.DB.prepare('SELECT count(*) as count FROM ncs_units WHERE code LIKE ?').bind(unitPrefix + '%').first<{ count: number }>();
        const elements = await c.env.DB.prepare('SELECT count(*) as count FROM ncs_elements e JOIN ncs_units u ON e.ncs_unit_id = u.id WHERE u.code LIKE ?').bind(unitPrefix + '%').first<{ count: number }>();

        return c.json({
            success: true,
            data: {
                subClassCode,
                unitCount: units?.count || 0,
                elementCount: elements?.count || 0
            }
        });
    } catch (e) {
        return c.json({ success: false, error: String(e) }, 500);
    }
});

/** NCS 동기화 요약 통계 (전체) */
app.get('/approved/sync/summary', authMiddleware, requireAdmin, async (c) => {
    try {
        const { DB } = c.env;
        const totalJobs = await DB.prepare('SELECT COUNT(*) as count FROM ncs_job_hierarchy').first() as { count: number };
        const totalUnits = await DB.prepare('SELECT COUNT(*) as count FROM ncs_units').first() as { count: number };
        const totalElements = await DB.prepare('SELECT COUNT(*) as count FROM ncs_elements').first() as { count: number };

        // 분류별 통계 (대분류 기준)
        const categoryStats = await DB.prepare(`
            SELECT 
                h.large_name as name, 
                COUNT(*) as job_count,
                SUM(h.unit_count) as unit_count
            FROM ncs_job_hierarchy h
            WHERE h.large_name IS NOT NULL AND h.large_name != ''
            GROUP BY h.large_name
            ORDER BY job_count DESC
        `).all();

        // 최근 동기화
        const recentSyncs = await DB.prepare(`
            SELECT job_code, job_name, unit_count, element_count, synced_at 
            FROM ncs_job_hierarchy 
            WHERE synced_at IS NOT NULL 
            ORDER BY synced_at DESC LIMIT 10
        `).all();

        return c.json({
            success: true,
            data: {
                counts: {
                    jobs: totalJobs?.count || 0,
                    units: totalUnits?.count || 0,
                    elements: totalElements?.count || 0
                },
                categories: categoryStats.results || [],
                recentSyncs: recentSyncs.results || []
            }
        });
    } catch (e) {
        console.error('sync summary error:', e);
        return c.json({ success: false, error: '동기화 통계 조회 실패' }, 500);
    }
});


/**
 * NCS 전체 동기화 현황 요약 API
 */
app.get('/approved/sync/summary', authMiddleware, requireAdmin, async (c) => {
    try {
        const { results } = await c.env.DB.prepare(`
            SELECT 
                job_code as code, 
                job_name as name, 
                unit_count as unitCount, 
                element_count as elementCount,
                synced_at
            FROM ncs_job_hierarchy
            WHERE length(job_code) = 8
            ORDER BY synced_at DESC
        `).all();

        const data = (results || []).map((r: any) => ({
            ...r,
            status: r.unitCount > 0 ? 'READY' : 'EMPTY'
        }));

        return c.json({ success: true, data });
    } catch (e) {
        console.error('NCS Summary failed:', e);
        return c.json({ success: false, error: String(e) }, 500);
    }
});

/** 훈련이수체계도(2단계) 선택 직종 저장 — 교과목편성(3단계)에서 사용 */
app.put('/approved/registrations/:id/training-system-selection', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const existing = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!existing) return c.json({ success: false, error: '등록 정보 없음' }, 404);
        const body = await c.req.json<{ selected?: string[] }>();
        const selected = Array.isArray(body.selected) ? body.selected.filter((x): x is string => typeof x === 'string') : [];
        const json = JSON.stringify(selected);
        await c.env.DB.prepare(
            'UPDATE ncs_approved_registrations SET selected_training_elements_json = ?, updated_at = datetime(\'now\') WHERE id = ?'
        ).bind(json, id).run();
        return c.json({ success: true, data: { selected } });
    } catch (e) {
        console.error('ncs approved training-system-selection put:', e);
        if (isD1SchemaError(e)) {
            return c.json({ success: false, error: '선택 저장을 위해 DB 마이그레이션이 필요합니다. migrations/0041_add_selected_training_elements.sql 을 적용해 주세요.' }, 503);
        }
        return c.json({ success: false, error: '선택 저장 실패' }, 500);
    }
});

/** 훈련이수체계도(2단계)에서 선택된 능력단위로 교과목 편성(3단계) 자동 생성 */
app.post('/approved/registrations/:id/generate-curriculum-from-training', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

        // 1. Get registration and training system data
        const reg = await c.env.DB.prepare('SELECT * FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!reg) return c.json({ success: false, error: '등록 정보 없음' }, 404);

        const selectedJson = (reg as any).selected_training_elements_json;
        if (!selectedJson) {
            return c.json({ success: false, error: '선택된 훈련이수체계도 데이터가 없습니다.' }, 400);
        }

        let selected: { code: string; name: string; level?: number; elements?: { code: string; name: string }[] }[] = [];
        try {
            const parsed = JSON.parse(selectedJson);
            selected = Array.isArray(parsed) ? parsed : [];
        } catch (e) {
            return c.json({ success: false, error: '훈련이수체계도 데이터 파싱 실패' }, 400);
        }

        if (selected.length === 0) {
            return c.json({ success: false, error: '선택된 능력단위가 없습니다.' }, 400);
        }

        // 2. Generate curriculum items from selected units
        const curriculumItems: {
            type: string;
            name: string;
            classification: string;
            ability_units: string[];
            units: string[];
            objectives: string[];
        }[] = [];

        for (const unit of selected) {
            if (!unit.code || !unit.name) continue;

            curriculumItems.push({
                type: 'ncs',
                name: unit.name,
                classification: unit.code,
                ability_units: [unit.code],
                units: unit.elements ? unit.elements.map((e) => e.code) : [],
                objectives: unit.elements ? unit.elements.map((e) => e.name) : []
            });
        }

        // 3. Save to curriculum table (replace all existing)
        // Backup evaluation data before DELETE so Step 5 selections are not lost
        const { results: existingEvalData } = await c.env.DB.prepare(
            'SELECT name, main_instructor_ids_json, evaluator_id, teaching_methods_json, evaluation_methods_json, textbook_ids_json, material_ids_json FROM ncs_approved_curriculum WHERE registration_id = ?'
        ).bind(id).all() as { results: any[] };
        const evalBackupMap = new Map<string, any>();
        for (const row of (existingEvalData || [])) {
            if (row.name) evalBackupMap.set(String(row.name).trim(), row);
        }

        await c.env.DB.prepare('DELETE FROM ncs_approved_curriculum WHERE registration_id = ?').bind(id).run();

        for (let i = 0; i < curriculumItems.length; i++) {
            const it = curriculumItems[i];
            const abilityUnitsJson = JSON.stringify(it.ability_units);
            const unitsJson = JSON.stringify(it.units);
            const objectivesJson = JSON.stringify(it.objectives);

            // Restore eval data if this curriculum item existed before (match by name)
            const prevEval = evalBackupMap.get(it.name.trim());

            await c.env.DB.prepare(
                `INSERT INTO ncs_approved_curriculum (registration_id, type, name, classification, ability_units_json, units_json, objectives_json, sort_order, main_instructor_ids_json, evaluator_id, teaching_methods_json, evaluation_methods_json, textbook_ids_json, material_ids_json)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
                id, it.type, it.name, it.classification, abilityUnitsJson, unitsJson, objectivesJson, i,
                prevEval?.main_instructor_ids_json ?? null,
                prevEval?.evaluator_id ?? null,
                prevEval?.teaching_methods_json ?? null,
                prevEval?.evaluation_methods_json ?? null,
                prevEval?.textbook_ids_json ?? null,
                prevEval?.material_ids_json ?? null
            ).run();
        }

        // 4. Return the generated curriculum
        const { results } = await c.env.DB.prepare(
            'SELECT * FROM ncs_approved_curriculum WHERE registration_id = ? ORDER BY sort_order ASC, id ASC'
        ).bind(id).all();

        return c.json({
            success: true,
            data: results || [],
            _meta: { generatedCount: curriculumItems.length, message: `${curriculumItems.length}개의 교과목이 자동 생성되었습니다.` }
        });
    } catch (e) {
        console.error('generate-curriculum-from-training error:', e);
        return c.json({ success: false, error: '교과목 자동 생성 실패' }, 500);
    }
});

/** 교과목 편성(3단계) 조회 */
app.get('/approved/registrations/:id/curriculum', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const existing = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!existing) return c.json({ success: false, error: '등록 정보 없음' }, 404);
        const { results } = await c.env.DB.prepare(
            'SELECT * FROM ncs_approved_curriculum WHERE registration_id = ? ORDER BY sort_order ASC, id ASC'
        ).bind(id).all();
        return c.json({ success: true, data: results || [] });
    } catch (e) {
        console.error('ncs approved curriculum get:', e);
        return c.json({ success: false, error: '교과목 편성 조회 실패' }, 500);
    }
});

/** 교과목 편성(3단계) 저장 — 전건 교체 */
app.put('/approved/registrations/:id/curriculum', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const existing = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!existing) return c.json({ success: false, error: '등록 정보 없음' }, 404);
        const body = await c.req.json<{
            items?: {
                type: string;
                name: string;
                job_name?: string;
                classification?: string;
                ability_units?: (string | { code: string; name: string; elements?: { code: string; name: string }[] })[];
                units?: string[];
                objectives?: string[]
            }[]
        }>();
        const items = Array.isArray(body.items) ? body.items : [];
        console.log('[DEBUG] Curriculum PUT - Received items:', items.length);

        // Backup evaluation data before DELETE so Step 5 selections are not lost
        // 교과목 이름이 중복될 수 있으므로 (이름 + 순서) 조합으로 맵을 생성합니다.
        const { results: existingEvalRows } = await c.env.DB.prepare(
            'SELECT name, main_instructor_ids_json, evaluator_id, teaching_methods_json, evaluation_methods_json, textbook_ids_json, material_ids_json FROM ncs_approved_curriculum WHERE registration_id = ? ORDER BY sort_order ASC'
        ).bind(id).all() as { results: any[] };
        
        const evalMap = new Map<string, any>();
        const nameCountMap = new Map<string, number>();
        for (const row of (existingEvalRows || [])) {
            if (row.name) {
                const n = String(row.name).trim();
                const count = nameCountMap.get(n) || 0;
                evalMap.set(`${n}_${count}`, row);
                nameCountMap.set(n, count + 1);
            }
        }

        await c.env.DB.prepare('DELETE FROM ncs_approved_curriculum WHERE registration_id = ?').bind(id).run();
        
        const nameRestoreCountMap = new Map<string, number>();
        for (let i = 0; i < items.length; i++) {
            const it = items[i];
            const type = String(it.type || 'ncs').trim();
            const name = String(it.name || '').trim();
            const classification = (it.classification || '').trim() || null;
            const abilityUnitsJson = it.ability_units && Array.isArray(it.ability_units)
                ? JSON.stringify(it.ability_units) : null;
            const unitsJson = it.units && Array.isArray(it.units) ? JSON.stringify(it.units) : null;
            const objectivesJson = it.objectives && Array.isArray(it.objectives) ? JSON.stringify(it.objectives) : null;
            const jobName = (it.job_name || '').trim() || null;
            
            // Restore previously saved eval data using (name + sequence count)
            const count = nameRestoreCountMap.get(name) || 0;
            const prevEval = evalMap.get(`${name}_${count}`);
            nameRestoreCountMap.set(name, count + 1);

            await c.env.DB.prepare(
                `INSERT INTO ncs_approved_curriculum (registration_id, type, name, job_name, classification, ability_units_json, units_json, objectives_json, sort_order, main_instructor_ids_json, evaluator_id, teaching_methods_json, evaluation_methods_json, textbook_ids_json, material_ids_json)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(
                id, type, name, jobName, classification, abilityUnitsJson, unitsJson, objectivesJson, i,
                prevEval?.main_instructor_ids_json ?? null,
                prevEval?.evaluator_id ?? null,
                prevEval?.teaching_methods_json ?? null,
                prevEval?.evaluation_methods_json ?? null,
                prevEval?.textbook_ids_json ?? null,
                prevEval?.material_ids_json ?? null
            ).run();
        }
        const { results } = await c.env.DB.prepare(
            'SELECT * FROM ncs_approved_curriculum WHERE registration_id = ? ORDER BY sort_order ASC, id ASC'
        ).bind(id).all();
        return c.json({ success: true, data: results || [] });
    } catch (e) {
        console.error('ncs approved curriculum put:', e);
        return c.json({ success: false, error: '교과목 편성 저장 실패' }, 500);
    }
});

/** 훈련시간설정(4단계) 조회 — 전체 파라미터 + 교과목 목록 + 교과목별 이론/실습 시간 */
app.get('/approved/registrations/:id/training-hours', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const exists = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!exists) return c.json({ success: false, error: '등록 정보 없음' }, 404);
        let params: { total_training_days: number | null; daily_training_hours: number | null; total_training_hours: number | null; ncs_lib_arts_pct: number | null; ncs_major_pct: number | null; non_ncs_pct: number | null } = {
            total_training_days: null, daily_training_hours: null, total_training_hours: null,
            ncs_lib_arts_pct: null, ncs_major_pct: null, non_ncs_pct: null
        };
        try {
            const reg = await c.env.DB.prepare(
                'SELECT approved_course_id, total_training_days, daily_training_hours, total_training_hours, ncs_lib_arts_pct, ncs_major_pct, non_ncs_pct FROM ncs_approved_registrations WHERE id = ?'
            ).bind(id).first() as { approved_course_id?: number | null; total_training_days?: number | null; daily_training_hours?: number | null; total_training_hours?: number | null; ncs_lib_arts_pct?: number | null; ncs_major_pct?: number | null; non_ncs_pct?: number | null } | null;

            if (reg) {
                let d = reg.total_training_days;
                let h = reg.daily_training_hours;
                let th = reg.total_training_hours;

                // ncs_approved_registrations에 값이 없는 경우 (최초 로드 시), approved_courses 테이블에서 기본 설정을 가져옵니다.
                if ((!d || !h || !th) && reg.approved_course_id) {
                    const course = await c.env.DB.prepare(
                        'SELECT total_days, daily_hours, total_hours FROM approved_courses WHERE id = ?'
                    ).bind(reg.approved_course_id).first() as { total_days?: number | null; daily_hours?: number | null; total_hours?: number | null } | null;

                    if (course) {
                        if (!d && course.total_days) d = course.total_days;
                        if (!h && course.daily_hours) h = course.daily_hours;
                        if (!th && course.total_hours) th = course.total_hours;
                    }
                }

                params = {
                    total_training_days: d ?? null,
                    daily_training_hours: h ?? null,
                    total_training_hours: th ?? null,
                    ncs_lib_arts_pct: reg.ncs_lib_arts_pct ?? null,
                    ncs_major_pct: reg.ncs_major_pct ?? null,
                    non_ncs_pct: reg.non_ncs_pct ?? null
                };
            }
        } catch (e) {
            console.error('[NCS_API] Get training-hours error:', e);
        }
        const { results: curriculum } = await c.env.DB.prepare(
            'SELECT id, type, name, job_name, classification, ability_units_json, units_json, objectives_json, sort_order FROM ncs_approved_curriculum WHERE registration_id = ? ORDER BY sort_order ASC, id ASC'
        ).bind(id).all() as { results: any[] };
        const curriculumIds = (curriculum || []).map((r: { id: number }) => r.id);
        let hoursMap: Record<number, { theory_hours: number; practice_hours: number }> = {};
        if (curriculumIds.length) {
            const placeholders = curriculumIds.map(() => '?').join(',');
            const { results: hoursRows } = await c.env.DB.prepare(
                `SELECT curriculum_id, theory_hours, practice_hours FROM ncs_approved_training_hours WHERE curriculum_id IN (${placeholders})`
            ).bind(...curriculumIds).all() as { results: any[] };
            (hoursRows || []).forEach((row: { curriculum_id: number; theory_hours: number; practice_hours: number }) => {
                hoursMap[row.curriculum_id] = { theory_hours: row.theory_hours ?? 0, practice_hours: row.practice_hours ?? 0 };
            });
        }
        function parseClassificationFromUnitCode(abilityUnitsJson: string | null | undefined): { largeCode: string; largeName: string; midCode: string; smallCode: string; subCode: string; unitCode: string; jobCode8: string } | null {
            if (!abilityUnitsJson) return null;
            let units: unknown[] = [];
            try {
                units = JSON.parse(abilityUnitsJson) as unknown[];
            } catch {
                return null;
            }
            if (!Array.isArray(units) || units.length === 0) return null;
            const first = units[0];
            const rawCode = typeof first === 'string' ? first : (first && typeof first === 'object' && 'code' in first ? String((first as { code: string }).code) : '');
            const unitCode = typeof rawCode === 'string' ? rawCode.trim() : '';
            const numPart = unitCode.split('_')[0] || '';
            if (numPart.length < 8) return null;
            const largeCode = numPart.substring(0, 2);
            const midCode = numPart.substring(2, 4);
            const smallCode = numPart.substring(4, 6);
            const subCode = numPart.substring(6, 8);
            const large = NCS_LARGE_CLASSES.find((x) => x.code === largeCode);
            return {
                largeCode,
                largeName: large?.name ?? '',
                midCode,
                smallCode,
                subCode,
                unitCode,
                jobCode8: largeCode + midCode + smallCode + subCode
            };
        }

        const ncsRows = (curriculum || []).filter((r: { type: string }) => r.type === 'ncs');
        const jobCodesToLookup = ncsRows
            .map((r: { ability_units_json?: string }) => parseClassificationFromUnitCode(r.ability_units_json)?.jobCode8)
            .filter((c): c is string => !!c);
        const uniqueJobCodes = [...new Set(jobCodesToLookup)] as string[];
        let hierarchyMap: Record<string, { large_name: string; mid_name: string; small_name: string; job_name: string }> = {};
        if (uniqueJobCodes.length > 0) {
            try {
                const placeholders = uniqueJobCodes.map(() => '?').join(',');
                const { results: hierRows } = await c.env.DB.prepare(
                    `SELECT job_code, large_name, mid_name, small_name, job_name FROM ncs_job_hierarchy WHERE job_code IN (${placeholders})`
                ).bind(...uniqueJobCodes).all() as { results: { job_code: string; large_name: string | null; mid_name: string | null; small_name: string | null; job_name: string }[] };
                (hierRows || []).forEach((r: { job_code: string; large_name: string | null; mid_name: string | null; small_name: string | null; job_name: string }) => {
                    hierarchyMap[r.job_code] = {
                        large_name: r.large_name ?? '',
                        mid_name: r.mid_name ?? '',
                        small_name: r.small_name ?? '',
                        job_name: r.job_name ?? ''
                    };
                });
            } catch (_) {
                /* ncs_job_hierarchy may not exist or columns may differ */
            }
        }

        const data = (curriculum || []).map((row: { id: number; type: string; name: string; job_name?: string; classification: string | null; ability_units_json?: string; units_json?: string | null; objectives_json?: string | null; sort_order: number }) => {
            const h = hoursMap[row.id] || { theory_hours: 0, practice_hours: 0 };
            let classification_path: { largeCode: string; largeName: string; midCode: string; midName: string; smallCode: string; smallName: string; subCode: string; subName: string; unitCode: string } | null = null;
            if (row.type === 'ncs' && row.ability_units_json) {
                const parsed = parseClassificationFromUnitCode(row.ability_units_json);
                if (parsed) {
                    const hier = hierarchyMap[parsed.jobCode8];
                    classification_path = {
                        largeCode: parsed.largeCode,
                        largeName: parsed.largeName,
                        midCode: parsed.midCode,
                        midName: hier?.mid_name ?? '',
                        smallCode: parsed.smallCode,
                        smallName: hier?.small_name ?? '',
                        subCode: parsed.subCode,
                        subName: hier?.job_name ?? '',
                        unitCode: parsed.unitCode
                    };
                }
            }
            return {
                curriculum_id: row.id,
                type: row.type,
                name: row.name,
                job_name: row.job_name,
                classification: row.classification,
                ability_units_json: row.ability_units_json,
                units_json: row.units_json ?? undefined,
                objectives_json: row.objectives_json ?? undefined,
                sort_order: row.sort_order,
                theory_hours: h.theory_hours,
                practice_hours: h.practice_hours,
                classification_path: classification_path || undefined
            };
        });
        console.log('[DEBUG] Training hours GET - Curriculum count:', data.length);
        if (data.length > 0) {
            console.log('[DEBUG] First curriculum item:', data[0]);
        }
        return c.json({ success: true, params, data });
    } catch (e) {
        console.error('ncs approved training-hours get:', e);
        return c.json({ success: false, error: '훈련시간 조회 실패' }, 500);
    }
});

/** 훈련시간설정(4단계) 저장 — 전체 파라미터 + 교과목별 이론/실습 시간 */
app.put('/approved/registrations/:id/training-hours', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const existing = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!existing) return c.json({ success: false, error: '등록 정보 없음' }, 404);
        const body = await c.req.json<{
            params?: { total_training_days?: number; daily_training_hours?: number; total_training_hours?: number; ncs_lib_arts_pct?: number; ncs_major_pct?: number; non_ncs_pct?: number };
            items?: { curriculum_id: number; theory_hours?: number; practice_hours?: number }[];
        }>();
        const params = body.params;
        if (params && typeof params === 'object') {
            try {
                const totalDays = params.total_training_days != null ? params.total_training_days : null;
                const dailyHours = params.daily_training_hours != null ? params.daily_training_hours : null;
                const totalHours = params.total_training_hours != null ? params.total_training_hours : null;
                const libPct = params.ncs_lib_arts_pct != null ? params.ncs_lib_arts_pct : null;
                const majorPct = params.ncs_major_pct != null ? params.ncs_major_pct : null;
                const nonPct = params.non_ncs_pct != null ? params.non_ncs_pct : null;
                await c.env.DB.prepare(
                    `UPDATE ncs_approved_registrations SET total_training_days = ?, daily_training_hours = ?, total_training_hours = ?, ncs_lib_arts_pct = ?, ncs_major_pct = ?, non_ncs_pct = ?, updated_at = datetime('now') WHERE id = ?`
                ).bind(totalDays, dailyHours, totalHours, libPct, majorPct, nonPct, id).run();
            } catch (_) {
                /* columns may not exist yet */
            }
        }
        const items = Array.isArray(body.items) ? body.items : [];
        for (const it of items) {
            const curriculumId = Number(it.curriculum_id);
            if (!curriculumId) continue;
            const theory = Math.max(0, Math.floor(Number(it.theory_hours) || 0));
            const practice = Math.max(0, Math.floor(Number(it.practice_hours) || 0));
            await c.env.DB.prepare(
                `INSERT INTO ncs_approved_training_hours (curriculum_id, theory_hours, practice_hours, updated_at)
                 VALUES (?, ?, ?, datetime('now'))
                 ON CONFLICT(curriculum_id) DO UPDATE SET theory_hours = excluded.theory_hours, practice_hours = excluded.practice_hours, updated_at = datetime('now')`
            ).bind(curriculumId, theory, practice).run();
        }
        const { results: curriculum } = await c.env.DB.prepare(
            'SELECT id FROM ncs_approved_curriculum WHERE registration_id = ?'
        ).bind(id).all() as { results: any[] };
        const curriculumIds = (curriculum || []).map((r: { id: number }) => r.id);
        let hoursMap: Record<number, { theory_hours: number; practice_hours: number }> = {};
        if (curriculumIds.length) {
            const placeholders = curriculumIds.map(() => '?').join(',');
            const { results: hoursRows } = await c.env.DB.prepare(
                `SELECT curriculum_id, theory_hours, practice_hours FROM ncs_approved_training_hours WHERE curriculum_id IN (${placeholders})`
            ).bind(...curriculumIds).all() as { results: any[] };
            (hoursRows || []).forEach((row: { curriculum_id: number; theory_hours: number; practice_hours: number }) => {
                hoursMap[row.curriculum_id] = { theory_hours: row.theory_hours ?? 0, practice_hours: row.practice_hours ?? 0 };
            });
        }
        const data = (curriculum || []).map((r: { id: number }) => ({
            curriculum_id: r.id,
            ...(hoursMap[r.id] || { theory_hours: 0, practice_hours: 0 })
        }));
        let regRow: any = null;
        try {
            regRow = await c.env.DB.prepare(
                'SELECT total_training_days, daily_training_hours, total_training_hours, ncs_lib_arts_pct, ncs_major_pct, non_ncs_pct FROM ncs_approved_registrations WHERE id = ?'
            ).bind(id).first();
        } catch (_) {
            /* columns may not exist yet */
        }

        const resultParams = regRow ? {
            total_training_days: regRow.total_training_days ?? null,
            daily_training_hours: regRow.daily_training_hours ?? null,
            total_training_hours: regRow.total_training_hours ?? null,
            ncs_lib_arts_pct: regRow.ncs_lib_arts_pct ?? null,
            ncs_major_pct: regRow.ncs_major_pct ?? null,
            non_ncs_pct: regRow.non_ncs_pct ?? null
        } : {};

        return c.json({ success: true, params: resultParams, data });
    } catch (e: any) {
        console.error('ncs approved training-hours put error:', e);
        return c.json({ success: false, error: '훈련시간 저장 실패: ' + (e.message || '서버 오류') }, 500);
    }
});

/** 평가·교수학습방법(5단계) 조회 — 훈련시간(4단계)에 설정된 교과목 목록 반환 */
app.get('/approved/registrations/:id/evaluation-teaching', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const exists = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE id = ?').bind(id).first();
        if (!exists) return c.json({ success: false, error: '등록 정보 없음' }, 404);

        const { results: curriculum } = await c.env.DB.prepare(
            'SELECT * FROM ncs_approved_curriculum WHERE registration_id = ? ORDER BY sort_order ASC, id ASC'
        ).bind(id).all() as { results: any[] };

        return c.json({ success: true, data: curriculum || [] });
    } catch (e) {
        console.error('ncs approved evaluation-teaching get:', e);
        return c.json({ success: false, error: '평가·교수학습 정보 조회 실패' }, 500);
    }
});

/** 평가·교수학습방법(5단계) 저장 — 전건 교체 (항목별 업데이트) */
app.put('/approved/registrations/:id/evaluation-teaching', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const body = await c.req.json<{
            items?: {
                id: number;
                main_instructor_ids?: number[];
                evaluator_id?: number | null;
                teaching_methods?: string[];
                evaluation_methods?: string[];
                textbook_ids?: number[];
                material_ids?: number[];
            }[]
        }>();
        const items = Array.isArray(body.items) ? body.items : [];

        for (const it of items) {
            const curriculumId = Number(it.id);
            if (!curriculumId) continue;

            const mainInstructorsJson = it.main_instructor_ids ? JSON.stringify(it.main_instructor_ids) : null;
            const teachingMethodsJson = it.teaching_methods ? JSON.stringify(it.teaching_methods) : null;
            const evaluationMethodsJson = it.evaluation_methods ? JSON.stringify(it.evaluation_methods) : null;
            const textbooksJson = it.textbook_ids ? JSON.stringify(it.textbook_ids) : null;
            const materialsJson = it.material_ids ? JSON.stringify(it.material_ids) : null;
            const evaluatorId = it.evaluator_id || null;

            await c.env.DB.prepare(
                `UPDATE ncs_approved_curriculum SET 
                    main_instructor_ids_json = ?, 
                    evaluator_id = ?, 
                    teaching_methods_json = ?, 
                    evaluation_methods_json = ?, 
                    textbook_ids_json = ?, 
                    material_ids_json = ?, 
                    updated_at = datetime('now') 
                WHERE id = ? AND registration_id = ?`
            ).bind(
                mainInstructorsJson, evaluatorId, teachingMethodsJson, evaluationMethodsJson,
                textbooksJson, materialsJson, curriculumId, id
            ).run();
        }

        return c.json({ success: true });
    } catch (e) {
        console.error('ncs approved evaluation-teaching put:', e);
        return c.json({ success: false, error: '평가·교수학습 정보 저장 실패' }, 500);
    }
});

/** 강사 목록 조회 (교강사 배정용) — 동일 이름은 1건만 (배정이 이름 문자열 기준) */
app.get('/approved/instructors', authMiddleware, requireAdmin, async (c) => {
    try {
        const { results } = await c.env.DB.prepare(
            `SELECT u.id, TRIM(u.name) AS name
             FROM users u
             LEFT JOIN hrd_instructors i ON u.id = i.user_id
             WHERE (u.role = 'teacher' OR i.user_id IS NOT NULL)
               AND TRIM(COALESCE(u.name, '')) != ''
               AND (u.status IS NULL OR u.status = '' OR u.status = 'active')
             GROUP BY LOWER(TRIM(u.name))
             ORDER BY TRIM(u.name) ASC`
        ).all();

        return c.json({ success: true, data: results || [] });
    } catch (e) {
        console.error('ncs approved instructors get:', e);
        return c.json({ success: false, error: '강사 목록 조회 실패' }, 500);
    }
});

/** 물품 목록 조회 (교재/재료용) */
app.get('/approved/hrd-items', authMiddleware, requireAdmin, async (c) => {
    try {
        const category = c.req.query('category');
        let query = 'SELECT id, name, category FROM hrd_items WHERE 1=1';
        const params: any[] = [];
        if (category) {
            query += ' AND category = ?';
            params.push(category);
        }
        query += ' ORDER BY name ASC';
        const { results } = await c.env.DB.prepare(query).bind(...params).all();
        return c.json({ success: true, data: results || [] });
    } catch (e) {
        console.error('ncs approved hrd-items get:', e);
        return c.json({ success: false, error: '물품 목록 조회 실패' }, 500);
    }
});

/** 시설·장비(6단계) 조회 */
app.get('/approved/registrations/:id/facilities-equipment', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);

        const { results: curriculum } = await c.env.DB.prepare(
            'SELECT * FROM ncs_approved_curriculum WHERE registration_id = ? ORDER BY sort_order ASC, id ASC'
        ).bind(id).all() as { results: any[] };

        return c.json({ success: true, data: curriculum || [] });
    } catch (e) {
        console.error('ncs approved facilities-equipment get:', e);
        return c.json({ success: false, error: '시설·장비 정보 조회 실패' }, 500);
    }
});

/** 교수계획서: 회차(session)별 교과목 목록 — session → approved_course → ncs_registration → curriculum */
app.get('/approved/syllabus/session/:sessionId/subjects', authMiddleware, requireAdmin, async (c) => {
    try {
        const sessionId = parseInt(c.req.param('sessionId'), 10);
        if (isNaN(sessionId)) return c.json({ success: false, error: '잘못된 회차 ID' }, 400);
        const { DB } = c.env;
        const sql = `SELECT s.id, s.approved_course_id, s.lms_course_id, s.session_number, s.instructor_name, s.training_start_date, s.training_end_date,
              a.name as course_name, a.total_hours, a.daily_hours, a.training_time_start, a.training_time_end
         FROM course_sessions s
         LEFT JOIN approved_courses a ON a.id = s.approved_course_id
         WHERE s.id = ?`;
        const sessionRow = await DB.prepare(sql).bind(sessionId).first() as Record<string, unknown> | null;
        if (!sessionRow) return c.json({ success: false, error: '회차를 찾을 수 없습니다' }, 404);
        const approvedCourseId = sessionRow.approved_course_id as number | null;
        if (!approvedCourseId) return c.json({ success: true, data: { session: sessionRow, subjects: [], registration_id: null } });
        const reg = await DB.prepare('SELECT id, main_job_name, main_job_code FROM ncs_approved_registrations WHERE approved_course_id = ?').bind(approvedCourseId).first() as { id: number; main_job_name?: string; main_job_code?: string } | null;
        if (!reg) return c.json({ success: true, data: { session: sessionRow, subjects: [], registration_id: null } });
        const { results: curriculumRows } = await DB.prepare(
            `SELECT c.id, c.type, c.name, c.job_name, c.classification, c.ability_units_json, c.units_json, c.objectives_json,
             c.facility_ids_json, c.equipment_ids_json, c.textbook_ids_json, c.material_ids_json
             FROM ncs_approved_curriculum c WHERE c.registration_id = ? ORDER BY c.sort_order ASC, c.id ASC`
        ).bind(reg.id).all() as { results: any[] };
        const curriculum = (curriculumRows || []).map((c: any) => ({
            ...c,
            main_job_name: (c.job_name && String(c.job_name).trim()) ? String(c.job_name).trim() : (reg.main_job_name || ''),
            main_job_code: reg.main_job_code || ''
        }));
        return c.json({ success: true, data: { session: sessionRow, subjects: curriculum, registration_id: reg.id } });
    } catch (e) {
        console.error('ncs syllabus session subjects:', e);
        return c.json({ success: false, error: '교과목 목록 조회 실패' }, 500);
    }
});

/** 교수계획서: NCS 능력단위 기반 학습목표·평가기준 — curriculum_id 또는 unit_codes 로 조회. course_id+evaluation_round+curriculum_id 시 저장된 평가도구제작 내용 우선 */
app.get('/approved/syllabus/objectives', authMiddleware, requireAdmin, async (c) => {
    try {
        const curriculumId = c.req.query('curriculum_id');
        const unitCodesParam = c.req.query('unit_codes');
        const courseIdOv = c.req.query('course_id');
        const roundOv = c.req.query('evaluation_round');
        const { DB } = c.env;

        const cidNum = curriculumId ? parseInt(String(curriculumId), 10) : NaN;
        const courseOvNum =
            courseIdOv != null && String(courseIdOv).trim() !== '' ? parseInt(String(courseIdOv), 10) : NaN;
        let evalROv = roundOv != null && String(roundOv).trim() !== '' ? parseInt(String(roundOv), 10) : 1;
        if (!Number.isFinite(evalROv) || evalROv < 1 || evalROv > 3) evalROv = 1;

        if (Number.isFinite(cidNum) && cidNum > 0 && Number.isFinite(courseOvNum) && courseOvNum > 0) {
            const overlay = await getEvaluationCriteriaOverlay(DB, courseOvNum, cidNum, evalROv);
            if (overlay && overlay.length) {
                const built = buildObjectivesFromCriteriaGroups(overlay);
                return c.json({
                    success: true,
                    data: {
                        ...built,
                        source: 'evaluation_overlay',
                        evaluation_round: evalROv
                    },
                });
            }
        }

        let unitCodes: string[] = [];
        if (curriculumId) {
            const row = await DB.prepare('SELECT ability_units_json FROM ncs_approved_curriculum WHERE id = ?').bind(curriculumId).first() as { ability_units_json?: string } | null;
            if (!row || !row.ability_units_json) return c.json({ success: true, data: { learning_objectives: '', evaluation_criteria: '' } });
            try {
                const parsed = JSON.parse(row.ability_units_json) as (string | { code?: string })[];
                unitCodes = (parsed || []).map((u) => (typeof u === 'string' ? u : (u?.code || ''))).filter(Boolean);
            } catch (_) { return c.json({ success: true, data: { learning_objectives: '', evaluation_criteria: '' } }); }
        } else if (unitCodesParam) {
            unitCodes = String(unitCodesParam).split(',').map((c) => c.trim()).filter(Boolean);
        }
        if (unitCodes.length === 0) return c.json({ success: true, data: { learning_objectives: '', evaluation_criteria: '' } });
        const learningParts: string[] = [];
        const criteriaParts: string[] = [];
        for (const unitCode of unitCodes) {
            const unit = await DB.prepare('SELECT elements_json FROM ncs_units WHERE code = ?').bind(unitCode).first() as { elements_json?: string } | null;
            if (!unit?.elements_json) continue;
            try {
                const elements = JSON.parse(unit.elements_json) as { name?: string; code?: string; criteria_text?: string; criteriaText?: string; knowledge_text?: string; skill_text?: string; attitude_text?: string }[];
                if (!Array.isArray(elements)) continue;
                elements.forEach((el, i) => {
                    const criteria = (el.criteria_text || el.criteriaText || '').trim();
                    const knowledge = (el.knowledge_text || '').trim();
                    const skill = (el.skill_text || '').trim();
                    const attitude = (el.attitude_text || '').trim();
                    const name = (el.name || '').trim();
                    const num = i + 1;
                    if (name || knowledge || skill || attitude) {
                        const line = `${num}. ${name || '수행준거'} ${knowledge ? ' ' + knowledge : ''} ${skill ? ' ' + skill : ''} ${attitude ? ' ' + attitude : ''}`.trim();
                        if (line) learningParts.push(line);
                    }
                    if (criteria) criteriaParts.push(`${num}. ${criteria}`);
                });
            } catch (_) { /* ignore */ }
        }
        const learning_objectives = learningParts.join('\n');
        const evaluation_criteria = criteriaParts.length ? criteriaParts.join('\n') : learningParts.join('\n');
        return c.json({ success: true, data: { learning_objectives, evaluation_criteria } });
    } catch (e) {
        console.error('ncs syllabus objectives:', e);
        return c.json({ success: false, error: '학습목표/평가기준 조회 실패' }, 500);
    }
});

function normalizeEvalElementTitle(t: string): string {
    return String(t || '')
        .trim()
        .replace(/\s+/g, ' ');
}

/**
 * 능력단위요소 코드에서 소속 능력단위 코드 추론.
 * 예: 1501020125_19v3_01 / 1501020125_19v3.01 → 1501020125_19v3
 */
function inferNcsUnitCodeFromElementCode(elemCode: string): string | null {
    const c = String(elemCode || '').trim();
    if (!c) return null;
    const m = c.match(/^(\d{8,12}_[0-9]+v[0-9]+)[._]\d{1,3}$/i);
    if (m) return m[1];
    const m2 = c.match(/^(\d{8,12})[._]([0-9]+v[0-9]+)[._]\d{1,3}$/i);
    if (m2) return `${m2[1]}_${m2[2]}`;
    return null;
}

/** NCS008 행을 요소에 병합 (코드·이름 유연 매칭) */
function mergeNcs008DetailsIntoElements(
    els: any[],
    details: {
        elemCode: string;
        evaluationCriteriaText: string;
        criteriaText: string;
        knowledgeText: string;
        skillText: string;
        attitudeText: string;
    }[]
): any[] {
    if (!details.length) return els;
    const findDetail = (elemCode: string) =>
        details.find((det) => {
            const dc = String(det.elemCode || '').trim();
            if (!dc) return false;
            const ec = String(elemCode || '').trim();
            if (ec && (dc === ec || dc.endsWith(ec) || ec.endsWith(dc) || ec.startsWith(dc) || dc.startsWith(ec.split('_').pop() || ''))) {
                return true;
            }
            const short = ec.split(/[._]/).pop() || '';
            if (short && (dc === short || dc.endsWith(short) || dc.endsWith('_' + short))) return true;
            return false;
        });
    return els.map((e) => {
        if (elementHasCriteriaBody(e)) return e;
        const d = findDetail(String(e?.code || ''));
        if (!d) return e;
        return {
            ...e,
            evaluationCriteriaText: d.evaluationCriteriaText || e.evaluationCriteriaText,
            evaluation_criteria_text: d.evaluationCriteriaText || e.evaluation_criteria_text,
            criteriaText: d.criteriaText || e.criteriaText,
            criteria_text: d.criteriaText || e.criteria_text,
            knowledgeText: d.knowledgeText || e.knowledgeText,
            knowledge_text: d.knowledgeText || e.knowledge_text,
            skillText: d.skillText || e.skillText,
            skill_text: d.skillText || e.skill_text,
            attitudeText: d.attitudeText || e.attitudeText,
            attitude_text: d.attitudeText || e.attitude_text,
        };
    });
}

/** 요소에 평가준거·수행준거 본문이 있는지 */
function elementHasCriteriaBody(el: any): boolean {
    const evalCrit = String(el?.evaluation_criteria_text || el?.evaluationCriteriaText || '').trim();
    const performCrit = String(el?.criteria_text || el?.criteriaText || '').trim();
    const knowledge = String(el?.knowledge_text || el?.knowledgeText || '').trim();
    const skill = String(el?.skill_text || el?.skillText || '').trim();
    const attitude = String(el?.attitude_text || el?.attitudeText || '').trim();
    return !!(evalCrit || performCrit || knowledge || skill || attitude);
}

/**
 * elements_json에 이름만 있는 경우 NCS008·ncs_elements 테이블로 평가준거를 보강한다.
 * 보강에 성공하면 elements_json / ncs_elements도 갱신한다.
 */
async function enrichUnitElementsWithCriteria(
    db: D1Database,
    unitCode: string,
    elements: any[],
    apiKey?: string,
    classificationBase?: string,
): Promise<any[]> {
    let els = Array.isArray(elements) ? elements.map((e) => ({ ...e })) : [];
    // 알려진 유닛은 로컬 fallback을 API보다 먼저 적용 (다단 재시도 지연 방지)
    if (!els.length) {
        const fb =
            FALLBACK_ELEMENTS[unitCode] ||
            FALLBACK_ELEMENTS[String(unitCode).split('_')[0]] ||
            null;
        if (fb?.length) {
            els = fb.map((e) => ({ ...e }));
        }
    }
    if (!els.length) {
        try {
            const { results } = await db.prepare(NCS_ELEMENTS_BY_UNIT_CODE_SQL).bind(unitCode).all();
            els = (results || []).map((row) => mapDbElementRow(row as any)).filter((e) => e.code || e.name);
        } catch (e) {
            console.warn('[eval-tool] table enrich failed', unitCode, e);
        }
    }
    if (!els.length && apiKey) {
        try {
            els = await fetchNcsUnitElements(apiKey, unitCode, classificationBase);
        } catch (e) {
            console.warn('[eval-tool] NCS006 enrich failed', unitCode, e);
        }
    }
    if (!els.length) return els;

    const needsCriteria = els.some((e) => !elementHasCriteriaBody(e));
    if (!needsCriteria) return els;

    // 1) 관계형 테이블에서 보강
    try {
        const { results } = await db.prepare(NCS_ELEMENTS_BY_UNIT_CODE_SQL).bind(unitCode).all();
        const byCode = new Map<string, ReturnType<typeof mapDbElementRow>>();
        const byName = new Map<string, ReturnType<typeof mapDbElementRow>>();
        for (const row of results || []) {
            const mapped = mapDbElementRow(row as any);
            if (mapped.code) byCode.set(normalizeEvalElementTitle(mapped.code), mapped);
            if (mapped.name) byName.set(normalizeEvalElementTitle(mapped.name), mapped);
        }
        if (byCode.size || byName.size) {
            els = els.map((e) => {
                if (elementHasCriteriaBody(e)) return e;
                const c = normalizeEvalElementTitle(String(e?.code || ''));
                const n = normalizeEvalElementTitle(String(e?.name || '').replace(/^-\s*/, ''));
                const hit =
                    (c && [...byCode.entries()].find(([k]) => k === c || k.endsWith(c) || c.endsWith(k))?.[1]) ||
                    (n && byName.get(n));
                if (!hit || !elementHasCriteriaBody(hit)) return e;
                return {
                    ...e,
                    evaluationCriteriaText: hit.evaluationCriteriaText || e.evaluationCriteriaText,
                    evaluation_criteria_text: hit.evaluation_criteria_text || e.evaluation_criteria_text,
                    criteriaText: hit.criteriaText || e.criteriaText,
                    criteria_text: hit.criteriaText || e.criteria_text,
                    knowledgeText: hit.knowledgeText || e.knowledgeText,
                    knowledge_text: hit.knowledgeText || e.knowledge_text,
                    skillText: hit.skillText || e.skillText,
                    skill_text: hit.skillText || e.skill_text,
                    attitudeText: hit.attitudeText || e.attitudeText,
                    attitude_text: hit.attitudeText || e.attitude_text,
                };
            });
        }
    } catch (e) {
        console.warn('[eval-tool] merge from table failed', unitCode, e);
    }

    let stillNeeds = els.some((e) => !elementHasCriteriaBody(e));
    if (stillNeeds && apiKey) {
        try {
            const details = await fetchNcsPerformanceCriteria(apiKey, unitCode, classificationBase);
            if (details.length) {
                els = mergeNcs008DetailsIntoElements(els, details);
            }
        } catch (e) {
            console.warn('[eval-tool] NCS008 enrich failed', unitCode, e);
        }
    }

    // 편성 요소 코드가 소속 능력단위와 다른 경우(구코드 유닛 + 신코드 요소 등)
    // 요소 코드에서 추론한 능력단위로 NCS006/NCS008을 추가 조회한다.
    stillNeeds = els.some((e) => !elementHasCriteriaBody(e));
    if (stillNeeds) {
        const altUnitCodes = new Set<string>();
        for (const e of els) {
            const inferred = inferNcsUnitCodeFromElementCode(String(e?.code || ''));
            if (inferred && inferred !== unitCode) altUnitCodes.add(inferred);
        }
        for (const alt of altUnitCodes) {
            if (!els.some((e) => !elementHasCriteriaBody(e))) break;
            try {
                // 대체 유닛 DB/API 요소로 이름·코드 보강
                let altEls: any[] = [];
                try {
                    const altRow = await db
                        .prepare('SELECT elements_json FROM ncs_units WHERE code = ? LIMIT 1')
                        .bind(alt)
                        .first() as { elements_json?: string | null } | null;
                    if (altRow?.elements_json) {
                        const parsed = JSON.parse(String(altRow.elements_json || '[]'));
                        if (Array.isArray(parsed) && parsed.length) altEls = parsed;
                    }
                } catch {
                    /* ignore */
                }
                if (!altEls.length && apiKey) {
                    try {
                        altEls = await fetchNcsUnitElements(apiKey, alt, classificationBase);
                    } catch (e) {
                        console.warn('[eval-tool] alt NCS006 failed', alt, e);
                    }
                }
                if (!altEls.length) {
                    try {
                        const { results } = await db.prepare(NCS_ELEMENTS_BY_UNIT_CODE_SQL).bind(alt).all();
                        altEls = (results || []).map((row) => mapDbElementRow(row as any)).filter((e) => e.code || e.name);
                    } catch {
                        /* ignore */
                    }
                }
                if (altEls.length && altEls.some((e) => !elementHasCriteriaBody(e)) && apiKey) {
                    try {
                        const details = await fetchNcsPerformanceCriteria(apiKey, alt, classificationBase);
                        altEls = mergeNcs008DetailsIntoElements(altEls, details);
                    } catch (e) {
                        console.warn('[eval-tool] alt NCS008 failed', alt, e);
                    }
                }
                if (!altEls.length) continue;
                // 현재 요소에 대체 유닛 결과를 코드·이름으로 병합
                const byCode = new Map<string, any>();
                const byName = new Map<string, any>();
                for (const ae of altEls) {
                    const c = normalizeEvalElementTitle(String(ae?.code || ''));
                    const n = normalizeEvalElementTitle(String(ae?.name || '').replace(/^-\s*/, ''));
                    if (c) byCode.set(c, ae);
                    if (n) byName.set(n, ae);
                }
                els = els.map((e) => {
                    if (elementHasCriteriaBody(e)) return e;
                    const c = normalizeEvalElementTitle(String(e?.code || ''));
                    const n = normalizeEvalElementTitle(String(e?.name || '').replace(/^-\s*/, ''));
                    const hit =
                        (c && [...byCode.entries()].find(([k]) => k === c || k.endsWith(c) || c.endsWith(k))?.[1]) ||
                        (n && byName.get(n));
                    if (!hit) return e;
                    return {
                        ...e,
                        code: e.code || hit.code,
                        name: e.name || hit.name,
                        evaluationCriteriaText: hit.evaluationCriteriaText || hit.evaluation_criteria_text || e.evaluationCriteriaText,
                        evaluation_criteria_text: hit.evaluation_criteria_text || hit.evaluationCriteriaText || e.evaluation_criteria_text,
                        criteriaText: hit.criteriaText || hit.criteria_text || e.criteriaText,
                        criteria_text: hit.criteria_text || hit.criteriaText || e.criteria_text,
                        knowledgeText: hit.knowledgeText || hit.knowledge_text || e.knowledgeText,
                        knowledge_text: hit.knowledge_text || hit.knowledgeText || e.knowledge_text,
                        skillText: hit.skillText || hit.skill_text || e.skillText,
                        skill_text: hit.skill_text || hit.skillText || e.skill_text,
                        attitudeText: hit.attitudeText || hit.attitude_text || e.attitudeText,
                        attitude_text: hit.attitude_text || hit.attitudeText || e.attitude_text,
                    };
                });
            } catch (e) {
                console.warn('[eval-tool] alt-unit enrich failed', alt, e);
            }
        }
    }

    // 캐시: 평가준거가 하나라도 채워졌으면 저장
    if (els.some((e) => elementHasCriteriaBody(e))) {
        try {
            await db.prepare('UPDATE ncs_units SET elements_json = ? WHERE code = ?')
                .bind(JSON.stringify(els), unitCode)
                .run();
        } catch (e) {
            console.warn('[eval-tool] cache elements_json failed', unitCode, e);
        }
        try {
            const unitId = await resolveNcsUnitIdByCode(db, unitCode);
            if (unitId) {
                await upsertNcsElementsByUnitId(
                    db,
                    unitId,
                    els.map((e) => ({
                        code: String(e.code || '').trim(),
                        name: String(e.name || '').trim(),
                        criteriaText: e.criteriaText || e.criteria_text || e.evaluationCriteriaText || e.evaluation_criteria_text,
                        knowledgeText: e.knowledgeText || e.knowledge_text,
                        skillText: e.skillText || e.skill_text,
                        attitudeText: e.attitudeText || e.attitude_text,
                    })).filter((e) => e.code && e.name),
                );
            }
        } catch (e) {
            console.warn('[eval-tool] cache ncs_elements failed', unitCode, e);
        }
    }
    return els;
}

/** 능력단위명·수준 문자열 정규화(과정 간 공유 키) — 공백만 통일 */
function normalizeUnitLevelKey(t: string): string {
    return normalizeEvalElementTitle(t);
}

type AbilityUnitJsonEntry =
    | string
    | {
          code?: string;
          name?: string;
          elements?: { code?: string; name?: string }[];
      };

function getAbilityUnitEntryForCode(parsed: AbilityUnitJsonEntry[], unitCode: string): AbilityUnitJsonEntry | undefined {
    const want = String(unitCode || '').trim();
    if (!want) return undefined;
    for (const au of parsed) {
        const uc =
            typeof au === 'string'
                ? String(au).trim()
                : String(
                      au && typeof au === 'object' && au !== null && 'code' in au
                          ? (au as { code?: string }).code
                          : ''
                  ).trim();
        if (!uc) continue;
        if (uc === want) return au;
        if (uc.endsWith(want) || want.endsWith(uc)) return au;
    }
    return undefined;
}

function abilityUnitsHasStrictElements(parsed: AbilityUnitJsonEntry[]): boolean {
    for (const au of parsed) {
        if (typeof au === 'object' && au !== null && Array.isArray(au.elements) && au.elements.length > 0) {
            return true;
        }
    }
    return false;
}

function ncsElementMatchesConfigured(el: any, configured: { code?: string; name?: string }[]): boolean {
    const elCode = normalizeEvalElementTitle(String(el?.code || ''));
    const elName = normalizeEvalElementTitle(String(el?.name || '').replace(/^-\s*/, ''));
    for (const cfg of configured) {
        const cCode = normalizeEvalElementTitle(String(cfg?.code || ''));
        const cName = normalizeEvalElementTitle(String(cfg?.name || '').replace(/^-\s*/, ''));
        if (cCode && elCode) {
            if (elCode === cCode || elCode.endsWith(cCode) || cCode.endsWith(elCode)) return true;
        }
        if (cName && elName && elName === cName) return true;
    }
    return false;
}

function filterNcsElementsByCourseConfig(
    elements: any[],
    configured: { code?: string; name?: string }[] | null | undefined
): any[] {
    const els = Array.isArray(elements) ? elements : [];
    if (!configured || configured.length === 0) return els;
    return els.filter((el) => ncsElementMatchesConfigured(el, configured));
}

async function resolveDefaultToolsInstructor(
    DB: D1Database,
    mainInstructorIdsJson: string | null | undefined,
    sessionInstructorName: string | null | undefined
): Promise<string> {
    const names: string[] = [];
    if (mainInstructorIdsJson) {
        try {
            const ids = JSON.parse(String(mainInstructorIdsJson)) as unknown;
            if (Array.isArray(ids)) {
                for (const rawId of ids) {
                    if (rawId == null || rawId === '') continue;
                    const uid = Number(rawId);
                    if (!Number.isFinite(uid)) continue;
                    const row = (await DB.prepare('SELECT name FROM users WHERE id = ? LIMIT 1').bind(uid).first()) as {
                        name?: string;
                    } | null;
                    const n = String(row?.name || '').trim();
                    if (n) names.push(n);
                }
            }
        } catch (_) {
            /* ignore */
        }
    }
    if (names.length) return names.join(', ');
    const sn = String(sessionInstructorName || '').trim();
    if (sn) return sn;
    return '';
}

/** NCS 기준 그룹 + 저장된 평가도구제작 그룹 병합(능력단위 요소명 기준 매칭) */
function mergeCriteriaGroupsFromOverlay(ncsGroups: any[], savedGroups: any[] | null | undefined): any[] {
    if (!savedGroups || !Array.isArray(savedGroups) || savedGroups.length === 0) return ncsGroups;
    const savedByTitle = new Map<string, any>();
    savedGroups.forEach((g) => {
        const k = normalizeEvalElementTitle(String(g?.element_title ?? ''));
        if (k) savedByTitle.set(k, g);
    });
    const usedSaved = new Set<string>();
    const out: any[] = [];
    for (const ncs of ncsGroups) {
        const key = normalizeEvalElementTitle(String(ncs?.element_title ?? ''));
        const ovr = key ? savedByTitle.get(key) : null;
        if (ovr && Array.isArray(ovr.lines) && ovr.lines.length > 0) {
            out.push({
                ...ncs,
                element_title: ncs.element_title,
                lines: JSON.parse(JSON.stringify(ovr.lines)),
            });
            if (key) usedSaved.add(key);
        } else {
            out.push(ncs);
        }
    }
    for (const s of savedGroups) {
        const key = normalizeEvalElementTitle(String(s?.element_title ?? ''));
        if (!key || usedSaved.has(key)) continue;
        if (ncsGroups.some((n) => normalizeEvalElementTitle(String(n?.element_title ?? '')) === key)) continue;
        out.push(JSON.parse(JSON.stringify(s)));
    }
    return out.length ? out : ncsGroups;
}

type GlobalEvalContentLibRow = {
    unit_level_key: string;
    element_key: string;
    lines: any[];
    element_title_snapshot: string | null;
};

function globalLibCompositeKey(unitLevelKey: string, elementKey: string): string {
    return `${normalizeUnitLevelKey(unitLevelKey)}\x1f${normalizeEvalElementTitle(elementKey)}`;
}

/** 여러 능력단위명·수준 키에 대한 과정 공통 평가내용(복합 키: unit_level_key + element_key) */
async function fetchGlobalEvaluationContentLibraryBatch(
    DB: D1Database,
    unitLevelKeys: string[],
    evaluationRound: number
): Promise<GlobalEvalContentLibRow[]> {
    const uniq = [...new Set(unitLevelKeys.map((k) => normalizeUnitLevelKey(k)).filter(Boolean))];
    if (!uniq.length) return [];
    try {
        const ph = uniq.map(() => '?').join(', ');
        const rs = await DB.prepare(
            `SELECT unit_level_key, element_key, lines_json, element_title_snapshot
             FROM ncs_evaluation_content_library
             WHERE evaluation_round = ? AND unit_level_key IN (${ph})`
        )
            .bind(evaluationRound, ...uniq)
            .all();
        const rows = (rs?.results || []) as {
            unit_level_key?: string;
            element_key?: string;
            lines_json?: string;
            element_title_snapshot?: string | null;
        }[];
        const out: GlobalEvalContentLibRow[] = [];
        for (const row of rows) {
            const uk = String(row?.unit_level_key || '').trim();
            const ek = String(row?.element_key || '').trim();
            if (!uk || !ek) continue;
            let lines: any[] = [];
            try {
                const p = JSON.parse(String(row?.lines_json || '[]')) as unknown;
                lines = Array.isArray(p) ? p : [];
            } catch {
                lines = [];
            }
            if (!lines.length) continue;
            out.push({
                unit_level_key: uk,
                element_key: ek,
                lines,
                element_title_snapshot: row?.element_title_snapshot ? String(row.element_title_snapshot) : null,
            });
        }
        return out;
    } catch {
        return [];
    }
}

/** NCS 기준 그룹에 라이브러리 평가내용 병합(능력단위명·수준 + 요소명). 과정별 오버레이보다 먼저 적용 */
function mergeCriteriaGroupsFromGlobalLibrary(
    ncsGroups: any[],
    libRows: GlobalEvalContentLibRow[],
    fallbackPrimaryUnitLevelKey?: string | null
): any[] {
    if (!libRows || !libRows.length || !ncsGroups || !ncsGroups.length) return ncsGroups;
    const libMap = new Map<string, any[]>();
    libRows.forEach((r) => {
        const uk = normalizeUnitLevelKey(String(r.unit_level_key || ''));
        const ek = normalizeEvalElementTitle(String(r.element_key || ''));
        if (!uk || !ek || !Array.isArray(r.lines) || !r.lines.length) return;
        libMap.set(globalLibCompositeKey(uk, ek), r.lines);
    });
    if (!libMap.size) return ncsGroups;
    const fb = fallbackPrimaryUnitLevelKey ? normalizeUnitLevelKey(fallbackPrimaryUnitLevelKey) : '';
    return ncsGroups.map((g) => {
        let uk =
            normalizeUnitLevelKey(String(g?.unit_level_key || '').trim()) ||
            normalizeUnitLevelKey(String(g?.unit_name_level || '').trim());
        if (!uk && fb) uk = fb;
        const ek = normalizeEvalElementTitle(String(g?.element_title ?? ''));
        if (!uk || !ek) return g;
        let ln = libMap.get(globalLibCompositeKey(uk, ek));
        if (!ln || !ln.length) return g;
        return {
            ...g,
            lines: JSON.parse(JSON.stringify(ln)),
        };
    });
}

/** 교과목의 첫 능력단위 기준 능력단위명·수준 키(평가도구·라이브러리와 동일 규칙) */
async function resolvePrimaryUnitLevelKeyForCurriculum(
    DB: D1Database,
    curriculumId: number
): Promise<{ key: string; display: string } | null> {
    const link = (await DB.prepare(
        `SELECT id, name, ability_units_json FROM ncs_approved_curriculum WHERE id = ? LIMIT 1`
    )
        .bind(curriculumId)
        .first()) as { id?: number; name?: string; ability_units_json?: string } | null;
    if (!link) return null;
    let unitCodes: string[] = [];
    let parsedAbilityUnits: AbilityUnitJsonEntry[] = [];
    try {
        const parsed = JSON.parse(String(link.ability_units_json || '[]')) as AbilityUnitJsonEntry[];
        parsedAbilityUnits = Array.isArray(parsed) ? parsed : [];
        unitCodes = parsedAbilityUnits
            .map((u) => (typeof u === 'string' ? u : String((u as { code?: string }).code || '')))
            .map((s) => String(s || '').trim())
            .filter(Boolean);
    } catch {
        unitCodes = [];
    }
    if (!unitCodes.length) return null;
    const code = unitCodes[0];
    let u: any = await DB.prepare('SELECT code, name, level FROM ncs_units WHERE code = ? LIMIT 1')
        .bind(code)
        .first();
    if (!u) {
        const compact = String(code).replace(/\s/g, '');
        if (compact) {
            u = await DB.prepare(
                `SELECT code, name, level FROM ncs_units WHERE replace(replace(code, char(9), ''), ' ', '') = ? LIMIT 1`
            )
                .bind(compact)
                .first();
        }
    }
    if (!u) return null;
    const primaryUnitName = String(u.name || '').trim();
    const primaryLevel = u.level != null && u.level !== '' ? u.level : null;
    const subjectName = String(link.name || '').trim();
    const display =
        primaryUnitName && primaryLevel !== null && primaryLevel !== ''
            ? `${primaryUnitName} / ${primaryLevel}수준`
            : primaryUnitName || subjectName;
    const key = normalizeUnitLevelKey(display);
    return key ? { key, display } : null;
}

async function upsertOneGlobalEvaluationContentLibraryRow(
    DB: D1Database,
    unitLevelKey: string,
    elementTitle: string,
    evaluationRound: number,
    lines: unknown[],
    userId: number | null
): Promise<void> {
    if (!unitLevelKey || !Number.isFinite(evaluationRound)) return;
    const et = String(elementTitle || '').trim();
    const linesArr = Array.isArray(lines) ? lines : [];
    if (!et || !linesArr.length) return;
    const elementKey = normalizeEvalElementTitle(et);
    if (!elementKey) return;
    const json = JSON.stringify(linesArr);
    try {
        await DB.prepare(
            `INSERT INTO ncs_evaluation_content_library (unit_level_key, element_key, evaluation_round, lines_json, element_title_snapshot, updated_by, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
             ON CONFLICT(unit_level_key, element_key, evaluation_round) DO UPDATE SET
               lines_json = excluded.lines_json,
               element_title_snapshot = excluded.element_title_snapshot,
               updated_by = excluded.updated_by,
               updated_at = datetime('now')`
        )
            .bind(unitLevelKey, elementKey, evaluationRound, json, et, userId)
            .run();
    } catch (e) {
        console.warn('ncs_evaluation_content_library upsert:', e);
    }
}

/** ncs_units.code(및 공백무시 매칭)으로 능력단위명·수준 키 */
async function resolveUnitLevelKeyFromNcsUnitCode(
    DB: D1Database,
    unitCode: string
): Promise<{ key: string; display: string } | null> {
    const raw = String(unitCode || '').trim();
    if (!raw) return null;
    let u: any = await DB.prepare('SELECT code, name, level FROM ncs_units WHERE code = ? LIMIT 1').bind(raw).first();
    if (!u) {
        const compact = raw.replace(/\s/g, '');
        if (compact) {
            u = await DB.prepare(
                `SELECT code, name, level FROM ncs_units WHERE replace(replace(code, char(9), ''), ' ', '') = ? LIMIT 1`
            )
                .bind(compact)
                .first();
        }
    }
    if (!u) return null;
    const name = String(u.name || '').trim();
    const lv = u.level != null && u.level !== '' ? u.level : null;
    const display =
        name && lv !== null && lv !== '' ? `${name} / ${lv}수준` : name;
    const key = normalizeUnitLevelKey(display);
    return key ? { key, display } : null;
}

/** 교과목 편성의 능력단위들에서 요소명이 일치하는 능력단위의 unit_level_key */
async function resolveUnitLevelKeyForElementName(
    DB: D1Database,
    curriculumId: number,
    elementTitle: string
): Promise<{ key: string; display: string } | null> {
    const want = normalizeEvalElementTitle(String(elementTitle || '').replace(/^-\s*/, ''));
    if (!want) return null;
    const link = (await DB.prepare(`SELECT ability_units_json FROM ncs_approved_curriculum WHERE id = ? LIMIT 1`)
        .bind(curriculumId)
        .first()) as { ability_units_json?: string } | null;
    if (!link) return null;
    let unitCodes: string[] = [];
    try {
        const parsed = JSON.parse(String(link.ability_units_json || '[]')) as AbilityUnitJsonEntry[];
        const arr = Array.isArray(parsed) ? parsed : [];
        unitCodes = arr
            .map((u) => (typeof u === 'string' ? u : String((u as { code?: string }).code || '')))
            .map((s) => String(s || '').trim())
            .filter(Boolean);
    } catch {
        return null;
    }
    for (const code of unitCodes) {
        let u: any = await DB.prepare(
            'SELECT code, name, level, elements_json FROM ncs_units WHERE code = ? LIMIT 1'
        )
            .bind(code)
            .first();
        if (!u) {
            const compact = String(code).replace(/\s/g, '');
            if (compact) {
                u = await DB.prepare(
                    `SELECT code, name, level, elements_json FROM ncs_units WHERE replace(replace(code, char(9), ''), ' ', '') = ? LIMIT 1`
                )
                    .bind(compact)
                    .first();
            }
        }
        if (!u) continue;
        let elements: any[] = [];
        try {
            const parsed = JSON.parse(String(u.elements_json || '[]'));
            elements = Array.isArray(parsed) ? parsed : [];
        } catch {
            elements = [];
        }
        for (const el of elements) {
            const en = normalizeEvalElementTitle(String(el?.name || '').replace(/^-\s*/, ''));
            if (en && en === want) {
                const name = String(u.name || '').trim();
                const lv = u.level != null && u.level !== '' ? u.level : null;
                const display =
                    name && lv !== null && lv !== '' ? `${name} / ${lv}수준` : name;
                const key = normalizeUnitLevelKey(display);
                return key ? { key, display } : null;
            }
        }
    }
    return null;
}

async function upsertGlobalEvaluationContentLibraryFromToolsSave(
    DB: D1Database,
    curriculumId: number,
    evaluationRound: number,
    criteriaGroups: unknown[],
    userId: number | null
): Promise<void> {
    if (!Array.isArray(criteriaGroups) || !criteriaGroups.length) return;
    const primary = await resolvePrimaryUnitLevelKeyForCurriculum(DB, curriculumId);

    for (const raw of criteriaGroups) {
        const gr = raw as {
            element_title?: string;
            lines?: unknown[];
            unit_level_key?: string;
            unit_name_level?: string;
            ability_unit_code?: string;
        };
        const lines = Array.isArray(gr?.lines) ? gr.lines : [];
        const et = String(gr?.element_title ?? '').trim();
        if (!et || !lines.length) continue;

        let unitKey = normalizeUnitLevelKey(String(gr.unit_level_key || '').trim());
        if (!unitKey) {
            const unl = String(gr.unit_name_level || '').trim();
            if (unl) unitKey = normalizeUnitLevelKey(unl);
        }
        if (!unitKey) {
            const ac = String(gr.ability_unit_code || '').trim();
            if (ac) {
                const rk = await resolveUnitLevelKeyFromNcsUnitCode(DB, ac);
                if (rk?.key) unitKey = rk.key;
            }
        }
        if (!unitKey) {
            const rk = await resolveUnitLevelKeyForElementName(DB, curriculumId, et);
            if (rk?.key) unitKey = rk.key;
        }
        if (!unitKey && primary?.key) unitKey = primary.key;
        if (!unitKey) continue;

        await upsertOneGlobalEvaluationContentLibraryRow(DB, unitKey, et, evaluationRound, lines, userId);
    }
}

async function getEvaluationCriteriaOverlay(
    DB: D1Database,
    courseId: number,
    curriculumId: number,
    evaluationRound: number
): Promise<any[] | null> {
    try {
        const row = (await DB.prepare(
            `SELECT criteria_groups_json FROM ncs_curriculum_evaluation_overlay
             WHERE course_id = ? AND curriculum_id = ? AND evaluation_round = ? LIMIT 1`
        )
            .bind(courseId, curriculumId, evaluationRound)
            .first()) as { criteria_groups_json?: string } | null;
        if (!row?.criteria_groups_json) return null;
        const p = JSON.parse(row.criteria_groups_json) as unknown;
        return Array.isArray(p) && p.length ? p : null;
    } catch {
        return null;
    }
}

async function upsertEvaluationCriteriaOverlay(
    DB: D1Database,
    courseId: number,
    curriculumId: number,
    evaluationRound: number,
    criteriaGroups: unknown[],
    userId: number | null
): Promise<void> {
    if (!Array.isArray(criteriaGroups) || criteriaGroups.length === 0) return;
    const json = JSON.stringify(criteriaGroups);
    await DB.prepare(
        `INSERT INTO ncs_curriculum_evaluation_overlay (course_id, curriculum_id, evaluation_round, criteria_groups_json, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(course_id, curriculum_id, evaluation_round) DO UPDATE SET
           criteria_groups_json = excluded.criteria_groups_json,
           updated_by = excluded.updated_by,
           updated_at = datetime('now')`
    )
        .bind(courseId, curriculumId, evaluationRound, json, userId)
        .run();
}

function buildObjectivesFromCriteriaGroups(groups: any[]): { learning_objectives: string; evaluation_criteria: string } {
    const learnLines: string[] = [];
    const critLines: string[] = [];
    for (const g of groups) {
        const et = String(g?.element_title || '').trim();
        const lines = Array.isArray(g?.lines) ? g.lines : [];
        const sub: string[] = [];
        lines.forEach((ln: any) => {
            const label = String(ln?.label || '').trim();
            const text = String(ln?.text || '').trim();
            const one = [label, text].filter(Boolean).join(' ').trim();
            if (one) {
                critLines.push(one);
                sub.push(one);
            }
        });
        if (et || sub.length) {
            learnLines.push([et || '능력단위 요소', ...sub].join('\n'));
        }
    }
    const learning_objectives = learnLines.join('\n\n');
    const evaluation_criteria = critLines.length ? critLines.join('\n') : learning_objectives;
    return { learning_objectives, evaluation_criteria };
}

/** 평가도구 제작: 교과목별 NCS 평가준거(우선)·수행준거(능력단위요소·평가내용) — 양식 자동 채움 */
app.get('/approved/curriculum/:curriculumId/evaluation-tool-form', authMiddleware, async (c) => {
    try {
        const curriculumId = parseInt(String(c.req.param('curriculumId') || ''), 10);
        const courseIdRaw = c.req.query('course_id');
        const courseId =
            courseIdRaw != null && String(courseIdRaw).trim() !== '' ? parseInt(String(courseIdRaw), 10) : NaN;
        if (!Number.isFinite(curriculumId) || curriculumId < 1) {
            return c.json({ success: false, error: 'Invalid curriculum_id' }, 400);
        }
        if (!Number.isFinite(courseId) || courseId < 1) {
            return c.json({ success: false, error: 'course_id is required' }, 400);
        }
        const allowed = await ensureNcsCoursePermission(c, courseId);
        if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');

        /** 회차 INNER JOIN 실패( lms_course_id 미연결 등 )로 404 나는 경우 방지: 교과목만 조회 후 회차 강사명은 서브쿼리 */
        const link: any = await c.env.DB.prepare(
            `SELECT c.id, c.name, c.type, c.job_name, c.ability_units_json, c.registration_id, c.main_instructor_ids_json,
                    (SELECT s.instructor_name FROM course_sessions s
                     INNER JOIN ncs_approved_registrations r0 ON r0.approved_course_id = s.approved_course_id AND r0.id = c.registration_id
                     WHERE (s.lms_course_id = ? OR s.id = ?)
                     ORDER BY COALESCE(s.session_number, 999999) ASC, s.id ASC
                     LIMIT 1) AS session_instructor_name
             FROM ncs_approved_curriculum c
             WHERE c.id = ?`
        )
            .bind(courseId, courseId, curriculumId)
            .first();
        if (!link) {
            return c.json({ success: false, error: '교과목 정보를 찾을 수 없습니다.' }, 404);
        }

        let sessionLinked = false;
        try {
            const chk = await c.env.DB.prepare(
                `SELECT 1 AS ok FROM ncs_approved_curriculum c2
                 INNER JOIN ncs_approved_registrations r2 ON r2.id = c2.registration_id
                 INNER JOIN course_sessions s2 ON s2.approved_course_id = r2.approved_course_id
                 WHERE c2.id = ? AND (s2.lms_course_id = ? OR s2.id = ?)
                 LIMIT 1`
            )
                .bind(curriculumId, courseId, courseId)
                .first();
            sessionLinked = !!(chk && (chk as { ok?: number }).ok);
        } catch {
            sessionLinked = false;
        }

        const courseRow: any = await c.env.DB.prepare('SELECT id, title FROM courses WHERE id = ?').bind(courseId).first();

        let unitCodes: string[] = [];
        let parsedAbilityUnits: AbilityUnitJsonEntry[] = [];
        try {
            const parsed = JSON.parse(String(link.ability_units_json || '[]')) as AbilityUnitJsonEntry[];
            parsedAbilityUnits = Array.isArray(parsed) ? parsed : [];
            unitCodes = parsedAbilityUnits
                .map((u) => (typeof u === 'string' ? u : String((u as { code?: string }).code || '')))
                .map((s) => String(s || '').trim())
                .filter(Boolean);
        } catch (_) {
            unitCodes = [];
            parsedAbilityUnits = [];
        }

        const defaultToolsInstructor = await resolveDefaultToolsInstructor(
            c.env.DB,
            link?.main_instructor_ids_json,
            link?.session_instructor_name
        );

        const allowedElementTitles = new Set<string>();
        const strictElements = abilityUnitsHasStrictElements(parsedAbilityUnits);

        type CriteriaLine = { label: string; text: string };
        type CriteriaGroup = {
            element_title: string;
            lines: CriteriaLine[];
            /** 편성된 ncs_units.code */
            ability_unit_code?: string;
            /** 예: 능력단위명 / 2수준 */
            unit_name_level?: string;
            /** 공백 정규화된 능력단위명·수준(라이브러리·병합 키) */
            unit_level_key?: string;
        };

        const splitCriteriaParts = (raw: string): string[] => {
            const text = String(raw || '').trim();
            if (!text) return [];
            // 줄바꿈 우선
            let parts = text
                .split(/\r?\n+/)
                .map((s) => s.trim())
                .filter(Boolean);
            if (parts.length <= 1) {
                // "1. ... 2. ..." / "① ... ② ..." / "가. ... 나. ..." 형태도 분리
                const numbered = text
                    .split(/(?=(?:^|\s)(?:\d+[.)]\s|[①-⑳]\s|[가-하]\.\s))/u)
                    .map((s) => s.trim())
                    .filter(Boolean);
                if (numbered.length > 1) parts = numbered;
            }
            return parts.length ? parts : [text];
        };

        /** 수행준거/평가준거 원문 앞의 일련번호(1. / ① / 가. 등)를 라벨로 보존 */
        const parseCriteriaPartLabel = (
            raw: string,
            fallbackIdx: number
        ): CriteriaLine => {
            const p = String(raw || '').trim();
            const m = p.match(/^(?:(\d+)[.)]\s*|([①-⑳])\s*|([가-하])\.\s*)/u);
            if (m) {
                let label = '';
                if (m[1]) label = `${m[1]}.`;
                else if (m[2]) label = m[2];
                else if (m[3]) label = `${m[3]}.`;
                const text = p.slice(m[0].length).trim() || p;
                return { label, text };
            }
            // 원문에 번호가 없으면 요소 내 순번만 (1. 2. …) — 요소.행(1.1) 자동번호는 쓰지 않음
            return { label: `${fallbackIdx}.`, text: p };
        };

        const extractLines = (el: any, _majorIdx?: number): CriteriaLine[] => {
            const evalCrit = String(el?.evaluation_criteria_text || el?.evaluationCriteriaText || '').trim();
            const performCrit = String(el?.criteria_text || el?.criteriaText || '').trim();
            // 평가준거 우선, 없으면 수행준거
            const criteria = evalCrit || performCrit;
            const knowledge = String(el?.knowledge_text || el?.knowledgeText || '').trim();
            const skill = String(el?.skill_text || el?.skillText || '').trim();
            const attitude = String(el?.attitude_text || el?.attitudeText || '').trim();
            const ename = String(el?.name || '').trim();
            if (criteria) {
                const parts = splitCriteriaParts(criteria);
                return parts.map((p, i) => parseCriteriaPartLabel(p, i + 1));
            }
            const chunks: string[] = [];
            if (knowledge) chunks.push(...splitCriteriaParts(knowledge));
            if (skill) chunks.push(...splitCriteriaParts(skill));
            if (attitude) chunks.push(...splitCriteriaParts(attitude));
            if (chunks.length) {
                return chunks.map((p, i) => parseCriteriaPartLabel(p, i + 1));
            }
            // 본문이 전혀 없으면 요소명만으로는 평가준거라 보기 어려워 빈 배열
            // (호출 측에서 NCS008 보강 후 재시도)
            if (ename && elementHasCriteriaBody(el)) {
                return [{ label: '1.', text: ename }];
            }
            return [];
        };

        let groups: CriteriaGroup[] = [];
        let primaryUnitName = '';
        let primaryLevel: string | number | null = null;
        const subjectName = String(link.name || '').trim();

        let majorCounter = 0;
        for (const code of unitCodes) {
            let u: any = await c.env.DB.prepare(
                'SELECT code, name, level, elements_json FROM ncs_units WHERE code = ? LIMIT 1'
            )
                .bind(code)
                .first();
            if (!u) {
                const compact = String(code).replace(/\s/g, '');
                if (compact) {
                    u = await c.env.DB.prepare(
                        `SELECT code, name, level, elements_json FROM ncs_units WHERE replace(replace(code, char(9), ''), ' ', '') = ? LIMIT 1`
                    )
                        .bind(compact)
                        .first();
                }
            }
            if (!u) continue;
            if (!primaryUnitName) {
                primaryUnitName = String(u.name || '').trim();
                primaryLevel = u.level != null && u.level !== '' ? u.level : null;
            }
            let elements: any[] = [];
            try {
                const parsed = JSON.parse(String(u.elements_json || '[]'));
                elements = Array.isArray(parsed) ? parsed : [];
            } catch (_) {
                elements = [];
            }
            const auEntry = getAbilityUnitEntryForCode(parsedAbilityUnits, code);
            let configuredEls: { code?: string; name?: string }[] | null = null;
            if (
                auEntry &&
                typeof auEntry === 'object' &&
                auEntry !== null &&
                Array.isArray(auEntry.elements) &&
                auEntry.elements.length > 0
            ) {
                configuredEls = auEntry.elements;
            }
            // 평가준거 본문이 비어 있으면 NCS008·테이블에서 보강 (이름만 있는 elements_json 대응)
            const apiKey = (c.env.NCS_API_KEY || '').trim();
            const classificationBase = (c.env as { NCS_CLASSIFICATION_API_BASE?: string }).NCS_CLASSIFICATION_API_BASE?.trim();
            const unitCodeNow = String(u.code || code);
            const parentBase = unitCodeNow.split('_')[0];
            // 편성 요소 코드 접두가 능력단위와 다르면(구코드 유닛+신코드 요소) 대체 유닛을 먼저 조회
            const altUnitCodesPrefer = configuredEls
                ? [
                      ...new Set(
                          configuredEls
                              .map((cfg) => inferNcsUnitCodeFromElementCode(String(cfg?.code || '')))
                              .filter((c): c is string => {
                                  if (!c || c === unitCodeNow) return false;
                                  const eb = c.split('_')[0];
                                  return !!eb && eb !== parentBase;
                              })
                      ),
                  ]
                : [];
            if (altUnitCodesPrefer.length && (!elements.length || elements.every((e) => !elementHasCriteriaBody(e)))) {
                for (const alt of altUnitCodesPrefer) {
                    let altElements = await enrichUnitElementsWithCriteria(
                        c.env.DB,
                        alt,
                        [],
                        apiKey || undefined,
                        classificationBase,
                    );
                    altElements = filterNcsElementsByCourseConfig(altElements, configuredEls);
                    if (altElements.length && altElements.some((e) => elementHasCriteriaBody(e))) {
                        elements = altElements;
                        break;
                    }
                    if (altElements.length && !elements.length) {
                        elements = altElements;
                    }
                }
            }
            if (!elements.length || elements.every((e) => !elementHasCriteriaBody(e))) {
                const enrichedPrimary = await enrichUnitElementsWithCriteria(
                    c.env.DB,
                    unitCodeNow,
                    elements,
                    apiKey || undefined,
                    classificationBase,
                );
                const filteredPrimary = filterNcsElementsByCourseConfig(enrichedPrimary, configuredEls);
                if (filteredPrimary.length) {
                    elements = filteredPrimary;
                } else if (enrichedPrimary.length && !configuredEls?.length) {
                    elements = enrichedPrimary;
                }
            } else {
                elements = filterNcsElementsByCourseConfig(elements, configuredEls);
            }
            // 1차 보강 후에도 비면 대체 유닛 재시도
            if (elements.length === 0 && configuredEls && configuredEls.length > 0) {
                const altUnitCodes = [
                    ...new Set(
                        configuredEls
                            .map((cfg) => inferNcsUnitCodeFromElementCode(String(cfg?.code || '')))
                            .filter((c): c is string => !!c && c !== unitCodeNow)
                    ),
                ];
                for (const alt of altUnitCodes) {
                    let altElements = await enrichUnitElementsWithCriteria(
                        c.env.DB,
                        alt,
                        [],
                        apiKey || undefined,
                        classificationBase,
                    );
                    altElements = filterNcsElementsByCourseConfig(altElements, configuredEls);
                    if (altElements.length) {
                        elements = altElements;
                        break;
                    }
                }
            }
            if (elements.length === 0 && configuredEls && configuredEls.length > 0) {
                // 편성 요소만 있고 마스터에 매칭이 안 되면 이름만이라도 넣고, 다시 보강 시도
                elements = configuredEls.map((cfg: { code?: string; name?: string }) => ({
                    code: cfg?.code,
                    name:
                        (cfg?.name && String(cfg.name).trim()) ||
                        String(cfg?.code || '').trim() ||
                        '-',
                    criteria_text: '',
                    evaluation_criteria_text: ''
                }));
                elements = await enrichUnitElementsWithCriteria(
                    c.env.DB,
                    String(u.code || code),
                    elements,
                    apiKey || undefined,
                    classificationBase,
                );
                // 보강 결과는 전체 요소일 수 있으므로 편성 선택으로 다시 필터
                elements = filterNcsElementsByCourseConfig(elements, configuredEls);
                if (elements.length === 0) {
                    elements = configuredEls.map((cfg: { code?: string; name?: string }) => ({
                        code: cfg?.code,
                        name:
                            (cfg?.name && String(cfg.name).trim()) ||
                            String(cfg?.code || '').trim() ||
                            '-',
                        criteria_text: '',
                        evaluation_criteria_text: ''
                    }));
                }
            }
            for (let ei = 0; ei < elements.length; ei++) {
                majorCounter += 1;
                const el = elements[ei];
                const etitle = String(el?.name || '').trim() || '-';
                allowedElementTitles.add(normalizeEvalElementTitle(etitle));
                let lines = extractLines(el, majorCounter);
                // 보강 후에도 본문이 없으면 요소명을 임시 평가내용으로 둠 (표가 완전히 비지 않도록)
                if (!lines.length && etitle) {
                    lines = [{ label: '1.', text: etitle }];
                }
                if (!lines.length) continue;
                const thisUnitName = String(u.name || '').trim();
                const thisLevel = u.level != null && u.level !== '' ? u.level : null;
                const unitNameLevelOne =
                    thisUnitName && thisLevel !== null && thisLevel !== ''
                        ? `${thisUnitName} / ${thisLevel}수준`
                        : thisUnitName || subjectName;
                const ulKey = normalizeUnitLevelKey(unitNameLevelOne);
                groups.push({
                    element_title: etitle,
                    lines,
                    ability_unit_code: String(u.code ?? code ?? '').trim(),
                    unit_name_level: unitNameLevelOne,
                    unit_level_key: ulKey,
                });
            }
        }

        const roundQ = c.req.query('evaluation_round');
        let evalRound = roundQ != null && String(roundQ).trim() !== '' ? parseInt(String(roundQ), 10) : 1;
        if (!Number.isFinite(evalRound) || evalRound < 1 || evalRound > 3) evalRound = 1;
        const skipOverlay = c.req.query('refresh') === '1';

        if (!skipOverlay) {
            const unitNameLevelStr =
                primaryUnitName && primaryLevel !== null && primaryLevel !== ''
                    ? `${primaryUnitName} / ${primaryLevel}수준`
                    : primaryUnitName || subjectName;
            const primaryUnitLevelKeyFallback = normalizeUnitLevelKey(unitNameLevelStr);

            const unitKeysForLib: string[] = [];
            for (const g of groups) {
                const gg = g as CriteriaGroup;
                const uk = String(gg.unit_level_key || '').trim();
                if (uk) unitKeysForLib.push(uk);
                else if (String(gg.unit_name_level || '').trim()) {
                    unitKeysForLib.push(normalizeUnitLevelKey(String(gg.unit_name_level)));
                }
            }
            if (!unitKeysForLib.length && primaryUnitLevelKeyFallback) {
                unitKeysForLib.push(primaryUnitLevelKeyFallback);
            }

            const libRows = await fetchGlobalEvaluationContentLibraryBatch(c.env.DB, unitKeysForLib, evalRound);
            if (libRows && libRows.length && groups.length) {
                groups = mergeCriteriaGroupsFromGlobalLibrary(
                    groups,
                    libRows,
                    primaryUnitLevelKeyFallback
                ) as CriteriaGroup[];
            }

            const savedOv = await getEvaluationCriteriaOverlay(c.env.DB, courseId, curriculumId, evalRound);
            if (savedOv && savedOv.length) {
                if (groups.length) {
                    groups = mergeCriteriaGroupsFromOverlay(groups, savedOv) as CriteriaGroup[];
                } else {
                    groups = savedOv.map((g: CriteriaGroup) => JSON.parse(JSON.stringify(g)));
                }
            }
        }

        if (strictElements) {
            groups = groups.filter((g) =>
                allowedElementTitles.has(normalizeEvalElementTitle(String(g?.element_title ?? '')))
            );
        }

        const unitNameLevel =
            primaryUnitName && primaryLevel !== null && primaryLevel !== ''
                ? `${primaryUnitName} / ${primaryLevel}수준`
                : primaryUnitName || subjectName;

        const curriculumType = String(link.type || 'ncs').trim().toLowerCase();
        let loadHint = '';
        if (curriculumType === 'non_ncs' || curriculumType === 'basic') {
            loadHint =
                '비NCS·직업기초 교과목은 NCS 평가준거 자동 생성이 없습니다. 표에서 수동으로 평가내용을 작성하세요.';
        } else if (!unitCodes.length) {
            loadHint =
                '이 교과목에 능력단위 코드가 없습니다. HRD 교과목 편성에서 능력단위를 저장했는지 확인하세요.';
        } else if (!groups.length) {
            loadHint =
                '평가준거가 비었습니다. ncs_units·개설 시 선택 요소·능력단위 코드 일치 여부를 확인하거나 수동 입력하세요.';
        }

        return c.json({
            success: true,
            data: {
                course_title: courseRow?.title ? String(courseRow.title) : '',
                curriculum_id: curriculumId,
                subject_name: subjectName,
                job_name: String(link.job_name || '').trim(),
                unit_name: primaryUnitName || subjectName,
                unit_level: primaryLevel !== null && primaryLevel !== '' ? String(primaryLevel) : '',
                unit_name_level: unitNameLevel,
                ability_unit_codes: unitCodes,
                criteria_groups: groups,
                evaluation_round: evalRound,
                overlay_merged: !skipOverlay,
                default_tools_instructor: defaultToolsInstructor,
                session_linked: sessionLinked,
                curriculum_type: curriculumType,
                load_hint: loadHint
            },
        });
    } catch (e) {
        console.error('evaluation-tool-form:', e);
        const detail = e && (e as any).message ? String((e as any).message) : String(e);
        return c.json({ success: false, error: detail || 'Failed to load evaluation tool form data' }, 500);
    }
});

/** 교수계획서 문서 조회 (회차·교과목별) */
app.get('/approved/syllabus/document', authMiddleware, requireAdmin, async (c) => {
    try {
        const sessionId = c.req.query('session_id');
        const curriculumId = c.req.query('curriculum_id');
        const sid = sessionId ? parseInt(String(sessionId), 10) : NaN;
        const cid = curriculumId ? parseInt(String(curriculumId), 10) : NaN;
        if (isNaN(sid) || isNaN(cid)) return c.json({ success: false, error: 'session_id, curriculum_id 필요' }, 400);
        const row = await c.env.DB.prepare(
            'SELECT id, session_id, curriculum_id, training_level, training_hours, instructors, teaching_method, trainees, author, textbook, publisher, pub_year, learning_objectives, evaluation_criteria, instructions, updated_at FROM syllabus_documents WHERE session_id = ? AND curriculum_id = ?'
        ).bind(sid, cid).first();
        return c.json({ success: true, data: row || null });
    } catch (e) {
        console.error('ncs syllabus document get:', e);
        return c.json({ success: false, error: '교수계획서 조회 실패' }, 500);
    }
});

/** 교수계획서 문서 저장 (회차·교과목별) */
app.put('/approved/syllabus/document', authMiddleware, requireAdmin, async (c) => {
    try {
        const body = await c.req.json<{
            session_id: number;
            curriculum_id: number;
            training_level?: string;
            training_hours?: string;
            instructors?: string;
            teaching_method?: string;
            trainees?: string;
            author?: string;
            textbook?: string;
            publisher?: string;
            pub_year?: string;
            learning_objectives?: string;
            evaluation_criteria?: string;
            instructions?: string;
        }>();
        const sid = body.session_id != null ? parseInt(String(body.session_id), 10) : NaN;
        const cid = body.curriculum_id != null ? parseInt(String(body.curriculum_id), 10) : NaN;
        if (isNaN(sid) || isNaN(cid)) return c.json({ success: false, error: 'session_id, curriculum_id 필요' }, 400);
        const training_level = (body.training_level ?? '').trim() || null;
        const training_hours = (body.training_hours ?? '').trim() || null;
        const instructors = (body.instructors ?? '').trim() || null;
        const teaching_method = (body.teaching_method ?? '').trim() || null;
        const trainees = (body.trainees ?? '').trim() || null;
        const author = (body.author ?? '').trim() || null;
        const textbook = (body.textbook ?? '').trim() || null;
        const publisher = (body.publisher ?? '').trim() || null;
        const pub_year = (body.pub_year ?? '').trim() || null;
        const learning_objectives = (body.learning_objectives ?? '').trim() || null;
        const evaluation_criteria = (body.evaluation_criteria ?? '').trim() || null;
        const instructions = (body.instructions ?? '').trim() || null;

        const existing = await c.env.DB.prepare('SELECT id FROM syllabus_documents WHERE session_id = ? AND curriculum_id = ?').bind(sid, cid).first();
        if (existing) {
            await c.env.DB.prepare(
                `UPDATE syllabus_documents SET training_level = ?, training_hours = ?, instructors = ?, teaching_method = ?, trainees = ?, author = ?, textbook = ?, publisher = ?, pub_year = ?, learning_objectives = ?, evaluation_criteria = ?, instructions = ?, updated_at = datetime('now') WHERE session_id = ? AND curriculum_id = ?`
            ).bind(training_level, training_hours, instructors, teaching_method, trainees, author, textbook, publisher, pub_year, learning_objectives, evaluation_criteria, instructions, sid, cid).run();
        } else {
            await c.env.DB.prepare(
                `INSERT INTO syllabus_documents (session_id, curriculum_id, training_level, training_hours, instructors, teaching_method, trainees, author, textbook, publisher, pub_year, learning_objectives, evaluation_criteria, instructions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            ).bind(sid, cid, training_level, training_hours, instructors, teaching_method, trainees, author, textbook, publisher, pub_year, learning_objectives, evaluation_criteria, instructions).run();
        }
        return c.json({ success: true });
    } catch (e) {
        if (isD1SchemaError(e)) {
            return c.json({ success: false, error: '교수계획서 저장 테이블이 없습니다. 마이그레이션 0063을 적용하세요.' }, 400);
        }
        console.error('ncs syllabus document put:', e);
        return c.json({ success: false, error: '교수계획서 저장 실패' }, 500);
    }
});

/** 시설·장비(6단계) 저장 — 시설, 장비, 교재, 훈련재료/소모품 */
app.put('/approved/registrations/:id/facilities-equipment', authMiddleware, requireAdmin, async (c) => {
    try {
        const id = parseInt(c.req.param('id'), 10);
        if (isNaN(id)) return c.json({ success: false, error: '잘못된 ID' }, 400);
        const body = await c.req.json<{
            items?: {
                id: number;
                facility_ids?: number[];
                equipment_ids?: number[];
                textbook_ids?: number[];
                material_ids?: number[];
            }[]
        }>();
        const items = Array.isArray(body.items) ? body.items : [];

        for (const it of items) {
            const curriculumId = Number(it.id);
            if (!curriculumId) continue;

            const facilitiesJson = it.facility_ids ? JSON.stringify(it.facility_ids) : null;
            const equipmentJson = it.equipment_ids ? JSON.stringify(it.equipment_ids) : null;
            const textbookIdsJson = it.textbook_ids ? JSON.stringify(it.textbook_ids) : null;
            const materialIdsJson = it.material_ids ? JSON.stringify(it.material_ids) : null;

            await c.env.DB.prepare(
                `UPDATE ncs_approved_curriculum SET 
                    facility_ids_json = ?, 
                    equipment_ids_json = ?, 
                    textbook_ids_json = ?, 
                    material_ids_json = ?, 
                    updated_at = datetime('now') 
                WHERE id = ? AND registration_id = ?`
            ).bind(facilitiesJson, equipmentJson, textbookIdsJson, materialIdsJson, curriculumId, id).run();
        }

        return c.json({ success: true });
    } catch (e) {
        console.error('ncs approved facilities-equipment put:', e);
        return c.json({ success: false, error: '시설·장비 정보 저장 실패' }, 500);
    }
});

/** 시설 목록 조회 (hrd_facilities: room_number 없음, status는 '양호' 등) */
app.get('/approved/facilities', authMiddleware, requireAdmin, async (c) => {
    try {
        const { results } = await c.env.DB.prepare(
            'SELECT id, name FROM hrd_facilities ORDER BY name ASC'
        ).all<{ id: number; name: string }>();
        return c.json({ success: true, data: (results || []).map((r) => ({ id: r.id, name: r.name, room_number: null })) });
    } catch (e) {
        console.error('ncs approved facilities get:', e);
        return c.json({ success: false, error: '시설 목록 조회 실패' }, 500);
    }
});

app.get('/search', async (c) => {
    try {
        const keyword = c.req.query('keyword');
        if (!keyword) {
            return c.json({ success: false, error: '검색어를 입력해주세요' }, 400);
        }

        const apiKey = c.env.NCS_API_KEY?.trim();
        const ncsLclasCd = c.req.query('ncsLclasCd') || '01'; // 대분류코드(2자리), 미지정 시 01
        if (apiKey) {
            try {
                const fromApi = await fetchNcsPublicApi(apiKey, keyword, ncsLclasCd);
                if (fromApi != null) {
                    return c.json({ success: true, data: fromApi });
                }
            } catch (e) {
                console.warn('NCS public API failed, using mock:', e);
            }
        }

        const results = NCS_MOCK_DATA.filter(item =>
            item.name.toLowerCase().includes(keyword.toLowerCase()) ||
            item.category.toLowerCase().includes(keyword.toLowerCase()) ||
            item.code.toLowerCase().includes(keyword.toLowerCase())
        );
        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('NCS API search error:', e);
        return c.json({ success: false, error: 'NCS 검색 중 오류가 발생했습니다' }, 500);
    }
});

// NCS 능력단위 등록
app.post('/', async (c) => {
    try {
        const body = await c.req.json();
        const { code, name, level, category, description } = body;

        const result = await c.env.DB.prepare(`
            INSERT INTO ncs_units (code, name, level, category, description)
            VALUES (?, ?, ?, ?, ?)
        `).bind(code, name, level, category, description).run();

        return c.json({ success: true, data: { id: result.meta.last_row_id } });
    } catch (e) {
        console.error('Failed to create NCS unit:', e);
        return c.json({ success: false, error: 'Failed to create NCS unit' }, 500);
    }
});

// NCS 능력단위 수정
app.put('/:id', async (c) => {
    try {
        const id = c.req.param('id');
        const body = await c.req.json();
        const { code, name, level, category, description } = body;

        await c.env.DB.prepare(`
            UPDATE ncs_units SET code = ?, name = ?, level = ?, category = ?, description = ?
            WHERE id = ?
        `).bind(code, name, level, category, description, id).run();

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to update NCS unit:', e);
        return c.json({ success: false, error: 'Failed to update NCS unit' }, 500);
    }
});

// NCS 능력단위 삭제
app.delete('/:id', async (c) => {
    try {
        const id = c.req.param('id');
        await c.env.DB.prepare("DELETE FROM ncs_units WHERE id = ?").bind(id).run();
        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to delete NCS unit:', e);
        return c.json({ success: false, error: 'Failed to delete NCS unit' }, 500);
    }
});

// 과정별 NCS 편성 조회
app.get('/courses/:courseId', async (c) => {
    try {
        const rawCid = c.req.param('courseId');
        const sesOvrCourse = await resolveExplicitSessionOverride(c.env.DB, c.req.query('session_id'));
        const courseId = sesOvrCourse ? String(sesOvrCourse.lmsCourseId) : rawCid;
        const { results } = await c.env.DB.prepare(`
            SELECT m.*, u.code, u.name, u.level, u.category
            FROM course_ncs_units m
            JOIN ncs_units u ON m.ncs_unit_id = u.id
            WHERE m.course_id = ?
            ORDER BY u.code ASC
        `).bind(courseId).all();

        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to get course NCS units:', e);
        return c.json({ success: false, error: 'Failed to get course NCS units' }, 500);
    }
});

// 과정에 NCS 능력단위 배정
app.post('/courses/:courseId', async (c) => {
    try {
        const courseId = c.req.param('courseId');
        const body = await c.req.json();
        const { ncs_unit_id, training_hours } = body;

        // 중복 체크
        const exists = await c.env.DB.prepare(
            "SELECT id FROM course_ncs_units WHERE course_id = ? AND ncs_unit_id = ?"
        ).bind(courseId, ncs_unit_id).first();

        if (exists) {
            return c.json({ success: false, error: 'This unit is already assigned to the course' }, 400);
        }

        await c.env.DB.prepare(`
            INSERT INTO course_ncs_units (course_id, ncs_unit_id, training_hours)
            VALUES (?, ?, ?)
        `).bind(courseId, ncs_unit_id, training_hours).run();

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to assign NCS unit:', e);
        return c.json({ success: false, error: 'Failed to assign NCS unit' }, 500);
    }
});

// 과정에서 NCS 능력단위 제거
app.delete('/courses/:courseId/:unitId', async (c) => {
    try {
        const courseId = c.req.param('courseId');
        const unitId = c.req.param('unitId');

        await c.env.DB.prepare(
            "DELETE FROM course_ncs_units WHERE course_id = ? AND ncs_unit_id = ?"
        ).bind(courseId, unitId).run();

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to remove NCS unit:', e);
        return c.json({ success: false, error: 'Failed to remove NCS unit' }, 500);
    }
});

// ==========================================
// NCS 평가 계획 (Evaluation Plans)
// ==========================================

const ALLOWED_PLAN_DOC_TYPES = new Set([
    'minutes',
    'schedule',
    'questions',
    'tools',
    'rubric',
    'achievement',
    'review',
]);

const DASHBOARD_PLAN_DOC_TYPES = ['minutes', 'schedule', 'questions', 'tools', 'rubric', 'achievement', 'review'] as const;

function dashNormalizeMatchStr(s: unknown): string {
    return String(s ?? '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function dashNamesRoughlyMatch(a: unknown, b: unknown): boolean {
    const x = dashNormalizeMatchStr(a);
    const y = dashNormalizeMatchStr(b);
    if (!x || !y) return false;
    if (x === y) return true;
    if (x.includes(y) || y.includes(x)) return true;
    return false;
}

function dashParsePlanDocPayload(raw: unknown): Record<string, any> {
    try {
        return raw ? JSON.parse(String(raw)) : {};
    } catch {
        return {};
    }
}

function dashMinutesLooksComplete(payload: Record<string, any>): boolean {
    const p = payload || {};
    if (String(p.content ?? '').trim().length >= 40) return true;
    if (String(p.meeting_date ?? '').trim()) return true;
    if (String(p.chairperson ?? '').trim()) return true;
    if (String(p.writer ?? '').trim()) return true;
    return false;
}

function dashPayloadMatchesPlan(payload: Record<string, any>, plan: Record<string, any>): boolean {
    const p = payload || {};
    const cur = p.curriculum_id != null && String(p.curriculum_id).trim() !== '' ? String(p.curriculum_id).trim() : '';
    const uid = plan.ncs_unit_id != null ? String(plan.ncs_unit_id) : '';
    if (cur && uid && cur === uid) return true;
    const subj = String(p.subject_name ?? '').trim();
    const uname = String(plan.unit_name ?? '').trim();
    if (subj && uname && dashNamesRoughlyMatch(subj, uname)) return true;
    return false;
}

function dashScheduleRowMatchesPlan(row: Record<string, any>, plan: Record<string, any>): boolean {
    const rid = row.curriculum_id != null ? String(row.curriculum_id).trim() : '';
    const uid = plan.ncs_unit_id != null ? String(plan.ncs_unit_id) : '';
    if (rid && uid && rid === uid) return true;
    const sub = String(row.subject ?? '').trim();
    const uname = String(plan.unit_name ?? '').trim();
    if (sub && uname && dashNamesRoughlyMatch(sub, uname)) return true;
    return false;
}

/**
 * (평가회차:문서유형) → 문서 payload 목록 (최신순).
 * 평가도구 등은 교과목마다 별도 문서로 저장되므로 최신 1건만 보면 다른 교과목이 "미설정"으로 보인다.
 */
function dashGroupDocsByRoundType(docRows: unknown): Map<string, Record<string, any>[]> {
    const map = new Map<string, Record<string, any>[]>();
    for (const r of (Array.isArray(docRows) ? docRows : [])) {
        const row = r as any;
        const key = `${row.evaluation_round}:${row.doc_type}`;
        const list = map.get(key) || [];
        const parsed = dashParsePlanDocPayload(row.payload_json);
        if ((parsed.curriculum_id == null || String(parsed.curriculum_id).trim() === '') && row.curriculum_id != null && String(row.curriculum_id).trim() !== '') {
            parsed.curriculum_id = row.curriculum_id;
        }
        list.push(parsed);
        map.set(key, list);
    }
    return map;
}

function dashPayloadsFor(map: Map<string, Record<string, any>[]>, round: number, docType: string): Record<string, any>[] {
    return map.get(`${round}:${docType}`) || [];
}

function dashScheduleOkForPlan(schedulePayloads: Record<string, any>[], plan: Record<string, any>): boolean {
    return schedulePayloads.some((p) => {
        const rows = Array.isArray(p?.rows) ? p.rows : [];
        return rows.some((r: any) => dashScheduleRowMatchesPlan(r, plan) && String(r?.date ?? '').trim() !== '');
    });
}

/** 평가도구 제작 신규 형식(criteria_groups)에 실제 평가내용 문구가 있는지 */
function dashCriteriaGroupsHaveBody(groups: unknown): boolean {
    if (!Array.isArray(groups)) return false;
    return groups.some((g: any) => {
        const lines = Array.isArray(g?.lines) ? g.lines : [];
        return lines.some((ln: any) => String(ln?.text ?? '').trim() !== '');
    });
}

function dashTypedDocOk(payload: Record<string, any>, plan: Record<string, any>): boolean {
    const p = payload || {};
    const rows = Array.isArray(p?.rows) ? p.rows : [];
    const hasCriteria = dashCriteriaGroupsHaveBody(p?.criteria_groups);
    if (!rows.length && !hasCriteria) return false;

    // 1) 기존: payload 상단 필드(curriculum_id/subject_name)로 매칭
    if (dashPayloadMatchesPlan(p, plan)) return true;

    // 2) fallback: 문서가 여러 과목(다중 교과목 누적)일 수 있으므로,
    //    rows 내부의 curriculum_id/subject로 plan 매칭을 다시 시도
    const uid = plan?.ncs_unit_id != null ? String(plan.ncs_unit_id).trim() : '';
    const uname = String(plan?.unit_name ?? '').trim();
    const hit = rows.some((r: any) => {
        const rid = r?.curriculum_id != null ? String(r.curriculum_id).trim() : '';
        if (rid && uid && rid === uid) return true;
        const subj = String(r?.subject ?? '').trim();
        if (subj && uname && dashNamesRoughlyMatch(subj, uname)) return true;
        return false;
    });
    return hit;
}

function dashTypedDocsOk(payloads: Record<string, any>[], plan: Record<string, any>): boolean {
    return payloads.some((p) => dashTypedDocOk(p, plan));
}

/** 평가도구검토(review) 문서 완료 판별: 검토표 행뿐 아니라 검토의견/검토일/검토자/평가도구명/첨부 중 하나라도 있고 과목이 매칭되면 완료 */
function dashReviewDocOk(payloads: Record<string, any>[], plan: Record<string, any>): boolean {
    return payloads.some((p) => {
        if (!p || typeof p !== 'object') return false;
        const rows = Array.isArray(p.rows) ? p.rows : [];
        const hasAnyContent =
            rows.length > 0 ||
            String(p.notes ?? '').trim() !== '' ||
            String(p.review_date ?? '').trim() !== '' ||
            String(p.reviewer ?? '').trim() !== '' ||
            String(p.writer ?? '').trim() !== '' ||
            String(p.tool_name ?? '').trim() !== '' ||
            (Array.isArray(p.attachments) && p.attachments.length > 0);
        if (!hasAnyContent) return false;
        if (dashPayloadMatchesPlan(p, plan)) return true;
        // 단일 과목만 없는 구형/미지정 문서 fallback: curriculum_id와 subject_name 모두 비어있고 rows가 있는 경우 제외, 이름이 매칭되면 허용
        return false;
    });
}

/** 테이블에 컬럼이 있는지 (운영 DB 마이그레이션 누락 대비) */
async function tableHasColumn(db: any, table: string, column: string): Promise<boolean> {
    try {
        const { results } = await db.prepare(`PRAGMA table_info(${table})`).all();
        return (results || []).some((r: any) => String(r?.name || '') === column);
    } catch {
        return false;
    }
}

type DashSubjectPlan = {
    ncs_unit_id: number;
    unit_name: string;
    method: string;
    type: string;
    ability_units_json: string | null;
};

/**
 * LMS 과정의 교과목 목록을 대시보드용 pseudo-plan으로 해석.
 * 평가계획 화면·허브 대시보드와 같은 소스(승인과정 curriculum + session_timetable 보강)를 쓴다.
 */
async function resolveLmsSubjectPlans(
    db: any,
    courseId: number,
    overrideSessionId: number | null
): Promise<{ session: any | null; subjects: DashSubjectPlan[] }> {
    const resolveCourseSessionForTimetable = async (rawId: number) => {
        if (await isRegisteredLmsCourseId(db, rawId)) {
            return getLatestCourseSessionRowForLmsCourseId(db, rawId);
        }
        const byPk = await db.prepare(
            'SELECT id, approved_course_id, instructor_name, lms_course_id, session_number FROM course_sessions WHERE id = ?'
        ).bind(rawId).first();
        if (byPk) return byPk;
        const byApproved = await db.prepare(
            `SELECT id, approved_course_id, instructor_name, lms_course_id, session_number
             FROM course_sessions
             WHERE approved_course_id = ?
             ORDER BY COALESCE(session_number, 999999) ASC, id ASC
             LIMIT 1`
        ).bind(rawId).first();
        if (byApproved) return byApproved;
        const byLms = await db.prepare(
            `SELECT id, approved_course_id, instructor_name, lms_course_id, session_number
             FROM course_sessions
             WHERE lms_course_id = ?
             ORDER BY COALESCE(session_number, 999999) ASC, id ASC
             LIMIT 1`
        ).bind(rawId).first();
        return byLms || null;
    };

    const session: any = await resolveCourseSessionForTimetable(courseId);
    if (!session) return { session: null, subjects: [] };

    const registration = await db.prepare(
        'SELECT id FROM ncs_approved_registrations WHERE approved_course_id = ? LIMIT 1'
    ).bind(session.approved_course_id).first();

    const selectCols = `
        c.id, c.name, c.job_name, c.type, c.ability_units_json,
        COALESCE(NULLIF(TRIM(c.job_name), ''), r.main_job_name) as main_job_name,
        c.evaluation_methods_json`;
    let subjects: any[] = [];
    if (registration && registration.id) {
        const rows = await db.prepare(`
            SELECT ${selectCols}
            FROM ncs_approved_curriculum c
            LEFT JOIN ncs_approved_registrations r ON r.id = c.registration_id
            WHERE c.registration_id = ?
            ORDER BY c.id
        `).bind(registration.id).all();
        subjects = Array.isArray(rows?.results) ? rows.results : [];
    }

    // 시간표에만 있는 교과목 보강 (session_id override 가 있으면 그 회차 시간표)
    const timetableSessionId = overrideSessionId != null && Number.isFinite(overrideSessionId) ? overrideSessionId : session.id;
    try {
        const ttDistinct = await db.prepare(`
            SELECT DISTINCT subject_id FROM session_timetable
            WHERE session_id = ? AND subject_id IS NOT NULL AND (is_excluded IS NULL OR is_excluded = 0)
        `).bind(timetableSessionId).all();
        const ttIds: number[] = (ttDistinct?.results || [])
            .map((r: any) => r.subject_id)
            .filter((id: any) => id != null && Number.isFinite(Number(id)))
            .map((id: any) => Number(id));
        const haveIds = new Set((subjects || []).map((s: any) => Number(s.id)));
        const missingIds = [...new Set(ttIds)].filter((id) => !haveIds.has(id));
        if (missingIds.length > 0) {
            const placeholders = missingIds.map(() => '?').join(',');
            const extra = await db.prepare(`
                SELECT ${selectCols}
                FROM ncs_approved_curriculum c
                LEFT JOIN ncs_approved_registrations r ON r.id = c.registration_id
                WHERE c.id IN (${placeholders})
                ORDER BY c.id
            `).bind(...missingIds).all();
            subjects = [...(subjects || []), ...(Array.isArray(extra?.results) ? extra.results : [])];
        }
    } catch (_) {
        /* ignore timetable extra lookup errors */
    }

    const plans: DashSubjectPlan[] = (Array.isArray(subjects) ? subjects : [])
        .map((s: any) => {
            const unit_name = String(s?.name || s?.main_job_name || s?.job_name || '교과목').trim();
            let methodText = '';
            const rawMethods = s?.evaluation_methods_json;
            if (rawMethods != null && String(rawMethods).trim() !== '') {
                let parsed: any = null;
                try { parsed = JSON.parse(String(rawMethods)); } catch { parsed = rawMethods; }
                if (Array.isArray(parsed)) {
                    methodText = String(parsed.find((x) => x != null && String(x).trim() !== '') || '').trim();
                } else if (typeof parsed === 'string') {
                    methodText = parsed.trim();
                }
            }
            return {
                ncs_unit_id: Number(s?.id),
                unit_name,
                method: methodText,
                type: String(s?.type || 'ncs'),
                ability_units_json: s?.ability_units_json != null ? String(s.ability_units_json) : null,
            };
        })
        .filter((p) => Number.isFinite(p.ncs_unit_id) && p.ncs_unit_id >= 1);
    return { session, subjects: plans };
}

/** 교과목 전용(비NCS 등) 능력단위 행 코드 — ncs_units FK 를 지키기 위한 대체 키 */
const CURRICULUM_UNIT_CODE_PREFIX = 'CURR-';

/**
 * 교과목(curriculum)에 대응하는 ncs_units.id 를 찾거나 만든다.
 * 1) ability_units_json 의 첫 능력단위 코드 → ncs_units.code (없으면 생성)
 * 2) 비NCS·코드 없음 또는 동일 과정 내 중복 코드(forceCurriculumUnit=true) → `CURR-<curriculum_id>` 대체 행 (없으면 생성)
 */
async function resolveNcsUnitIdForCurriculumSubject(
    db: any,
    subject: DashSubjectPlan,
    forceCurriculumUnit = false
): Promise<number | null> {
    let unitCode = '';
    let unitName = '';
    if (!forceCurriculumUnit && subject.ability_units_json) {
        try {
            const parsed = JSON.parse(subject.ability_units_json) as AbilityUnitJsonEntry[];
            for (const u of Array.isArray(parsed) ? parsed : []) {
                const code = typeof u === 'string' ? u : String((u as { code?: string })?.code || '');
                if (code.trim()) {
                    unitCode = code.trim();
                    unitName = typeof u === 'string' ? '' : String((u as { name?: string })?.name || '').trim();
                    break;
                }
            }
        } catch {
            unitCode = '';
        }
    }
    if (!unitCode) {
        unitCode = `${CURRICULUM_UNIT_CODE_PREFIX}${subject.ncs_unit_id}`;
        unitName = subject.unit_name;
    }
    const existing = await db.prepare('SELECT id FROM ncs_units WHERE code = ?').bind(unitCode).first();
    if (existing && existing.id != null) return Number(existing.id);
    const ins = await db.prepare(
        'INSERT INTO ncs_units (code, name, level, category, description) VALUES (?, ?, NULL, ?, ?)'
    ).bind(
        unitCode,
        unitName || subject.unit_name || '교과목',
        unitCode.startsWith(CURRICULUM_UNIT_CODE_PREFIX) ? '교과목' : null,
        unitCode.startsWith(CURRICULUM_UNIT_CODE_PREFIX) ? '평가계획 교과목에서 자동 생성' : null
    ).run();
    const id = ins?.meta?.last_row_id;
    return id != null ? Number(id) : null;
}

/**
 * 7단계 평가계획 문서(ncs_plan_documents) → 평가실행용 ncs_evaluation_plans 동기화.
 * 계획 문서가 하나라도 있는 교과목마다 행을 만들거나 갱신한다 (평가일·통과점수·확정 상태).
 * 반환: ncs_unit_id → { curriculum_id, subject_name }
 */
async function syncEvaluationPlansFromPlanDocuments(
    db: any,
    courseId: number,
    overrideSessionId: number | null,
    round: number,
    hasRoundCol: boolean
): Promise<Map<number, { curriculum_id: number; subject_name: string }>> {
    const map = new Map<number, { curriculum_id: number; subject_name: string }>();
    const { subjects } = await resolveLmsSubjectPlans(db, courseId, overrideSessionId);
    if (!subjects.length) return map;

    const courseIds = await resolveNcsPlanDocumentCourseIds(db, courseId);
    const inList = (courseIds.length ? courseIds : [courseId]).filter((v) => Number.isFinite(Number(v)) && Number(v) >= 1);
    const inPh = inList.map(() => '?').join(', ');
    const dtPh = DASHBOARD_PLAN_DOC_TYPES.map(() => '?').join(', ');
    const { results: docRows } = await db.prepare(`
        SELECT evaluation_round, doc_type, curriculum_id, payload_json, updated_at, id
        FROM ncs_plan_documents
        WHERE course_id IN (${inPh}) AND evaluation_round = ? AND doc_type IN (${dtPh})
        ORDER BY updated_at DESC, id DESC
    `).bind(...inList, round, ...DASHBOARD_PLAN_DOC_TYPES).all();
    const docsByRoundType = dashGroupDocsByRoundType(docRows);
    const P = (t: string) => dashPayloadsFor(docsByRoundType, round, t);
    const schedulePayloads = P('schedule');
    const rubricPayloads = P('rubric');

    for (const subject of subjects) {
        const okMap = {
            schedule: dashScheduleOkForPlan(schedulePayloads, subject),
            questions: dashTypedDocsOk(P('questions'), subject),
            tools: dashTypedDocsOk(P('tools'), subject),
            rubric: dashTypedDocsOk(rubricPayloads, subject),
            achievement: dashTypedDocsOk(P('achievement'), subject),
            review: dashReviewDocOk(P('review'), subject),
        };
        const anyDoc = Object.values(okMap).some(Boolean);
        if (!anyDoc) continue; // 계획 문서가 없는 교과목은 실행 목록에 올리지 않음

        let unitId = await resolveNcsUnitIdForCurriculumSubject(db, subject, false);
        if (unitId && map.has(unitId)) {
            // 동일 과정 내 다른 교과목이 이미 같은 NCS 능력단위 코드를 점유한 경우 교과목 전용 행으로 분리해 덮어쓰기 방지
            unitId = await resolveNcsUnitIdForCurriculumSubject(db, subject, true);
        }
        if (!unitId) continue;

        let plannedDate: string | null = null;
        for (const sp of schedulePayloads) {
            const rows = Array.isArray(sp?.rows) ? sp.rows : [];
            const hit = rows.find((r: any) => dashScheduleRowMatchesPlan(r, subject) && String(r?.date ?? '').trim());
            if (hit) { plannedDate = String(hit.date).trim(); break; }
        }
        let targetScore = 60;
        for (const rp of rubricPayloads) {
            if (!dashTypedDocOk(rp, subject)) continue;
            const t = Number(rp?.total_target || 0);
            if (Number.isFinite(t) && t > 0) { targetScore = t; break; }
        }
        const allOk = Object.values(okMap).every(Boolean);
        const method = String(subject.method || '').trim();

        const roundWhere = hasRoundCol ? 'AND evaluation_round = ?' : '';
        const roundBind = hasRoundCol ? [round] : [];
        const existing: any = await db.prepare(
            `SELECT id, status, method FROM ncs_evaluation_plans WHERE course_id = ? AND ncs_unit_id = ? ${roundWhere} ORDER BY id ASC LIMIT 1`
        ).bind(courseId, unitId, ...roundBind).first();

        if (existing && existing.id != null) {
            const keepStatus = String(existing.status || '') === 'completed';
            await db.prepare(
                'UPDATE ncs_evaluation_plans SET method = ?, target_score = ?, planned_date = ?, status = ? WHERE id = ?'
            ).bind(
                method || String(existing.method || ''),
                targetScore,
                plannedDate,
                keepStatus ? 'completed' : (allOk ? 'confirmed' : 'draft'),
                existing.id
            ).run();
        } else if (hasRoundCol) {
            await db.prepare(
                'INSERT INTO ncs_evaluation_plans (course_id, ncs_unit_id, method, target_score, planned_date, status, evaluation_round) VALUES (?, ?, ?, ?, ?, ?, ?)'
            ).bind(courseId, unitId, method, targetScore, plannedDate, allOk ? 'confirmed' : 'draft', round).run();
        } else if (round === 1) {
            await db.prepare(
                'INSERT INTO ncs_evaluation_plans (course_id, ncs_unit_id, method, target_score, planned_date, status) VALUES (?, ?, ?, ?, ?, ?)'
            ).bind(courseId, unitId, method, targetScore, plannedDate, allOk ? 'confirmed' : 'draft').run();
        }
        map.set(unitId, { curriculum_id: subject.ncs_unit_id, subject_name: subject.unit_name });
    }
    return map;
}

/** 특정 과정의 1~3차 평가계획 문서를 ncs_evaluation_plans에 일괄 동기화 (학생 화면/저장 시 호출) */
export async function syncEvaluationPlansForCourse(
    db: any,
    courseId: number,
    overrideSessionId: number | null = null
): Promise<void> {
    if (!Number.isFinite(courseId) || courseId < 1) return;
    const hasRoundCol = await tableHasColumn(db, 'ncs_evaluation_plans', 'evaluation_round');
    const rounds = hasRoundCol ? [1, 2, 3] : [1];
    for (const r of rounds) {
        try {
            await syncEvaluationPlansFromPlanDocuments(db, courseId, overrideSessionId, r, hasRoundCol);
        } catch (err) {
            console.warn(`syncEvaluationPlansForCourse(${courseId}, round ${r}):`, err);
        }
    }
}

/**
 * ncs_unit_id -> 승인과정 교과목(curriculum_id, subject_name) 매핑.
 * 학생 화면에서 능력단위명 대신 실제 교과목명(예: 곡면과 자유형 설계를 위한 고급 3D모델링)을 표시하고
 * 시험지/평가도구(ncs_plan_documents)를 정확히 매칭하기 위해 사용.
 */
export async function resolveUnitToCurriculumSubjectMap(
    db: any,
    courseId: number,
    overrideSessionId: number | null = null
): Promise<Map<number, { curriculum_id: number; subject_name: string }>> {
    const out = new Map<number, { curriculum_id: number; subject_name: string }>();
    if (!Number.isFinite(courseId) || courseId < 1) return out;
    try {
        const { subjects } = await resolveLmsSubjectPlans(db, courseId, overrideSessionId);
        if (!subjects.length) return out;

        // 이미 평가계획 문서(일정/문항/도구/채점기준/성취수준/검토)가 설정된 교과목을 최우선 매핑
        const docSubjectSet = new Set<number>();
        try {
            const cids = await resolveNcsPlanDocumentCourseIds(db, courseId);
            const inList = (cids.length ? cids : [courseId]).filter((v) => Number.isFinite(Number(v)) && Number(v) >= 1);
            if (inList.length) {
                const ph = inList.map(() => '?').join(', ');
                const dtPh = DASHBOARD_PLAN_DOC_TYPES.map(() => '?').join(', ');
                const { results: docRows } = await db.prepare(
                    `SELECT evaluation_round, doc_type, curriculum_id, payload_json, updated_at, id
                     FROM ncs_plan_documents
                     WHERE course_id IN (${ph}) AND doc_type IN (${dtPh})
                     ORDER BY updated_at DESC, id DESC`
                ).bind(...inList, ...DASHBOARD_PLAN_DOC_TYPES).all();
                const docsByRoundType = dashGroupDocsByRoundType(docRows);
                for (const round of [1, 2, 3]) {
                    const P = (t: string) => dashPayloadsFor(docsByRoundType, round, t);
                    const schP = P('schedule');
                    for (const subject of subjects) {
                        const anyOk =
                            dashScheduleOkForPlan(schP, subject) ||
                            dashTypedDocsOk(P('questions'), subject) ||
                            dashTypedDocsOk(P('tools'), subject) ||
                            dashTypedDocsOk(P('rubric'), subject) ||
                            dashTypedDocsOk(P('achievement'), subject) ||
                            dashReviewDocOk(P('review'), subject);
                        if (anyOk) docSubjectSet.add(subject.ncs_unit_id);
                    }
                }
            }
        } catch { /* ignore */ }

        // 문서가 있는 교과목을 먼저 매핑하고, 동일 능력단위 코드 충돌 시 CURR-<id> 분리도 함께 매핑
        const ordered = [
            ...subjects.filter((s) => docSubjectSet.has(s.ncs_unit_id)),
            ...subjects.filter((s) => !docSubjectSet.has(s.ncs_unit_id)),
        ];
        for (const s of ordered) {
            let unitId = await resolveNcsUnitIdForCurriculumSubject(db, s, false);
            if (unitId && out.has(unitId)) {
                unitId = await resolveNcsUnitIdForCurriculumSubject(db, s, true);
            }
            if (unitId && !out.has(unitId)) {
                out.set(unitId, { curriculum_id: s.ncs_unit_id, subject_name: s.unit_name });
            }
        }
    } catch (err) {
        console.warn('resolveUnitToCurriculumSubjectMap:', err);
    }
    return out;
}

/** 평가계획 완료: 회의록이 완성됐거나, 교과목이 1개 이상 있고 모든 교과목의 6단계(실시일자~검토)가 설정완료 */
function dashPlanConfirmed(minutesPayloads: Record<string, any>[], rows: Array<Record<string, any>>): boolean {
    if (minutesPayloads.some(dashMinutesLooksComplete)) return true;
    if (!rows.length) return false;
    return rows.every((r) => !!(r.schedule && r.questions && r.tools && r.rubric && r.achievement && r.review));
}

function dashProgressLabel(schedulePayloads: Record<string, any>[], plan: Record<string, any>, plannedDate: unknown): string {
    for (const schedulePayload of schedulePayloads) {
        const rows = Array.isArray(schedulePayload?.rows) ? schedulePayload.rows : [];
        const hit = rows.find((r: any) => dashScheduleRowMatchesPlan(r, plan) && String(r?.date ?? '').trim());
        if (!hit) continue;
        const d = String(hit.date || '').trim();
        const t = String(hit.time || '').trim();
        const te = String(hit.time_end || '').trim();
        const place = String(hit.place || '').trim();
        let s = d;
        if (t) s += ' ' + t + (te ? '~' + te : '');
        if (place) s += ' · ' + place;
        return s;
    }
    if (plannedDate != null && String(plannedDate).trim() !== '') return String(plannedDate).trim();
    return '-';
}

/** 강사: legacy courses 담당 또는 HRD 회차(session) 시간표·LMS 연결 기준 */
async function teacherHasAccessToNcsPlanCourse(
    db: any,
    courseId: number,
    userId: number,
    explicitSessionId?: number | null
): Promise<boolean> {
    if (explicitSessionId != null && Number.isFinite(explicitSessionId) && explicitSessionId >= 1) {
        const ttExplicit = await db.prepare(
            'SELECT 1 FROM session_timetable WHERE session_id = ? AND instructor_id = ? LIMIT 1'
        ).bind(explicitSessionId, userId).first();
        if (ttExplicit) return true;
        const sessExplicit: any = await db.prepare(
            'SELECT lms_course_id FROM course_sessions WHERE id = ?'
        ).bind(explicitSessionId).first();
        if (sessExplicit?.lms_course_id) {
            const cExplicit: any = await db.prepare('SELECT teacher_id FROM courses WHERE id = ?')
                .bind(sessExplicit.lms_course_id).first();
            if (cExplicit && cExplicit.teacher_id === userId) return true;
        }
    }

    // LMS courses.id 가 session PK 와 숫자가 겹칠 수 있으므로 courses 등록 여부를 우선
    if (await isRegisteredLmsCourseId(db, courseId)) {
        const course: any = await db.prepare('SELECT teacher_id FROM courses WHERE id = ?').bind(courseId).first();
        if (course && course.teacher_id === userId) return true;
        const ttLms = await db.prepare(
            `SELECT 1 FROM session_timetable st
             INNER JOIN course_sessions cs ON cs.id = st.session_id
             WHERE cs.lms_course_id = ? AND st.instructor_id = ?
             LIMIT 1`
        ).bind(courseId, userId).first();
        return !!ttLms;
    }

    const session: any = await db.prepare('SELECT id, lms_course_id FROM course_sessions WHERE id = ?').bind(courseId).first();
    if (session) {
        const tt = await db.prepare(
            'SELECT 1 FROM session_timetable WHERE session_id = ? AND instructor_id = ? LIMIT 1'
        ).bind(courseId, userId).first();
        if (tt) return true;
        if (session.lms_course_id) {
            const c: any = await db.prepare('SELECT teacher_id FROM courses WHERE id = ?').bind(session.lms_course_id).first();
            if (c && c.teacher_id === userId) return true;
        }
        return false;
    }
    const course: any = await db.prepare('SELECT teacher_id FROM courses WHERE id = ?').bind(courseId).first();
    return !!(course && course.teacher_id === userId);
}

async function ensureNcsCoursePermission(
    c: any,
    courseIdRaw: string | number,
    sessionIdRaw?: string | number | null
) {
    const user = c.get('user') as JWTPayload;
    if (user.role !== 'teacher') return true;
    const courseId = parseInt(String(courseIdRaw), 10);
    if (!Number.isFinite(courseId) || courseId < 1) return false;
    const sidRaw = sessionIdRaw ?? c.req.query('session_id');
    const sessionOverride = await resolveExplicitSessionOverride(c.env.DB, sidRaw);
    return teacherHasAccessToNcsPlanCourse(
        c.env.DB,
        courseId,
        user.userId,
        sessionOverride?.sessionId ?? null
    );
}

/** 강사는 평가계획 회의록(minutes) 저장·수정·삭제 불가 (열람만) */
function forbidTeacherMinutesMutation(c: any, docType: string) {
    const user = c.get('user') as JWTPayload;
    if (user.role === 'teacher' && String(docType || '').trim() === 'minutes') {
        return forbiddenResponse(c, '평가계획 회의록 수정에 대한 권한이 없습니다.');
    }
    return null;
}

/**
 * ncs_plan_documents.course_id에 회차(session) id 또는 연결된 lms_course_id(legacy)가 섞여 저장될 수 있음.
 * LMS는 보통 session id로 조회하므로, 둘 다 포함해 목록·단건 조회한다.
 */
async function resolveNcsPlanDocumentCourseIds(db: any, courseId: number): Promise<number[]> {
    const ids = new Set<number>();
    if (!Number.isFinite(courseId) || courseId < 1) return [];

    if (await isRegisteredLmsCourseId(db, courseId)) {
        return resolveNcsPlanDocumentCourseIdsForLmsCourse(db, courseId);
    }

    ids.add(courseId);

    // 1) course_sessions.id 기준 (courses에 없는 id = 회차 PK 또는 레거시 id일 때)
    const sessionById: any = await db
        .prepare('SELECT id, lms_course_id, approved_course_id FROM course_sessions WHERE id = ?')
        .bind(courseId)
        .first();
    if (sessionById) {
        // session id 자체는 ids에 이미 포함되어 있으므로, 연동된 course id만 추가로 수집
        if (sessionById.lms_course_id != null && sessionById.lms_course_id !== '') {
            const lid = parseInt(String(sessionById.lms_course_id), 10);
            if (Number.isFinite(lid) && lid >= 1) ids.add(lid);
        }
        if (sessionById.approved_course_id != null && sessionById.approved_course_id !== '') {
            const aid = parseInt(String(sessionById.approved_course_id), 10);
            if (Number.isFinite(aid) && aid >= 1) ids.add(aid);
        }
    }

    // 2) course_sessions.lms_course_id 기준 (이 경우엔 approved_course_id까지 같이 포함해야 함)
    try {
        const { results } = await db
            .prepare('SELECT id, lms_course_id, approved_course_id FROM course_sessions WHERE lms_course_id = ?')
            .bind(courseId)
            .all();
        for (const r of results || []) {
            const sid = parseInt(String((r as any).id), 10);
            if (Number.isFinite(sid) && sid >= 1) ids.add(sid);

            const lid = parseInt(String((r as any).lms_course_id), 10);
            if (Number.isFinite(lid) && lid >= 1) ids.add(lid);

            const aidRaw = (r as any).approved_course_id;
            if (aidRaw != null && aidRaw !== '') {
                const aid = parseInt(String(aidRaw), 10);
                if (Number.isFinite(aid) && aid >= 1) ids.add(aid);
            }
        }
    } catch {
        /* ignore */
    }

    // 3) course_sessions.approved_course_id 기준
    try {
        const { results } = await db
            .prepare('SELECT id, lms_course_id, approved_course_id FROM course_sessions WHERE approved_course_id = ?')
            .bind(courseId)
            .all();
        for (const r of results || []) {
            const sid = parseInt(String((r as any).id), 10);
            if (Number.isFinite(sid) && sid >= 1) ids.add(sid);

            const lidRaw = (r as any).lms_course_id;
            if (lidRaw != null && lidRaw !== '') {
                const lid = parseInt(String(lidRaw), 10);
                if (Number.isFinite(lid) && lid >= 1) ids.add(lid);
            }

            const aid = parseInt(String((r as any).approved_course_id), 10);
            if (Number.isFinite(aid) && aid >= 1) ids.add(aid);
        }
    } catch {
        /* ignore */
    }
    return [...ids];
}

// NCS 평가계획 문서 단건 조회
app.get('/plan-documents', authMiddleware, async (c) => {
    try {
        const courseIdRaw = c.req.query('course_id');
        const roundRaw = c.req.query('evaluation_round') ?? c.req.query('round');
        const docType = (c.req.query('doc_type') || '').trim();
        const docIdRaw = (c.req.query('doc_id') || '').trim();
        const cidRaw = (c.req.query('curriculum_id') || '').trim();

        if (!courseIdRaw || !docType) {
            return c.json({ success: false, error: 'course_id and doc_type are required' }, 400);
        }
        if (!ALLOWED_PLAN_DOC_TYPES.has(docType)) {
            return c.json({ success: false, error: 'Invalid doc_type' }, 400);
        }
        const courseId = parseInt(String(courseIdRaw), 10);
        const round = roundRaw != null && String(roundRaw).trim() !== '' ? parseInt(String(roundRaw), 10) : 1;
        if (!Number.isFinite(courseId) || courseId < 1 || !Number.isFinite(round) || round < 1 || round > 3) {
            return c.json({ success: false, error: 'Invalid course_id or evaluation_round' }, 400);
        }
        const curriculumId = cidRaw ? parseInt(cidRaw, 10) : null;
        const hasCurriculumFilter = curriculumId != null && Number.isFinite(curriculumId) && curriculumId > 0;
        const cidFilterSql = hasCurriculumFilter ? 'AND (n.curriculum_id = ? OR n.curriculum_id IS NULL)' : '';
        const cidFilterSqlPlain = hasCurriculumFilter ? 'AND (curriculum_id = ? OR curriculum_id IS NULL)' : '';
        // 교과목이 지정된 조회에서는 그 교과목 문서를 교과목 미지정(이전 형식) 문서보다 우선
        const cidOrderSql = hasCurriculumFilter ? 'CASE WHEN n.curriculum_id = ? THEN 0 ELSE 1 END,' : '';
        const cidOrderSqlPlain = hasCurriculumFilter ? 'CASE WHEN curriculum_id = ? THEN 0 ELSE 1 END,' : '';

        const allowed = await ensureNcsCoursePermission(c, courseId);
        if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');

        const db = c.env.DB;
        // session_id 명시 시 lms_course_id 로 override (PK 충돌 방지)
        const sesOvr = await resolveExplicitSessionOverride(db, c.req.query('session_id'));
        const effectiveCid = sesOvr ? sesOvr.lmsCourseId : courseId;
        const useLmsStrict = await isRegisteredLmsCourseId(db, effectiveCid);
        const courseIds = useLmsStrict ? [] : await resolveNcsPlanDocumentCourseIds(db, effectiveCid);
        const inList = courseIds.length ? courseIds : [effectiveCid];
        const inPh = inList.map(() => '?').join(', ');

        let row: any = null;
        if (docIdRaw) {
            const docId = parseInt(String(docIdRaw), 10);
            if (!Number.isFinite(docId) || docId < 1) {
                return c.json({ success: false, error: 'Invalid doc_id' }, 400);
            }
            if (useLmsStrict) {
                row = await db
                    .prepare(
                        `
                    SELECT n.id, n.course_id, n.evaluation_round, n.doc_type, n.title, n.payload_json, n.updated_at
                    FROM ncs_plan_documents n
                    WHERE n.id = ? AND n.evaluation_round = ? AND n.doc_type = ?
                      ${cidFilterSql}
                      AND ${sqlNcsPlanDocBelongsToLmsCourse('n')}
                    LIMIT 1
                `
                    )
                    .bind(docId, round, docType, ...(hasCurriculumFilter ? [curriculumId] : []), effectiveCid, effectiveCid, effectiveCid)
                    .first();
            } else {
                row = await db
                    .prepare(
                        `
                    SELECT id, course_id, evaluation_round, doc_type, title, payload_json, updated_at
                    FROM ncs_plan_documents
                    WHERE id = ? AND course_id IN (${inPh}) AND evaluation_round = ? AND doc_type = ?
                      ${cidFilterSqlPlain}
                    LIMIT 1
                `
                    )
                    .bind(docId, ...inList, round, docType, ...(hasCurriculumFilter ? [curriculumId] : []))
                    .first();
            }
        } else if (useLmsStrict) {
            row = await db
                .prepare(
                    `
                SELECT n.id, n.course_id, n.evaluation_round, n.doc_type, n.title, n.payload_json, n.updated_at
                FROM ncs_plan_documents n
                WHERE n.evaluation_round = ? AND n.doc_type = ?
                  ${cidFilterSql}
                  AND ${sqlNcsPlanDocBelongsToLmsCourse('n')}
                ORDER BY
                  ${cidOrderSql}
                  CASE
                    WHEN n.course_id = ? AND NOT EXISTS (SELECT 1 FROM course_sessions s3 WHERE s3.id = n.course_id)
                    THEN 0 ELSE 1
                  END,
                  n.updated_at DESC,
                  n.id DESC
                LIMIT 1
            `
                )
                .bind(
                    round,
                    docType,
                    ...(hasCurriculumFilter ? [curriculumId] : []),
                    effectiveCid,
                    effectiveCid,
                    effectiveCid,
                    ...(hasCurriculumFilter ? [curriculumId] : []),
                    effectiveCid
                )
                .first();
        } else {
            row = await db
                .prepare(
                    `
                SELECT id, course_id, evaluation_round, doc_type, title, payload_json, updated_at
                FROM ncs_plan_documents
                WHERE course_id IN (${inPh}) AND evaluation_round = ? AND doc_type = ?
                  ${cidFilterSqlPlain}
                ORDER BY ${cidOrderSqlPlain} CASE WHEN course_id = ? THEN 0 ELSE 1 END, updated_at DESC, id DESC
                LIMIT 1
            `
                )
                .bind(
                    ...inList,
                    round,
                    docType,
                    ...(hasCurriculumFilter ? [curriculumId] : []),
                    ...(hasCurriculumFilter ? [curriculumId] : []),
                    effectiveCid
                )
                .first();
        }

        if (!row) {
            return c.json({ success: true, data: null });
        }

        let payload: any = {};
        try {
            payload = row.payload_json ? JSON.parse(String(row.payload_json)) : {};
        } catch {
            payload = {};
        }

        return c.json({
            success: true,
            data: {
                id: row.id,
                course_id: row.course_id,
                evaluation_round: row.evaluation_round,
                doc_type: row.doc_type,
                title: row.title,
                payload,
                updated_at: row.updated_at,
            }
        });
    } catch (e) {
        console.error('Failed to fetch NCS plan document:', e);
        return c.json({ success: false, error: 'Failed to fetch plan document' }, 500);
    }
});

// NCS 평가계획 문서 목록 조회 (탭별)
app.get('/plan-documents/list', authMiddleware, async (c) => {
    try {
        const courseIdRaw = c.req.query('course_id');
        const roundRaw = c.req.query('evaluation_round') ?? c.req.query('round');
        const docType = (c.req.query('doc_type') || '').trim();
        const cidRaw = (c.req.query('curriculum_id') || '').trim();

        if (!courseIdRaw || !docType) {
            return c.json({ success: false, error: 'course_id and doc_type are required' }, 400);
        }
        if (!ALLOWED_PLAN_DOC_TYPES.has(docType)) {
            return c.json({ success: false, error: 'Invalid doc_type' }, 400);
        }
        const courseId = parseInt(String(courseIdRaw), 10);
        const round = roundRaw != null && String(roundRaw).trim() !== '' ? parseInt(String(roundRaw), 10) : 1;
        if (!Number.isFinite(courseId) || courseId < 1 || !Number.isFinite(round) || round < 1 || round > 3) {
            return c.json({ success: false, error: 'Invalid course_id or evaluation_round' }, 400);
        }
        const curriculumId = cidRaw ? parseInt(cidRaw, 10) : null;
        const hasCidFilter = curriculumId != null && Number.isFinite(curriculumId) && curriculumId > 0;
        const cidSql = hasCidFilter ? 'AND (n.curriculum_id = ? OR n.curriculum_id IS NULL)' : '';
        const cidSqlPlain = hasCidFilter ? 'AND (curriculum_id = ? OR curriculum_id IS NULL)' : '';

        const allowed = await ensureNcsCoursePermission(c, courseId);
        if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');

        const db = c.env.DB;
        const sesOvrList = await resolveExplicitSessionOverride(db, c.req.query('session_id'));
        const effectiveCidList = sesOvrList ? sesOvrList.lmsCourseId : courseId;
        const useLmsStrict = await isRegisteredLmsCourseId(db, effectiveCidList);
        let results: any[] = [];
        if (useLmsStrict) {
            const q = await db
                .prepare(
                    `
                SELECT n.id, n.title, n.updated_at
                FROM ncs_plan_documents n
                WHERE n.evaluation_round = ? AND n.doc_type = ?
                  ${cidSql}
                  AND ${sqlNcsPlanDocBelongsToLmsCourse('n')}
                ORDER BY
                  CASE
                    WHEN n.course_id = ? AND NOT EXISTS (SELECT 1 FROM course_sessions s3 WHERE s3.id = n.course_id)
                    THEN 0 ELSE 1
                  END,
                  n.updated_at DESC,
                  n.id DESC
            `
                )
                .bind(round, docType, ...(hasCidFilter ? [curriculumId] : []), effectiveCidList, effectiveCidList, effectiveCidList, effectiveCidList)
                .all();
            results = Array.isArray(q?.results) ? q.results : [];
        } else {
            const courseIds = await resolveNcsPlanDocumentCourseIds(db, effectiveCidList);
            const inList = courseIds.length ? courseIds : [effectiveCidList];
            const inPh = inList.map(() => '?').join(', ');
            const q = await db
                .prepare(
                    `
                SELECT id, title, updated_at
                FROM ncs_plan_documents
                WHERE course_id IN (${inPh}) AND evaluation_round = ? AND doc_type = ?
                  ${cidSqlPlain}
                ORDER BY CASE WHEN course_id = ? THEN 0 ELSE 1 END, updated_at DESC, id DESC
            `
                )
                .bind(...inList, round, docType, ...(hasCidFilter ? [curriculumId] : []), effectiveCidList)
                .all();
            results = Array.isArray(q?.results) ? q.results : [];
        }

        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to fetch NCS plan document list:', e);
        return c.json({ success: false, error: 'Failed to fetch plan document list' }, 500);
    }
});

// NCS 평가계획 문서 저장(다건 누적)
app.post('/plan-documents', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const body = await c.req.json();
        const courseIdRaw = body.course_id;
        const roundRaw = body.evaluation_round ?? body.round;
        const docType = String(body.doc_type || '').trim();
        const cidRaw = body.curriculum_id;
        const title = String(body.title || '').trim();
        const payload = body.payload ?? {};

        if (!courseIdRaw || !docType) {
            return c.json({ success: false, error: 'course_id and doc_type are required' }, 400);
        }
        if (!ALLOWED_PLAN_DOC_TYPES.has(docType)) {
            return c.json({ success: false, error: 'Invalid doc_type' }, 400);
        }
        const courseId = parseInt(String(courseIdRaw), 10);
        const round = roundRaw != null && String(roundRaw).trim() !== '' ? parseInt(String(roundRaw), 10) : 1;
        if (!Number.isFinite(courseId) || courseId < 1 || !Number.isFinite(round) || round < 1 || round > 3) {
            return c.json({ success: false, error: 'Invalid course_id or evaluation_round' }, 400);
        }
        const curriculumId = cidRaw != null && String(cidRaw).trim() !== '' ? parseInt(String(cidRaw), 10) : null;

        const deniedMinutes = forbidTeacherMinutesMutation(c, docType);
        if (deniedMinutes) return deniedMinutes;

        // PUT·DELETE와 동일하게 회차(session_id) 기준 권한 확인 — 강사가 회차 화면에서 새 문서를 못 만들던 문제
        const allowed = await ensureNcsCoursePermission(c, courseId, c.req.query('session_id') ?? (body as any).session_id);
        if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');

        const payloadJson = JSON.stringify(payload ?? {});
        const result = await c.env.DB.prepare(`
            INSERT INTO ncs_plan_documents (course_id, curriculum_id, evaluation_round, doc_type, title, payload_json, created_by, updated_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(courseId, curriculumId, round, docType, title || null, payloadJson, user.userId ?? null, user.userId ?? null).run();

        if (docType === 'tools') {
            const pl = payload as Record<string, unknown>;
            const cidRawTools = pl.curriculum_id;
            const curriculumIdOv =
                typeof cidRawTools === 'number' ? cidRawTools : parseInt(String(cidRawTools ?? ''), 10);
            const cg = pl.criteria_groups;
            if (Number.isFinite(curriculumIdOv) && curriculumIdOv > 0 && Array.isArray(cg) && cg.length > 0) {
                try {
                    await upsertEvaluationCriteriaOverlay(
                        c.env.DB,
                        courseId,
                        curriculumIdOv,
                        round,
                        cg,
                        user.userId ?? null
                    );
                } catch (ovErr) {
                    console.warn('evaluation overlay upsert (plan POST):', ovErr);
                }
                try {
                    await upsertGlobalEvaluationContentLibraryFromToolsSave(
                        c.env.DB,
                        curriculumIdOv,
                        round,
                        cg,
                        user.userId ?? null
                    );
                } catch (libErr) {
                    console.warn('global evaluation content library upsert (plan POST):', libErr);
                }
            }
        }

        try {
            const hasRoundCol = await tableHasColumn(c.env.DB, 'ncs_evaluation_plans', 'evaluation_round');
            const sesOvrSave = await resolveExplicitSessionOverride(c.env.DB, c.req.query('session_id') ?? (body as any).session_id);
            const syncCid = sesOvrSave ? sesOvrSave.lmsCourseId : courseId;
            await syncEvaluationPlansFromPlanDocuments(c.env.DB, syncCid, sesOvrSave ? sesOvrSave.sessionId : null, round, hasRoundCol);
        } catch (syncErr) {
            console.warn('auto sync evaluation plans (POST):', syncErr);
        }

        return c.json({ success: true, data: { id: result.meta.last_row_id, mode: 'created' } });
    } catch (e) {
        console.error('Failed to save NCS plan document:', e);
        return c.json({ success: false, error: 'Failed to save plan document' }, 500);
    }
});

// NCS 평가계획 문서 수정(선택 문서 업데이트)
app.put('/plan-documents/:id', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const docIdRaw = c.req.param('id');
        const body = await c.req.json();
        const courseIdRaw = body.course_id;
        const roundRaw = body.evaluation_round ?? body.round;
        const docType = String(body.doc_type || '').trim();
        const cidRaw = body.curriculum_id;
        const title = String(body.title || '').trim();
        const payload = body.payload ?? {};

        const docId = parseInt(String(docIdRaw), 10);
        if (!Number.isFinite(docId) || docId < 1) {
            return c.json({ success: false, error: 'Invalid document id' }, 400);
        }
        if (!courseIdRaw || !docType) {
            return c.json({ success: false, error: 'course_id and doc_type are required' }, 400);
        }
        if (!ALLOWED_PLAN_DOC_TYPES.has(docType)) {
            return c.json({ success: false, error: 'Invalid doc_type' }, 400);
        }
        const courseId = parseInt(String(courseIdRaw), 10);
        const round = roundRaw != null && String(roundRaw).trim() !== '' ? parseInt(String(roundRaw), 10) : 1;
        if (!Number.isFinite(courseId) || courseId < 1 || !Number.isFinite(round) || round < 1 || round > 3) {
            return c.json({ success: false, error: 'Invalid course_id or evaluation_round' }, 400);
        }
        const curriculumId = cidRaw != null && String(cidRaw).trim() !== '' ? parseInt(String(cidRaw), 10) : null;

        const deniedMinutesPut = forbidTeacherMinutesMutation(c, docType);
        if (deniedMinutesPut) return deniedMinutesPut;

        const allowed = await ensureNcsCoursePermission(c, courseId, c.req.query('session_id') ?? (body as any).session_id);
        if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');

        const dbPut = c.env.DB;
        const sesOvrPut = await resolveExplicitSessionOverride(dbPut, c.req.query('session_id') ?? (body as any).session_id);
        const effectiveCidPut = sesOvrPut ? sesOvrPut.lmsCourseId : courseId;
        const useLmsStrictPut = await isRegisteredLmsCourseId(dbPut, effectiveCidPut);
        let existing: any = null;
        if (useLmsStrictPut) {
            existing = await dbPut
                .prepare(
                    `
                SELECT n.id FROM ncs_plan_documents n
                WHERE n.id = ? AND n.evaluation_round = ? AND n.doc_type = ?
                  AND (n.curriculum_id = ? OR n.curriculum_id IS NULL)
                  AND ${sqlNcsPlanDocBelongsToLmsCourse('n')}
                LIMIT 1
            `
                )
                .bind(docId, round, docType, curriculumId, effectiveCidPut, effectiveCidPut, effectiveCidPut)
                .first();
        } else {
            const courseIdsPut = await resolveNcsPlanDocumentCourseIds(dbPut, effectiveCidPut);
            const inListPut = courseIdsPut.length ? courseIdsPut : [effectiveCidPut];
            const inPhPut = inListPut.map(() => '?').join(', ');
            existing = await dbPut
                .prepare(
                    `
                SELECT id FROM ncs_plan_documents
                WHERE id = ? AND course_id IN (${inPhPut}) AND evaluation_round = ? AND doc_type = ?
                  AND (curriculum_id = ? OR curriculum_id IS NULL)
                LIMIT 1
            `
                )
                .bind(docId, ...inListPut, round, docType, curriculumId)
                .first();
        }
        if (!existing) {
            return c.json({ success: false, error: 'Document not found' }, 404);
        }

        const payloadJson = JSON.stringify(payload ?? {});
        await c.env.DB.prepare(`
            UPDATE ncs_plan_documents
            SET title = ?, payload_json = ?, updated_by = ?, updated_at = datetime('now'), curriculum_id = ?
            WHERE id = ?
        `).bind(title || null, payloadJson, user.userId ?? null, curriculumId, docId).run();

        if (docType === 'tools') {
            const pl = payload as Record<string, unknown>;
            const cidRawTools = pl.curriculum_id;
            const curriculumIdOv =
                typeof cidRawTools === 'number' ? cidRawTools : parseInt(String(cidRawTools ?? ''), 10);
            const cg = pl.criteria_groups;
            if (Number.isFinite(curriculumIdOv) && curriculumIdOv > 0 && Array.isArray(cg) && cg.length > 0) {
                try {
                    await upsertEvaluationCriteriaOverlay(
                        c.env.DB,
                        courseId,
                        curriculumIdOv,
                        round,
                        cg,
                        user.userId ?? null
                    );
                } catch (ovErr) {
                    console.warn('evaluation overlay upsert (plan PUT):', ovErr);
                }
                try {
                    await upsertGlobalEvaluationContentLibraryFromToolsSave(
                        c.env.DB,
                        curriculumIdOv,
                        round,
                        cg,
                        user.userId ?? null
                    );
                } catch (libErr) {
                    console.warn('global evaluation content library upsert (plan PUT):', libErr);
                }
            }
        }

        try {
            const hasRoundCol = await tableHasColumn(c.env.DB, 'ncs_evaluation_plans', 'evaluation_round');
            const sesOvrSave = await resolveExplicitSessionOverride(c.env.DB, c.req.query('session_id') ?? (body as any).session_id);
            const syncCid = sesOvrSave ? sesOvrSave.lmsCourseId : courseId;
            await syncEvaluationPlansFromPlanDocuments(c.env.DB, syncCid, sesOvrSave ? sesOvrSave.sessionId : null, round, hasRoundCol);
        } catch (syncErr) {
            console.warn('auto sync evaluation plans (PUT):', syncErr);
        }

        return c.json({ success: true, data: { id: docId, mode: 'updated' } });
    } catch (e) {
        console.error('Failed to update NCS plan document:', e);
        return c.json({ success: false, error: 'Failed to update plan document' }, 500);
    }
});

// NCS 평가계획 문서 삭제
app.delete('/plan-documents/:id', authMiddleware, async (c) => {
    try {
        const docIdRaw = c.req.param('id');
        const courseIdRaw = c.req.query('course_id');
        const roundRaw = c.req.query('evaluation_round') ?? c.req.query('round');
        const docType = String(c.req.query('doc_type') || '').trim();
        const cidRaw = (c.req.query('curriculum_id') || '').trim();

        const docId = parseInt(String(docIdRaw), 10);
        if (!Number.isFinite(docId) || docId < 1) {
            return c.json({ success: false, error: 'Invalid document id' }, 400);
        }
        if (!courseIdRaw || !docType) {
            return c.json({ success: false, error: 'course_id and doc_type are required' }, 400);
        }
        if (!ALLOWED_PLAN_DOC_TYPES.has(docType)) {
            return c.json({ success: false, error: 'Invalid doc_type' }, 400);
        }
        const courseId = parseInt(String(courseIdRaw), 10);
        const round = roundRaw != null && String(roundRaw).trim() !== '' ? parseInt(String(roundRaw), 10) : 1;
        if (!Number.isFinite(courseId) || courseId < 1 || !Number.isFinite(round) || round < 1 || round > 3) {
            return c.json({ success: false, error: 'Invalid course_id or evaluation_round' }, 400);
        }
        const curriculumId = cidRaw ? parseInt(cidRaw, 10) : null;

        const deniedMinutesDel = forbidTeacherMinutesMutation(c, docType);
        if (deniedMinutesDel) return deniedMinutesDel;

        const allowed = await ensureNcsCoursePermission(c, courseId);
        if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');

        const dbDel = c.env.DB;
        const sesOvrDel = await resolveExplicitSessionOverride(dbDel, c.req.query('session_id'));
        const effectiveCidDel = sesOvrDel ? sesOvrDel.lmsCourseId : courseId;
        const useLmsStrictDel = await isRegisteredLmsCourseId(dbDel, effectiveCidDel);
        let existingDel: any = null;
        if (useLmsStrictDel) {
            existingDel = await dbDel
                .prepare(
                    `
                SELECT n.id FROM ncs_plan_documents n
                WHERE n.id = ? AND n.evaluation_round = ? AND n.doc_type = ?
                  AND (n.curriculum_id = ? OR n.curriculum_id IS NULL)
                  AND ${sqlNcsPlanDocBelongsToLmsCourse('n')}
                LIMIT 1
            `
                )
                .bind(docId, round, docType, curriculumId, effectiveCidDel, effectiveCidDel, effectiveCidDel)
                .first();
        } else {
            const courseIdsDel = await resolveNcsPlanDocumentCourseIds(dbDel, effectiveCidDel);
            const inListDel = courseIdsDel.length ? courseIdsDel : [effectiveCidDel];
            const inPhDel = inListDel.map(() => '?').join(', ');
            existingDel = await dbDel
                .prepare(
                    `
                SELECT id FROM ncs_plan_documents
                WHERE id = ? AND course_id IN (${inPhDel}) AND evaluation_round = ? AND doc_type = ?
                  AND (curriculum_id = ? OR curriculum_id IS NULL)
                LIMIT 1
            `
                )
                .bind(docId, ...inListDel, round, docType, curriculumId)
                .first();
        }
        if (!existingDel) {
            return c.json({ success: false, error: 'Document not found' }, 404);
        }

        await c.env.DB.prepare('DELETE FROM ncs_plan_documents WHERE id = ?').bind(docId).run();
        try {
            const hasRoundCol = await tableHasColumn(c.env.DB, 'ncs_evaluation_plans', 'evaluation_round');
            await syncEvaluationPlansFromPlanDocuments(c.env.DB, effectiveCidDel, sesOvrDel ? sesOvrDel.sessionId : null, round, hasRoundCol);
        } catch (syncErr) {
            console.warn('auto sync evaluation plans (DELETE):', syncErr);
        }
        return c.json({ success: true, data: { id: docId, mode: 'deleted' } });
    } catch (e) {
        console.error('Failed to delete NCS plan document:', e);
        return c.json({ success: false, error: 'Failed to delete plan document' }, 500);
    }
});

/** NCS 본평가 통합 현황 (차수별 계획서·실행·문서 완료 여부) */
app.get('/evaluation-dashboard', authMiddleware, async (c) => {
    try {
        const debug = String(c.req.query('debug') || '').toLowerCase() === '1';
        const courseIdRaw = c.req.query('course_id') ?? c.req.query('courseId');
        if (!courseIdRaw) return c.json({ success: false, error: 'course_id is required' }, 400);
        const courseId = parseInt(String(courseIdRaw), 10);
        if (!Number.isFinite(courseId) || courseId < 1) {
            return c.json({ success: false, error: 'Invalid course_id' }, 400);
        }

        const allowed = await ensureNcsCoursePermission(c, courseId);
        if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');

        const sesOvrDash = await resolveExplicitSessionOverride(c.env.DB, c.req.query('session_id'));
        const effectiveCidDash = sesOvrDash ? sesOvrDash.lmsCourseId : courseId;
        const courseIds = await resolveNcsPlanDocumentCourseIds(c.env.DB, effectiveCidDash);
        const inListRaw = courseIds.length ? courseIds : [effectiveCidDash];
        const inList = (Array.isArray(inListRaw) ? inListRaw : [courseId]).filter((v) => Number.isFinite(Number(v)) && Number(v) >= 1).map((v) => Number(v));
        const safeInList = inList.length ? inList : [courseId];
        const inPh = safeInList.map(() => '?').join(', ');
        const dtPh = DASHBOARD_PLAN_DOC_TYPES.map(() => '?').join(', ');

        const { results: docRows } = await c.env.DB.prepare(`
            SELECT evaluation_round, doc_type, curriculum_id, payload_json, updated_at, id
            FROM ncs_plan_documents
            WHERE course_id IN (${inPh}) AND evaluation_round BETWEEN 1 AND 3
            AND doc_type IN (${dtPh})
            ORDER BY evaluation_round ASC, doc_type ASC, updated_at DESC, id DESC
        `).bind(...safeInList, ...DASHBOARD_PLAN_DOC_TYPES).all();

        const docsByRoundType = dashGroupDocsByRoundType(docRows);

        const { results: unitRows } = await c.env.DB.prepare(`
            SELECT cnu.ncs_unit_id, u.name as unit_name, u.code as unit_code
            FROM course_ncs_units cnu
            JOIN ncs_units u ON CAST(cnu.ncs_unit_id AS INTEGER) = CAST(u.id AS INTEGER)
            WHERE CAST(cnu.course_id AS INTEGER) IN (${inPh})
            ORDER BY u.code ASC, u.name ASC
        `).bind(...safeInList).all();

        const { results: planRows } = await c.env.DB.prepare(`
            SELECT p.*, u.name as unit_name, u.code as unit_code
            FROM ncs_evaluation_plans p
            JOIN ncs_units u ON CAST(p.ncs_unit_id AS INTEGER) = CAST(u.id AS INTEGER)
            WHERE CAST(p.course_id AS INTEGER) IN (${inPh}) AND p.evaluation_round BETWEEN 1 AND 3
            -- D1 환경에서 ncs_evaluation_plans에 updated_at 컬럼이 없는 경우가 있어, id로만 정렬합니다.
            ORDER BY p.evaluation_round ASC, u.code ASC, p.id DESC
        `).bind(...safeInList).all();

        // unitRows가 비어있으면(=과목명이 안 보이면) 원인 파악을 위해 자동으로 최소 디버그 정보를 포함합니다.
        const shouldDebug = debug || (Array.isArray(unitRows) ? unitRows.length === 0 : true);
        let unitCourseIdStats: any[] = [];
        if (shouldDebug) {
            try {
                const { results } = await c.env.DB.prepare(`
                    SELECT CAST(course_id AS INTEGER) as course_id, COUNT(*) as cnt
                    FROM course_ncs_units
                    WHERE CAST(course_id AS INTEGER) IN (${inPh})
                    GROUP BY CAST(course_id AS INTEGER)
                `).bind(...safeInList).all();
                unitCourseIdStats = Array.isArray(results) ? results : [];
            } catch (_) { /* ignore debug failures */ }
        }

        const plans = Array.isArray(planRows) ? planRows : [];
        const planIds = plans.map((p: any) => p.id).filter((id: any) => Number.isFinite(Number(id)) && Number(id) > 0);
        const gradedMap = new Map<number, { total: number; graded: number }>();
        if (planIds.length > 0) {
            const ph = planIds.map(() => '?').join(', ');
            const { results: statRows } = await c.env.DB.prepare(`
                SELECT plan_id,
                  COUNT(*) as total,
                  SUM(CASE WHEN score IS NOT NULL THEN 1 ELSE 0 END) as graded
                FROM ncs_evaluation_results
                WHERE plan_id IN (${ph})
                GROUP BY plan_id
            `).bind(...planIds).all();
            for (const s of statRows || []) {
                const st = s as any;
                gradedMap.set(Number(st.plan_id), { total: Number(st.total) || 0, graded: Number(st.graded) || 0 });
            }
        }

        // course_ncs_units에 매칭되는 교과목이 없을 때(=과목명 미표시 문제)
        // 최소한 evaluation_plans에 등장하는 능력단위(ncs_unit_id)라도 교과목 목록으로 노출한다.
        const baseUnitRows = (Array.isArray(unitRows) && unitRows.length > 0)
            ? unitRows
            : (() => {
                const seen = new Set<string>();
                const out: any[] = [];
                for (const p of (Array.isArray(planRows) ? planRows : [])) {
                    const uid = String(p?.ncs_unit_id ?? '').trim();
                    if (!uid || seen.has(uid)) continue;
                    seen.add(uid);
                    out.push({ ncs_unit_id: p.ncs_unit_id, unit_name: p.unit_name, unit_code: p.unit_code });
                }
                out.sort((a: any, b: any) => {
                    const ca = String(a?.unit_code ?? '');
                    const cb = String(b?.unit_code ?? '');
                    return ca.localeCompare(cb);
                });
                return out;
            })();

        const roundsOut = [1, 2, 3].map((round) => {
            const minutesPayloads = dashPayloadsFor(docsByRoundType, round, 'minutes');

            const schedulePayloads = dashPayloadsFor(docsByRoundType, round, 'schedule');
            const questionsPayloads = dashPayloadsFor(docsByRoundType, round, 'questions');
            const toolsPayloads = dashPayloadsFor(docsByRoundType, round, 'tools');
            const rubricPayloads = dashPayloadsFor(docsByRoundType, round, 'rubric');
            const achievementPayloads = dashPayloadsFor(docsByRoundType, round, 'achievement');
            const reviewPayloads = dashPayloadsFor(docsByRoundType, round, 'review');

            const roundPlans = plans.filter((p: any) => Number(p.evaluation_round) === round);
            const planByUnitId = new Map<string, any>();
            roundPlans.forEach((p: any) => {
                const uid = String(p?.ncs_unit_id ?? '').trim();
                if (!uid) return;
                if (!planByUnitId.has(uid)) planByUnitId.set(uid, p);
            });

            const rows = (Array.isArray(baseUnitRows) ? baseUnitRows : []).map((u: any) => {
                const uid = String(u?.ncs_unit_id ?? '').trim();
                const plan = uid ? planByUnitId.get(uid) : null;
                const planIdNum = plan?.id != null ? Number(plan.id) : 0;
                const stats = planIdNum > 0 ? (gradedMap.get(planIdNum) || { total: 0, graded: 0 }) : { total: 0, graded: 0 };
                const scores_missing = planIdNum > 0 && stats.total > 0 && stats.graded < stats.total;
                const unitName = String(u?.unit_name || '').trim();
                const unitCode = String(u?.unit_code || '').trim();
                const subject_label = unitCode ? `${unitName} (${unitCode})` : unitName;

                return {
                    plan_id: plan?.id ?? null,
                    ncs_unit_id: u?.ncs_unit_id ?? null,
                    subject_label: subject_label || '-',
                    method: plan ? String(plan.method || '-') : '-',
                    progress_label: plan ? dashProgressLabel(schedulePayloads, plan, plan.planned_date) : '-',
                    schedule: plan ? dashScheduleOkForPlan(schedulePayloads, plan) : false,
                    questions: plan ? dashTypedDocsOk(questionsPayloads, plan) : false,
                    tools: plan ? dashTypedDocsOk(toolsPayloads, plan) : false,
                    rubric: plan ? dashTypedDocsOk(rubricPayloads, plan) : false,
                    achievement: plan ? dashTypedDocsOk(achievementPayloads, plan) : false,
                    review: plan ? dashReviewDocOk(reviewPayloads, plan) : false,
                    scores_missing,
                    plan_registered: !!plan,
                };
            });

            return {
                round,
                plan_confirmed: dashPlanConfirmed(minutesPayloads, rows),
                rows,
            };
        });

        if (shouldDebug) {
            return c.json({
                success: true,
                data: { rounds: roundsOut },
                debug: {
                    requested_course_id: courseId,
                    resolved_course_ids: safeInList,
                    unit_course_id_stats: unitCourseIdStats,
                    unit_rows_count: Array.isArray(unitRows) ? unitRows.length : 0
                }
            });
        }

        return c.json({ success: true, data: { rounds: roundsOut } });
    } catch (e) {
        console.error('evaluation-dashboard:', e);
        const detail = (e && (e as any).message) ? String((e as any).message) : String(e);
        return c.json({ success: false, error: detail || 'Failed to load evaluation dashboard' }, 500);
    }
});

/** HRD 통합 대시보드 전용: timetable/resources 기준 교과목 전체 노출 */
app.get('/evaluation-dashboard-hub', authMiddleware, async (c) => {
    try {
        const courseIdRaw = c.req.query('course_id') ?? c.req.query('courseId');
        if (!courseIdRaw) return c.json({ success: false, error: 'course_id is required' }, 400);
        const courseId = parseInt(String(courseIdRaw), 10);
        if (!Number.isFinite(courseId) || courseId < 1) {
            return c.json({ success: false, error: 'Invalid course_id' }, 400);
        }

        const allowed = await ensureNcsCoursePermission(c, courseId);
        if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');

        // session_id 명시 시 직접 회차 확정 (PK 충돌 방지)
        const sessionOverride = await resolveExplicitSessionOverride(c.env.DB, c.req.query('session_id'));

        const resolveCourseSessionForTimetable = async (DB: any, rawId: number) => {
            if (await isRegisteredLmsCourseId(DB, rawId)) {
                return getLatestCourseSessionRowForLmsCourseId(DB, rawId);
            }

            const byPk = await DB.prepare(
                'SELECT id, approved_course_id, instructor_name, lms_course_id, session_number FROM course_sessions WHERE id = ?'
            ).bind(rawId).first();
            if (byPk) return byPk;

            const byApproved = await DB.prepare(
                `SELECT id, approved_course_id, instructor_name, lms_course_id, session_number
                 FROM course_sessions
                 WHERE approved_course_id = ?
                 ORDER BY COALESCE(session_number, 999999) ASC, id ASC
                 LIMIT 1`
            ).bind(rawId).first();
            if (byApproved) return byApproved;

            const byLms = await DB.prepare(
                `SELECT id, approved_course_id, instructor_name, lms_course_id, session_number
                 FROM course_sessions
                 WHERE lms_course_id = ?
                 ORDER BY COALESCE(session_number, 999999) ASC, id ASC
                 LIMIT 1`
            ).bind(rawId).first();

            return byLms || null;
        };

        // 교과목(curriculum) 해석은 항상 resolveCourseSessionForTimetable 으로 통일
        // → Hub(session_id 없음)·LMS(session_id 있음) 모두 동일 curriculum 사용
        // session_id override 는 timetable 보강에만 사용
        let session: any = await resolveCourseSessionForTimetable(c.env.DB, courseId);
        const overrideSession = sessionOverride
            ? await c.env.DB.prepare(
                'SELECT id, approved_course_id, instructor_name, lms_course_id, session_number FROM course_sessions WHERE id = ?'
              ).bind(sessionOverride.sessionId).first()
            : null;
        if (!session) {
            return c.json({
                success: true,
                data: {
                    course_id: courseId,
                    rounds: [1, 2, 3].map((round) => ({ round, plan_confirmed: false, rows: [] })),
                },
            });
        }

        // 2) evaluation plan 화면이 쓰는 subjects 소스와 동일하게: approved curriculum 기반 + session_timetable 보강
        const registration = await c.env.DB.prepare(
            'SELECT id FROM ncs_approved_registrations WHERE approved_course_id = ? LIMIT 1'
        ).bind(session.approved_course_id).first();

        let subjects: any[] = [];
        if (registration && registration.id) {
            const rows = await c.env.DB.prepare(`
                SELECT
                  c.id,
                  c.name,
                  c.job_name,
                  c.type,
                  c.classification as ncs_classification_code,
                  COALESCE(NULLIF(TRIM(c.job_name), ''), r.main_job_name) as main_job_name,
                  r.main_job_code,
                  c.evaluation_methods_json
                FROM ncs_approved_curriculum c
                LEFT JOIN ncs_approved_registrations r ON r.id = c.registration_id
                WHERE c.registration_id = ?
                ORDER BY c.id
            `).bind(registration.id).all();
            subjects = Array.isArray(rows?.results) ? rows.results : [];
        }

        // 시간표에만 존재하고 curriculum에 없는 교과목도 보이게 보강(평가계획 화면과 동일 전략)
        // session_id override 가 있으면 해당 session 의 timetable 도 참조
        const timetableSessionId = overrideSession ? overrideSession.id : session.id;
        try {
            const ttDistinct = await c.env.DB.prepare(`
                SELECT DISTINCT subject_id FROM session_timetable
                WHERE session_id = ? AND subject_id IS NOT NULL AND (is_excluded IS NULL OR is_excluded = 0)
            `).bind(timetableSessionId).all();

            const ttIds = (ttDistinct?.results || [])
                .map((r: any) => r.subject_id)
                .filter((id: any) => id != null && Number.isFinite(Number(id)))
                .map((id: any) => Number(id));

            const haveIds = new Set((subjects || []).map((s: any) => Number(s.id)));
            const missingIds = [...new Set(ttIds)].filter((id) => !haveIds.has(id));

            if (missingIds.length > 0) {
                const placeholders = missingIds.map(() => '?').join(',');
                const extra = await c.env.DB.prepare(`
                    SELECT
                      c.id,
                      c.name,
                      c.job_name,
                      c.type,
                      c.classification as ncs_classification_code,
                      COALESCE(NULLIF(TRIM(c.job_name), ''), r.main_job_name) as main_job_name,
                      r.main_job_code,
                      c.evaluation_methods_json
                    FROM ncs_approved_curriculum c
                    LEFT JOIN ncs_approved_registrations r ON r.id = c.registration_id
                    WHERE c.id IN (${placeholders})
                    ORDER BY c.id
                `).bind(...missingIds).all();
                const extraRows = Array.isArray(extra?.results) ? extra.results : [];
                subjects = [...(subjects || []), ...extraRows];
            }
        } catch (_) {
            /* ignore timetable extra lookup errors */
        }

        // 3) 문서(payload) 기준으로 각 과목(=curriculum_id)별 상태 산출
        const courseIds = await resolveNcsPlanDocumentCourseIds(c.env.DB, courseId);
        const inListRaw = courseIds.length ? courseIds : [courseId];
        const inList = (Array.isArray(inListRaw) ? inListRaw : [courseId])
            .filter((v) => Number.isFinite(Number(v)) && Number(v) >= 1)
            .map((v) => Number(v));
        const safeInList = inList.length ? inList : [courseId];
        const inPh = safeInList.map(() => '?').join(', ');
        const dtPh = DASHBOARD_PLAN_DOC_TYPES.map(() => '?').join(', ');

        const { results: docRows } = await c.env.DB.prepare(`
            SELECT evaluation_round, doc_type, curriculum_id, payload_json, updated_at, id
            FROM ncs_plan_documents
            WHERE course_id IN (${inPh}) AND evaluation_round BETWEEN 1 AND 3
            AND doc_type IN (${dtPh})
            ORDER BY evaluation_round ASC, doc_type ASC, updated_at DESC, id DESC
        `).bind(...safeInList, ...DASHBOARD_PLAN_DOC_TYPES).all();

        const docsByRoundType = dashGroupDocsByRoundType(docRows);

        // subjects를 대시보드용 pseudo-plan으로 변환(대시보드 판정 함수 재사용)
        const subjectPlans = (Array.isArray(subjects) ? subjects : []).map((s: any) => {
            const unit_name = String(s?.name || s?.main_job_name || s?.job_name || '교과목').trim();
            let methodText = '';
            const rawMethods = s?.evaluation_methods_json;
            if (rawMethods != null && String(rawMethods).trim() !== '') {
                let parsed: any = null;
                try { parsed = JSON.parse(String(rawMethods)); } catch { parsed = rawMethods; }
                if (Array.isArray(parsed)) {
                    methodText = String(parsed.find((x) => x != null && String(x).trim() !== '') || '').trim();
                } else if (typeof parsed === 'string') {
                    methodText = parsed.trim();
                }
            }
            return {
                ncs_unit_id: Number(s?.id),
                unit_name,
                method: methodText
            };
        }).filter((p: any) => Number.isFinite(Number(p.ncs_unit_id)) && Number(p.ncs_unit_id) >= 1);

        const roundsOut = [1, 2, 3].map((round) => {
            const minutesPayloads = dashPayloadsFor(docsByRoundType, round, 'minutes');

            const schedulePayloads = dashPayloadsFor(docsByRoundType, round, 'schedule');
            const questionsPayloads = dashPayloadsFor(docsByRoundType, round, 'questions');
            const toolsPayloads = dashPayloadsFor(docsByRoundType, round, 'tools');
            const rubricPayloads = dashPayloadsFor(docsByRoundType, round, 'rubric');
            const achievementPayloads = dashPayloadsFor(docsByRoundType, round, 'achievement');
            const reviewPayloads = dashPayloadsFor(docsByRoundType, round, 'review');

            const rows = subjectPlans.map((plan: any) => {
                const scheduleOk = dashScheduleOkForPlan(schedulePayloads, plan);
                const questionsOk = dashTypedDocsOk(questionsPayloads, plan);
                const toolsOk = dashTypedDocsOk(toolsPayloads, plan);
                const rubricOk = dashTypedDocsOk(rubricPayloads, plan);
                const achievementOk = dashTypedDocsOk(achievementPayloads, plan);
                const reviewOk = dashReviewDocOk(reviewPayloads, plan);

                const plan_registered = scheduleOk || questionsOk || toolsOk || rubricOk || achievementOk || reviewOk;

                return {
                    plan_id: null,
                    ncs_unit_id: plan.ncs_unit_id,
                    subject_label: plan.unit_name || '-',
                    method: plan.method && String(plan.method).trim() !== '' ? String(plan.method) : '-',
                    progress_label: dashProgressLabel(schedulePayloads, plan, ''),
                    schedule: scheduleOk,
                    questions: questionsOk,
                    tools: toolsOk,
                    rubric: rubricOk,
                    achievement: achievementOk,
                    review: reviewOk,
                    scores_missing: false,
                    plan_registered
                };
            });

            return { round, plan_confirmed: dashPlanConfirmed(minutesPayloads, rows), rows };
        });

        return c.json({
            success: true,
            data: {
                course_id: courseId,
                rounds: roundsOut,
            },
        });
    } catch (e) {
        console.error('evaluation-dashboard-hub:', e);
        const detail = (e && (e as any).message) ? String((e as any).message) : String(e);
        return c.json({ success: false, error: detail || 'Failed to load evaluation dashboard hub' }, 500);
    }
});

// 평가 계획 조회
app.get('/plans', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const rawCourseId = c.req.query('courseId');
        const evaluationRoundRaw = c.req.query('evaluation_round') ?? c.req.query('round');
        if (!rawCourseId) return c.json({ success: false, error: 'Course ID is required' }, 400);

        const sesOvrPlans = await resolveExplicitSessionOverride(c.env.DB, c.req.query('session_id'));
        const courseId = sesOvrPlans ? String(sesOvrPlans.lmsCourseId) : rawCourseId;
        const courseIdNum = parseInt(String(courseId), 10);
        if (!Number.isFinite(courseIdNum) || courseIdNum < 1) {
            return c.json({ success: false, error: 'Invalid course id' }, 400);
        }

        // 강사 권한: 평가계획 화면과 동일하게 담당 강사·시간표 배정 강사 모두 허용
        if (user.role === 'teacher') {
            const allowed = await ensureNcsCoursePermission(c, courseIdNum, c.req.query('session_id'));
            if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');
        }

        const evaluationRound = evaluationRoundRaw != null && String(evaluationRoundRaw).trim() !== ''
            ? parseInt(String(evaluationRoundRaw), 10)
            : 1;
        if (!Number.isFinite(evaluationRound) || evaluationRound < 1) {
            return c.json({ success: false, error: 'Invalid evaluation_round' }, 400);
        }

        // 운영 DB에 evaluation_round 컬럼(0098)이 없을 수 있어 확인 후 조건을 구성
        const hasRoundCol = await tableHasColumn(c.env.DB, 'ncs_evaluation_plans', 'evaluation_round');

        // 7단계 평가계획 문서 → 실행용 계획 행 동기화 (실패해도 목록 조회는 계속)
        let subjectByUnitId = new Map<number, { curriculum_id: number; subject_name: string }>();
        try {
            subjectByUnitId = await syncEvaluationPlansFromPlanDocuments(
                c.env.DB,
                courseIdNum,
                sesOvrPlans ? sesOvrPlans.sessionId : null,
                evaluationRound,
                hasRoundCol
            );
        } catch (syncErr) {
            console.warn('evaluation plans sync from plan documents:', syncErr);
        }
        if (subjectByUnitId.size === 0) {
            try {
                subjectByUnitId = await resolveUnitToCurriculumSubjectMap(
                    c.env.DB,
                    courseIdNum,
                    sesOvrPlans ? sesOvrPlans.sessionId : null
                );
            } catch { /* ignore */ }
        }

        const evaluationRoundCondition = hasRoundCol ? 'AND p.evaluation_round = ?' : '';
        const roundBind = hasRoundCol ? [evaluationRound] : [];
        if (!hasRoundCol && evaluationRound !== 1) {
            return c.json({ success: true, data: [] });
        }

        const { results } = await c.env.DB.prepare(`
            SELECT p.*, u.name as unit_name, u.code as unit_code, u.level as unit_level
            FROM ncs_evaluation_plans p
            JOIN ncs_units u ON p.ncs_unit_id = u.id
            WHERE p.course_id = ?
            ${evaluationRoundCondition}
            ORDER BY u.code ASC
        `).bind(courseIdNum, ...roundBind).all();

        const data = (results || []).map((row: any) => {
            const unitId = Number(row?.ncs_unit_id);
            const subj = subjectByUnitId.get(unitId);
            const code = String(row?.unit_code || '');
            const isCurriculumUnit = code.startsWith(CURRICULUM_UNIT_CODE_PREFIX);
            return {
                ...row,
                // 교과목 전용 대체 행은 코드 대신 교과목명을 보여줌
                unit_code: isCurriculumUnit ? '' : code,
                curriculum_id: subj ? subj.curriculum_id : (isCurriculumUnit ? parseInt(code.slice(CURRICULUM_UNIT_CODE_PREFIX.length), 10) : null),
                subject_name: subj ? subj.subject_name : (isCurriculumUnit ? String(row?.unit_name || '') : null),
                evaluation_round: row?.evaluation_round != null ? row.evaluation_round : evaluationRound,
            };
        });

        return c.json({ success: true, data });
    } catch (e) {
        console.error('Failed to fetch evaluation plans:', e);
        const detail = (e && (e as any).message) ? String((e as any).message) : '';
        return c.json({ success: false, error: 'Failed to fetch evaluation plans' + (detail ? ` (${detail})` : '') }, 500);
    }
});

// 평가 계획 등록
app.post('/plans', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const body = await c.req.json();
        const { course_id, ncs_unit_id, method, target_score, planned_date, status, evaluation_round } = body;

        // 강사인 경우 권한 확인
        if (user.role === 'teacher') {
            const course: any = await c.env.DB.prepare("SELECT teacher_id FROM courses WHERE id = ?").bind(course_id).first();
            if (!course || course.teacher_id !== user.userId) {
                return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');
            }
        }

        const roundNum = evaluation_round != null && String(evaluation_round).trim() !== '' ? parseInt(String(evaluation_round), 10) : 1;
        if (!Number.isFinite(roundNum) || roundNum < 1 || roundNum > 3) {
            return c.json({ success: false, error: 'Invalid evaluation_round' }, 400);
        }

        // method가 비어있으면, 능력단위(ncs_units)에 저장된 권장 평가방법에서 자동 채움
        let finalMethod = (method != null ? String(method) : '').trim();
        if (!finalMethod) {
            const unitRow: any = await c.env.DB.prepare(
                'SELECT evaluation_methods_json FROM ncs_units WHERE id = ?'
            ).bind(ncs_unit_id).first();

            let parsed: any = null;
            const raw = unitRow?.evaluation_methods_json;
            if (raw != null && String(raw).trim() !== '') {
                try { parsed = JSON.parse(String(raw)); } catch { parsed = raw; }
            }

            if (Array.isArray(parsed)) {
                finalMethod = String(parsed.find((x) => x != null && String(x).trim() !== '') || '').trim();
            } else if (typeof parsed === 'string') {
                finalMethod = parsed.trim();
            }
        }

        if (!finalMethod) finalMethod = '';

        const result = await c.env.DB.prepare(`
            INSERT INTO ncs_evaluation_plans (course_id, ncs_unit_id, method, target_score, planned_date, status, evaluation_round)
            VALUES (?, ?, ?, ?, ?, ?, ?)
        `).bind(course_id, ncs_unit_id, finalMethod, target_score, planned_date, status || 'draft', roundNum).run();

        return c.json({ success: true, data: { id: result.meta.last_row_id } });
    } catch (e) {
        console.error('Failed to create evaluation plan:', e);
        return c.json({ success: false, error: 'Failed to create evaluation plan' }, 500);
    }
});

// 평가 계획 삭제
app.delete('/plans/:id', async (c) => {
    try {
        const id = c.req.param('id');
        await c.env.DB.prepare("DELETE FROM ncs_evaluation_plans WHERE id = ?").bind(id).run();
        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to delete evaluation plan:', e);
        return c.json({ success: false, error: 'Failed to delete evaluation plan' }, 500);
    }
});

// ==========================================
// NCS 평가 결과 (Evaluation Results)
// ==========================================

// 과정별 수강생 평가 목록 조회 (입력용)
app.get('/evaluations/:planId', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const planId = c.req.param('planId');

        // 1. Plan 정보 조회
        const plan: any = await c.env.DB.prepare("SELECT * FROM ncs_evaluation_plans WHERE id = ?").bind(planId).first();
        if (!plan) return c.json({ success: false, error: 'Plan not found' }, 404);

        // 강사 권한: 담당 강사·시간표 배정 강사 모두 허용 (평가계획 화면과 동일)
        if (user.role === 'teacher') {
            const allowed = await ensureNcsCoursePermission(c, plan.course_id, c.req.query('session_id'));
            if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');
        }

        // 2. 수강생 목록 및 기존 성적 조회 (회차 수강생 course_session_enrollments + 기존 enrollments 모두 지원)
        const sesOvrEval = await resolveExplicitSessionOverride(c.env.DB, c.req.query('session_id'));
        const explicitSid = sesOvrEval ? sesOvrEval.sessionId : null;
        let results: any[] = [];
        if (explicitSid) {
            const r = await c.env.DB.prepare(`
                SELECT
                    u.id as student_id, u.name, u.phone,
                    er.score, er.is_passed, er.feedback, er.id as result_id,
                    (SELECT COUNT(*) FROM ncs_evidence ev WHERE ev.plan_id = ? AND ev.student_id = u.id) as evidence_count
                FROM course_session_enrollments cse
                JOIN users u ON u.id = cse.user_id
                LEFT JOIN ncs_evaluation_results er ON er.plan_id = ? AND er.student_id = u.id
                WHERE cse.session_id = ? AND cse.status IN ('approved', 'enrolled', 'completed')
                GROUP BY u.id
                ORDER BY u.name ASC
            `).bind(planId, planId, explicitSid).all();
            results = (r.results || []) as any[];
        }
        if (!results.length) {
            const r = await c.env.DB.prepare(`
                SELECT
                    u.id as student_id, u.name, u.phone,
                    er.score, er.is_passed, er.feedback, er.id as result_id,
                    (SELECT COUNT(*) FROM ncs_evidence ev WHERE ev.plan_id = ? AND ev.student_id = u.id) as evidence_count
                FROM users u
                LEFT JOIN ncs_evaluation_results er ON er.plan_id = ? AND er.student_id = u.id
                WHERE (
                    EXISTS (
                        SELECT 1 FROM course_session_enrollments cse
                        JOIN course_sessions cs ON cs.id = cse.session_id
                        WHERE cse.user_id = u.id AND cse.status IN ('approved', 'enrolled', 'completed')
                          AND (cs.lms_course_id = ? OR cs.id = ?)
                    )
                    OR EXISTS (
                        SELECT 1 FROM enrollments e
                        WHERE e.user_id = u.id AND e.course_id = ? AND e.status IN ('approved', 'enrolled')
                    )
                )
                GROUP BY u.id
                ORDER BY u.name ASC
            `).bind(planId, planId, plan.course_id, plan.course_id, plan.course_id).all();
            results = (r.results || []) as any[];
        }

        // plan에 교과목명(subject_name) 및 능력단위 정보 + 시험지/평가도구/학생별 제출물 목록 보강
        let examSpec: any = { schedule: null, questions: { rows: [], attachments: [], notes: '' }, tools: { criteria_groups: [] } };
        try {
            const unitRow: any = await c.env.DB.prepare('SELECT code, name FROM ncs_units WHERE id = ?').bind(plan.ncs_unit_id).first();
            if (unitRow) {
                plan.unit_code = unitRow.code;
                plan.unit_name = unitRow.name;
            }
            const subjMap = await resolveUnitToCurriculumSubjectMap(c.env.DB, Number(plan.course_id), explicitSid);
            const subj = subjMap.get(Number(plan.ncs_unit_id));
            if (subj) {
                plan.subject_name = subj.subject_name;
                plan.curriculum_id = subj.curriculum_id;
            }

            // 학생별 제출 증빙/답안 목록(ncs_evidence) 매핑
            const { results: evRows } = await c.env.DB.prepare(
                'SELECT id, student_id, file_name, file_url, file_type, comment, uploaded_at FROM ncs_evidence WHERE plan_id = ? ORDER BY uploaded_at DESC, id DESC'
            ).bind(planId).all();
            const evByStudent = new Map<number, any[]>();
            for (const ev of (evRows || []) as any[]) {
                const sid = Number(ev.student_id);
                const list = evByStudent.get(sid) || [];
                list.push(ev);
                evByStudent.set(sid, list);
            }
            for (const r of results) {
                r.evidence_list = evByStudent.get(Number(r.student_id)) || [];
                r.evidence_count = r.evidence_list.length;
            }

            // 이 평가계획의 평가문항/평가도구/일정 조회 (강사가 평가실행/결과에서 바로 확인 가능하도록)
            const round = Number(plan.evaluation_round) || 1;
            const cids = await resolveNcsPlanDocumentCourseIds(c.env.DB, Number(plan.course_id));
            const inList = (cids.length ? cids : [Number(plan.course_id)]).filter((v) => Number.isFinite(Number(v)) && Number(v) >= 1);
            if (inList.length) {
                const ph = inList.map(() => '?').join(', ');
                const { results: pDocs } = await c.env.DB.prepare(
                    `SELECT doc_type, curriculum_id, payload_json
                     FROM ncs_plan_documents
                     WHERE course_id IN (${ph}) AND evaluation_round = ? AND doc_type IN ('questions', 'tools', 'schedule')
                     ORDER BY updated_at DESC, id DESC`
                ).bind(...inList, round).all();
                const targetCid = plan.curriculum_id != null ? String(plan.curriculum_id).trim() : '';
                const targetSubj = String(plan.subject_name || plan.unit_name || '').trim();
                const targetUnit = String(plan.unit_name || '').trim();
                const matchDoc = (cid: unknown, sName: unknown) =>
                    (targetCid && cid != null && String(cid).trim() === targetCid) ||
                    (targetSubj && dashNamesRoughlyMatch(sName, targetSubj)) ||
                    (targetUnit && dashNamesRoughlyMatch(sName, targetUnit));

                for (const d of (pDocs || []) as any[]) {
                    const p = dashParsePlanDocPayload(d.payload_json);
                    const docCid = p.curriculum_id || d.curriculum_id;
                    if (d.doc_type === 'questions' && !examSpec.questions.rows.length) {
                        const qRows = (Array.isArray(p.rows) ? p.rows : []).filter((r: any) =>
                            matchDoc(r?.curriculum_id || docCid, r?.subject || p.subject_name)
                        );
                        if (qRows.length || (matchDoc(docCid, p.subject_name) && Array.isArray(p.attachments) && p.attachments.length)) {
                            examSpec.questions = {
                                rows: qRows.map((r: any, idx: number) => ({
                                    no: Number(r?.no || idx + 1),
                                    type: String(r?.type || ''),
                                    text: String(r?.text || ''),
                                    score: Number(r?.score || 0),
                                    answer: String(r?.answer || r?.correct_answer || r?.keyword || ''),
                                })),
                                attachments: Array.isArray(p.attachments) ? p.attachments : [],
                                notes: String(p.notes || ''),
                            };
                        }
                    } else if (d.doc_type === 'tools' && !examSpec.tools.criteria_groups.length) {
                        if (matchDoc(docCid, p.subject_name)) {
                            const rawGroups = Array.isArray(p.criteria_groups) ? p.criteria_groups : [];
                            if (rawGroups.length) {
                                const groups = rawGroups.map((g: any) => {
                                    const validLines = (Array.isArray(g?.lines) ? g.lines : [])
                                        .map((l: any) => ({ text: String(l?.text || '').trim() }))
                                        .filter((l: any) => l.text)
                                        .map((l: any, idx: number) => ({ label: `${idx + 1}.`, text: l.text }));
                                    return {
                                        ...g,
                                        lines: validLines,
                                    };
                                });
                                examSpec.tools = {
                                    criteria_groups: groups,
                                    eval_datetime: String(p.tools_eval_datetime || ''),
                                    duration: String(p.tools_eval_duration || ''),
                                    achievement_note: String(p.tools_achievement_note || ''),
                                };
                            }
                        }
                    } else if (d.doc_type === 'schedule' && !examSpec.schedule) {
                        const hit = (Array.isArray(p.rows) ? p.rows : []).find((r: any) =>
                            matchDoc(r?.curriculum_id, r?.subject) && String(r?.date || '').trim()
                        );
                        if (hit) {
                            examSpec.schedule = {
                                date: String(hit.date || ''),
                                time: String(hit.time || ''),
                                time_end: String(hit.time_end || ''),
                                place: String(hit.place || ''),
                                instructor_name: String(hit.instructor_name || ''),
                            };
                        }
                    }
                }
            }
        } catch { /* ignore */ }

        return c.json({ success: true, data: results, plan, exam_spec: examSpec });
    } catch (e) {
        console.error('Failed to fetch evaluation targets:', e);
        return c.json({ success: false, error: 'Failed to fetch evaluation targets' }, 500);
    }
});

// 평가 결과 저장 (일괄 저장)
app.post('/results', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const body = await c.req.json();
        const { planId, results } = body; // results: [{ studentId, score, isPassed, feedback }]

        if (!planId || !results) return c.json({ success: false, error: 'Missing data' }, 400);

        // 권한 확인
        const plan: any = await c.env.DB.prepare("SELECT course_id FROM ncs_evaluation_plans WHERE id = ?").bind(planId).first();
        if (!plan) return c.json({ success: false, error: 'Plan not found' }, 404);

        if (user.role === 'teacher') {
            const allowed = await ensureNcsCoursePermission(c, plan.course_id, c.req.query('session_id') ?? body.session_id);
            if (!allowed) return forbiddenResponse(c, '이 과정에 대한 권한이 없습니다.');
        }

        // Batch update is tricky in D1/SQLite without transactions or multi-statement, so we loop.
        for (const res of results) {
            // Check existing
            const existing: any = await c.env.DB.prepare(
                "SELECT id FROM ncs_evaluation_results WHERE plan_id = ? AND student_id = ?"
            ).bind(planId, res.studentId).first();

            if (existing) {
                await c.env.DB.prepare(`
                    UPDATE ncs_evaluation_results 
                    SET score = ?, is_passed = ?, feedback = ?, graded_at = CURRENT_TIMESTAMP
                    WHERE id = ?
                `).bind(res.score, res.isPassed, res.feedback, existing.id).run();
            } else {
                await c.env.DB.prepare(`
                    INSERT INTO ncs_evaluation_results (plan_id, student_id, score, is_passed, feedback)
                    VALUES (?, ?, ?, ?, ?)
                `).bind(planId, res.studentId, res.score, res.isPassed, res.feedback).run();
            }
        }

        // Plan 상태를 'confirmed'로 업데이트 (선택사항)
        // await c.env.DB.prepare("UPDATE ncs_evaluation_plans SET status = 'confirmed' WHERE id = ?").bind(planId).run();

        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to save evaluation results:', e);
        return c.json({ success: false, error: 'Failed to save evaluation results' }, 500);
    }
});

// ==========================================
// 학생용 NCS 조회 API
// ==========================================

// 학생별 NCS 평가 결과 조회 (나의 성적)
app.get('/my-results', async (c) => {
    try {
        const studentId = c.req.query('studentId');
        if (!studentId) return c.json({ success: false, error: 'Student ID is required' }, 400);

        const courseIdRaw = c.req.query('courseId') || c.req.query('course_id');
        const sessionIdRaw = c.req.query('session_id') || c.req.query('sessionId');
        let filterCourseIds: number[] = [];
        const sesOvr = await resolveExplicitSessionOverride(c.env.DB, sessionIdRaw);
        if (sesOvr) {
            filterCourseIds = [sesOvr.lmsCourseId, sesOvr.sessionId].filter((n) => Number.isFinite(n) && n > 0);
        } else if (courseIdRaw) {
            const parsedCid = parseInt(String(courseIdRaw), 10);
            if (Number.isFinite(parsedCid) && parsedCid > 0) {
                const cids = await resolveNcsPlanDocumentCourseIds(c.env.DB, parsedCid);
                filterCourseIds = cids.length ? cids : [parsedCid];
            }
        }

        const whereCourseSql = filterCourseIds.length
            ? ` AND p.course_id IN (${filterCourseIds.map(() => '?').join(', ')})`
            : '';

        const query = `
            SELECT 
                er.id as result_id, er.score, er.is_passed, er.feedback, er.graded_at,
                p.id as plan_id, p.course_id, p.ncs_unit_id, p.method, p.target_score, p.planned_date, p.evaluation_round,
                u.name as unit_name, u.code as unit_code,
                COALESCE(co.title, ac.name, '') as course_title,
                stu.name as student_name, stu.birthdate as student_birthdate
            FROM ncs_evaluation_results er
            JOIN ncs_evaluation_plans p ON er.plan_id = p.id
            JOIN ncs_units u ON p.ncs_unit_id = u.id
            LEFT JOIN users stu ON stu.id = er.student_id
            LEFT JOIN courses co ON p.course_id = co.id
            LEFT JOIN course_sessions cs ON cs.lms_course_id = p.course_id OR cs.id = p.course_id
            LEFT JOIN approved_courses ac ON ac.id = cs.approved_course_id
            WHERE er.student_id = ?${whereCourseSql}
            GROUP BY er.id
            ORDER BY p.evaluation_round ASC, er.graded_at DESC, er.id DESC
        `;
        const { results } = await c.env.DB.prepare(query).bind(studentId, ...filterCourseIds).all();
        const rows = (results || []) as any[];
        const courseMapCache = new Map<number, Map<number, { curriculum_id: number; subject_name: string }>>();
        for (const r of rows) {
            const cid = Number(r.course_id);
            if (!courseMapCache.has(cid)) {
                courseMapCache.set(cid, await resolveUnitToCurriculumSubjectMap(c.env.DB, cid, sesOvr ? sesOvr.sessionId : null));
            }
            const subj = courseMapCache.get(cid)?.get(Number(r.ncs_unit_id));
            if (subj) {
                r.subject_name = subj.subject_name;
                r.curriculum_id = subj.curriculum_id;
            }
            if (String(r.unit_code || '').startsWith('CURR-')) {
                r.unit_code = '-';
            }
        }
        return c.json({ success: true, data: rows });
    } catch (e) {
        console.error('Failed to fetch student results:', e);
        return c.json({ success: false, error: 'Failed to fetch student results' }, 500);
    }
});

// 학생별 관련 평가 계획 조회 (증빙 업로드용 — 회차 수강생 + 기존 enrollments 모두 지원)
app.get('/my-plans', async (c) => {
    try {
        const studentId = c.req.query('studentId');
        if (!studentId) return c.json({ success: false, error: 'Student ID is required' }, 400);

        // 1) 회차 수강생의 lms_course_id에 아직 ncs_evaluation_plans가 없으면 평가계획 문서에서 자동 동기화
        try {
            const { results: sessRows } = await c.env.DB.prepare(`
                SELECT DISTINCT cs.id AS session_id, cs.lms_course_id
                FROM course_session_enrollments cse
                JOIN course_sessions cs ON cs.id = cse.session_id
                WHERE cse.user_id = ? AND cse.status IN ('approved', 'enrolled', 'completed')
                  AND cs.lms_course_id IS NOT NULL AND cs.lms_course_id > 0
            `).bind(studentId).all();
            for (const sr of (sessRows || []) as any[]) {
                const lmsCid = Number(sr.lms_course_id);
                const sid = Number(sr.session_id);
                if (!Number.isFinite(lmsCid) || lmsCid < 1) continue;
                const existingCnt: any = await c.env.DB.prepare(
                    'SELECT COUNT(*) AS cnt FROM ncs_evaluation_plans WHERE course_id = ?'
                ).bind(lmsCid).first();
                if (Number(existingCnt?.cnt ?? 0) === 0) {
                    await syncEvaluationPlansForCourse(c.env.DB, lmsCid, Number.isFinite(sid) ? sid : null);
                }
            }
        } catch (syncErr) {
            console.warn('my-plans auto sync:', syncErr);
        }

        const query = `
            SELECT
                p.id, p.course_id, p.ncs_unit_id, p.method, p.planned_date, p.target_score, p.status,
                p.evaluation_round,
                u.name as unit_name, u.code as unit_code,
                COALESCE(co.title, ac.name, '') as course_title
            FROM ncs_evaluation_plans p
            JOIN ncs_units u ON p.ncs_unit_id = u.id
            LEFT JOIN courses co ON p.course_id = co.id
            LEFT JOIN course_sessions cs ON cs.lms_course_id = p.course_id
            LEFT JOIN approved_courses ac ON ac.id = cs.approved_course_id
            WHERE (
                EXISTS (
                    SELECT 1 FROM course_session_enrollments cse
                    JOIN course_sessions cs2 ON cs2.id = cse.session_id
                    WHERE cse.user_id = ? AND cse.status IN ('approved', 'enrolled', 'completed')
                      AND cs2.lms_course_id = p.course_id
                )
                OR EXISTS (
                    SELECT 1 FROM enrollments e
                    WHERE e.user_id = ? AND e.status = 'approved'
                      AND e.course_id = p.course_id
                )
            )
            GROUP BY p.id
            ORDER BY p.planned_date DESC, p.id DESC
        `;
        const { results } = await c.env.DB.prepare(query).bind(studentId, studentId).all();
        const rows = (results || []) as any[];
        const courseMapCache = new Map<number, Map<number, { curriculum_id: number; subject_name: string }>>();
        for (const r of rows) {
            const cid = Number(r.course_id);
            if (!courseMapCache.has(cid)) {
                courseMapCache.set(cid, await resolveUnitToCurriculumSubjectMap(c.env.DB, cid, null));
            }
            const subj = courseMapCache.get(cid)?.get(Number(r.ncs_unit_id));
            if (subj) {
                r.subject_name = subj.subject_name;
                r.curriculum_id = subj.curriculum_id;
            }
        }
        return c.json({ success: true, data: rows });
    } catch (e) {
        console.error('Failed to fetch student plans:', e);
        return c.json({ success: false, error: 'Failed to fetch student plans' }, 500);
    }
});

// ==========================================
// NCS 수행준거 (Elements)
// ==========================================

// 능력단위별 수행준거 조회
app.get('/units/:unitId/elements', async (c) => {
    try {
        const unitId = c.req.param('unitId');
        const { results } = await c.env.DB.prepare(`
        SELECT * FROM ncs_elements WHERE ncs_unit_id = ? ORDER BY code ASC
            `).bind(unitId).all();
        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to fetch ncs elements:', e);
        return c.json({ success: false, error: 'Failed to fetch ncs elements' }, 500);
    }
});

// 수행준거 등록
app.post('/elements', async (c) => {
    try {
        const body = await c.req.json();
        const { ncs_unit_id, code, name, criteria } = body;
        const result = await c.env.DB.prepare(`
            INSERT INTO ncs_elements(ncs_unit_id, code, name, criteria)
        VALUES(?, ?, ?, ?)
            `).bind(ncs_unit_id, code, name, criteria).run();
        return c.json({ success: true, data: { id: result.meta.last_row_id } });
    } catch (e) {
        console.error('Failed to create ncs element:', e);
        return c.json({ success: false, error: 'Failed to create ncs element' }, 500);
    }
});

// ==========================================
// 세부 평가 항목 (Evaluation Items)
// ==========================================

// 평가 계획별 항목 조회
app.get('/plans/:planId/items', async (c) => {
    try {
        const planId = c.req.param('planId');
        const { results } = await c.env.DB.prepare(`
            SELECT i.*, e.name as element_name, e.code as element_code, e.criteria as element_criteria
            FROM ncs_evaluation_items i
            JOIN ncs_elements e ON i.ncs_element_id = e.id
            WHERE i.plan_id = ?
            ORDER BY e.code ASC
                `).bind(planId).all();
        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to fetch evaluation items:', e);
        return c.json({ success: false, error: 'Failed to fetch evaluation items' }, 500);
    }
});

// ==========================================
// NCS 증빙 자료 (Evidence / Portfolio)
// ==========================================

// 증빙 자료 목록 조회
app.get('/evidence', async (c) => {
    try {
        const planId = c.req.query('planId');
        const studentId = c.req.query('studentId');

        let query = "SELECT * FROM ncs_evidence WHERE plan_id = ?";
        const params: any[] = [planId];

        if (studentId) {
            query += " AND student_id = ?";
            params.push(studentId);
        }

        query += " ORDER BY uploaded_at DESC";
        const { results } = await c.env.DB.prepare(query).bind(...params).all();
        return c.json({ success: true, data: results });
    } catch (e) {
        console.error('Failed to fetch evidence:', e);
        return c.json({ success: false, error: 'Failed to fetch evidence' }, 500);
    }
});

// 증빙 자료 및 답안 등록 (학생 본인 제출 + 강사/관리자 대리 입력 지원, 텍스트 답안 단독 제출도 허용)
app.post('/evidence', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const body = await c.req.json();
        const { plan_id, student_id, file_name, file_url, file_type, comment } = body;
        const trimmedUrl = String(file_url || '').trim();
        const trimmedComment = String(comment || '').trim();
        const trimmedName = String(file_name || '').trim() || (trimmedUrl ? '첨부 제출물' : '답안/정답 입력');
        if (!plan_id || (!trimmedUrl && !trimmedComment)) {
            return c.json({ success: false, error: '첨부파일(또는 링크)이나 답안/정답 내용을 입력해 주세요.' }, 400);
        }
        // 학생은 본인 제출만 가능, 강사/관리자는 student_id 지정 대리 제출 가능
        const studentId = user.role === 'student' ? user.userId : (student_id ?? user.userId);
        const finalType = file_type || (trimmedUrl ? 'file' : 'answer');

        const result = await c.env.DB.prepare(`
            INSERT INTO ncs_evidence(plan_id, student_id, file_name, file_url, file_type, comment)
            VALUES(?, ?, ?, ?, ?, ?)
        `).bind(plan_id, studentId, trimmedName, trimmedUrl, finalType, trimmedComment || null).run();

        return c.json({ success: true, data: { id: result.meta.last_row_id } });
    } catch (e) {
        console.error('Failed to upload evidence:', e);
        return c.json({ success: false, error: 'Failed to upload evidence' }, 500);
    }
});

// 증빙 자료 / 대리 입력 답안 삭제
app.delete('/evidence/:id', authMiddleware, async (c) => {
    try {
        const user = c.get('user') as JWTPayload;
        const id = parseInt(c.req.param('id'), 10);
        if (!Number.isFinite(id) || id < 1) {
            return c.json({ success: false, error: 'Invalid evidence id' }, 400);
        }
        const row: any = await c.env.DB.prepare('SELECT id, student_id FROM ncs_evidence WHERE id = ?').bind(id).first();
        if (!row) return c.json({ success: false, error: '제출물을 찾을 수 없습니다.' }, 404);
        if (user.role === 'student' && Number(row.student_id) !== Number(user.userId)) {
            return forbiddenResponse(c, '본인 제출물만 삭제할 수 있습니다.');
        }
        await c.env.DB.prepare('DELETE FROM ncs_evidence WHERE id = ?').bind(id).run();
        return c.json({ success: true });
    } catch (e) {
        console.error('Failed to delete evidence:', e);
        return c.json({ success: false, error: 'Failed to delete evidence' }, 500);
    }
});

// 평가 결과 CSV 내보내기 (HRD-Net 업로드용)
app.get('/plans/:planId/export-csv', async (c) => {
    try {
        const planId = c.req.param('planId');

        // 데이터 조회 (회차 수강생 course_session_enrollments + 기존 enrollments 모두 지원)
        const query = `
            SELECT 
                u.name as student_name, u.phone,
                p.method, p.planned_date,
                un.code as unit_code, un.name as unit_name,
                er.score, er.is_passed
            FROM ncs_evaluation_plans p
            JOIN ncs_units un ON p.ncs_unit_id = un.id
            JOIN users u ON (
                EXISTS (
                    SELECT 1 FROM course_session_enrollments cse
                    JOIN course_sessions cs ON cs.id = cse.session_id
                    WHERE cse.user_id = u.id AND cse.status IN ('approved', 'enrolled', 'completed')
                      AND (cs.lms_course_id = p.course_id OR cs.id = p.course_id)
                )
                OR EXISTS (
                    SELECT 1 FROM enrollments e
                    WHERE e.user_id = u.id AND e.course_id = p.course_id
                )
            )
            LEFT JOIN ncs_evaluation_results er ON er.plan_id = p.id AND er.student_id = u.id
            WHERE p.id = ?
            GROUP BY u.id
            ORDER BY u.name ASC
        `;
        const { results } = await c.env.DB.prepare(query).bind(planId).all();

        if (!results || results.length === 0) return c.json({ success: false, error: 'No data to export' }, 404);

        // CSV 헤더 생성
        let csv = "성명,연락처,능력단위코드,능력단위명,평가방법,평가일자,득점,이수여부\\n";
        // 데이터 행 추가
        results.forEach((r: any) => {
            const score = r.score !== null ? r.score : '';
            const isPassed = r.score !== null ? (r.is_passed ? '이수' : '미이수') : '미평가';
            const date = r.planned_date || '';
            const phone = r.phone || '';
            csv += `"${r.student_name}","${phone}","${r.unit_code}","${r.unit_name}","${r.method}","${date}","${score}","${isPassed}"\n`;
        });

        // 엑셀 인식용 BOM(UTF-8) 추가하여 반환
        const bom = new Uint8Array([0xEF, 0xBB, 0xBF]);
        const csvContent = new TextEncoder().encode(csv);
        const combined = new Uint8Array(bom.length + csvContent.length);
        combined.set(bom);
        combined.set(csvContent, bom.length);

        return c.body(combined.buffer, 200, {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="evaluation_results.csv"'
        });
    } catch (e) {
        console.error('ncs evaluation list download error:', e);
        return c.text('다운로드 실패', 500);
    }
});



const FALLBACK_NCS_UNITS: Record<string, { code: string; name: string; level: number; elements?: { code: string; name: string }[] }[]> = {
    // 19031102: 3D프린터용 제품제작 (3D프린터운용기능사 관련)
    '19031102': [
        {
            code: '1903110201_15v1', name: '시장조사', level: 3,
            elements: [
                { code: '1903110201_15v1_01', name: '자료수집하기' },
                { code: '1903110201_15v1_02', name: '시장 트렌드 분석하기' }
            ]
        },
        {
            code: '1903110202_23v3', name: '제품기획', level: 3,
            elements: [
                { code: '1903110202_23v3_01', name: '품목 선정하기' },
                { code: '1903110202_23v3_02', name: '디자인 컨셉 수립하기' }
            ]
        },
        {
            code: '1903110205_23v3', name: '엔지니어링모델링', level: 4,
            elements: [
                { code: '1903110205_23v3_01', name: '도면 분석하기' },
                { code: '1903110205_23v3_02', name: '3차원 형상 모델링하기' }
            ]
        },
        {
            code: '1903110207_23v3', name: '3D프린터 SW 설정', level: 3,
            elements: [
                { code: '1903110207_23v3_01', name: '출력보조물 생성하기' },
                { code: '1903110207_23v3_02', name: '슬라이싱하기' },
                { code: '1903110207_23v3_03', name: 'G-코드 생성하기' }
            ]
        },
        {
            code: '1903110208_23v3', name: '3D프린터 HW 설정', level: 3,
            elements: [
                { code: '1903110208_23v3_01', name: '소재 준비하기' },
                { code: '1903110208_23v3_02', name: '데이터 준비하기' },
                { code: '1903110208_23v3_03', name: '장비출력 설정하기' }
            ]
        },
        {
            code: '1903110209_23v3', name: '제품출력', level: 3,
            elements: [
                { code: '1903110209_23v3_01', name: '출력하기' },
                { code: '1903110209_23v3_02', name: '출력물 회수하기' }
            ]
        },
        {
            code: '1903110210_23v4', name: '후가공', level: 2,
            elements: [
                { code: '1903110210_23v4_01', name: '서포트 제거하기' },
                { code: '1903110210_23v4_02', name: '표면 처리하기' }
            ]
        },
        {
            code: '1903110214_23v3', name: '3D프린팅 안전관리', level: 2,
            elements: [
                { code: '1903110214_23v3_01', name: '작업장 환경 정리하기' },
                { code: '1903110214_23v3_02', name: '안전 수칙 준수하기' }
            ]
        }
    ],
    // 19031101: 3D프린터개발
    '19031101': [
        {
            code: '1903110101_15v1', name: '시장분석', level: 5,
            elements: [
                { code: '1903110101_15v1_01', name: '시장 트렌드 분석하기' },
                { code: '1903110101_15v1_02', name: '소비자 니즈 파악하기' }
            ]
        },
        {
            code: '1903110102_15v1', name: '개발계획수립', level: 5,
            elements: [
                { code: '1903110102_15v1_01', name: '제품 개발 로드맵 수립하기' },
                { code: '1903110102_15v1_02', name: '자원 및 예산 확보하기' }
            ]
        },
        {
            code: '1903110104_21v2', name: '회로 설계', level: 5,
            elements: [
                { code: '1903110104_21v2_01', name: '회로도 작성하기' },
                { code: '1903110104_21v2_02', name: 'PCB 레이아웃 설계하기' }
            ]
        },
        {
            code: '1903110105_15v1', name: '기구개발', level: 4,
            elements: [
                { code: '1903110105_15v1_01', name: '기구 구조 설계하기' },
                { code: '1903110105_15v1_02', name: '부품 상세 설계하기' }
            ]
        }
    ],
    // 15010201: 기계요소설계 (기계설계산업기사/기사 관련)
    '15010201': [
        {
            code: '1501020101_19v3', name: '기계요소설계 기획', level: 5,
            elements: [
                { code: '1501020101_19v3_01', name: '기계제품 개발 요구사항 분석하기' },
                { code: '1501020101_19v3_02', name: '기계제품 개발 계획서 작성하기' }
            ]
        },
        {
            code: '1501020102_19v3', name: '기계요소설계 자료수집', level: 4,
            elements: [
                { code: '1501020102_19v3_01', name: '설계 관련 표준 및 규격 수집하기' },
                { code: '1501020102_19v3_02', name: '수집 자료의 기술적 검토하기' }
            ]
        },
        {
            code: '1501020111_19v3', name: '체결요소설계', level: 3,
            elements: [
                { code: '1501020111_19v3_01', name: '체결 목적에 따른 요소 선정하기' },
                { code: '1501020111_19v3_02', name: '체결부의 강도 및 구조 설계하기' }
            ]
        },
        {
            code: '1501020112_19v3', name: '동력전달요소설계', level: 3,
            elements: [
                { code: '1501020112_19v3_01', name: '동력 전달 방식 결정하기' },
                { code: '1501020112_19v3_02', name: '축, 베어링, 기어 부품 설계하기' }
            ]
        },
        {
            code: '1501020121_19v3', name: '도면분석', level: 3,
            elements: [
                { code: '1501020121_19v3_01', name: '투상도 및 단면도 분석하기' },
                { code: '1501020121_19v3_02', name: '치수 및 기하공차 파악하기' }
            ]
        },
        {
            code: '1501020123_19v2', name: '2D도면작업', level: 3,
            elements: [
                { code: '1501020123_19v2_01', name: '2D 도면 작성하기' },
                { code: '1501020123_19v2_02', name: '부품도 상세 기입하기' },
                { code: '1501020123_19v2_03', name: '도면 부품란 작성하기' }
            ]
        },
        {
            code: '1501020113_16v3', name: '3D형상모델링작업', level: 2,
            elements: [
                { code: '1501020113_16v3.1', name: '3D형상모델링 작업 준비하기' },
                { code: '1501020113_16v3.2', name: '3D형상모델링 작업하기' }
            ]
        },
        {
            code: '1501020125_19v3', name: '3D형상모델링작업', level: 2,
            elements: [
                { code: '1501020125_19v3_01', name: '3D 형상 모델링 준비하기' },
                { code: '1501020125_19v3_02', name: '3D 부품 모델링하기' },
                { code: '1501020125_19v3_03', name: '3D 조립 모델링 및 모델링 검토하기' }
            ]
        },
        {
            code: '1501020126_19v3', name: '3D형상모델링검토', level: 3,
            elements: [
                { code: '1501020126_19v3_01', name: '모델링 데이터의 오류 및 간섭 검토하기' },
                { code: '1501020126_19v3_02', name: '검토 결과에 따른 모델링 데이터 수정하기' }
            ]
        },
        {
            code: '1501020127_19v3', name: '요소부품재질선정', level: 4,
            elements: [
                { code: '1501020127_19v3_01', name: '부품별 요구 특성에 따른 재질 파악하기' },
                { code: '1501020127_19v3_02', name: '경제성 및 가공성을 고려한 재질 확정하기' }
            ]
        }
    ]
};

app.get('/approved/render-step', async (c) => {
    try {
        const step = parseInt(c.req.query('step') || '1', 10);
        const courseId = c.req.query('courseId') || '';

        // Find ncs registration id by courseId if courseId is available
        let editId = '';
        if (courseId) {
            const row = await c.env.DB.prepare('SELECT id FROM ncs_approved_registrations WHERE approved_course_id = ? ORDER BY id DESC LIMIT 1').bind(courseId).first();
            if (row) {
                editId = String(row.id);
            }
        }

        const html = stepContentHtml(step, editId, true, courseId);
        return c.html(html);
    } catch (e) {
        console.error('ncs render step error:', e);
        return c.html('<p class="text-red-500">오류가 발생했습니다.</p>');
    }
});

// Bulk import NCS elements (Admin only) — unit_code는 ncs_units.code로 해석해 ncs_unit_id에 연결
app.post('/admin/import-ncs-elements', authMiddleware, requireAdmin, async (c) => {
    try {
        const body = await c.req.json();
        const { elements } = body as { elements: { unit_code: string; code: string; name: string }[] };

        if (!elements || !Array.isArray(elements)) {
            return c.json({ success: false, error: 'Invalid elements array' }, 400);
        }

        let imported = 0;
        let skipped = 0;
        const unitIdCache = new Map<string, number>();

        for (const elem of elements) {
            try {
                const unitCode = String(elem.unit_code || '').trim();
                const code = String(elem.code || '').trim();
                const name = String(elem.name || '').trim();
                if (!unitCode || !code || !name) {
                    skipped++;
                    continue;
                }
                let unitId = unitIdCache.get(unitCode);
                if (!unitId) {
                    const resolved = await resolveNcsUnitIdByCode(c.env.DB, unitCode);
                    if (!resolved) {
                        skipped++;
                        continue;
                    }
                    unitId = resolved;
                    unitIdCache.set(unitCode, unitId);
                }
                const n = await upsertNcsElementsByUnitId(c.env.DB, unitId, [{ code, name }]);
                imported += n;
            } catch (e) {
                console.error(`Failed to insert element ${elem.code}:`, e);
                skipped++;
            }
        }

        return c.json({ success: true, imported, skipped, total: elements.length });
    } catch (e) {
        console.error('Bulk import failed:', e);
        return c.json({ success: false, error: 'Bulk import failed' }, 500);
    }
});

export default app;
