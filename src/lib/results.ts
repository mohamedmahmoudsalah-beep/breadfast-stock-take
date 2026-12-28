import { supabase } from './supabase';
import { normalizeRow, type ResultRow } from './calc';

const PAGE = 1000;

const WAVE = 4; // pages asked at the same time (the server's answer time is mostly waiting, so 4 at once is ~4x quicker)

/** Pages of PAGE rows, asked WAVE at a time, in order. A short page ends the list. */
async function pagedInWaves<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let wave = 0; ; wave += WAVE) {
    const pages = await Promise.all(
      Array.from({ length: WAVE }, (_, k) => {
        const from = (wave + k) * PAGE;
        return build(from, from + PAGE - 1);
      }),
    );
    let done = false;
    for (const { data, error } of pages) {
      if (error && /range not satisfiable/i.test(error.message)) {
        done = true; // asked past the end of the list
        break;
      }
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as T[];
      out.push(...rows);
      if (rows.length < PAGE) {
        done = true;
        break;
      }
    }
    if (done) return out;
  }
}

/** session_results via RPC, paged (PostgREST caps responses at 1000 rows). Ordered so pages never shuffle. */
export async function fetchResults(sessionId: string): Promise<ResultRow[]> {
  const rows = await pagedInWaves<Record<string, unknown>>((from, to) =>
    supabase.rpc('session_results', { p_session: sessionId }).order('product_id', { ascending: true }).range(from, to),
  );
  return rows.map(normalizeRow);
}

export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  return pagedInWaves<T>(build);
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
