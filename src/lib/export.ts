import { summarize, type ResultRow } from './calc';
import type { RawCount, UnknownRow } from './results';

type Cell = string | number | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
  /** index of the table header row; rows above it are a preamble (FP name, date, totals). Default 0. */
  header?: number;
}

/** Columns of the reference workbook's All Data / Increase / Decrease / Missing SYS sheets. */
export const DATA_COLS = [
  'Barcode', 'Product ID', 'Product Name', 'Cost', 'System Qty', 'Physical Qty', 'Variance Qty', 'System Amount',
  'Physical Amount', 'Variance Amount', 'Internal Cat.', 'FP Name', 'Date', 'Stand Number', 'Name',
] as const;

const v = (n: number) => Math.round(n * 1000) / 1000;
const m = (n: number) => Math.round(n * 100) / 100;

/** "2026-12-14" + day 1 -> "14 12 2026 Day 1" (the date label used in the reference workbook). */
export function dateLabel(isoDate: string, day: number): string {
  const [y, mo, d] = isoDate.split('-');
  return `${d} ${mo} ${y} Day ${day}`;
}

export interface ExportInput {
  branchName: string;
  results: ResultRow[];
  counts: RawCount[];
  unknown: UnknownRow[];
  /** e.g. "14 12 2026 Day 1"; empty when unknown */
  dateLabel?: string;
}

interface WhoInfo { stands: string; names: string; double: boolean }

/** Per product: who counted it in the round that decided its result, and whether more than one person did. */
export function whoCounted(results: ResultRow[], counts: RawCount[]): Map<string, WhoInfo> {
  const lastRound = new Map(results.map((r) => [r.product_id, r.last_round]));
  const all = new Map<string, RawCount[]>();
  for (const c of counts) all.set(c.product_id, [...(all.get(c.product_id) ?? []), c]);
  // people of the deciding round; if only an admin edit decided it (no counter in that round), fall back to everyone who counted it
  const by = new Map<string, RawCount[]>();
  for (const [pid, list] of all) {
    const lr = lastRound.get(pid);
    const inRound = lr === undefined || lr === null ? list : list.filter((c) => c.round_no === lr);
    by.set(pid, inRound.length ? inRound : list);
  }
  const out = new Map<string, WhoInfo>();
  for (const [pid, list] of by) {
    const names = [...new Set(list.map((c) => c.counter_name))];
    const stands = [...new Set(list.map((c) => c.stand_number).filter((x): x is string => !!x))];
    out.set(pid, { stands: stands.join(', '), names: names.join(', '), double: names.length > 1 });
  }
  return out;
}

function dataRow(r: ResultRow, who: WhoInfo | undefined, ctx: { branchName: string; dateLabel: string }): Cell[] {
  return [
    r.barcode, r.product_id, r.name, m(r.cost), v(r.system_qty), v(r.counted_qty), v(r.variance), m(r.system_qty * r.cost),
    m(r.counted_qty * r.cost), m(r.variance * r.cost), r.internal_category, ctx.branchName, ctx.dateLabel, who?.stands ?? null, who?.names ?? null,
  ];
}

/** All Data: FP name + date + totals on top, then one row per product (same as the reference sheet). */
export function allDataSheet(input: ExportInput): Sheet {
  const ctx = { branchName: input.branchName, dateLabel: input.dateLabel ?? '' };
  const who = whoCounted(input.results, input.counts);
  const rows = input.results.map((r) => dataRow(r, who.get(r.product_id), ctx));
  const sum = (i: number) => m(rows.reduce((s, r) => s + Number(r[i] ?? 0), 0));
  return {
    name: 'All Data',
    header: 5,
    rows: [
      ['', '', '', 'FP Name', input.branchName],
      ['', '', '', 'Date', ctx.dateLabel],
      [],
      [],
      ['', '', '', '', sum(4), sum(5), sum(6), sum(7), sum(8), sum(9)],
      [...DATA_COLS],
      ...rows,
    ],
  };
}

function statusSheet(name: string, status: ResultRow['status'], input: ExportInput, doubleCol: boolean): Sheet {
  const ctx = { branchName: input.branchName, dateLabel: input.dateLabel ?? '' };
  const who = whoCounted(input.results, input.counts);
  return {
    name,
    rows: [
      [...DATA_COLS, ...(doubleCol ? ['Double counted'] : [])],
      ...input.results.filter((r) => r.status === status).map((r) => [...dataRow(r, who.get(r.product_id), ctx), ...(doubleCol ? [who.get(r.product_id)?.double ? 'Double counted' : null] : [])]),
    ],
  };
}

function missingSysSheet(input: ExportInput): Sheet {
  const ctx = { branchName: input.branchName, dateLabel: input.dateLabel ?? '' };
  const who = whoCounted(input.results, input.counts);
  const known = input.results.filter((r) => r.status === 'missing_sys').map((r) => dataRow(r, who.get(r.product_id), ctx));
  const unknown = input.unknown.map((u): Cell[] => [u.barcode, null, null, null, null, v(Number(u.qty)), v(Number(u.qty)), 0, 0, 0, null, ctx.branchName, ctx.dateLabel, u.stand_number, u.counter_name]);
  return { name: 'Missing SYS', rows: [[...DATA_COLS], ...known, ...unknown] };
}

