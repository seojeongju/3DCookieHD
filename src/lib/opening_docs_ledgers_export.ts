/**
 * 개강서류 D70(교재지급대장) / D80(SD카드 지급·반납 확인서 관리대장)
 * Microsoft Word / 한컴오피스에서 바로 편집 가능한 표준 OOXML(.docx) 및
 * Excel(.xlsx) 파일을 외부 의존성 없이 생성합니다.
 */

import { buildXlsx, type XlsxCell, type XlsxSheetSpec } from './minimal_xlsx';
import { detectImageFormat, type OrientationDocImage } from './opening_docs_orientation_docx';

export type LedgerTraineeRow = {
  no: number;
  name: string;
  phone: string;
  funding_category?: string;
  funding_label?: string;
  category_label?: string;
  status_memo?: string;
};

export type LedgerTrainingDay = {
  date: string;
  dateShort?: string;
  dayOfWeek?: string;
  dayNumber?: number;
};

export type D70ExportInput = {
  institution_name: string;
  course_name: string;
  session_number: number | null;
  training_start_date: string | null;
  training_end_date: string | null;
  textbook_names: string[];
  trainees: LedgerTraineeRow[];
  logo?: OrientationDocImage | null;
};

export type D80ExportInput = {
  institution_name: string;
  course_name: string;
  session_number: number | null;
  training_start_date: string | null;
  training_end_date: string | null;
  sd_material_label?: string | null;
  trainees: LedgerTraineeRow[];
  training_days: LedgerTrainingDay[];
  logo?: OrientationDocImage | null;
};

// ============================================
// 공통 ZIP / XML / 포맷 유틸리티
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

function formatDeployDate(d: string | null | undefined): string {
  const m = String(d || '')
    .slice(0, 10)
    .match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}. ${m[2]}. ${m[3]}` : formatDotDate(d);
}

function courseNameWithSession(courseName: string, sessionNumber: number | null): string {
  const c = String(courseName || '').trim();
  const s = sessionNumber != null ? `${sessionNumber}차` : '';
  return [c, s].filter(Boolean).join(' + ');
}

function formatSdDateHeader(day: LedgerTrainingDay | null | undefined): string {
  if (!day) return '';
  const m = String(day.date || '').match(/^\d{4}-(\d{2})-(\d{2})$/);
  if (!m) return day.dateShort || '';
  return `${m[1]}월 ${m[2]}일(${day.dayOfWeek || ''})`;
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out.length ? out : [[]];
}

function padRows<T>(list: T[], minCount: number): (T | null)[] {
  const n = Math.max(list.length, minCount);
  const out: (T | null)[] = [];
  for (let i = 0; i < n; i++) out.push(list[i] || null);
  return out;
}

function traineeFundingText(t: LedgerTraineeRow): string {
  if (t.funding_label) return t.funding_label;
  if (t.category_label) return t.category_label;
  if (t.funding_category === 'general') return '일반';
  return '국비지원';
}

// ============================================
// WordprocessingML 공통 빌더
// ============================================

type RunSpec = {
  text?: string;
  rawXml?: string;
  bold?: boolean;
  sizePt?: number;
  color?: string;
};

type ParaOpts = {
  align?: 'left' | 'center' | 'right';
  before?: number;
  after?: number;
  line?: number;
  keepNext?: boolean;
  bottomBorderColor?: string;
  boxBorderColor?: string;
  fill?: string;
  pageBreakBefore?: boolean;
};

function buildRunXml(r: RunSpec): string {
  if (r.rawXml) return `<w:r>${r.rawXml}</w:r>`;
  const rPrParts: string[] = [
    `<w:rFonts w:ascii="맑은 고딕" w:hAnsi="맑은 고딕" w:eastAsia="맑은 고딕" w:cs="맑은 고딕"/>`,
  ];
  if (r.bold) rPrParts.push('<w:b/>', '<w:bCs/>');
  if (r.sizePt) {
    const half = Math.round(r.sizePt * 2);
    rPrParts.push(`<w:sz w:val="${half}"/>`, `<w:szCs w:val="${half}"/>`);
  }
  if (r.color) {
    rPrParts.push(`<w:color w:val="${r.color.replace(/^#/, '').toUpperCase()}"/>`);
  }
  const lines = String(r.text ?? '').split('\n');
  const tParts: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) tParts.push('<w:br/>');
    tParts.push(`<w:t xml:space="preserve">${xmlEsc(lines[i])}</w:t>`);
  }
  return `<w:r><w:rPr>${rPrParts.join('')}</w:rPr>${tParts.join('')}</w:r>`;
}

function para(runs: RunSpec | RunSpec[] | string, opts: ParaOpts = {}): string {
  const list: RunSpec[] =
    typeof runs === 'string' ? [{ text: runs }] : Array.isArray(runs) ? runs : [runs];
  const pPr: string[] = [];
  if (opts.pageBreakBefore) pPr.push('<w:pageBreakBefore/>');
  if (opts.keepNext) pPr.push('<w:keepNext/>');
  if (opts.boxBorderColor) {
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
  const after = opts.after ?? 45;
  const line = opts.line ?? 260;
  pPr.push(`<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>`);
  if (opts.align && opts.align !== 'left') {
    pPr.push(`<w:jc w:val="${opts.align}"/>`);
  }
  return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${list.map(buildRunXml).join('')}</w:p>`;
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
  borderless?: boolean;
  bottomOnlyBorderColor?: string;
  rowHeightTwips?: number;
  headerRowHeightTwips?: number;
  cellPadVert?: number;
  cellPadHoriz?: number;
};

