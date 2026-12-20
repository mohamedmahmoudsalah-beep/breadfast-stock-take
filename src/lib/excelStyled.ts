import type { Sheet, CellFormat } from './export';
import { BRAND_HEX } from './brand';
import { saveBlob } from './download';

type Style = Record<string, unknown>;

const side = (rgb: string) => ({ style: 'thin', color: { rgb } });
const box = (rgb: string) => ({ top: side(rgb), bottom: side(rgb), left: side(rgb), right: side(rgb) });
const GRID = '8C8C8C';

const FORMAT_Z: Record<CellFormat, string> = { int: '#,##0', num: '#,##0.00', pct0: '0%', pct2: '0.00%' };

const STYLE = {
  header: { font: { bold: true, color: { rgb: 'FFFFFF' }, sz: 11 }, fill: { patternType: 'solid', fgColor: { rgb: BRAND_HEX } }, alignment: { horizontal: 'center', vertical: 'center', wrapText: true }, border: box(GRID) } as Style,
  total: { font: { bold: true, color: { rgb: 'FFFFFF' } }, fill: { patternType: 'solid', fgColor: { rgb: BRAND_HEX } }, alignment: { vertical: 'center' }, border: box(GRID) } as Style,
  body: { alignment: { vertical: 'center' }, border: box(GRID) } as Style,
  pre: { font: { bold: true } } as Style,
};

const safeName = (n: string, used: Set<string>) => {
  let base = n.replace(/[\[\]:*?/\\]/g, ' ').trim().slice(0, 31) || 'Sheet';
  let i = 2;
  while (used.has(base.toLowerCase())) base = `${base.slice(0, 28)} ${i++}`;
  used.add(base.toLowerCase());
  return base;
};

/** Plain sheets -> an .xlsx with the company-purple header, grid borders, number formats and fitted column widths. */
export async function buildStyledWorkbook(sheets: Sheet[]) {
  const mod = (await import('xlsx-js-style')) as unknown as { default?: typeof import('xlsx-js-style') } & typeof import('xlsx-js-style');
  const X = mod.default ?? mod;
  const wb = X.utils.book_new();
  const used = new Set<string>();
  for (const sh of sheets) {
    const ws = X.utils.aoa_to_sheet(sh.rows);
    const head = sh.header ?? 0;
    const headerRows = new Set([head, ...(sh.headers ?? [])]);
    const totalRows = new Set(sh.totals ?? []);
    const widths: number[] = [];
    sh.rows.forEach((row, r) => {
      const kind = headerRows.has(r) ? 'header' : totalRows.has(r) ? 'total' : r < head ? 'pre' : 'body';
      row.forEach((val, c) => {
        const ref = X.utils.encode_cell({ r, c });
        const cell = ws[ref] as { s?: Style; z?: string; t?: string } | undefined;
        if (!cell) {
          // empty cells inside a table still get the grid, so the table is a clean block
          if (kind === 'header' || kind === 'total' || kind === 'body') ws[ref] = { t: 's', v: '', s: STYLE[kind] };
          return;
        }
        const base = STYLE[kind];
        const style: Style = { ...base };
        if (typeof val === 'number') {
          const f = sh.formats?.[c];
          if (f && kind !== 'header') cell.z = f === 'num' ? (Number.isInteger(Math.round(val * 100) / 100) ? '#,##0' : '#,##0.00') : FORMAT_Z[f];
          if (kind === 'body' || kind === 'total') style.alignment = { ...(base.alignment as object), horizontal: 'right' };
        }
        cell.s = style;
        if (r < 300) {
          const text = typeof val === 'number' ? String(Math.round(val * 100) / 100) : String(val ?? '');
          widths[c] = Math.max(widths[c] ?? 0, Math.min(48, text.length + (kind === 'header' ? 4 : 2)));
        }
      });
    });
    ws['!cols'] = widths.map((w) => ({ wch: Math.max(8, w) }));
    ws['!rows'] = sh.rows.map((_, r) => (headerRows.has(r) ? { hpt: 24 } : {}));
    const width = Math.max(...sh.rows.map((r) => r.length), 1);
    if (!sh.headers?.length && sh.rows.length > head + 1) {
      ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: head, c: 0 }, e: { r: sh.rows.length - 1, c: width - 1 } }) };
    }
    X.utils.book_append_sheet(wb, ws, safeName(sh.name, used));
  }
  return { wb, X };
}

export async function downloadStyledWorkbook(sheets: Sheet[], filename: string) {
  const { wb, X } = await buildStyledWorkbook(sheets);
  const out = X.write(wb, { type: 'array', bookType: 'xlsx', cellStyles: true }) as ArrayBuffer;
  saveBlob(new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), filename);
}
