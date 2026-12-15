import { describe, expect, it } from 'vitest';
import {
  distributeByCategory, effectiveQty, normalizeRow, progressOf, recountCandidates, summarize, summarizeRows,
  type ResultRow,
} from '@/lib/calc';

const row = (o: Partial<ResultRow> & { product_id: string }): ResultRow => ({
  name: o.product_id, internal_category: 'A', barcode: null, system_qty: 0, counted_qty: 0,
  variance: 0, cost: 1, status: 'matched', last_round: 1, ...o,
});

const rows: ResultRow[] = [
  row({ product_id: 'm', system_qty: 10, counted_qty: 10, variance: 0, cost: 2, status: 'matched' }),
  row({ product_id: 'inc', system_qty: 5, counted_qty: 8, variance: 3, cost: 10, status: 'increase', internal_category: 'B' }),
  row({ product_id: 'dec', system_qty: 10, counted_qty: 6, variance: -4, cost: 5, status: 'decrease' }),
  row({ product_id: 'nc', system_qty: 4, counted_qty: 0, variance: -4, cost: 5, status: 'not_counted', internal_category: 'B' }),
  row({ product_id: 'ms', system_qty: 0, counted_qty: 2, variance: 2, cost: 3, status: 'missing_sys' }),
];

describe('summarize', () => {
  const s = summarizeRows(rows);
  it('counts system items only (missing SYS excluded)', () => expect(s.items).toBe(4));
  it('quantities', () => {
    expect(s.systemQty).toBe(29);
    expect(s.physicalQty).toBe(26);
    expect(s.varianceQty).toBe(-3);
  });
  it('amounts use cost', () => {
    expect(s.systemAmount).toBe(10 * 2 + 5 * 10 + 10 * 5 + 4 * 5); // 140
    expect(s.physicalAmount).toBe(10 * 2 + 8 * 10 + 6 * 5 + 0 + 2 * 3); // 136
    expect(s.varianceAmount).toBe(-4);
  });
  it('loss / gain split (not counted is a loss, missing SYS is a gain)', () => {
    expect(s.lossQty).toBe(8);
    expect(s.gainQty).toBe(5);
    expect(s.lossAmount).toBe(4 * 5 + 4 * 5); // 40
    expect(s.gainAmount).toBe(3 * 10 + 2 * 3); // 36
  });
  it('percentages', () => {
    expect(s.phyVsSysPct).toBeCloseTo((136 / 140) * 100, 3);
    expect(s.accuracyPct).toBeCloseTo((1 - 76 / 140) * 100, 3);
  });
  it('sku / qty variance and not counted', () => {
    expect(s.skuVar).toBe(4);
    expect(s.qtyVar).toBe(13);
    expect(s.notCountedItems).toBe(1);
    expect(s.notCountedQty).toBe(4);
  });
  it('accuracy never goes below 0 and handles zero system', () => {
    const bad = summarizeRows([row({ product_id: 'x', system_qty: 1, counted_qty: 100, variance: 99, cost: 1, status: 'increase' })]);
    expect(bad.accuracyPct).toBe(0);
    const none = summarizeRows([]);
    expect(none.accuracyPct).toBeNull();
    expect(none.phyVsSysPct).toBeNull();
  });
  it('breaks down per category, sorted', () => {
    const sum = summarize(rows);
    expect(sum.byCategory.map((c) => c.category)).toEqual(['A', 'B']);
    expect(sum.byCategory[1].block.notCountedItems).toBe(1);
    expect(sum.total.items).toBe(4);
  });
});

describe('progress', () => {
  it('ignores missing SYS and computes remaining', () => {
    expect(progressOf(rows)).toEqual({ expected: 4, counted: 3, remaining: 1, pct: 75 });
  });
  it('is 0 for an empty snapshot', () => expect(progressOf([]).pct).toBe(0));
});

describe('effectiveQty (add / set corrections)', () => {
  it('sums adds', () => expect(effectiveQty([{ qty: 4, mode: 'add' }, { qty: 6, mode: 'add' }])).toBe(10));
  it('set replaces everything before it', () =>
    expect(effectiveQty([{ qty: 4, mode: 'add' }, { qty: 9, mode: 'set' }, { qty: 1, mode: 'add' }])).toBe(10));
  it('uses the latest set', () =>
    expect(effectiveQty([{ qty: 5, mode: 'set' }, { qty: 2, mode: 'set' }])).toBe(2));
  it('empty is zero', () => expect(effectiveQty([])).toBe(0));
});

describe('recount', () => {
  it('picks not-counted and/or variance rows', () => {
    expect(recountCandidates(rows, { notCounted: true, withVariance: false }).map((r) => r.product_id)).toEqual(['nc']);
    expect(recountCandidates(rows, { notCounted: false, withVariance: true }).map((r) => r.product_id).sort()).toEqual(['dec', 'inc', 'ms']);
    expect(recountCandidates(rows, { notCounted: true, withVariance: true })).toHaveLength(4);
  });
  it('distributes whole categories and balances load', () => {
    const items = [
      ...Array.from({ length: 6 }, (_, i) => ({ product_id: `a${i}`, internal_category: 'A' })),
      ...Array.from({ length: 4 }, (_, i) => ({ product_id: `b${i}`, internal_category: 'B' })),
      ...Array.from({ length: 3 }, (_, i) => ({ product_id: `c${i}`, internal_category: 'C' })),
    ];
    const out = distributeByCategory(items, ['u1', 'u2']);
    expect(out).toHaveLength(13);
    const cat = (p: string) => items.find((i) => i.product_id === p)!.internal_category;
    const owner = new Map<string, Set<string | null>>();
    for (const o of out) owner.set(cat(o.product_id)!, (owner.get(cat(o.product_id)!) ?? new Set()).add(o.assigned_to));
    for (const s of owner.values()) expect(s.size).toBe(1); // a category never splits
    const load = (u: string) => out.filter((o) => o.assigned_to === u).length;
    expect(Math.abs(load('u1') - load('u2'))).toBeLessThanOrEqual(3);
  });
  it('no counters selected -> unassigned', () => {
    expect(distributeByCategory([{ product_id: 'x', internal_category: 'A' }], [])).toEqual([{ product_id: 'x', assigned_to: null }]);
  });
});

describe('normalizeRow', () => {
  it('converts numeric strings from PostgREST', () => {
    const r = normalizeRow({ product_id: 'P', name: 'N', system_qty: '5.000', counted_qty: '3.500', variance: '-1.500', cost: '2.5000', status: 'decrease', last_round: 2 });
    expect(r.system_qty).toBe(5);
    expect(r.variance).toBe(-1.5);
    expect(r.cost).toBe(2.5);
  });
});
