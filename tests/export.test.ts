import { describe, expect, it } from 'vitest';
import { buildExportSheets } from '@/lib/export';
import type { ResultRow } from '@/lib/calc';
import type { RawCount } from '@/lib/results';

const r = (o: Partial<ResultRow> & { product_id: string }): ResultRow => ({
  name: `N-${o.product_id}`, internal_category: 'Cat', barcode: `B-${o.product_id}`, system_qty: 0, counted_qty: 0, variance: 0, cost: 2, status: 'matched', last_round: 1, ...o,
});
const results: ResultRow[] = [
  r({ product_id: 'inc', system_qty: 1, counted_qty: 3, variance: 2, status: 'increase' }),
  r({ product_id: 'dec', system_qty: 5, counted_qty: 4, variance: -1, status: 'decrease' }),
  r({ product_id: 'nc', system_qty: 2, counted_qty: 0, variance: -2, status: 'not_counted' }),
  r({ product_id: 'ms', system_qty: 0, counted_qty: 7, variance: 7, status: 'missing_sys' }),
  r({ product_id: 'ok', system_qty: 3, counted_qty: 3, variance: 0, status: 'matched' }),
];
const counts: RawCount[] = [
  { seq: 1, round_no: 1, product_id: 'inc', barcode: 'B-inc', qty: 3, mode: 'add', counter_name: 'Ali', stand_number: '4', created_at: '2026-12-14T10:00:00Z' },
  { seq: 2, round_no: 1, product_id: 'ms', barcode: '999', qty: 7, mode: 'add', counter_name: 'Mona', stand_number: '5', created_at: '2026-12-14T10:01:00Z' },
];

describe('excel export', () => {
  const sheets = buildExportSheets({ branchName: 'Alexandria FP #1', results, counts, unknown: [] });
  const by = (n: string) => sheets.find((s) => s.name === n)!;

  it('has the same sheets as the reference workbook', () => {
    expect(sheets.map((s) => s.name)).toEqual(['Stock Take', 'Increase', 'Decrease', 'Missing PHY', 'Missing SYS', 'SUM']);
  });
  it('Stock Take uses the reference columns, one row per scan, then not-counted rows', () => {
    const rows = by('Stock Take').rows;
    expect(rows[0]).toEqual(['Barcode', 'Actual QTY', 'Product Name', 'Internal Cat.', 'Product ID', 'Stand Number', 'Name', 'Sys', 'Sum of actual', 'Variance', 'NOT COUNTED PHY']);
    expect(rows).toHaveLength(1 + 2 + 1);
    expect(rows[1].slice(0, 7)).toEqual(['B-inc', 3, 'N-inc', 'Cat', 'inc', '4', 'Ali']);
    expect(rows[1][7]).toBe(1); // sys
    expect(rows[1][9]).toBe(2); // variance
    expect(rows[3][10]).toBe('NOT COUNTED');
  });
  it('splits increase / decrease / missing', () => {
    expect(by('Increase').rows.slice(1).map((x) => x[0])).toEqual(['inc']);
    expect(by('Decrease').rows.slice(1).map((x) => x[0])).toEqual(['dec']);
    expect(by('Missing PHY').rows.slice(1).map((x) => x[0])).toEqual(['nc']);
    expect(by('Missing SYS').rows.slice(1).map((x) => x[0])).toEqual(['ms']);
    expect(by('Increase').rows[1][8]).toBe(4); // variance amount = 2 * cost 2
  });
  it('SUM carries the sheet indicators and the branch name', () => {
    const sum = by('SUM').rows;
    expect(sum[0][0]).toBe('FP Name');
    expect(sum[0]).toContain('Accuracy %');
    expect(sum[1][0]).toBe('Alexandria FP #1');
    expect(sum[1][1]).toBe(4); // count of item = system items
    expect(sum[3][0]).toBe('Internal Category');
  });
  it('adds an Unknown Barcodes sheet only when needed', () => {
    const s = buildExportSheets({ branchName: 'X', results, counts, unknown: [{ barcode: '123', qty: 1, counter_name: 'Ali', stand_number: '1', round_no: 1, created_at: 'x' }] });
    expect(s.at(-1)?.name).toBe('Unknown Barcodes');
  });
});
