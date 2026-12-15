import { supabase } from './supabase';
import type { CatalogRow, Cursor } from './catalog';

export async function fetchCatalogPage(cursor: Cursor | null, limit: number): Promise<CatalogRow[]> {
  let q = supabase
    .from('products')
    .select('product_id,barcode,name,internal_category,active,updated_at,product_barcodes(barcode)')
    .order('updated_at', { ascending: true })
    .order('product_id', { ascending: true })
    .limit(limit);
  if (cursor) {
    q = q.or(`updated_at.gt."${cursor.ts}",and(updated_at.eq."${cursor.ts}",product_id.gt."${cursor.pid}")`);
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []) as unknown as CatalogRow[];
}
