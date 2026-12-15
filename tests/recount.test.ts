import { describe, expect, it } from 'vitest';
import { barcodeVariants } from '@/lib/barcode';
import { imageSrc } from '@/lib/image';
import { countRemaining, groupRemaining, mergeDone, normalizeItem, type RecountItem } from '@/lib/recount';
import { recountSelection, type ResultRow } from '@/lib/calc';

const item = (id: string, cat: string | null, kind: 'variance' | 'not_counted' = 'variance', name = id): RecountItem =>
  normalizeItem({ product_id: id, name, internal_category: cat, kind, barcode: null, image_url: null, prev_qty: null });

describe('barcode variants', () => {
  it('UPC-A seen as EAN-13 and back', () => {
    expect(barcodeVariants('0614514331071')).toContain('614514331071');
    expect(barcodeVariants('614514331071')).toContain('0614514331071');
  });
  it('keeps the original first and ignores empty', () => {
    expect(barcodeVariants(' 6221234567890 ')[0]).toBe('6221234567890');
    expect(barcodeVariants('  ')).toEqual([]);
  });
});

describe('image links', () => {
  it('turns Drive share links into thumbnails', () => {
    expect(imageSrc('https://drive.google.com/file/d/ABC_123-x/view?usp=sharing')).toBe('https://drive.google.com/thumbnail?id=ABC_123-x&sz=w800');
    expect(imageSrc('https://drive.google.com/open?id=ABC123')).toContain('id=ABC123');
  });
  it('keeps normal links and rejects non-http', () => {
    expect(imageSrc('https://x.com/a.png')).toBe('https://x.com/a.png');
    expect(imageSrc('javascript:alert(1)')).toBeNull();
    expect(imageSrc(null)).toBeNull();
  });
});

describe('recount list', () => {
  const items = [item('1', 'Milk', 'variance', 'B'), item('2', 'Milk', 'variance', 'A'), item('3', 'Dry', 'not_counted'), item('4', null, 'variance')];
  it('groups by category, drops done items, sorts', () => {
    const g = groupRemaining(items, 'variance', new Set(['4']));
    expect(g.map((x) => x.category)).toEqual(['Milk']);
    expect(g[0].items.map((x) => x.name)).toEqual(['A', 'B']);
  });
  it('kind separates the two pages and search filters', () => {
    expect(groupRemaining(items, 'not_counted', new Set()).flatMap((g) => g.items.map((i) => i.product_id))).toEqual(['3']);
    expect(groupRemaining(items, 'variance', new Set(), 'a')[0].items).toHaveLength(1);
  });
  it('remaining counts and delta merge', () => {
    expect(countRemaining(items, 'variance', new Set(['1']))).toBe(2);
    expect([...mergeDone(new Set(['1']), { done: ['2', '1'] })].sort()).toEqual(['1', '2']);
  });
});

describe('round selection', () => {
  const row = (id: string, status: ResultRow['status']): ResultRow => ({ product_id: id, name: id, internal_category: null, barcode: null, system_qty: 1, counted_qty: 1, variance: 0, cost: 1, status, last_round: 1 });
  const rows = [row('i', 'increase'), row('d', 'decrease'), row('m', 'missing_sys'), row('n', 'not_counted'), row('ok', 'matched')];
  it('maps to pages and respects the picks', () => {
    const all = recountSelection(rows, { increase: true, decrease: true, missingSys: true, notCounted: true });
    expect(all.map((r) => `${r.product_id}:${r.kind}`)).toEqual(['i:variance', 'd:variance', 'm:variance', 'n:not_counted']);
    expect(recountSelection(rows, { increase: false, decrease: true, missingSys: false, notCounted: false }).map((r) => r.product_id)).toEqual(['d']);
  });
});
