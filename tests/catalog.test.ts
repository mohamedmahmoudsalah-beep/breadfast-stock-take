import { describe, expect, it } from 'vitest';
import { catalogSize, lookupLocal, syncCatalog, type CatalogRow, type Cursor } from '@/lib/catalog';
import { openStockDb } from '@/lib/db';

// in-memory "server" with the same keyset pagination the app uses
function makeServer(initial: CatalogRow[]) {
  const data = [...initial];
  let pages = 0;
  return {
    data,
    get pages() { return pages; },
    fetchPage: async (cursor: Cursor | null, limit: number) => {
      pages++;
      return data
        .filter((r) => !cursor || r.updated_at > cursor.ts || (r.updated_at === cursor.ts && r.product_id > cursor.pid))
        .sort((a, b) => (a.updated_at === b.updated_at ? a.product_id.localeCompare(b.product_id) : a.updated_at.localeCompare(b.updated_at)))
        .slice(0, limit);
    },
  };
}
const mk = (i: number, ts = '2026-01-01T00:00:00Z', extra: Partial<CatalogRow> = {}): CatalogRow => ({
  product_id: `P${String(i).padStart(5, '0')}`, barcode: `622${i}`, name: `Product ${i}`, internal_category: 'Cat', active: true, updated_at: ts, product_barcodes: [], ...extra,
});

describe('catalog sync', () => {
  it('downloads 47k products in pages and finds any barcode locally', async () => {
    const db = await openStockDb('cat-big');
    const server = makeServer(Array.from({ length: 47_000 }, (_, i) => mk(i)));
    const progress: number[] = [];
    const t0 = Date.now();
    const res = await syncCatalog(db, server.fetchPage, (n) => progress.push(n));
    expect(res.loaded).toBe(47_000);
    expect(await catalogSize(db)).toBe(47_000);
    expect(progress.at(-1)).toBe(47_000);
    expect((await lookupLocal(db, '62246999'))?.product_id).toBe('P46999');
    const t1 = Date.now();
    for (let i = 0; i < 200; i++) await lookupLocal(db, `622${i * 200}`);
    expect((Date.now() - t1) / 200).toBeLessThan(5); // per-lookup ms, spec asks for <300ms
    expect(t1 - t0).toBeLessThan(60_000);
  }, 120_000);

  it('same-timestamp rows are not lost across page boundaries', async () => {
    const db = await openStockDb('cat-ties');
    const server = makeServer(Array.from({ length: 25 }, (_, i) => mk(i)));
    const res = await syncCatalog(db, server.fetchPage, undefined, 10);
    expect(res.loaded).toBe(25);
    expect(await catalogSize(db)).toBe(25);
  });

  it('second sync only pulls what changed (delta)', async () => {
    const db = await openStockDb('cat-delta');
    const server = makeServer(Array.from({ length: 30 }, (_, i) => mk(i)));
    await syncCatalog(db, server.fetchPage, undefined, 10);
    // rename one product, add a new one
    server.data[3] = { ...server.data[3], name: 'Renamed', updated_at: '2026-02-01T00:00:00Z' };
    server.data.push(mk(99, '2026-02-02T00:00:00Z'));
    const res = await syncCatalog(db, server.fetchPage, undefined, 10);
    expect(res.loaded).toBe(2);
    expect((await lookupLocal(db, server.data[3].barcode!))?.name).toBe('Renamed');
    expect((await lookupLocal(db, '62299'))?.product_id).toBe('P00099');
    expect(await catalogSize(db)).toBe(31);
  });

  it('nothing new -> zero rows, one cheap request', async () => {
    const db = await openStockDb('cat-noop');
    const server = makeServer([mk(1), mk(2)]);
    await syncCatalog(db, server.fetchPage);
    const before = server.pages;
    expect((await syncCatalog(db, server.fetchPage)).loaded).toBe(0);
    expect(server.pages - before).toBe(1);
  });

  it('deactivated products disappear locally, with their barcodes', async () => {
    const db = await openStockDb('cat-del');
    const server = makeServer([mk(1), mk(2)]);
    await syncCatalog(db, server.fetchPage);
    server.data[0] = { ...server.data[0], active: false, updated_at: '2026-03-01T00:00:00Z' };
    const res = await syncCatalog(db, server.fetchPage);
    expect(res.removed).toBe(1);
    expect(await lookupLocal(db, '6221')).toBeNull();
  });

  it('extra barcodes resolve to the product; changed barcodes drop the old one', async () => {
    const db = await openStockDb('cat-bc');
    const server = makeServer([mk(1, '2026-01-01T00:00:00Z', { product_barcodes: [{ barcode: 'ALT-1' }] })]);
    await syncCatalog(db, server.fetchPage);
    expect((await lookupLocal(db, 'ALT-1'))?.product_id).toBe('P00001');
    server.data[0] = { ...server.data[0], barcode: 'NEW-1', product_barcodes: [], updated_at: '2026-04-01T00:00:00Z' };
    await syncCatalog(db, server.fetchPage);
    expect(await lookupLocal(db, '6221')).toBeNull();
    expect(await lookupLocal(db, 'ALT-1')).toBeNull();
    expect((await lookupLocal(db, 'NEW-1'))?.product_id).toBe('P00001');
  });

  it('falls back to product id typed by hand; unknown codes return null', async () => {
    const db = await openStockDb('cat-fallback');
    await syncCatalog(db, makeServer([mk(7)]).fetchPage);
    expect((await lookupLocal(db, 'P00007'))?.name).toBe('Product 7');
    expect(await lookupLocal(db, 'nope')).toBeNull();
    expect(await lookupLocal(db, '   ')).toBeNull();
  });
});
