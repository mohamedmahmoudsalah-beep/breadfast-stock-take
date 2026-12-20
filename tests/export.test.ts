import { describe, expect, it } from 'vitest';
import { buildDataset, buildExportSheets, dateLabel, DATA_COLS, whoCounted } from '@/lib/export';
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
  { seq: 3, round_no: 1, product_id: 'inc', barcode: 'B-inc', qty: 0, mode: 'add', counter_name: 'Mona', stand_number: '5', created_at: '2026-12-14T10:02:00Z' },
];

describe('excel export', () => {
  const sheets = buildExportSheets({ branchName: 'Alexandria FP #1', results, counts, unknown: [], dateLabel: '14 12 2026 Day 1' });
  const by = (n: string) => sheets.find((s) => s.name === n)!;

  it('has the same sheets as the reference workbook', () => {
    expect(sheets.map((s) => s.name)).toEqual(['Stock Take', 'Increase', 'Decrease', 'Missing PHY', 'Missing SYS', 'All Data', 'SUM']);
  });
  it('Stock Take uses the reference columns, one row per scan, then not-counted rows', () => {
    const rows = by('Stock Take').rows;
    expect(rows[0]).toEqual(['Barcode', 'Actual QTY', 'Product Name', 'Internal Cat.', 'Product ID', 'Stand Number', 'Name', 'Sys', 'Sum of actual', 'Variance', 'NOT COUNTED PHY']);
    expect(rows).toHaveLength(1 + 3 + 1);
    expect(rows[1].slice(0, 7)).toEqual(['B-inc', 3, 'N-inc', 'Cat', 'inc', '4', 'Ali']);
    expect(rows[1][7]).toBe(1); // sys
    expect(rows[1][9]).toBe(2); // variance
    expect(rows[4][10]).toBe('NOT COUNTED');
  });
  it('splits increase / decrease / missing with the reference columns', () => {
    expect(by('Increase').rows[0]).toEqual([...DATA_COLS, 'Double counted']);
    expect(by('Increase').rows.slice(1).map((x) => x[1])).toEqual(['inc']);
    expect(by('Decrease').rows.slice(1).map((x) => x[1])).toEqual(['dec']);
    expect(by('Missing PHY').rows[0]).toEqual(['Product ID', 'Product Name En', 'Internal Category', 'Total FP Stock', 'Cost', 'Total System', 'Barcode']);
    expect(by('Missing PHY').rows.slice(1).map((x) => x[0])).toEqual(['nc']);
    expect(by('Missing SYS').rows.slice(1).map((x) => x[1])).toEqual(['ms']);
    const inc = by('Increase').rows[1];
    expect(inc[9]).toBe(4); // variance amount = 2 * cost 2
    expect(inc[11]).toBe('Alexandria FP #1');
    expect(inc[12]).toBe('14 12 2026 Day 1');
  });
  it('flags double counted products and lists every counter and stand', () => {
    const inc = by('Increase').rows[1];
    expect(inc[15]).toBe('Double counted');
    expect(inc[13]).toBe('4, 5');
    expect(inc[14]).toBe('Ali, Mona');
    expect(whoCounted(results, counts).get('ms')?.double).toBe(false);
  });
  it('All Data has FP name, date, totals, then every product', () => {
    const rows = by('All Data').rows;
    expect(rows[0].slice(3, 5)).toEqual(['FP Name', 'Alexandria FP #1']);
    expect(rows[1].slice(3, 5)).toEqual(['Date', '14 12 2026 Day 1']);
    expect(rows[4].slice(4, 10)).toEqual([11, 17, 6, 22, 34, 12]); // totals of System/Physical/Variance Qty and Amounts
    expect(rows[5]).toEqual([...DATA_COLS]);
    expect(rows).toHaveLength(6 + 5);
    expect(by('All Data').header).toBe(5);
  });
  it('Missing SYS also carries unknown barcodes', () => {
    const sheet = buildDataset('missing_sys', { branchName: 'X', results, counts, unknown: [{ barcode: '777', qty: 2, counter_name: 'Ali', stand_number: '1', round_no: 1, created_at: 'x' }] });
    expect(sheet.rows.at(-1)?.[0]).toBe('777');
    expect(sheet.rows.at(-1)?.[5]).toBe(2);
  });
  it('date label matches the reference format', () => {
    expect(dateLabel('2026-12-14', 1)).toBe('14 12 2026 Day 1');
    expect(dateLabel('2026-01-05', 2)).toBe('05 01 2026 Day 2');
  });
  it('SUM follows the reference layout: branch + Grand Total, then every Internal Cat. and a Grand Total', () => {
    const sheet = by('SUM');
    const sum = sheet.rows;
    expect(sum[0][0]).toBe('FP Name');
    expect(sum[0]).toContain('Accuracy %');
    expect(sum[0]).toHaveLength(16);
    expect(sum[1][0]).toBe('Alexandria FP #1');
    expect(sum[1][1]).toBe(4); // count of item = system items
    expect(sum[2][0]).toBe('Grand Total');
    expect(sum[4][0]).toBe('Internal Cat.');
    expect(sheet.headers).toEqual([4]);
    expect(sum[5][0]).toBe('Cat');
    expect(sum.at(-1)?.[0]).toBe('Grand Total');
    expect(sheet.totals).toEqual([2, sum.length - 1]);
  });
  it('SUM shows losses as negatives and keeps gain / loss in amounts', () => {
    const sum = by('SUM').rows;
    const b = sum[1];
    const lossQty = b[9] as number, gainQty = b[10] as number;
    expect(lossQty).toBeLessThanOrEqual(0);
    expect(gainQty).toBeGreaterThanOrEqual(0);
    expect((b[11] as number)).toBeCloseTo(gainQty + lossQty, 3); // Variance = gain + loss
  });
  it('adds an Unknown Barcodes sheet only when needed', () => {
    const s = buildExportSheets({ branchName: 'X', results, counts, unknown: [{ barcode: '123', qty: 1, counter_name: 'Ali', stand_number: '1', round_no: 1, created_at: 'x' }] });
    expect(s.at(-1)?.name).toBe('Unknown Barcodes');
  });
});