function buildTable(colWidths: number[], rows: CellSpec[][], opts: TableOpts = {}): string {
  const totalWidth = colWidths.reduce((a, b) => a + b, 0);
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
      `<w:top w:val="single" w:sz="4" w:space="0" w:color="222222"/>` +
      `<w:left w:val="single" w:sz="4" w:space="0" w:color="222222"/>` +
      `<w:bottom w:val="single" w:sz="4" w:space="0" w:color="222222"/>` +
      `<w:right w:val="single" w:sz="4" w:space="0" w:color="222222"/>` +
      `<w:insideH w:val="single" w:sz="4" w:space="0" w:color="222222"/>` +
      `<w:insideV w:val="single" w:sz="4" w:space="0" w:color="222222"/>` +
      `</w:tblBorders>`;
  }

  const padV = opts.cellPadVert ?? 50;
  const padH = opts.cellPadHoriz ?? 60;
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
    const isHeader = rIdx < headerCount;
    const trPrParts = ['<w:cantSplit/>'];
    if (isHeader) trPrParts.push('<w:tblHeader/>');
    const rowH = isHeader ? opts.headerRowHeightTwips : opts.rowHeightTwips;
    if (rowH && rowH > 0) {
      trPrParts.push(`<w:trHeight w:val="${rowH}" w:hRule="atLeast"/>`);
    }

    let colCursor = 0;
    const tcList = row.map((cell) => {
      const span = Math.max(1, cell.colSpan || 1);
      let cellWidth = 0;
      for (let k = 0; k < span; k++) cellWidth += colWidths[colCursor + k] || 400;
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
        contentXml =
          cell.vMerge === 'continue'
            ? para('', { before: 0, after: 0, line: 220 })
            : para(
                {
                  text: cell.text ?? '',
                  bold: cell.bold,
                  sizePt: cell.sizePt ?? 9,
                  color: cell.color || '111111',
                },
                { align: cell.align || 'center', before: 0, after: 0, line: 240 }
              );
      }
      return `<w:tc><w:tcPr>${tcPrParts.join('')}</w:tcPr>${contentXml}</w:tc>`;
    });

    return `<w:tr><w:trPr>${trPrParts.join('')}</w:trPr>${tcList.join('')}</w:tr>`;
  });

  return `<w:tbl>${tblPr}${tblGrid}${trList.join('')}</w:tbl>`;
}