function missingPhySheet(input: ExportInput): Sheet {
  return {
    name: 'Missing PHY',
    rows: [
      ['Product ID', 'Product Name En', 'Internal Category', 'Total FP Stock', 'Cost', 'Total System', 'Barcode'],
      ...input.results.filter((r) => r.status === 'not_counted').map((r): Cell[] => [r.product_id, r.name, r.internal_category, v(r.system_qty), m(r.cost), m(r.system_qty * r.cost), r.barcode]),
    ],
  };
}

function sumSheet(input: ExportInput): Sheet {
  const sum = summarize(input.results);
  const head: Cell[] = [
    'FP Name', 'Count of Item', 'System Qty', 'Physical Qty', 'Variance Qty', 'System Amount', 'Physical Amount', 'Variance Amount',
    'Phy vs Sys %', 'Loss Qty', 'Gain Qty', 'Loss Amount', 'Gain Amount', 'Accuracy %',
  ];
  const line = (name: string, b: typeof sum.total): Cell[] => [
    name, b.items, b.systemQty, b.physicalQty, b.varianceQty, b.systemAmount, b.physicalAmount, b.varianceAmount,
    b.phyVsSysPct, b.lossQty, b.gainQty, b.lossAmount, b.gainAmount, b.accuracyPct,
  ];
  return {
    name: 'SUM',
    rows: [
      head, line(input.branchName, sum.total), [],
      ['Internal Category', 'Count of Item', 'Missing Items', 'Missing Qty', 'SKU VAR', 'QTY VAR', 'System Amount', 'Physical Amount', 'Variance Amount', 'Accuracy %'],
      ...sum.byCategory.map(({ category, block: b }) => [
        category, b.items, b.notCountedItems, b.notCountedQty, b.skuVar, b.qtyVar, b.systemAmount, b.physicalAmount, b.varianceAmount, b.accuracyPct,
      ] as Cell[]),
    ],
  };
}

export type DatasetId = 'all' | 'increase' | 'decrease' | 'missing_phy' | 'missing_sys' | 'sum';
export const DATASETS: { id: DatasetId; label: string }[] = [
  { id: 'all', label: 'ALL DATA' },
  { id: 'increase', label: 'الزيادات' },
  { id: 'decrease', label: 'النواقص' },
  { id: 'missing_phy', label: 'ما اتجردش (Missing PHY)' },
  { id: 'missing_sys', label: 'مجرود وملوش سيستم (Missing SYS)' },
  { id: 'sum', label: 'SUM' },
];

export function buildDataset(id: DatasetId, input: ExportInput): Sheet {
  switch (id) {
    case 'all': return allDataSheet(input);
    case 'increase': return statusSheet('Increase', 'increase', input, true);
    case 'decrease': return statusSheet('Decrease', 'decrease', input, true);
    case 'missing_phy': return missingPhySheet(input);
    case 'missing_sys': return missingSysSheet(input);
    case 'sum': return sumSheet(input);
  }
}

/** Same sheets / columns as the reference workbook: Stock Take, Increase, Decrease, Missing PHY, Missing SYS, All Data, SUM. */
export function buildExportSheets(input: ExportInput): Sheet[] {
  const { results, counts, unknown } = input;
  const byId = new Map(results.map((r) => [r.product_id, r]));

  const stockTake: Cell[][] = [[
    'Barcode', 'Actual QTY', 'Product Name', 'Internal Cat.', 'Product ID', 'Stand Number', 'Name', 'Sys', 'Sum of actual', 'Variance', 'NOT COUNTED PHY',
  ]];
  for (const c of counts) {
    const r = byId.get(c.product_id);
    stockTake.push([
      c.barcode ?? r?.barcode ?? null, v(Number(c.qty)), r?.name ?? null, r?.internal_category ?? null, c.product_id,
      c.stand_number, c.counter_name, r ? v(r.system_qty) : 0, r ? v(r.counted_qty) : null, r ? v(r.variance) : null, null,
    ]);
  }
  for (const r of results.filter((x) => x.status === 'not_counted')) {
    stockTake.push([r.barcode, null, r.name, r.internal_category, r.product_id, null, null, v(r.system_qty), 0, v(r.variance), 'NOT COUNTED']);
  }

  const sheets: Sheet[] = [
    { name: 'Stock Take', rows: stockTake },
    buildDataset('increase', input),
    buildDataset('decrease', input),
    buildDataset('missing_phy', input),
    buildDataset('missing_sys', input),
    buildDataset('all', input),
    buildDataset('sum', input),
  ];
  if (unknown.length) {
    sheets.push({
      name: 'Unknown Barcodes',
      rows: [['Barcode', 'Qty', 'Counter', 'Stand', 'Round', 'At'], ...unknown.map((u) => [u.barcode, Number(u.qty), u.counter_name, u.stand_number, u.round_no, u.created_at] as Cell[])],
    });
  }
  return sheets;
}
