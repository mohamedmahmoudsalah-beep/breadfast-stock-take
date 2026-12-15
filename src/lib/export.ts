import { summarize, type ResultRow } from './calc';
import type { RawCount, UnknownRow } from './results';

type Cell = string | number | null;
export interface Sheet {
  name: string;
  rows: Cell[][];
}

/** Same sheets / columns as the reference workbook: Stock Take, Increase, Decrease, Missing PHY, Missing SYS, SUM. */
export function buildExportSheets(input: {
  branchName: string;
  results: ResultRow[];
  counts: RawCount[];
  unknown: UnknownRow[];
}): Sheet[] {
  const { branchName, results, counts, unknown } = input;
  const byId = new Map(results.map((r) => [r.product_id, r]));
  const v = (n: number) => Math.round(n * 1000) / 1000;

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

  const detail = (rows: ResultRow[]): Cell[][] => [
    ['Product ID', 'Barcode', 'Product Name', 'Internal Cat.', 'Sys', 'Actual', 'Variance', 'Cost', 'Variance Amount'],
    ...rows.map((r) => [r.product_id, r.barcode, r.name, r.internal_category, v(r.system_qty), v(r.counted_qty), v(r.variance), r.cost, v(r.variance * r.cost)] as Cell[]),
  ];
  const of = (s: ResultRow['status']) => results.filter((r) => r.status === s);

  const sum = summarize(results);
  const head: Cell[] = [
    'FP Name', 'Count of Item', 'System Qty', 'Physical Qty', 'Variance Qty', 'System Amount', 'Physical Amount', 'Variance Amount',
    'Phy vs Sys %', 'Loss Qty', 'Gain Qty', 'Loss Amount', 'Gain Amount', 'Accuracy %',
  ];
  const line = (name: string, b: typeof sum.total): Cell[] => [
    name, b.items, b.systemQty, b.physicalQty, b.varianceQty, b.systemAmount, b.physicalAmount, b.varianceAmount,
    b.phyVsSysPct, b.lossQty, b.gainQty, b.lossAmount, b.gainAmount, b.accuracyPct,
  ];
  const sumSheet: Cell[][] = [
    head, line(branchName, sum.total), [],
    ['Internal Category', 'Count of Item', 'Missing Items', 'Missing Qty', 'SKU VAR', 'QTY VAR', 'System Amount', 'Physical Amount', 'Variance Amount', 'Accuracy %'],
    ...sum.byCategory.map(({ category, block: b }) => [
      category, b.items, b.notCountedItems, b.notCountedQty, b.skuVar, b.qtyVar, b.systemAmount, b.physicalAmount, b.varianceAmount, b.accuracyPct,
    ] as Cell[]),
  ];

  const sheets: Sheet[] = [
    { name: 'Stock Take', rows: stockTake },
    { name: 'Increase', rows: detail(of('increase')) },
    { name: 'Decrease', rows: detail(of('decrease')) },
    { name: 'Missing PHY', rows: detail(of('not_counted')) },
    { name: 'Missing SYS', rows: detail(of('missing_sys')) },
    { name: 'SUM', rows: sumSheet },
  ];
  if (unknown.length) {
    sheets.push({
      name: 'Unknown Barcodes',
      rows: [['Barcode', 'Qty', 'Counter', 'Stand', 'Round', 'At'], ...unknown.map((u) => [u.barcode, Number(u.qty), u.counter_name, u.stand_number, u.round_no, u.created_at] as Cell[])],
    });
  }
  return sheets;
}