function buildBrandAndPeriodBlocks(
  bodyWidthDxa: number,
  instName: string,
  periodDot: string,
  logoInfo: { rId: string; drawingId: number; widthPx: number; heightPx: number } | null,
  pageBreakBefore = false
): string[] {
  const out: string[] = [];
  if (pageBreakBefore) {
    out.push(`<w:p><w:r><w:br w:type="page"/></w:r></w:p>`);
  }
  if (logoInfo) {
    const logoXml = inlineImageDrawingXml(
      logoInfo.rId,
      logoInfo.drawingId,
      '기관 로고',
      logoInfo.widthPx,
      logoInfo.heightPx
    );
    out.push(
      buildTable(
        [1860, bodyWidthDxa - 1860],
        [
          [
            { paragraphsXml: para({ rawXml: logoXml }, { align: 'left', before: 0, after: 30 }) },
            {
              paragraphsXml: para(
                { text: instName, bold: true, sizePt: 10.5, color: '334155' },
                { align: 'left', before: 0, after: 30 }
              ),
            },
          ],
        ],
        { borderless: true, bottomOnlyBorderColor: 'E2E8F0', cellPadVert: 30, cellPadHoriz: 30 }
      )
    );
  } else {
    out.push(
      para(
        { text: instName, bold: true, sizePt: 11, color: '334155' },
        { before: 0, after: 60, bottomBorderColor: 'E2E8F0' }
      )
    );
  }

  out.push(
    para(
      [
        { text: '교육기간   ', bold: true, sizePt: 9.5, color: '64748B' },
        { text: periodDot, bold: true, sizePt: 9.5, color: '0F172A' },
      ],
      { align: 'center', before: 60, after: 100, boxBorderColor: 'E2E8F0', fill: 'F8FAFC' }
    )
  );
  return out;
}

function infoBulletLine(label: string, value: string): string {
  return para(
    [
      { text: `￭ ${label}`, bold: true, sizePt: 9.5, color: '111111' },
      { text: ' : ', bold: false, sizePt: 9.5, color: '666666' },
      { text: value, bold: true, sizePt: 9.5, color: '111111' },
    ],
    { before: 0, after: 40, line: 260 }
  );
}

