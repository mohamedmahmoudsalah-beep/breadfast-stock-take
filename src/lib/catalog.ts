import { getMeta, setMeta, type StockDb } from './db';
import { barcodeVariants } from './barcode';

export interface CatalogRow {
  product_id: string;
  barcode: string | null;
  name: string;
  internal_category: string | null;
  active: boolean;
  updated_at: string;
  product_barcodes?: { barcode: string }[] | null;
}
export interface Cursor {
  ts: string;
  pid: string;
}
export type FetchPage = (cursor: Cursor | null, limit: number) => Promise<CatalogRow[]>;

const PAGE = 1000;

/** Delta sync: only rows changed since the saved cursor. First run = full download. */
export async function syncCatalog(
  db: StockDb,
  fetchPage: FetchPage,
  onProgress?: (loaded: number) => void,
  pageSize = PAGE,
): Promise<{ loaded: number; removed: number }> {
  let cursor = (await getMeta<Cursor>(db, 'catalog_cursor')) ?? null;
  let loaded = 0;
  let removed = 0;
  for (;;) {
    const rows = await fetchPage(cursor, pageSize);
    if (rows.length === 0) break;
    const tx = db.transaction(['products', 'barcodes'], 'readwrite');
    const products = tx.objectStore('products');
    const barcodes = tx.objectStore('barcodes');
    // First download: the store is empty, so there is nothing old to remove (it saves a lookup per product).
    // Requests are queued without waiting for each one; the transaction finishes them together.
    const firstRun = cursor === null && loaded === 0;
    const jobs: Promise<unknown>[] = [];
    for (const r of rows) {
      if (!firstRun) {
        // drop old barcodes of this product, then re-add the current ones
        for (const k of await barcodes.index('by-product').getAllKeys(r.product_id)) jobs.push(barcodes.delete(k));
      }
      if (!r.active) {
        jobs.push(products.delete(r.product_id));
        removed += 1;
        continue;
      }
      jobs.push(products.put({ product_id: r.product_id, barcode: r.barcode, name: r.name, internal_category: r.internal_category }));
      const codes = new Set<string>();
      if (r.barcode) codes.add(r.barcode);
      for (const b of r.product_barcodes ?? []) codes.add(b.barcode);
      for (const code of codes) jobs.push(barcodes.put({ barcode: code, product_id: r.product_id }));
    }
    await Promise.all(jobs);
    await tx.done;
    const last = rows[rows.length - 1];
    cursor = { ts: last.updated_at, pid: last.product_id };
    await setMeta(db, 'catalog_cursor', cursor);
    loaded += rows.length;
    onProgress?.(loaded);
    if (rows.length < pageSize) break;
  }
  if (loaded > 0) await setMeta(db, 'catalog_synced_at', Date.now());
  return { loaded, removed };
}

export async function catalogSize(db: StockDb): Promise<number> {
  return db.count('products');
}

/** Barcode (or product id typed by hand) -> product, fully local. Tries UPC/EAN spellings of the same code. */
export async function lookupLocal(db: StockDb, input: string) {
  const code = input.trim();
  if (!code) return null;
  for (const v of barcodeVariants(code)) {
    const hit = await db.get('barcodes', v);
    if (hit) return (await db.get('products', hit.product_id)) ?? null;
  }
  return (await db.get('products', code)) ?? null;
}
