/**
 * 개강서류 D31(수거용) / D32(배포용) — 직업능력개발훈련 오리엔테이션 자료
 * 외부 의존성 없이 Cloudflare Workers 환경에서 표준 OOXML(.docx) 문서를 생성합니다.
 * Microsoft Word 및 한컴오피스(한글/한워드)에서 바로 열어 자유롭게 편집·인쇄할 수 있습니다.
 */

export type OrientationUnitPeriod = {
  unit: number;
  start_date: string;
  end_date: string;
  training_days: number;
  allowed_absences: number;
};

export type OrientationAttendanceRules = {
  normal_time_label?: string;
  late_rule?: string;
  early_rule?: string;
  outing_rule?: string;
};

export type OrientationRegularEvalItem = {
  subject_name: string;
  ability_unit_label: string;
  ncs_type: string;
  method: string;
  eval_date: string;
};

export type OrientationEvaluationSchedule = {
  pre_assessment_date: string | null;
  basic_survey_date: string | null;
  satisfaction_surveys: { label: string; eval_date: string }[];
  regular_evaluations: OrientationRegularEvalItem[];
};

export type OrientationDocImage = {
  data: Uint8Array;
  ext: 'png' | 'jpg';
  /** 표시 너비(px, 96dpi 기준) */
  widthPx: number;
  /** 표시 높이(px, 96dpi 기준) */
  heightPx: number;
};

export type OrientationDocxInput = {
  /** true = D31(수거용: 확인 체크박스 + 서명란 포함), false = D32(배포용) */
  collect: boolean;
  institution_name: string;
  course_name: string;
  session_number: number | null;
  training_start_date: string | null;
  training_end_date: string | null;
  training_time_start: string | null;
  training_time_end: string | null;
  training_day_count: number | null;
  training_hour_count: number | null;
  daily_hours: number | null;
  contact_phone?: string | null;
  unit_periods: OrientationUnitPeriod[];
  attendance_rules: OrientationAttendanceRules;
  evaluation_schedule: OrientationEvaluationSchedule;
  images?: {
    logo?: OrientationDocImage | null;
    fireGuide?: OrientationDocImage | null;
    evacMap?: OrientationDocImage | null;
  };
};

// ============================================
// ZIP (STORE) 유틸리티
// ============================================

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function u16(n: number): Uint8Array {
  const b = new Uint8Array(2);
  b[0] = n & 0xff;
  b[1] = (n >>> 8) & 0xff;
  return b;
}

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  b[0] = n & 0xff;
  b[1] = (n >>> 8) & 0xff;
  b[2] = (n >>> 16) & 0xff;
  b[3] = (n >>> 24) & 0xff;
  return b;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((a, p) => a + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function zipStore(files: { name: string; data: Uint8Array }[]): ArrayBuffer {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = concatBytes([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(f.data.length),
      u32(f.data.length),
      u16(nameBytes.length),
      u16(0),
      nameBytes,
      f.data,
    ]);
    const central = concatBytes([
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(crc),
      u32(f.data.length),
      u32(f.data.length),
      u16(nameBytes.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      nameBytes,
    ]);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }

  const centralDir = concatBytes(centrals);
  const end = concatBytes([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(centralDir.length),
    u32(offset),
    u16(0),
  ]);

  const merged = concatBytes([...locals, centralDir, end]);
  return merged.buffer.slice(merged.byteOffset, merged.byteOffset + merged.byteLength) as ArrayBuffer;
}

// ============================================
// 이미지 바이너리 감지 헬퍼 (PNG / JPEG 매직바이트)
// ============================================

export function detectImageFormat(bytes: Uint8Array): 'png' | 'jpg' | null {
  if (!bytes || bytes.length < 16) return null;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'png';
  }
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    return 'jpg';
  }
  return null;
}

// ============================================
// 날짜 / 문자열 포맷터 (화면 인쇄본과 동일 규칙)
// ============================================

function xmlEsc(s: unknown): string {
  return String(s ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDotDate(d: string | null | undefined): string {
  if (!d) return '-';
  const s = String(d).slice(0, 10).replace(/-/g, '.');
  if (/^\d{4}\.\d{2}\.\d{2}$/.test(s)) return `${s}.`;
  return s;
}

function formatShortDot(d: string | null | undefined): string {
  const m = String(d || '')
    .slice(0, 10)
    .match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(d || '');
  return `${m[1].slice(2)}.${m[2]}.${m[3]}`;
}

function formatPledgeDate(d: string | null | undefined): string {
  if (!d) return '____ 년  __ 월 __ 일';
  const m = String(d)
    .slice(0, 10)
    .match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(d);
  return `${m[1]} 년  ${parseInt(m[2], 10)} 월 ${parseInt(m[3], 10)} 일`;
}

function formatTimeRange(start: string | null | undefined, end: string | null | undefined): string {
  const a = String(start || '').slice(0, 5);
  const b = String(end || '').slice(0, 5);
  if (a && b) return `${a} ~ ${b}`;
  return a || b || '-';
}

function courseNameWithSession(courseName: string, sessionNumber: number | null): string {
  const c = String(courseName || '').trim();
  const s = sessionNumber != null ? `${sessionNumber}차` : '';
  return [c, s].filter(Boolean).join(' + ');
}

// ============================================
// WordprocessingML 빌더
// ============================================

const BODY_WIDTH_DXA = 9960; // A4(11906) - 좌(1247) - 우(680) ≈ 9979

type RunSpec = {
  text?: string;
  rawXml?: string;
  bold?: boolean;
  sizePt?: number;
  color?: string;
};

type ParaOpts = {
  align?: 'left' | 'center' | 'right' | 'both';
  before?: number;
  after?: number;
  line?: number;
  indLeft?: number;
  keepNext?: boolean;
  leftAccentBar?: boolean;
  bottomBorderColor?: string;
  boxBorderColor?: string;
  fill?: string;
};

function buildRunXml(r: RunSpec): string {
  if (r.rawXml) return `<w:r>${r.rawXml}</w:r>`;
  const rPrParts: string[] = [
    `<w:rFonts w:ascii="맑은 고딕" w:hAnsi="맑은 고딕" w:eastAsia="맑은 고딕" w:cs="맑은 고딕"/>`,
  ];
  if (r.bold) {
    rPrParts.push('<w:b/>', '<w:bCs/>');
  }
  if (r.sizePt) {
    const halfPt = Math.round(r.sizePt * 2);
    rPrParts.push(`<w:sz w:val="${halfPt}"/>`, `<w:szCs w:val="${halfPt}"/>`);
  }
  if (r.color) {
    rPrParts.push(`<w:color w:val="${r.color.replace(/^#/, '').toUpperCase()}"/>`);
  }
  const rPr = `<w:rPr>${rPrParts.join('')}</w:rPr>`;
  const lines = String(r.text ?? '').split('\n');
  const tParts: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) tParts.push('<w:br/>');
    tParts.push(`<w:t xml:space="preserve">${xmlEsc(lines[i])}</w:t>`);
  }
  return `<w:r>${rPr}${tParts.join('')}</w:r>`;
}