function packageDocx(
  blocksXml: string,
  sectPrXml: string,
  logo?: OrientationDocImage | null
): ArrayBuffer {
  const enc = new TextEncoder();
  const mediaFiles: { name: string; data: Uint8Array }[] = [];
  const relsEntries: string[] = [
    `<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`,
  ];
  let hasPng = false;
  let hasJpg = false;

  if (logo && logo.data && logo.data.length) {
    const ext = detectImageFormat(logo.data) || logo.ext;
    if (ext === 'png') hasPng = true;
    else hasJpg = true;
    mediaFiles.push({ name: `word/media/logo.${ext}`, data: logo.data });
    relsEntries.push(
      `<Relationship Id="rId_logo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.${ext}"/>`
    );
  }

  const documentXml =
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<w:document ` +
    `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ` +
    `xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ` +
    `xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ` +
    `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ` +
    `xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
    `<w:body>${blocksXml}${sectPrXml}</w:body>` +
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
    `<w:spacing w:after="45" w:line="260" w:lineRule="auto"/>` +
    `<w:wordWrap w:val="off"/>` +
    `</w:pPr></w:pPrDefault>` +
    `</w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>` +
    `<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/></w:style>` +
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

// ============================================
// 1) D70 교재지급확인서 관리대장 — Word (.docx)
// ============================================

export function buildD70Docx(input: D70ExportInput): ArrayBuffer {
  const BODY_W = 9960; // A4 세로 (상 18mm, 우 12mm, 하 12mm, 좌 22mm)
  const instName = input.institution_name || '와우쓰리디(WOW3D) 홍대센터';
  const periodDot = `${formatDotDate(input.training_start_date)} ~ ${formatDotDate(input.training_end_date)}`;
  const periodTight = `${formatDotDate(input.training_start_date)}~${formatDotDate(input.training_end_date)}`;
  const courseFull = courseNameWithSession(input.course_name, input.session_number);
  const textbookLabel =
    (input.textbook_names && input.textbook_names.length ? input.textbook_names.join(' / ') : '') ||
    '(승인과정 교재 미등록)';
  const deployDate = formatDeployDate(input.training_start_date);

  const hasLogo = !!(input.logo && input.logo.data && input.logo.data.length);
  const blocks: string[] = [
    ...buildBrandAndPeriodBlocks(
      BODY_W,
      instName,
      periodDot,
      hasLogo
        ? {
            rId: 'rId_logo',
            drawingId: 1,
            widthPx: input.logo!.widthPx,
            heightPx: input.logo!.heightPx,
          }
        : null
    ),
    para(
      { text: '교재지급확인서 관리대장', bold: true, sizePt: 16, color: '111111' },
      { align: 'center', before: 40, after: 120 }
    ),
    infoBulletLine('훈련과정명', courseFull),
    infoBulletLine('훈련 기간', periodTight),
    infoBulletLine('교 재 명', textbookLabel),
    infoBulletLine('교재배포일', deployDate),
    para('', { before: 0, after: 60, line: 120 }),
  ];

  // NO | 대상구분 | 성명 | 전화번호 | 확인(정자체) | 비고 (합계 9960)
  const colWidths = [680, 1880, 1580, 2560, 1460, 1800];
  const rows: CellSpec[][] = [
    [
      { text: 'NO', bold: true, fill: 'F3F4F6', sizePt: 9 },
      { text: '대상구분', bold: true, fill: 'F3F4F6', sizePt: 9 },
      { text: '성명', bold: true, fill: 'F3F4F6', sizePt: 9 },
      { text: '전화번호', bold: true, fill: 'F3F4F6', sizePt: 9 },
      { text: '확인(정자체)', bold: true, fill: 'F3F4F6', sizePt: 9 },
      { text: '비고', bold: true, fill: 'F3F4F6', sizePt: 9 },
    ],
  ];

  const padded = padRows(input.trainees || [], 15);
  padded.forEach((t, idx) => {
    if (t) {
      rows.push([
        { text: String(t.no || idx + 1), align: 'center', sizePt: 9 },
        { text: traineeFundingText(t), align: 'center', sizePt: 9 },
        { text: t.name || '', align: 'left', bold: true, sizePt: 9 },
        { text: t.phone || '', align: 'center', sizePt: 9 },
        { text: '', align: 'center', sizePt: 9 },
        { text: t.status_memo || '', align: 'left', sizePt: 9 },
      ]);
    } else {
      rows.push([
        { text: String(idx + 1), align: 'center', sizePt: 9 },
        { text: '', align: 'center', sizePt: 9 },
        { text: '', align: 'left', sizePt: 9 },
        { text: '', align: 'center', sizePt: 9 },
        { text: '', align: 'center', sizePt: 9 },
        { text: '', align: 'left', sizePt: 9 },
      ]);
    }
  });

  blocks.push(
    buildTable(colWidths, rows, {
      headerRows: 1,
      headerRowHeightTwips: 420,
      rowHeightTwips: 420,
      cellPadVert: 55,
      cellPadHoriz: 75,
    })
  );

  const sectPr =
    `<w:sectPr>` +
    `<w:pgSz w:w="11906" w:h="16838"/>` +
    `<w:pgMar w:top="1020" w:right="680" w:bottom="680" w:left="1247" w:header="567" w:footer="567" w:gutter="0"/>` +
    `</w:sectPr>`;

  return packageDocx(blocks.join(''), sectPr, input.logo);
}

// ============================================
// 2) D80 SD카드 지급·반납 확인서 관리대장 — Word (.docx, A4 가로)
// ============================================

export function buildD80Docx(input: D80ExportInput): ArrayBuffer {
  const BODY_W = 15200; // A4 가로(16838) - 좌 18mm(1020) - 우 10mm(567) ≈ 15251
  const instName = input.institution_name || '와우쓰리디(WOW3D) 홍대센터';
  const periodDot = `${formatDotDate(input.training_start_date)} ~ ${formatDotDate(input.training_end_date)}`;
  const courseFull = courseNameWithSession(input.course_name, input.session_number);
  const material =
    (input.sd_material_label && String(input.sd_material_label).trim()) ||
    '3D프린터운용기능사 출력 연습용 SD카드 (마이크로 sd포함)';

  const dayChunks = chunkArray(input.training_days || [], 6);
  const sdRows = padRows(input.trainees || [], 10);
  const hasLogo = !!(input.logo && input.logo.data && input.logo.data.length);
  let nextDrawingId = 1;

  const blocks: string[] = [];

  dayChunks.forEach((rawDays, chunkIdx) => {
    const days: (LedgerTrainingDay | null)[] = rawDays.length > 0 ? rawDays : [null];
    blocks.push(
      ...buildBrandAndPeriodBlocks(
        BODY_W,
        instName,
        periodDot,
        hasLogo
          ? {
              rId: 'rId_logo',
              drawingId: nextDrawingId++,
              widthPx: input.logo!.widthPx,
              heightPx: input.logo!.heightPx,
            }
          : null,
        chunkIdx > 0
      )
    );

    blocks.push(
      para(
        { text: 'SD카드 지급 / 반납 확인서 관리대장', bold: true, sizePt: 15, color: '111111' },
        { align: 'center', before: 20, after: 80 }
      )
    );
    blocks.push(infoBulletLine('훈련과정명', courseFull));
    blocks.push(infoBulletLine('훈련기간', periodDot));
    blocks.push(infoBulletLine('교 보 재', material));

    blocks.push(
      para(
        { text: '* 반납시에는 체크( ✓ ) 표시 해주세요~', sizePt: 8.5, color: '333333' },
        { before: 40, after: 20, line: 230 }
      )
    );
    blocks.push(
      para(
        {
          text: '* 출력 중일 때는 사용 중인 장비명 기입 (200/신도/큐비콘/메이커봇/뱀부 등)',
          sizePt: 8.5,
          color: '333333',
        },
        { before: 0, after: 20, line: 230 }
      )
    );
    blocks.push(
      para(
        { text: '* SD카드 분실 시 재지급하지 않습니다. 관리 잘해주세요^^~', sizePt: 8.5, color: '333333' },
        { before: 0, after: 70, line: 230 }
      )
    );

    // 컬럼 폭 계산: 훈련생(1160) + K일 × (지급, 반납, 출력중) + 비고(나머지 ≈ 920) = 15200
    const nameColW = 1160;
    const baseMemoW = 920;
    const availForDays = BODY_W - nameColW - baseMemoW;
    const perDayW = Math.floor(availForDays / days.length);
    const wGive = Math.floor(perDayW * 0.3);
    const wReturn = Math.floor(perDayW * 0.3);
    const wPrinting = perDayW - wGive - wReturn;
    const usedByDays = perDayW * days.length;
    const memoColW = BODY_W - nameColW - usedByDays;

    const colWidths: number[] = [nameColW];
    for (let i = 0; i < days.length; i++) {
      colWidths.push(wGive, wReturn, wPrinting);
    }
    colWidths.push(memoColW);

    const headRow1: CellSpec[] = [
      { text: '훈련생', bold: true, fill: 'F3F4F6', sizePt: 8, vMerge: 'restart' },
    ];
    const headRow2: CellSpec[] = [{ text: '', fill: 'F3F4F6', sizePt: 8, vMerge: 'continue' }];

    days.forEach((d) => {
      headRow1.push({
        text: formatSdDateHeader(d),
        bold: true,
        fill: 'F3F4F6',
        sizePt: 8,
        colSpan: 3,
      });
      headRow2.push(
        { text: '지급', bold: true, fill: 'F3F4F6', sizePt: 7.5 },
        { text: '반납', bold: true, fill: 'F3F4F6', sizePt: 7.5 },
        { text: '출력중', bold: true, fill: 'F3F4F6', sizePt: 7.5 }
      );
    });

    headRow1.push({ text: '비고', bold: true, fill: 'F3F4F6', sizePt: 8, vMerge: 'restart' });
    headRow2.push({ text: '', fill: 'F3F4F6', sizePt: 8, vMerge: 'continue' });

    const tableRows: CellSpec[][] = [headRow1, headRow2];

    sdRows.forEach((t) => {
      const r: CellSpec[] = [{ text: t?.name || '', align: 'left', bold: true, sizePt: 8.5 }];
      days.forEach(() => {
        r.push({ text: '', sizePt: 8 }, { text: '', sizePt: 8 }, { text: '', sizePt: 8 });
      });
      r.push({ text: '', sizePt: 8 });
      tableRows.push(r);
    });

    blocks.push(
      buildTable(colWidths, tableRows, {
        headerRows: 2,
        headerRowHeightTwips: 330,
        rowHeightTwips: 370,
        cellPadVert: 35,
        cellPadHoriz: 35,
      })
    );

    blocks.push(
      para(
        { text: '훈련교사        확인 ____________', bold: true, sizePt: 9.5, color: '111111' },
        { align: 'right', before: 90, after: 20 }
      )
    );
  });

  const sectPr =
    `<w:sectPr>` +
    `<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>` +
    `<w:pgMar w:top="794" w:right="567" w:bottom="567" w:left="1020" w:header="454" w:footer="454" w:gutter="0"/>` +
    `</w:sectPr>`;

  return packageDocx(blocks.join(''), sectPr, input.logo);
}

// ============================================
// 3) D70 교재지급확인서 관리대장 — Excel (.xlsx)
// ============================================

function setXCell(
  cells: Record<number, Record<number, XlsxCell>>,
  r: number,
  c: number,
  cell: XlsxCell
) {
  if (!cells[r]) cells[r] = {};
  cells[r][c] = cell;
}

function colLetter(n: number): string {
  let s = '';
  let x = n;
  while (x > 0) {
    const m = (x - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

export function buildD70Workbook(input: D70ExportInput): ArrayBuffer {
  const cells: Record<number, Record<number, XlsxCell>> = {};
  const merges: string[] = [];
  const rowHeights: Record<number, number> = {};

  const instName = input.institution_name || '와우쓰리디(WOW3D) 홍대센터';
  const periodDot = `${formatDotDate(input.training_start_date)} ~ ${formatDotDate(input.training_end_date)}`;
  const periodTight = `${formatDotDate(input.training_start_date)}~${formatDotDate(input.training_end_date)}`;
  const courseFull = courseNameWithSession(input.course_name, input.session_number);
  const textbookLabel =
    (input.textbook_names && input.textbook_names.length ? input.textbook_names.join(' / ') : '') ||
    '(승인과정 교재 미등록)';
  const deployDate = formatDeployDate(input.training_start_date);

  setXCell(cells, 1, 1, { v: instName, bold: true, fontSize: 11, align: 'left', border: false, color: '334155' });
  merges.push('A1:F1');
  rowHeights[1] = 22;

  setXCell(cells, 2, 1, {
    v: `교육기간  ${periodDot}`,
    bold: true,
    fontSize: 10,
    align: 'center',
    fill: 'F8FAFC',
  });
  merges.push('A2:F2');
  rowHeights[2] = 22;

  setXCell(cells, 3, 1, { v: '교재지급확인서 관리대장', bold: true, fontSize: 16, align: 'center', border: false });
  merges.push('A3:F3');
  rowHeights[3] = 32;

  const infoLines = [
    `￭ 훈련과정명 : ${courseFull}`,
    `￭ 훈련 기간 : ${periodTight}`,
    `￭ 교 재 명 : ${textbookLabel}`,
    `￭ 교재배포일 : ${deployDate}`,
  ];
  infoLines.forEach((line, i) => {
    const r = 4 + i;
    setXCell(cells, r, 1, { v: line, bold: true, fontSize: 10, align: 'left', border: false });
    merges.push(`A${r}:F${r}`);
    rowHeights[r] = 20;
  });

  rowHeights[8] = 8;
  const headRow = 9;
  const headers = ['NO', '대상구분', '성명', '전화번호', '확인(정자체)', '비고'];
  headers.forEach((h, idx) => {
    setXCell(cells, headRow, idx + 1, {
      v: h,
      bold: true,
      fill: 'F3F4F6',
      align: 'center',
      fontSize: 10,
    });
  });
  rowHeights[headRow] = 24;

  const padded = padRows(input.trainees || [], 15);
  padded.forEach((t, idx) => {
    const r = headRow + 1 + idx;
    rowHeights[r] = 24;
    setXCell(cells, r, 1, { v: t ? t.no || idx + 1 : idx + 1, align: 'center', fontSize: 10 });
    setXCell(cells, r, 2, { v: t ? traineeFundingText(t) : '', align: 'center', fontSize: 10 });
    setXCell(cells, r, 3, { v: t?.name || '', align: 'left', bold: !!t?.name, fontSize: 10 });
    setXCell(cells, r, 4, { v: t?.phone || '', align: 'center', fontSize: 10 });
    setXCell(cells, r, 5, { v: '', align: 'center', fontSize: 10 });
    setXCell(cells, r, 6, { v: t?.status_memo || '', align: 'left', fontSize: 10 });
  });

  const sheet: XlsxSheetSpec = {
    name: '교재지급대장',
    cells,
    merges,
    rowHeights,
    colWidths: { 1: 6, 2: 16, 3: 14, 4: 20, 5: 14, 6: 18 },
    landscape: false,
    fitToWidth: 1,
    fitToHeight: 0,
  };
  return buildXlsx([sheet]);
}

// ============================================
// 4) D80 SD카드 지급·반납 확인서 관리대장 — Excel (.xlsx)
// ============================================

export function buildD80Workbook(input: D80ExportInput): ArrayBuffer {
  const instName = input.institution_name || '와우쓰리디(WOW3D) 홍대센터';
  const periodDot = `${formatDotDate(input.training_start_date)} ~ ${formatDotDate(input.training_end_date)}`;
  const courseFull = courseNameWithSession(input.course_name, input.session_number);
  const material =
    (input.sd_material_label && String(input.sd_material_label).trim()) ||
    '3D프린터운용기능사 출력 연습용 SD카드 (마이크로 sd포함)';

  const dayChunks = chunkArray(input.training_days || [], 6);
  const sdRows = padRows(input.trainees || [], 10);

  const sheets: XlsxSheetSpec[] = dayChunks.map((rawDays, chunkIdx) => {
    const days: (LedgerTrainingDay | null)[] = rawDays.length > 0 ? rawDays : [null];
    const totalCols = 1 + days.length * 3 + 1;
    const endCol = colLetter(totalCols);

    const cells: Record<number, Record<number, XlsxCell>> = {};
    const merges: string[] = [];
    const rowHeights: Record<number, number> = {};

    setXCell(cells, 1, 1, { v: instName, bold: true, fontSize: 11, align: 'left', border: false, color: '334155' });
    merges.push(`A1:${endCol}1`);
    rowHeights[1] = 20;

    setXCell(cells, 2, 1, {
      v: `교육기간  ${periodDot}`,
      bold: true,
      fontSize: 10,
      align: 'center',
      fill: 'F8FAFC',
    });
    merges.push(`A2:${endCol}2`);
    rowHeights[2] = 20;

    setXCell(cells, 3, 1, {
      v: 'SD카드 지급 / 반납 확인서 관리대장',
      bold: true,
      fontSize: 15,
      align: 'center',
      border: false,
    });
    merges.push(`A3:${endCol}3`);
    rowHeights[3] = 28;

    const infoLines = [
      `￭ 훈련과정명 : ${courseFull}`,
      `￭ 훈련기간 : ${periodDot}`,
      `￭ 교 보 재 : ${material}`,
      '* 반납시에는 체크( ✓ ) 표시 해주세요~  /  * 출력 중일 때는 사용 중인 장비명 기입 (200/신도/큐비콘/메이커봇/뱀부 등)  /  * SD카드 분실 시 재지급하지 않습니다. 관리 잘해주세요^^~',
    ];
    infoLines.forEach((line, idx) => {
      const r = 4 + idx;
      setXCell(cells, r, 1, {
        v: line,
        bold: idx < 3,
        fontSize: idx < 3 ? 10 : 9,
        align: 'left',
        border: false,
      });
      merges.push(`A${r}:${endCol}r`.replace('r', String(r)));
      rowHeights[r] = 18;
    });

    const h1 = 8;
    const h2 = 9;
    rowHeights[h1] = 22;
    rowHeights[h2] = 20;

    setXCell(cells, h1, 1, { v: '훈련생', bold: true, fill: 'F3F4F6', align: 'center', fontSize: 9 });
    merges.push(`A${h1}:A${h2}`);

    days.forEach((d, di) => {
      const cStart = 2 + di * 3;
      const cEnd = cStart + 2;
      setXCell(cells, h1, cStart, {
        v: formatSdDateHeader(d),
        bold: true,
        fill: 'F3F4F6',
        align: 'center',
        fontSize: 9,
      });
      merges.push(`${colLetter(cStart)}${h1}:${colLetter(cEnd)}${h1}`);

      setXCell(cells, h2, cStart, { v: '지급', bold: true, fill: 'F3F4F6', align: 'center', fontSize: 8.5 });
      setXCell(cells, h2, cStart + 1, { v: '반납', bold: true, fill: 'F3F4F6', align: 'center', fontSize: 8.5 });
      setXCell(cells, h2, cStart + 2, { v: '출력중', bold: true, fill: 'F3F4F6', align: 'center', fontSize: 8.5 });
    });

    setXCell(cells, h1, totalCols, { v: '비고', bold: true, fill: 'F3F4F6', align: 'center', fontSize: 9 });
    merges.push(`${endCol}${h1}:${endCol}${h2}`);

    sdRows.forEach((t, idx) => {
      const r = h2 + 1 + idx;
      rowHeights[r] = 22;
      setXCell(cells, r, 1, { v: t?.name || '', align: 'left', bold: !!t?.name, fontSize: 9.5 });
      for (let c = 2; c <= totalCols; c++) {
        setXCell(cells, r, c, { v: '', align: 'center', fontSize: 9 });
      }
    });

    const footerRow = h2 + 1 + sdRows.length + 1;
    rowHeights[footerRow] = 22;
    setXCell(cells, footerRow, 1, {
      v: '훈련교사        확인 ____________',
      bold: true,
      align: 'right',
      fontSize: 10,
      border: false,
    });
    merges.push(`A${footerRow}:${endCol}${footerRow}`);

    const colWidths: Record<number, number> = { 1: 11, [totalCols]: 10 };
    for (let di = 0; di < days.length; di++) {
      const cStart = 2 + di * 3;
      colWidths[cStart] = 6;
      colWidths[cStart + 1] = 6;
      colWidths[cStart + 2] = 9;
    }

    return {
      name: dayChunks.length > 1 ? `SD카드관리대장_${chunkIdx + 1}` : 'SD카드관리대장',
      cells,
      merges,
      rowHeights,
      colWidths,
      landscape: true,
      fitToWidth: 1,
      fitToHeight: 1,
    };
  });

  return buildXlsx(sheets);
}
