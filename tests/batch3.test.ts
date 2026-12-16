import { describe, expect, it } from 'vitest';
import { applyFilters, categoriesOf, isFiltered, noFilters, parseQty, peopleOf } from '@/lib/alldata';
import { BRANCH_FIELDS, BRANCH_TEMPLATE_ROWS, parseBranches } from '@/lib/branches';
import { autoMap } from '@/lib/mapping';
import { fitColumnWidths, isNumericColumn } from '@/lib/pdfLayout';
import { whoCounted, DATA_COLS } from '@/lib/export';
import type { ResultRow } from '@/lib/calc';
import type { RawCount } from '@/lib/results';

const row = (id: string, status: ResultRow['status'], cat: string | null, variance = 0, name = id, barcode: string | null = null): ResultRow => ({
  product_id: id, name, internal_category: cat, barcode, system_qty: 1, counted_qty: 1 + variance, variance, cost: 1, status, last_round: 1,
});
const cnt = (pid: string, who: string, round = 1): RawCount => ({ seq: 1, round_no: round, product_id: pid, barcode: null, qty: 1, mode: 'add', counter_name: who, stand_number: '1', created_at: 'x' });

describe('ALL DATA filters', () => {
  const rows = [row('a', 'increase', 'Dairy', 2, 'Milk', '111'), row('b', 'decrease', 'Dairy', -1, 'Cheese'), row('c', 'matched', 'Dry', 0, 'Rice'), row('d', 'not_counted', null, -1, 'Salt')];
  const counts = [cnt('a', 'Ali'), cnt('b', 'Mona'), cnt('c', 'Ali')];
  it('no filters keeps everything', () => {
    expect(applyFilters(rows, counts, noFilters)).toHaveLength(4);
    expect(isFiltered(noFilters)).toBe(false);
  });
  it('status, category, person, variance and text combine', () => {
    expect(applyFilters(rows, counts, { ...noFilters, status: 'decrease' }).map((r) => r.product_id)).toEqual(['b']);
    expect(applyFilters(rows, counts, { ...noFilters, category: 'Dairy' }).map((r) => r.product_id)).toEqual(['a', 'b']);
    expect(applyFilters(rows, counts, { ...noFilters, person: 'Ali' }).map((r) => r.product_id)).toEqual(['a', 'c']);
    expect(applyFilters(rows, counts, { ...noFilters, onlyVariance: true }).map((r) => r.product_id)).toEqual(['a', 'b', 'd']);
    expect(applyFilters(rows, counts, { ...noFilters, q: '111' }).map((r) => r.product_id)).toEqual(['a']);
    expect(applyFilters(rows, counts, { ...noFilters, category: 'Dairy', person: 'Ali', onlyVariance: true }).map((r) => r.product_id)).toEqual(['a']);
    expect(isFiltered({ ...noFilters, q: 'x' })).toBe(true);
  });
  it('lists for the dropdowns', () => {
    expect(categoriesOf(rows)).toEqual(['Dairy', 'Dry']);
    expect(peopleOf(counts)).toEqual(['Ali', 'Mona']);
  });
  it('quantity input', () => {
    expect(parseQty('12,5')).toBe(12.5);
    expect(parseQty(' 3 ')).toBe(3);
    expect(parseQty('')).toBeNull();
    expect(parseQty('abc')).toBeNull();
  });
});

describe('branch import', () => {
  it('template has a header and two examples', () => {
    expect(BRANCH_TEMPLATE_ROWS[0]).toEqual(['Branch Name']);
    expect(BRANCH_TEMPLATE_ROWS).toHaveLength(3);
  });
  it('reads the mapped column, skips duplicates and existing branches', () => {
    const headers = ['Branch Name'];
    const mapping = autoMap(headers, BRANCH_FIELDS);
    expect(mapping.name).toBe('Branch Name');
    const r = parseBranches([
      { 'Branch Name': 'Alexandria FP #1' }, { 'Branch Name': ' cairo  fp #2 ' }, { 'Branch Name': 'Cairo FP #2' },
      { 'Branch Name': 'Giza FP' }, { 'Branch Name': '' },
    ], headers, mapping, ['giza fp']);
    expect(r.names).toEqual(['Alexandria FP #1', 'cairo fp #2']);
    expect(r.skipped).toEqual(['Cairo FP #2', 'Giza FP']);
  });
  it('falls back to the first column and understands Arabic headers', () => {
    expect(parseBranches([{ x: 'A' }, { x: 'B' }], ['x'], {}, []).names).toEqual(['A', 'B']);
    expect(autoMap(['اسم الفرع'], BRANCH_FIELDS).name).toBe('اسم الفرع');
  });
});

describe('PDF column fitting', () => {
  const header = [...DATA_COLS] as string[];
  const body = Array.from({ length: 50 }, (_, i) => ['6221234567890', `P${i}`, 'A fairly long product name that must wrap onto two lines', '12.5', '10', '9', '-1', '125', '112.5', '-12.5', 'Dairy & Eggs', 'Alexandria FP #1', '14 12 2026 Day 1', '4, 5', 'Ali, Mona']);
  const total = 842 - 48;
  it('always fits the page exactly', () => {
    const w = fitColumnWidths(header, body, total);
    expect(w).toHaveLength(15);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(total, 3);
  });
  it('every column is at least as wide as its longest unbreakable word', () => {
    const w = fitColumnWidths(header, body, total);
    expect(w[0]).toBeGreaterThanOrEqual('6221234567890'.length * 6.5 * 0.55); // barcode never gets cut
    expect(w[12]).toBeGreaterThanOrEqual('Alexandria'.length * 6.5 * 0.55);
    expect(Math.min(...w)).toBeGreaterThan(15);
  });
  it('the long name column gets the most room', () => {
    const w = fitColumnWidths(header, body, total);
    expect(w[2]).toBe(Math.max(...w));
  });
  it('detects numeric columns for right alignment', () => {
    expect(isNumericColumn(body, 3)).toBe(true);
    expect(isNumericColumn(body, 2)).toBe(false);
  });
  it('tiny pages still return one width per column', () => {
    const w = fitColumnWidths(header, body, 200);
    expect(w.reduce((a, b) => a + b, 0)).toBeCloseTo(200, 3);
  });
});

describe('who counted (admin edits excluded upstream)', () => {
  it('falls back to every counter when only an admin edit decided the final round', () => {
    const results = [{ ...row('a', 'increase', 'Dairy', 1), last_round: 3 }];
    const w = whoCounted(results, [cnt('a', 'Ali', 1), cnt('a', 'Mona', 2)]);
    expect(w.get('a')?.names).toBe('Ali, Mona');
  });
  it('still prefers the deciding round when counters worked in it', () => {
    const results = [{ ...row('a', 'increase', 'Dairy', 1), last_round: 2 }];
    const w = whoCounted(results, [cnt('a', 'Ali', 1), cnt('a', 'Mona', 2)]);
    expect(w.get('a')?.names).toBe('Mona');
    expect(w.get('a')?.double).toBe(false);
  });
});
