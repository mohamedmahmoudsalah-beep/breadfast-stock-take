import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export interface LocalProduct {
  product_id: string;
  barcode: string | null;
  name: string;
  internal_category: string | null;
}
export interface QueueOp {
  op_id: string;
  kind: 'count' | 'unknown';
  payload: Record<string, unknown>;
  created: number;
  status: 'pending' | 'failed';
  attempts: number;
  next_at: number;
  error?: string;
}
export interface MyCount {
  op_id: string;
  session_id: string;
  round_no: number;
  product_id: string;
  name: string;
  qty: number;
  mode: 'add' | 'set';
  at: number;
}

interface Schema extends DBSchema {
  products: { key: string; value: LocalProduct };
  barcodes: { key: string; value: { barcode: string; product_id: string }; indexes: { 'by-product': string } };
  meta: { key: string; value: unknown };
  queue: { key: string; value: QueueOp; indexes: { 'by-created': number } };
  mycounts: { key: string; value: MyCount; indexes: { 'by-session': string } };
}

export type StockDb = IDBPDatabase<Schema>;

export function openStockDb(name = 'bf-stock-take'): Promise<StockDb> {
  return openDB<Schema>(name, 1, {
    upgrade(db) {
      db.createObjectStore('products', { keyPath: 'product_id' });
      const bc = db.createObjectStore('barcodes', { keyPath: 'barcode' });
      bc.createIndex('by-product', 'product_id');
      db.createObjectStore('meta');
      const q = db.createObjectStore('queue', { keyPath: 'op_id' });
      q.createIndex('by-created', 'created');
      const m = db.createObjectStore('mycounts', { keyPath: 'op_id' });
      m.createIndex('by-session', 'session_id');
    },
  });
}

let shared: Promise<StockDb> | null = null;
export function getDb(): Promise<StockDb> {
  if (!shared) shared = openStockDb();
  return shared;
}

export async function getMeta<T>(db: StockDb, key: string): Promise<T | undefined> {
  return (await db.get('meta', key)) as T | undefined;
}
export async function setMeta(db: StockDb, key: string, value: unknown) {
  await db.put('meta', value, key);
}
