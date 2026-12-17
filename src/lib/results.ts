import { supabase } from './supabase';
import { normalizeRow, type ResultRow } from './calc';

const PAGE = 1000;

/** session_results via RPC, paged (PostgREST caps responses at 1000 rows). Ordered so pages never shuffle. */
export async function fetchResults(sessionId: string): Promise<ResultRow[]> {
  const out: ResultRow[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .rpc('session_results', { p_session: sessionId })
      .order('product_id', { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Record<string, unknown>[];
    out.push(...rows.map(normalizeRow));
    if (rows.length < PAGE) break;
  }
  return out;
}

export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

export interface RawCount {
  seq: number;
  round_no: number;
  product_id: string;
  barcode: string | null;
  qty: number;
  mode: 'add' | 'set';
  counter_name: string;
  stand_number: string | null;
  created_at: string;
}
export interface UnknownRow {
  barcode: string;
  qty: number;
  counter_name: string;
  stand_number: string | null;
  round_no: number;
  created_at: string;
}

export const fetchRawCounts = (sessionId: string) =>
  fetchAll<RawCount>((a, b) =>
    supabase.from('counts').select('seq,round_no,product_id,barcode,qty,mode,counter_name,stand_number,created_at').eq('session_id', sessionId).eq('is_admin_edit', false).order('seq').range(a, b),
  );

export const fetchUnknown = (sessionId: string) =>
  fetchAll<UnknownRow>((a, b) =>
    supabase.from('unknown_barcodes').select('barcode,qty,counter_name,stand_number,round_no,created_at').eq('session_id', sessionId).eq('status', 'open').order('created_at').range(a, b), // linked ones are already in the product's count
  );
