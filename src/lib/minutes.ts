/** محضر جرد المخزون: the inventory report of one branch/day, in the format of the company template.
 *  Page 1: the date, the categories counted, quantities and values (physical vs system), the net surplus / shortage and the
 *  committee signature. Page 2: the SUM table and the warehouse manager's signature. */
import { summarize, type ResultRow } from './calc';
import { sumSheet, formatCell, type Sheet } from './export';
import { drawRtl } from './arabicPdf';
import { BRAND_RGB } from './brand';
import { saveBlob } from './download';

export interface MinutesInput {
  branchName: string;
  /** "2026-12-17" */
  sessionDate: string;
  dayNo: number;
  results: ResultRow[];
}

const WEEKDAYS = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const ORDINALS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh'];

export const weekdayAr = (isoDate: string) => WEEKDAYS[new Date(`${isoDate}T12:00:00Z`).getUTCDay()];
export const dayWord = (n: number) => (n >= 1 && n <= ORDINALS.length ? `${ORDINALS[n - 1]} Day` : `Day ${n}`);
const money = (n: number) => Math.round(n).toLocaleString('en-US');

/** The categories that were counted (at least one counted item), A→Z. */
export function countedCategories(results: ResultRow[]): string[] {
  const set = new Set<string>();
  for (const r of results) if (r.status !== 'not_counted' && r.internal_category) set.add(r.internal_category);
  return [...set].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
}

/** Category names listed down three columns (the template's table): column by column, A→Z. */
export function categoryGrid(cats: string[], cols = 3): string[][] {
  const rows = Math.ceil(cats.length / cols);
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => cats[c * rows + r] ?? ''));
}

export interface MinutesText {
  title: string;
  dateLine: string;
  intro: string;
  compare: string[];
  net: string;
  committee: string;
  committeeRow: string;
  tableTitle: string;
  comparisonHeading: string;
  managerSign: string;
  dayWord: string;
}

/** All the sentences of the report (wording kept from the template), filled from the results. */
export function minutesText(input: MinutesInput): MinutesText {
  const t = summarize(input.results).total;
  const [y, mo, d] = input.sessionDate.split('-');
  const net = Math.round(t.varianceAmount);
  const kind = net > 0 ? 'زياده' : net < 0 ? 'عجز' : 'تطابق';
  return {
    title: `محضر جرد المخزون بمخزن / ${input.branchName} Day ${input.dayNo}`,
    dateLine: `انة فى يوم ( ${weekdayAr(input.sessionDate)} ) الموافق ${d} / ${mo} / ${y} م`,
    intro: 'تم جرد المخزون الفعلي بالمخزن للفئات التاليه :',
    compare: [
      `و تم مقارنة الجرد الفعلي بكميات ( ${money(t.physicalQty)} ) و اجمالي قيمه مخزون ( ${money(t.physicalAmount)} ) جنيه مصري لاغير`,
      `بالارصده الدفتريه المسجله علي النظام ( FP Stock Management ) بكميات ( ${money(t.systemQty)} )\nاجمالي قيمه مخزون ( ${money(t.systemAmount)} ) جنيه مصري لاغير.`,
    ],
    net: `و تم وجود صافي (${kind}) بقيمه ${money(Math.abs(net))} جنيه مصري لاغير.`,
    committee: 'و ذلك في حضور  اعضاء لجنه الجرد من الاداره الماليه و اداره التشغيل و العمليات :',
    committeeRow: 'الوظيفه : Dark Store Assist Manager      التوقيع  :........................................',
    tableTitle: 'Internal Category',
    comparisonHeading: 'تقرير مقارنه الجرد الفعلي بالارصده المسجله بناءا علي الجرد المستمر للنظام و النتيجه المبدئية :',
    managerSign: 'توقيع مدير المخزن',
    dayWord: dayWord(input.dayNo),
  };
}

export interface PdfAssets {
  /** data URLs / base64 (no prefix needed for fonts) */
  logo: string | null;
  fontRegular: string;
  fontBold: string;
}

export async function loadMinutesAssets(): Promise<PdfAssets> {
  const toB64 = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const [fontRegular, fontBold, logo] = await Promise.all([
    toB64('/fonts/NotoNaskhArabic-Regular.ttf'),
    toB64('/fonts/NotoNaskhArabic-Bold.ttf'),
    toB64('/breadfast-logo.png').then((b) => `data:image/png;base64,${b}`).catch(() => null),
  ]);
  return { logo, fontRegular, fontBold };
}

const HEADER_TITLE = 'تقرير جرد المخزون لمستودع بريد فاست';

