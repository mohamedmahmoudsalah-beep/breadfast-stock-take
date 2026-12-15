export interface PerfRow {
  counter_id: string;
  counter_name: string;
  items: number;
  qty: number;
  ops: number;
  first_at: string;
  last_at: string;
}
export interface PerfView extends PerfRow {
  hours: number | null;
  uph: number | null; // distinct items per hour
  qph: number | null; // pieces per hour
}

/** Hours between the first and the last scan; rates need at least a minute of work to mean anything. */
export function perfOf(r: PerfRow): PerfView {
  const ms = new Date(r.last_at).getTime() - new Date(r.first_at).getTime();
  const hours = Number.isFinite(ms) && ms >= 60_000 ? ms / 3_600_000 : null;
  return {
    ...r,
    hours,
    uph: hours ? Math.round((r.items / hours) * 10) / 10 : null,
    qph: hours ? Math.round((r.qty / hours) * 10) / 10 : null,
  };
}

export function normalizePerf(raw: Record<string, unknown>): PerfRow {
  return {
    counter_id: String(raw.counter_id),
    counter_name: String(raw.counter_name),
    items: Number(raw.items),
    qty: Number(raw.qty),
    ops: Number(raw.ops),
    first_at: String(raw.first_at),
    last_at: String(raw.last_at),
  };
}

export const hhmm = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));

export function durationLabel(hours: number | null): string {
  if (hours === null) return '—';
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
}
