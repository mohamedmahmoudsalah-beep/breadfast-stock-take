import { supabase } from './supabase';
import { TransportError, type Transport } from './sync';

/** Supabase-backed transport. ignoreDuplicates + UNIQUE(client_op_id) makes re-sends harmless. */
export const supabaseTransport: Transport = {
  async insertBatch(kind, rows) {
    const table = kind === 'count' ? 'counts' : 'unknown_barcodes';
    let res;
    try {
      res = await supabase.from(table).upsert(rows, { onConflict: 'client_op_id', ignoreDuplicates: true });
    } catch (e) {
      throw new TransportError((e as Error).message, true);
    }
    if (res.error) {
      const status = res.status;
      const retryable = status === 0 || status === 408 || status === 429 || status >= 500 || !res.error.code;
      throw new TransportError(res.error.message, retryable);
    }
  },
};