export async function buildMinutesPdf(input: MinutesInput, assets: PdfAssets) {
  const [{ jsPDF }, autoTable] = await Promise.all([import('jspdf'), import('jspdf-autotable').then((x) => x.default)]);
  const doc = new jsPDF({ unit: 'pt', format: 'a4', orientation: 'portrait' });
  doc.addFileToVFS('NotoNaskhArabic-Regular.ttf', assets.fontRegular);
  doc.addFont('NotoNaskhArabic-Regular.ttf', 'Naskh', 'normal', undefined, 'Identity-H');
  doc.addFileToVFS('NotoNaskhArabic-Bold.ttf', assets.fontBold);
  doc.addFont('NotoNaskhArabic-Bold.ttf', 'Naskh', 'bold', undefined, 'Identity-H');

  const txt = minutesText(input);
  const sheet: Sheet = sumSheet({ branchName: input.branchName, results: input.results, counts: [], unknown: [] });

  const pageHeader = (landscape: boolean) => {
    const w = doc.internal.pageSize.getWidth();
    const right = w - 56;
    let logoW = 0;
    if (assets.logo) {
      logoW = landscape ? 58 : 86;
      doc.addImage(assets.logo, 'PNG', right - logoW, landscape ? 16 : 26, logoW, (logoW * 230) / 219);
    }
    doc.setTextColor(20);
    drawRtl(doc, HEADER_TITLE, { right: right - logoW - 18, y: landscape ? 52 : 70, width: 360, size: landscape ? 14 : 16 });
  };
  const pageNumber = () => {
    const w = doc.internal.pageSize.getWidth();
    const h = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(90);
    doc.text(String(doc.getNumberOfPages()), w - 56, h - 28, { align: 'right' });
  };

  // ---------- page 1 ----------
  const R = doc.internal.pageSize.getWidth() - 56; // right margin edge
  const W = doc.internal.pageSize.getWidth() - 112;
  pageHeader(false);
  doc.setTextColor(0);
  let y = 150;
  y = drawRtl(doc, txt.title, { right: R, y, width: W, size: 12 });
  y = drawRtl(doc, txt.dateLine, { right: R, y: y + 10, width: W, size: 12 });
  y = drawRtl(doc, txt.intro, { right: R, y: y + 10, width: W, size: 12 });

  const grid = categoryGrid(countedCategories(input.results));
  autoTable(doc, {
    startY: y + 2,
    margin: { left: 56, right: 56 },
    tableWidth: W,
    head: [[{ content: `${txt.dayWord}\n${txt.tableTitle}`, colSpan: 3, styles: { halign: 'center' } }]],
    body: grid,
    styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.4, halign: 'center', valign: 'middle', lineColor: [0, 0, 0], lineWidth: 0.5, textColor: 0 },
    headStyles: { fillColor: BRAND_RGB, textColor: 255, fontStyle: 'bold', fontSize: 9, lineColor: BRAND_RGB },
    alternateRowStyles: { fillColor: 255 },
    didParseCell: (d) => {
      if (d.section === 'body' && d.cell.raw === '') {
        d.cell.styles.lineWidth = 0; // empty tail cells stay blank, like the template
        d.cell.styles.fillColor = false as unknown as number;
      }
    },
  });
  y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 22;

  y = drawRtl(doc, txt.compare[0], { right: R, y, width: W, size: 12 });
  y = drawRtl(doc, txt.compare[1], { right: R, y, width: W, size: 12 });
  y = drawRtl(doc, txt.net, { right: R, y: y + 10, width: W, size: 12 });
  y = drawRtl(doc, txt.committee, { right: R, y: y + 10, width: W, size: 12 });
  const rowY = y + 8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(12);
  doc.text('1.', R - 6, rowY, { align: 'right' });
  drawRtl(doc, txt.committeeRow, { right: R - 28, y: rowY, width: W - 28, size: 12 });
  pageNumber();

  // ---------- page 2: the SUM table ----------
  doc.addPage('a4', 'landscape');
  pageHeader(true);
  const PW = doc.internal.pageSize.getWidth();
  const PR = PW - 40;
  y = drawRtl(doc, txt.comparisonHeading, { right: PR, y: 98, width: PW - 80, size: 11 });
  const head = (row: (string | number | null)[]) => row.map((c) => String(c ?? ''));
  const totals = new Set(sheet.totals ?? []);
  const heads = [0, ...(sheet.headers ?? [])];
  y += 2;
  heads.forEach((h, k) => {
    const end = k + 1 < heads.length ? heads[k + 1] : sheet.rows.length;
    const idx: number[] = [];
    const body: string[][] = [];
    for (let r = h + 1; r < end; r++) {
      if (!sheet.rows[r].length) continue;
      idx.push(r);
      body.push(sheet.rows[r].map((c, i) => formatCell(c, sheet.formats?.[i])));
    }
    autoTable(doc, {
      startY: y,
      margin: { left: 40, right: 40, top: 90, bottom: 56 },
      tableWidth: PW - 80,
      head: [head(sheet.rows[h])],
      body,
      styles: { font: 'helvetica', fontSize: 6.5, cellPadding: 1.5, halign: 'right', valign: 'middle', lineColor: [140, 140, 140], lineWidth: 0.4, textColor: 30 },
      headStyles: { fillColor: BRAND_RGB, textColor: 255, fontStyle: 'bold', halign: 'center' },
      columnStyles: { 0: { halign: 'left', cellWidth: 130 } },
      alternateRowStyles: { fillColor: [250, 245, 249] },
      rowPageBreak: 'avoid',
      didParseCell: (d) => {
        if (d.section === 'body' && totals.has(idx[d.row.index])) {
          d.cell.styles.fillColor = BRAND_RGB;
          d.cell.styles.textColor = 255;
          d.cell.styles.fontStyle = 'bold';
        }
      },
      didDrawPage: (d) => {
        if (d.pageNumber > 2) pageHeader(true);
        pageNumber();
      },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 14;
  });
  const H = doc.internal.pageSize.getHeight();
  if (y > H - 90) {
    doc.addPage('a4', 'landscape');
    pageHeader(true);
    pageNumber();
    y = 110;
  }
  drawRtl(doc, txt.managerSign, { right: PR, y: Math.min(y + 36, H - 60), width: 260, size: 16, bold: true });
  return doc;
}

export async function downloadMinutesPdf(input: MinutesInput, filename: string) {
  const assets = await loadMinutesAssets();
  const doc = await buildMinutesPdf(input, assets);
  saveBlob(doc.output('blob'), filename);
}