function para(runs: RunSpec | RunSpec[] | string, opts: ParaOpts = {}): string {
  const list: RunSpec[] =
    typeof runs === 'string'
      ? [{ text: runs }]
      : Array.isArray(runs)
        ? runs
        : [runs];

  const pPr: string[] = [];
  if (opts.keepNext) pPr.push('<w:keepNext/>');
  if (opts.leftAccentBar) {
    pPr.push(
      `<w:pBdr><w:left w:val="single" w:sz="24" w:space="6" w:color="0F172A"/></w:pBdr>`
    );
  } else if (opts.boxBorderColor) {
    const c = opts.boxBorderColor.replace(/^#/, '').toUpperCase();
    pPr.push(
      `<w:pBdr>` +
        `<w:top w:val="single" w:sz="6" w:space="4" w:color="${c}"/>` +
        `<w:left w:val="single" w:sz="6" w:space="6" w:color="${c}"/>` +
        `<w:bottom w:val="single" w:sz="6" w:space="4" w:color="${c}"/>` +
        `<w:right w:val="single" w:sz="6" w:space="6" w:color="${c}"/>` +
        `</w:pBdr>`
    );
  } else if (opts.bottomBorderColor) {
    const c = opts.bottomBorderColor.replace(/^#/, '').toUpperCase();
    pPr.push(`<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="${c}"/></w:pBdr>`);
  }
  if (opts.fill) {
    pPr.push(`<w:shd w:val="clear" w:color="auto" w:fill="${opts.fill.replace(/^#/, '').toUpperCase()}"/>`);
  }
  const before = opts.before ?? 0;
  const after = opts.after ?? 50;
  const line = opts.line ?? 276;
  pPr.push(`<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>`);
  if (opts.indLeft) {
    pPr.push(`<w:ind w:left="${opts.indLeft}"/>`);
  }
  if (opts.align && opts.align !== 'left') {
    pPr.push(`<w:jc w:val="${opts.align}"/>`);
  }

  return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${list.map(buildRunXml).join('')}</w:p>`;
}

function h2(title: string): string {
  return para(
    { text: title, bold: true, sizePt: 11, color: '0F172A' },
    { before: 140, after: 70, keepNext: true, leftAccentBar: true }
  );
}

function h3(title: string): string {
  return para(
    { text: title, bold: true, sizePt: 9.5, color: '111827' },
    { before: 100, after: 50, keepNext: true }
  );
}

function bodyLine(text: string, opts: { indent?: boolean; bold?: boolean } = {}): string {
  return para(
    { text, bold: opts.bold, sizePt: 9.5, color: '111111' },
    { before: 0, after: 45, indLeft: opts.indent ? 200 : undefined }
  );
}

function confirmCheckLine(): string {
  return para(
    [
      { text: '상기내용에 대하여 안내 받았으며 내용을 확인하였습니다. 확인  ', bold: true, sizePt: 9.5 },
      { text: '□', bold: true, sizePt: 12 },
    ],
    { before: 50, after: 90 }
  );
}

function inlineImageDrawingXml(rId: string, docPrId: number, name: string, widthPx: number, heightPx: number): string {
  const cx = Math.round(widthPx * 9525);
  const cy = Math.round(heightPx * 9525);
  return (
    `<w:drawing>` +
    `<wp:inline distT="0" distB="0" distL="0" distR="0">` +
    `<wp:extent cx="${cx}" cy="${cy}"/>` +
    `<wp:effectExtent l="0" t="0" r="0" b="0"/>` +
    `<wp:docPr id="${docPrId}" name="${xmlEsc(name)}"/>` +
    `<wp:cNvGraphicFramePr>` +
    `<a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/>` +
    `</wp:cNvGraphicFramePr>` +
    `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">` +
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<pic:nvPicPr>` +
    `<pic:cNvPr id="${docPrId}" name="${xmlEsc(name)}"/>` +
    `<pic:cNvPicPr/>` +
    `</pic:nvPicPr>` +
    `<pic:blipFill>` +
    `<a:blip r:embed="${rId}"/>` +
    `<a:stretch><a:fillRect/></a:stretch>` +
    `</pic:blipFill>` +
    `<pic:spPr>` +
    `<a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>` +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    `</pic:spPr>` +
    `</pic:pic>` +
    `</a:graphicData>` +
    `</a:graphic>` +
    `</wp:inline>` +
    `</w:drawing>`
  );
}

type CellSpec = {
  text?: string;
  paragraphsXml?: string;
  align?: 'left' | 'center' | 'right';
  bold?: boolean;
  fill?: string;
  sizePt?: number;
  color?: string;
  colSpan?: number;
  vMerge?: 'restart' | 'continue';
};

type TableOpts = {
  headerRows?: number;
  borderColor?: string;
  borderless?: boolean;
  bottomOnlyBorderColor?: string;
  cellPadVert?: number;
  cellPadHoriz?: number;
};

function buildTable(colWidths: number[], rows: CellSpec[][], opts: TableOpts = {}): string {
  const totalWidth = colWidths.reduce((a, b) => a + b, 0);
  const borderColor = (opts.borderColor || '222222').replace(/^#/, '').toUpperCase();
  let bordersXml = '';
  if (opts.borderless) {
    if (opts.bottomOnlyBorderColor) {
      const bc = opts.bottomOnlyBorderColor.replace(/^#/, '').toUpperCase();
      bordersXml =
        `<w:tblBorders>` +
        `<w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:bottom w:val="single" w:sz="6" w:space="0" w:color="${bc}"/>` +
        `<w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `</w:tblBorders>`;
    } else {
      bordersXml =
        `<w:tblBorders>` +
        `<w:top w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:left w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:bottom w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:right w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:insideH w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `<w:insideV w:val="none" w:sz="0" w:space="0" w:color="auto"/>` +
        `</w:tblBorders>`;
    }
  } else {
    bordersXml =
      `<w:tblBorders>` +
      `<w:top w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/>` +
      `<w:left w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/>` +
      `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/>` +
      `<w:right w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/>` +
      `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/>` +
      `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="${borderColor}"/>` +
      `</w:tblBorders>`;
  }

  const padV = opts.cellPadVert ?? 65;
  const padH = opts.cellPadHoriz ?? 90;
  const tblPr =
    `<w:tblPr>` +
    `<w:tblW w:w="${totalWidth}" w:type="dxa"/>` +
    `<w:tblLayout w:type="fixed"/>` +
    bordersXml +
    `<w:tblCellMar>` +
    `<w:top w:w="${padV}" w:type="dxa"/>` +
    `<w:left w:w="${padH}" w:type="dxa"/>` +
    `<w:bottom w:w="${padV}" w:type="dxa"/>` +
    `<w:right w:w="${padH}" w:type="dxa"/>` +
    `</w:tblCellMar>` +
    `</w:tblPr>`;

  const tblGrid = `<w:tblGrid>${colWidths.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>`;
  const headerCount = opts.headerRows ?? 0;

  const trList = rows.map((row, rIdx) => {
    const trPrParts = ['<w:cantSplit/>'];
    if (rIdx < headerCount) trPrParts.push('<w:tblHeader/>');
    const trPr = `<w:trPr>${trPrParts.join('')}</w:trPr>`;

    let colCursor = 0;
    const tcList = row.map((cell) => {
      const span = Math.max(1, cell.colSpan || 1);
      let cellWidth = 0;
      for (let k = 0; k < span; k++) {
        cellWidth += colWidths[colCursor + k] || 1000;
      }
      colCursor += span;

      const tcPrParts: string[] = [`<w:tcW w:w="${cellWidth}" w:type="dxa"/>`];
      if (span > 1) tcPrParts.push(`<w:gridSpan w:val="${span}"/>`);
      if (cell.vMerge === 'restart') tcPrParts.push('<w:vMerge w:val="restart"/>');
      else if (cell.vMerge === 'continue') tcPrParts.push('<w:vMerge/>');
      if (cell.fill) {
        tcPrParts.push(
          `<w:shd w:val="clear" w:color="auto" w:fill="${cell.fill.replace(/^#/, '').toUpperCase()}"/>`
        );
      }
      tcPrParts.push('<w:vAlign w:val="center"/>');

      let contentXml = cell.paragraphsXml || '';
      if (!contentXml) {
        if (cell.vMerge === 'continue') {
          contentXml = para('', { before: 0, after: 0, line: 240 });
        } else {
          contentXml = para(
            {
              text: cell.text ?? '',
              bold: cell.bold,
              sizePt: cell.sizePt ?? 8.5,
              color: cell.color || '111111',
            },
            {
              align: cell.align || 'center',
              before: 0,
              after: 0,
              line: 250,
            }
          );
        }
      }

      return `<w:tc><w:tcPr>${tcPrParts.join('')}</w:tcPr>${contentXml}</w:tc>`;
    });

    return `<w:tr>${trPr}${tcList.join('')}</w:tr>`;
  });

  return `<w:tbl>${tblPr}${tblGrid}${trList.join('')}</w:tbl>`;
}

function thCell(text: string, extra: Partial<CellSpec> = {}): CellSpec {
  return {
    text,
    bold: true,
    fill: 'F3F4F6',
    align: 'center',
    sizePt: 8.5,
    ...extra,
  };
}

function tdCell(text: string, align: 'left' | 'center' | 'right' = 'center', extra: Partial<CellSpec> = {}): CellSpec {
  return {
    text,
    align,
    sizePt: 8.5,
    ...extra,
  };
}

// ============================================
// 메인 오리엔테이션 .docx 생성 함수
// ============================================

export function buildOrientationDocx(input: OrientationDocxInput): ArrayBuffer {
  const enc = new TextEncoder();
  const collect = !!input.collect;
  const instName = input.institution_name || '와우쓰리디(WOW3D) 홍대센터';
  const periodDot = `${formatDotDate(input.training_start_date)} ~ ${formatDotDate(input.training_end_date)}`;
  const fullCourseLabel = courseNameWithSession(input.course_name, input.session_number);

  const units = Array.isArray(input.unit_periods) ? input.unit_periods : [];
  const dayCount =
    input.training_day_count ||
    units.reduce((acc, u) => acc + (u.training_days || 0), 0) ||
    0;
  const hourCount = input.training_hour_count || 0;

  let dailyHours = Number(input.daily_hours || 0);
  if (!dailyHours && dayCount > 0 && hourCount > 0) {
    dailyHours = Math.round((hourCount / dayCount) * 10) / 10;
  }
  if (!dailyHours && input.training_time_start && input.training_time_end) {
    dailyHours = 4;
  }
  const stipendRate = dailyHours >= 5 ? 5800 : 2500;
  const stipendCap = dailyHours >= 5 ? 116000 : 50000;
  const contact = input.contact_phone || '02-3144-3137';
  const rules = input.attendance_rules || {};

  // 이미지 관계 및 미디어 파트 구성
  const mediaFiles: { name: string; data: Uint8Array }[] = [];
  const relsEntries: string[] = [
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ];
  let hasPng = false;
  let hasJpg = false;
  let nextDrawingId = 1;

  function registerImage(key: string, img?: OrientationDocImage | null): { rId: string; drawingId: number } | null {
    if (!img || !img.data || !img.data.length) return null;
    const detected = detectImageFormat(img.data) || img.ext;
    if (detected === 'png') hasPng = true;
    else hasJpg = true;
    const filename = `${key}.${detected}`;
    const rId = `rId_${key}`;
    mediaFiles.push({ name: `word/media/${filename}`, data: img.data });
    relsEntries.push(
      `<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${filename}"/>`
    );
    return { rId, drawingId: nextDrawingId++ };
  }

  const logoReg = registerImage('logo', input.images?.logo);
  const fireReg = registerImage('fire_guide', input.images?.fireGuide);
  const evacReg = registerImage('evac_map', input.images?.evacMap);

  const blocks: string[] = [];

  // 1) 상단 브랜드 헤더 (로고 + 기관명)
  if (logoReg && input.images?.logo) {
    const logoImg = input.images.logo;
    const logoXml = inlineImageDrawingXml(logoReg.rId, logoReg.drawingId, '기관 로고', logoImg.widthPx, logoImg.heightPx);
    blocks.push(
      buildTable(
        [1860, BODY_WIDTH_DXA - 1860],
        [
          [
            {
              paragraphsXml: para({ rawXml: logoXml }, { align: 'left', before: 0, after: 40 }),
            },
            {
              paragraphsXml: para(
                { text: instName, bold: true, sizePt: 10.5, color: '334155' },
                { align: 'left', before: 0, after: 40 }
              ),
            },
          ],
        ],
        { borderless: true, bottomOnlyBorderColor: 'E2E8F0', cellPadVert: 40, cellPadHoriz: 40 }
      )
    );
  } else {
    blocks.push(
      para(
        { text: instName, bold: true, sizePt: 11, color: '334155' },
        { before: 0, after: 80, bottomBorderColor: 'E2E8F0' }
      )
    );
  }

  // 교육기간 배너
  blocks.push(
    para(
      [
        { text: '교육기간   ', bold: true, sizePt: 9.5, color: '64748B' },
        { text: periodDot, bold: true, sizePt: 9.5, color: '0F172A' },
      ],
      { align: 'center', before: 80, after: 120, boxBorderColor: 'E2E8F0', fill: 'F8FAFC' }
    )
  );

  // 문서 제목 & 훈련과정명
  blocks.push(
    para(
      {
        text: `직업능력개발훈련 오리엔테이션 자료 (${collect ? '수거용' : '배포용'})`,
        bold: true,
        sizePt: 15.5,
        color: '111111',
      },
      { align: 'center', before: 40, after: 60 }
    )
  );
  blocks.push(
    para(
      { text: `훈련과정명 : ${fullCourseLabel}`, bold: true, sizePt: 10, color: '222222' },
      { align: 'center', before: 0, after: 140 }
    )
  );

  // ============================================
  // [섹션 1] 출결기준
  // ============================================
  blocks.push(h2('출결기준'));
  blocks.push(
    bodyLine(
      `○ 훈련기간이 ${periodDot} 총 ${dayCount || '-'}일 ${hourCount || '-'}시간 수업으로 훈련(일)의 100분의 80%이상 출석하셔야 수료가 되는 과정입니다.`
    )
  );

  const unitTableRows: CellSpec[][] = [
    [thCell('단위기간'), thCell('훈련기간'), thCell('총수업일수(인정결석일)'), thCell('비고')],
  ];
  if (units.length > 0) {
    for (const u of units) {
      unitTableRows.push([
        tdCell(`${u.unit}단위`),
        tdCell(`${formatShortDot(u.start_date)} ~ ${formatShortDot(u.end_date)}`),
        tdCell(`${u.training_days}일 ( ${u.allowed_absences}일 )`),
        tdCell('지각 또는 조퇴 1회'),
      ]);
    }
  } else {
    unitTableRows.push([
      tdCell('1단위'),
      tdCell(`${formatShortDot(input.training_start_date)} ~ ${formatShortDot(input.training_end_date)}`),
      tdCell(`${dayCount || ''}일`),
      tdCell('지각 또는 조퇴 1회'),
    ]);
  }
  blocks.push(buildTable([1400, 3260, 3300, 2000], unitTableRows, { headerRows: 1 }));
  blocks.push(para('', { before: 0, after: 40, line: 120 }));

  blocks.push(
    bodyLine(
      '○ 지각, 조퇴 또는 외출 3회는 1일 결석 처리됩니다. 조퇴 또는 외출로 인하여 출석시간이 1일 소정훈련시간의 100분의 50미만인 경우 결석처리 됩니다.'
    )
  );

  blocks.push(
    buildTable(
      [1700, BODY_WIDTH_DXA - 1700],
      [
        [
          thCell('정상수업시간'),
          tdCell(
            rules.normal_time_label || formatTimeRange(input.training_time_start, input.training_time_end),
            'left'
          ),
        ],
        [thCell('지 각'), tdCell(rules.late_rule || '', 'left')],
        [thCell('조 퇴'), tdCell(rules.early_rule || '', 'left')],
        [thCell('외 출'), tdCell(rules.outing_rule || '', 'left')],
      ]
    )
  );
  blocks.push(para('', { before: 0, after: 40, line: 120 }));

  blocks.push(
    bodyLine(
      '○ 총 훈련시간이 10일 이상의 훈련의 경우 훈련과 관련한 시험, 면접, 결혼, 사망, 출산 등의 사유로 훈련을 받지 못하는 경우 [출석인정일수]에 따라 훈련을 받은 것으로 인정됩니다.'
    )
  );
  blocks.push(h3('출석인정일수'));
  blocks.push(
    buildTable(
      [1900, BODY_WIDTH_DXA - 1900 - 1300, 1300],
      [
        [thCell('구 분'), thCell('대 상'), thCell('일 수')],
        [
          tdCell('훈련 및 시험, 공민원'),
          tdCell(
            '예비군훈련, 민방위훈련, 징병검사, 취업/훈련관련시험(자격증), 입사시험(면접), 기능경기대회 출전, 선거권(기타 공인권)행사',
            'left'
          ),
          tdCell('소요일수'),
        ],
        [tdCell('결혼'), tdCell('본인 5일 / 자녀 1일', 'left'), tdCell('해당일수')],
        [
          tdCell('사망'),
          tdCell('배우자·본인 및 배우자의 부모 5일 / 조부모·외조부모 2일 / 자녀와 그 배우자 2일 / 형제자매 1일', 'left'),
          tdCell('해당일수'),
        ],
        [tdCell('출산'), tdCell('배우자', 'left'), tdCell('5일')],
        [
          tdCell('질병/입원'),
          tdCell(
            '본인, 자녀 (진단서·진료확인서·입원확인서·질병확인서 증빙가능)\n※ 처방전, 약국봉투, 영수증, 건강검진은 인정되지 않음',
            'left'
          ),
          tdCell('단위기간의\n10%'),
        ],
      ],
      { headerRows: 1 }
    )
  );
  blocks.push(para('', { before: 0, after: 40, line: 120 }));

  blocks.push(
    bodyLine(
      '○ 질병 등 불가피한 사유 없이 해당 훈련과정을 수료하지 않거나 중도탈락 또는 제적된 경우에는 계좌 지원한도에서 1회차는 20만원(훈련비별도), 2회차에는 50만원(훈련비별도), 3회차에는 100만원(훈련비별도)이 차감됩니다.(단, 부정출결, 부정발급 시 전액 차감)'
    )
  );
  if (collect) blocks.push(confirmCheckLine());

  // ============================================
  // [섹션 2] 출결체크
  // ============================================
  blocks.push(h2('출결체크'));
  blocks.push(
    bodyLine('○ 훈련생은 훈련일마다 훈련과정 시작과 종료시에 국민내일배움카드/QR/비콘을 사용하여 출석체크를 하여야 합니다.')
  );
  blocks.push(
    bodyLine('○ 카드로 입실시 카드로 퇴실, QR로 입실시 QR로 퇴실, 비콘으로 입실시 비콘으로 퇴실 하여야 합니다.')
  );
  blocks.push(bodyLine('○ 아래와 같은 훈련생 부주의로 인한 경우 당일 훈련은 결석처리 됩니다.'));
  blocks.push(
    bodyLine(
      '- 훈련과정의 시작(입실)만 체크하고 종료(퇴실)는 체크하지 않은 경우 또는 시작(입실)은 체크하지 않고, 종료(퇴실)만 체크한 경우',
      { indent: true }
    )
  );
  blocks.push(bodyLine('○ 복수 훈련과정을 동시에 수강하는 경우 훈련과정별로 입실과 퇴실을 각각 체크해야 출석으로 인정됩니다.'));
  blocks.push(
    bodyLine(
      '○ 교육생의 카드분실/파손, 휴대폰의 분실 및 파손 등의 사유 또는 출결관리시스템의 고장 등으로 출석체크를 할 수 없는 경우 담당자에게 문의하여 직권입력요청대장에 사유 및 시간을 기재 후 입/퇴실 시 본인 이름을 정자로 서명하셔야 출석으로 인정됩니다.'
    )
  );
  blocks.push(
    bodyLine('○ 외출을 할 때에도 담당자에게 문의하여 직권입력요청대장에 사유 및 시간을 기재 후 본인 이름을 정자로 서명하셔야 합니다.')
  );

  // ============================================
  // [섹션 3] 훈련장려금
  // ============================================
  blocks.push(h2('훈련장려금'));
  blocks.push(h3('기 준'));
  blocks.push(
    bodyLine(
      '○ 총 수업시간이 140시간 이상의 수업의 경우 실업자 및 근로장려금 수급자/무급휴직자와, 140시간 미만의 수업은 국민취업지원제도, 취성패1 참여자에 대해서만 지급이 됩니다.'
    )
  );
  blocks.push(bodyLine('○ 단위기간 소정출석일수의 80%이상을 출석시 단위기간별로 훈련장려금을 지원받을 수 있습니다.'));
  blocks.push(
    bodyLine(
      '○ 1일 훈련시간이 5시간 미만은 1일 기준액 2,500원(월 50,000원 한도), 1일 훈련시간이 5시간 이상은 1일 기준액 5,800원(월 116,000원 한도)으로 단위기간 중 출석한 일수를 곱한 금액을 지원합니다.'
    )
  );
  blocks.push(
    bodyLine(`○ 본 과정 기준액: 1일 ${stipendRate.toLocaleString('ko-KR')}원 (월 ${stipendCap.toLocaleString('ko-KR')}원 한도)`)
  );
  blocks.push(
    bodyLine(
      '○ 훈련장려금 및 훈련장려금 추가비용은 확정된 날(훈련 종료일이 해당 월 초일부터 15일까지인 경우에는 다음 달 초일부터 3일 이내에 산정하고, 훈련종료일이 해당 월 16일부터 말일까지인 경우에는 다음달 16일부터 3일 이내에 마감하여 산정한다.)로부터 15일 이내에 직업능력개발계좌 카드와 연계된 본인의 은행 계좌로 입금됩니다.'
    )
  );

  const stipendUnits =
    units.length > 0
      ? units
      : [
          {
            unit: 1,
            start_date: input.training_start_date || '',
            end_date: input.training_end_date || '',
            training_days: dayCount,
            allowed_absences: 0,
          },
        ];
  const stipendTableRows: CellSpec[][] = [
    [thCell('단위기간'), thCell('훈련기간'), thCell('수업일수'), thCell('신청기간'), thCell('지급일'), thCell('지급금액')],
    ...stipendUnits.map((u) => [
      tdCell(`${u.unit}단위`),
      tdCell(`${formatShortDot(u.start_date)} ~ ${formatShortDot(u.end_date)}`),
      tdCell(`${u.training_days || ''}일`),
      tdCell('단위 종료 후\n신청 안내'),
      tdCell('신청 후\n약 2주'),
      tdCell(`출석일수×${stipendRate.toLocaleString('ko-KR')}원`),
    ]),
  ];
  blocks.push(buildTable([1100, 2660, 1100, 1500, 1400, 2200], stipendTableRows, { headerRows: 1 }));
  blocks.push(para('', { before: 0, after: 40, line: 120 }));

  blocks.push(bodyLine('○ 복수의 훈련과정을 동시에 수강하여 훈련수강일이 겹치는 날의 교통비 또는 식비는 1일 기준액만 지급합니다.'));
  blocks.push(bodyLine('○ 훈련장려금을 지원하지 아니한 경우'));
  blocks.push(bodyLine('- 훈련 중 취업 또는 창업한 이후에도 해당 계좌적합훈련과정을 계속 수강하는 사람', { indent: true }));
  blocks.push(
    bodyLine(
      '- 구직급여를 지급받는 사람 다만, 구직급여 지급기간이 종료한 경우 종료일 다음날부터는 지원 받을 수 있습니다',
      { indent: true }
    )
  );
  blocks.push(
    bodyLine('- 수강평 입력기간 내에 직업능력개발훈련정보망(고용24)을 통해 수강평을 입력하지 않은 사람', { indent: true })
  );
  if (collect) blocks.push(confirmCheckLine());

  // ============================================
  // [섹션 4] 훈련수강평 입력
  // ============================================
  blocks.push(h2('훈련수강평 입력'));
  blocks.push(
    bodyLine(
      '○ 훈련생은 과정을 수료하거나 수강을 포기한 경우에 익일부터 30일 이내에 직업능력개발훈련정보망(고용24)을 통하여 해당 훈련과정에 대한 수강평을 입력하여야 합니다. (훈련장려금 지급대상자의 경우 신청기간까지는 수강평을 입력하여야 마지막 단위기간의 훈련장려금을 받을 수 있습니다.)'
    )
  );
  blocks.push(bodyLine('www.work24.go.kr → 로그인 → My 서비스 → 훈련생수강평가', { indent: true }));
  if (collect) blocks.push(confirmCheckLine());

  // ============================================
  // [섹션 5] 훈련과정 수강
  // ============================================
  blocks.push(h2('훈련과정 수강'));
  blocks.push(bodyLine('○ 훈련과정 수강 중에 취업 또는 창업한 경우에도 해당 훈련과정의 훈련종료일까지 계속 수강할 수 있습니다.'));
  if (collect) blocks.push(confirmCheckLine());

  // ============================================
  // [섹션 6] 제 적
  // ============================================
  blocks.push(h2('제 적'));
  blocks.push(bodyLine('○ 단위기간의 100분의 50을 초과하여 결석하는 훈련생'));
  blocks.push(bodyLine('○ 총 소정훈련일수의 100분의 20을 초과하여 결석하는 훈련생'));
  blocks.push(
    bodyLine('○ 수강태도가 매우 불량하여 계속하여 훈련대상으로 인정하면 해당 훈련과정을 정상적으로 운영할 수 없다고 판단되는 경우')
  );
  blocks.push(bodyLine('○ 대리출석 체크 또는 대리수강을 한 경우 (대리체크를 한 훈련생과 부탁한 훈련생 모두 해당)'));
  blocks.push(bodyLine('○ 훈련기관 및 교사에게 행선지를 밝히지 않고 무단 외출 및 조퇴시 경고 후 누적시 제적처리'));
  if (collect) blocks.push(confirmCheckLine());

  // ============================================
  // [섹션 7] 취업 및 자격증 취득
  // ============================================
  blocks.push(h2('취업 및 자격증 취득'));
  blocks.push(
    bodyLine(
      '○ 본원은 훈련생이 해당 훈련직종과 관련있는 분야에 취업할 수 있도록 훈련종료일부터 6개월동안 밴드/오픈채팅방에서 고용정보 제공 및 취업알선 등을 지원합니다.'
    )
  );
  blocks.push(
    bodyLine(
      '○ 교육수강 중 또는 교육수료 후 취업시에는 담당선생님에게 통보 후 취업관련서류를 본원에 반드시 제출하여야 합니다. 예)재직증명서, 근로계약서, 취업확인서, 사업자등록증 등'
    )
  );
  blocks.push(
    bodyLine(
      '※ 교육수강 중이나, 교육후 취업시 고용보험 가입일이 수강일 이후로 적용되어야 하며, 수강일 이전으로 소급적용 될 경우 부정수급이 되는 점 유의하시기 바랍니다.'
    )
  );
  blocks.push(bodyLine('○ 자격증 취득시에는 담당선생님에게 통보 후 자격증사본을 본원에 반드시 제출하여야 합니다.'));
  if (collect) blocks.push(confirmCheckLine());

  // ============================================
  // [섹션 8] 제증명 발급
  // ============================================
  blocks.push(h2('제증명 발급'));
  blocks.push(bodyLine('○ 소정훈련일수의 100분의 80이상을 출석한 훈련생에게 수료증이 발급됩니다.'));
  blocks.push(
    bodyLine('○ 실업급여를 받고 계신 교육생은 본원에서 발급하는 교육수강증명서로 구직활동 등 노력을 대신 할 수 있습니다.')
  );

  // ============================================
  // [섹션 9] 평가일정
  // ============================================
  blocks.push(h2('평가일정'));
  blocks.push(bodyLine('○ 훈련생은 훈련 중 교육과정의 훈련일정 중 평가일정에 맞추어 평가에 참여하여야 합니다.'));
  blocks.push(h3('1. 사전평가 및 설문조사'));

  const evSched = input.evaluation_schedule || {
    pre_assessment_date: null,
    basic_survey_date: null,
    satisfaction_surveys: [],
    regular_evaluations: [],
  };
  const preDate = formatDotDate(evSched.pre_assessment_date || input.training_start_date);
  const basicDate = formatDotDate(evSched.basic_survey_date || input.training_start_date);
  const surveys = Array.isArray(evSched.satisfaction_surveys) ? evSched.satisfaction_surveys : [];
  const preSurveyRows: CellSpec[][] = [
    [thCell('평가방법'), thCell('평가일')],
    [tdCell('객관식시험(사전평가)'), tdCell(preDate)],
    [tdCell('기초설문조사(자가진단)'), tdCell(basicDate)],
    ...(surveys.length > 0
      ? surveys.map((sv) => [
          tdCell(sv.label || '교과목 만족도조사'),
          tdCell(sv.eval_date ? formatDotDate(sv.eval_date) : '과정 일정에 따라 실시'),
        ])
      : [[tdCell('교과목 만족도조사'), tdCell('과정 일정에 따라 실시')]]),
  ];
  blocks.push(buildTable([BODY_WIDTH_DXA - 2400, 2400], preSurveyRows, { headerRows: 1 }));
  blocks.push(para('', { before: 0, after: 40, line: 120 }));

  blocks.push(h3('2. 정기평가'));
  const regs = Array.isArray(evSched.regular_evaluations) ? evSched.regular_evaluations : [];
  const regTableRows: CellSpec[][] = [
    [thCell('교과목'), thCell('능력단위/단원'), thCell('NCS'), thCell('평가방법'), thCell('평가일')],
    ...(regs.length > 0
      ? regs.map((ev) => [
          tdCell(ev.subject_name || ''),
          tdCell(ev.ability_unit_label || ''),
          tdCell(ev.ncs_type || ''),
          tdCell(ev.method || ''),
          tdCell(ev.eval_date ? formatDotDate(ev.eval_date) : '-'),
        ])
      : [
          [
            tdCell(
              '※ 교과목·능력단위·평가일은 회차 시간표·평가계획에 따라 운영하며, OT 당일 별도 안내합니다.',
              'left',
              { colSpan: 5 }
            ),
          ],
        ]),
  ];
  blocks.push(buildTable([2660, 3100, 900, 1700, 1600], regTableRows, { headerRows: 1 }));
  blocks.push(para('', { before: 0, after: 40, line: 120 }));
  if (collect) blocks.push(confirmCheckLine());

  // ============================================
  // [섹션 10] 환불규정
  // ============================================
  blocks.push(h2('환불규정'));
  blocks.push(bodyLine('○ 수업개시전: 교육청 교습비 반환기준 [제18조 제2항 제3호의 반환사유]에 의거하여 전액 취소 후 결제'));
  blocks.push(bodyLine('○ 수업개시후'));
  blocks.push(bodyLine('- 수강철회 기간이내: [수업시간 × 단위수업료]를 본인이 부담후 수강철회 가능', { indent: true }));
  blocks.push(
    bodyLine('- 자부담이 없는 경우도 국비지원을 철회하는 것이므로 교육비를 본인이 전액 부담하여야 합니다.', { indent: true })
  );
  blocks.push(
    bodyLine('- 수강철회 기간이후: 교육청 교습비 반환기준 [제18조 제2항 제3호의 반환사유]에 의거하여 환불', { indent: true })
  );
  blocks.push(
    bodyLine(
      '○ 교재는 총 훈련일수의 80% 이수를 조건으로 무료지급하나, 그 이전에 수강철회, 중도탈락, 개인사유로 인한 수업과정 이수를 못할 경우 교재비를 부담해야 합니다.'
    )
  );
  blocks.push(h3('교습비등 반환기준 게시표'));
  blocks.push(
    buildTable(
      [2780, 2780, BODY_WIDTH_DXA - 5560],
      [
        [thCell('구 분'), thCell('반환사유 발생일'), thCell('반환금액')],
        [
          tdCell('제18조제2항제1호 및 제2호', 'left'),
          tdCell('교습을 할 수 없거나 교습 장소를 제공할 수 없게 된 날', 'left'),
          tdCell('이미 납부한 교습비등을 일할 계산한 금액', 'left'),
        ],
        [
          tdCell('제18조제2항제3호\n(교습기간 1개월 이내)', 'left', { vMerge: 'restart' }),
          tdCell('교습 시작 전', 'left'),
          tdCell('이미 납부한 교습비등의 전액', 'left'),
        ],
        [
          tdCell('', 'left', { vMerge: 'continue' }),
          tdCell('총 교습시간의 1/3 경과 전', 'left'),
          tdCell('이미 납부한 교습비등의 2/3', 'left'),
        ],
        [
          tdCell('', 'left', { vMerge: 'continue' }),
          tdCell('총 교습시간의 1/2 경과 전', 'left'),
          tdCell('이미 납부한 교습비등의 1/2', 'left'),
        ],
        [
          tdCell('', 'left', { vMerge: 'continue' }),
          tdCell('총 교습시간의 1/2 경과 후', 'left'),
          tdCell('반환하지 않음', 'left'),
        ],
        [
          tdCell('', 'left', { vMerge: 'continue' }),
          tdCell(
            '교습기간이 1개월을 초과하는 경우: 교습 시작 전 전액 / 시작 후는 해당 월분(1개월 이내 기준) + 나머지 월분 전액',
            'left',
            { colSpan: 2 }
          ),
        ],
      ],
      { headerRows: 1 }
    )
  );
  blocks.push(para('', { before: 0, after: 40, line: 120 }));

  // ============================================
  // [섹션 11] 문의사항
  // ============================================
  blocks.push(h2('문의사항'));
  blocks.push(bodyLine('○ 교육훈련과 관련하여 기타 문의사항이 있으신 분은 본원 교육행정실로 연락주시기 바랍니다.'));
  blocks.push(bodyLine(`○ 문의처 : ${contact}${collect ? '' : ' (내선 2)'}`));

  // ============================================
  // [섹션 12] 안전관리 및 긴급상황대비 매뉴얼
  // ============================================
  blocks.push(h2('안전관리 및 긴급상황대비 매뉴얼'));
  blocks.push(h3('화재상황 발생'));
  blocks.push(bodyLine('화재 발생시 대비 수칙', { bold: true }));
  blocks.push(bodyLine('○ 다른 사람들에게 화재가 발생했음을 큰소리로 알린다.'));
  blocks.push(
    bodyLine('○ 강사는 훈련생들을 인솔하여 질서있게 신속히 밖으로 대피시킨다. 강사는 강의실에 남아있는 훈련생이 있는지 확인한다.')
  );
  blocks.push(bodyLine('○ 대피 이후 강사와 관리자는 훈련생의 안전을 확인하고 적절한 조치를 취한다.'));

  blocks.push(bodyLine('화재 발생시 주의사항', { bold: true }));
  blocks.push(
    bodyLine('○ 연기 속을 통과할 때는 물에 적신 수건이나 옷으로 입과 코를 막고 몸을 낮추어 벽을 더듬으며 대피한다.')
  );
  blocks.push(bodyLine('○ 문을 열기 전에 문을 손등으로 대어보거나 손잡이를 만져서 뜨거우면 열지 않는다.'));
  blocks.push(bodyLine('○ 소지품을 가지러 다시 화재 장소로 들어가지 않는다.'));

  blocks.push(bodyLine('소화기 사용법', { bold: true }));
  blocks.push(bodyLine('○ 소화기를 불이 난 곳으로 옮긴 후 손잡이 부분의 봉인 줄을 제거하고 안전핀을 뽑습니다.'));
  blocks.push(bodyLine('○ 바람을 등지고 서서 노즐을 빼서 잡고 불쪽으로 향하게 합니다.'));
  blocks.push(bodyLine('○ 가까이 접근하여 손잡이를 힘껏 움켜쥐고, 빗자루로 쓸 듯이 분말(소화약제)을 골고루 쏩니다.'));

  if (fireReg && input.images?.fireGuide) {
    const fg = input.images.fireGuide;
    const fgXml = inlineImageDrawingXml(fireReg.rId, fireReg.drawingId, '소화기 사용법 안내', fg.widthPx, fg.heightPx);
    blocks.push(para({ rawXml: fgXml }, { align: 'center', before: 80, after: 100 }));
  }

  blocks.push(bodyLine('대피도', { bold: true }));
  blocks.push(
    para({ text: '- 제1강의실 대피도 -', bold: true, sizePt: 9.5 }, { align: 'center', before: 40, after: 60 })
  );

  if (evacReg && input.images?.evacMap) {
    const ev = input.images.evacMap;
    const evXml = inlineImageDrawingXml(evacReg.rId, evacReg.drawingId, '제1강의실 대피도', ev.widthPx, ev.heightPx);
    blocks.push(para({ rawXml: evXml }, { align: 'center', before: 40, after: 120 }));
  }

  blocks.push(h3('긴급상황 신고센터'));
  blocks.push(
    buildTable(
      [1900, 1800, BODY_WIDTH_DXA - 3700],
      [
        [thCell('기관'), thCell('연락처'), thCell('내용')],
        [
          tdCell('응급정보센터'),
          tdCell('1339(국번없이)'),
          tdCell('질병증상 및 응급처치 상담, 구급차 연결, 병원응급실 안내', 'left'),
        ],
        [tdCell('중앙119구조대'), tdCell('119(국번없이)'), tdCell('응급환자 병원이송', 'left')],
        [tdCell('보건복지부'), tdCell('-'), tdCell('질환 대처방법 동영상 정보제공', 'left')],
        [
          tdCell('국민안전처'),
          tdCell('044-200-2114'),
          tdCell('www.npss.go.kr · 폭염 대응·국민행동요령', 'left'),
        ],
      ],
      { headerRows: 1 }
    )
  );

  // 수거용(D31) 하단 서명 박스
  if (collect) {
    blocks.push(para('', { before: 80, after: 40, line: 120 }));
    const signBoxContent =
      para(
        { text: '상기내용에 대하여 안내 받았으며 내용을 확인하였습니다.', bold: true, sizePt: 9.5 },
        { align: 'left', before: 40, after: 80 }
      ) +
      para(
        {
          text: `${formatPledgeDate(input.training_start_date)}    확인자 :                        (서명)`,
          bold: true,
          sizePt: 10,
        },
        { align: 'right', before: 20, after: 40 }
      );
    blocks.push(
      buildTable(
        [BODY_WIDTH_DXA],
        [[{ paragraphsXml: signBoxContent, fill: 'FAFAFA' }]],
        { borderColor: '222222', cellPadVert: 110, cellPadHoriz: 150 }
      )
    );
  }

  // A4 제본 여백(상 18mm, 우 12mm, 하 12mm, 좌 22mm)
  const sectPr =
    `<w:sectPr>` +
    `<w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1020" w:right="680" w:bottom="680" w:left="1247" w:header="567" w:footer="567" w:gutter="0"/>` +
    `</w:sectPr>`;

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document ` +
    `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<w:body>${blocks.join('')}${sectPr}</w:body>` +
    `</w:document>`;

  const stylesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">` +
    `<w:docDefaults>` +
    `<w:rPrDefault><w:rPr>` +
    `<w:rFonts w:ascii="맑은 고딕" w:hAnsi="맑은 고딕" w:eastAsia="맑은 고딕" w:cs="맑은 고딕"/>` +
    `<w:sz w:val="19"/><w:szCs w:val="19"/>` +
    `<w:lang w:val="en-US" w:eastAsia="ko-KR" w:bidi="ar-SA"/>` +
    `</w:rPr></w:rPrDefault>` +
    `<w:pPrDefault><w:pPr>` +
    `<w:spacing w:after="50" w:line="276" w:lineRule="auto"/>` +
    `<w:wordWrap w:val="off"/>` +
    `</w:pPr></w:pPrDefault>` +
    `</w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal">` +
    `<w:name w:val="Normal"/>` +
    `<w:qFormat/>` +
    `</w:style>` +
    `<w:style w:type="table" w:default="1" w:styleId="TableNormal">` +
    `<w:name w:val="Normal Table"/>` +
    `</w:style>` +
    `</w:styles>`;

  const contentTypesXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
    `<Default Extension="xml" ContentType="application/xml"/>` +
    (hasPng ? `<Default Extension="png" ContentType="image/png"/>` : '') +
    (hasJpg ? `<Default Extension="jpg" ContentType="image/jpeg"/>` : '') +
    `<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>` +
    `<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>` +
    `</Types>`;

  const rootRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>` +
    `</Relationships>`;

  const docRelsXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    relsEntries.join('') +
    `</Relationships>`;

  return zipStore([
    { name: '[Content_Types].xml', data: enc.encode(contentTypesXml) },
    { name: '_rels/.rels', data: enc.encode(rootRelsXml) },
    { name: 'word/_rels/document.xml.rels', data: enc.encode(docRelsXml) },
    { name: 'word/styles.xml', data: enc.encode(stylesXml) },
    { name: 'word/document.xml', data: enc.encode(documentXml) },
    ...mediaFiles,
  ]);
}
