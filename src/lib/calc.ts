// Pure business math. No I/O so it is easy to unit test.
export type Status = 'matched' | 'increase' | 'decrease' | 'not_counted' | 'missing_sys';

export interface ResultRow {
  product_id: string;
  name: string;
  internal_category: string | null;
  barcode: string | null;
  system_qty: number;
  counted_qty: number;
  variance: number;
  cost: number;
  status: Status;
  last_round: number | null;
}

export interface SumBlock {
  items: number;            // products that exist in the system snapshot
  systemQty: number;
  physicalQty: number;
  varianceQty: number;
  systemAmount: number;
  physicalAmount: number;
  varianceAmount: number;
  phyVsSysPct: number | null;   // physical amount / system amount
  lossQty: number;
  gainQty: number;
  lossAmount: number;
  gainAmount: number;
  accuracyPct: number | null;   // 1 - (loss + gain) / system amount, floored at 0
  notCountedItems: number;
  notCountedQty: number;
  skuVar: number;               // products with any variance
  qtyVar: number;               // sum of |variance|
}

export const r4 = (n: number) => Math.round(n * 10000) / 10000;
const num = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));

/** PostgREST returns numerics as strings/numbers; normalise once. */
export function normalizeRow(raw: Record<string, unknown>): ResultRow {
  return {
    product_id: String(raw.product_id),
    name: String(raw.name ?? '?'),
    internal_category: (raw.internal_category as string | null) ?? null,
    barcode: (raw.barcode as string | null) ?? null,
    system_qty: num(raw.system_qty),
    counted_qty: num(raw.counted_qty),
    variance: num(raw.variance),
    cost: num(raw.cost),
    status: raw.status as Status,
    last_round: raw.last_round === null || raw.last_round === undefined ? null : Number(raw.last_round),
  };
}

export function emptyBlock(): SumBlock {
  return {
    items: 0, systemQty: 0, physicalQty: 0, varianceQty: 0, systemAmount: 0, physicalAmount: 0,
    varianceAmount: 0, phyVsSysPct: null, lossQty: 0, gainQty: 0, lossAmount: 0, gainAmount: 0,
    accuracyPct: null, notCountedItems: 0, notCountedQty: 0, skuVar: 0, qtyVar: 0,
  };
}

export function summarizeRows(rows: ResultRow[]): SumBlock {
  const b = emptyBlock();
  for (const r of rows) {
    if (r.status !== 'missing_sys') b.items += 1;
    b.systemQty += r.system_qty;
    b.physicalQty += r.counted_qty;
    b.systemAmount += r.system_qty * r.cost;
    b.physicalAmount += r.counted_qty * r.cost;
    if (r.variance < 0) {
      b.lossQty += -r.variance;
      b.lossAmount += -r.variance * r.cost;
    } else if (r.variance > 0) {
      b.gainQty += r.variance;
      b.gainAmount += r.variance * r.cost;
    }
    if (r.variance !== 0) {
      b.skuVar += 1;
      b.qtyVar += Math.abs(r.variance);
    }
    if (r.status === 'not_counted') {
      b.notCountedItems += 1;
      b.notCountedQty += r.system_qty;
    }
  }
  b.varianceQty = b.physicalQty - b.systemQty;
  b.varianceAmount = b.physicalAmount - b.systemAmount;
  if (b.systemAmount > 0) {
    b.phyVsSysPct = (b.physicalAmount / b.systemAmount) * 100;
    b.accuracyPct = Math.max(0, 1 - (b.lossAmount + b.gainAmount) / b.systemAmount) * 100;
  }
  for (const k of Object.keys(b) as (keyof SumBlock)[]) {
    const v = b[k];
    if (typeof v === 'number') (b as unknown as Record<string, number | null>)[k] = r4(v);
  }
  return b;
}

export interface Summary {
  total: SumBlock;
  byCategory: { category: string; block: SumBlock }[];
}

export function summarize(rows: ResultRow[]): Summary {
  const groups = new Map<string, ResultRow[]>();
  for (const r of rows) {
    const k = r.internal_category || '—';
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  return {
    total: summarizeRows(rows),
    byCategory: [...groups.entries()]
      .map(([category, rs]) => ({ category, block: summarizeRows(rs) }))
      .sort((a, b) => a.category.localeCompare(b.category)),
  };
}

export function progressOf(rows: ResultRow[]) {
  const expected = rows.filter((r) => r.status !== 'missing_sys');
  const counted = expected.filter((r) => r.status !== 'not_counted').length;
  return {
    expected: expected.length,
    counted,
    remaining: expected.length - counted,
    pct: expected.length ? r4((counted / expected.length) * 100) : 0,
  };
}

export function byStatus(rows: ResultRow[], status: Status) {
  return rows.filter((r) => r.status === status);
}

/** Effective quantity of an ordered op list: everything from the last 'set' onwards is summed. */
export function effectiveQty(ops: { qty: number; mode: 'add' | 'set' }[]): number {
  let last = 0;
  ops.forEach((o, i) => {
    if (o.mode === 'set') last = i;
  });
  return ops.slice(last).reduce((s, o) => s + o.qty, 0);
}

export interface Assignable {
  product_id: string;
  internal_category: string | null;
}

/** Split recount items between counters, keeping each category with one counter, balancing load. */
export function distributeByCategory<T extends Assignable>(items: T[], counterIds: string[]) {
  const out: { product_id: string; assigned_to: string | null }[] = [];
  if (counterIds.length === 0) return items.map((i) => ({ product_id: i.product_id, assigned_to: null }));
  const groups = new Map<string, T[]>();
  for (const it of items) {
    const k = it.internal_category || '—';
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  const load = new Map(counterIds.map((c) => [c, 0]));
  const ordered = [...groups.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  for (const [, list] of ordered) {
    let best = counterIds[0];
    for (const c of counterIds) if ((load.get(c) ?? 0) < (load.get(best) ?? 0)) best = c;
    load.set(best, (load.get(best) ?? 0) + list.length);
    for (const it of list) out.push({ product_id: it.product_id, assigned_to: best });
  }
  return out;
}

/** Items to send to the next round: not counted + anything with a variance. */
export function recountCandidates(rows: ResultRow[], opts: { notCounted: boolean; withVariance: boolean }) {
  return rows.filter(
    (r) =>
      (opts.notCounted && r.status === 'not_counted') ||
      (opts.withVariance && (r.status === 'increase' || r.status === 'decrease' || r.status === 'missing_sys')),
  );
}

export interface RoundPick {
  increase: boolean;
  decrease: boolean;
  missingSys: boolean;
  notCounted: boolean;
}

/** Items for the next round with the page they belong to: not counted -> its own page, everything else -> variance page. */
export type SelectedRow = ResultRow & { kind: 'variance' | 'not_counted'; dir: 'increase' | 'decrease' | 'missing_sys' | null };
export function recountSelection(rows: ResultRow[], pick: RoundPick): SelectedRow[] {
  const out: SelectedRow[] = [];
  for (const r of rows) {
    if (r.status === 'not_counted' && pick.notCounted) out.push({ ...r, kind: 'not_counted', dir: null });
    else if (r.status === 'increase' && pick.increase) out.push({ ...r, kind: 'variance', dir: 'increase' });
    else if (r.status === 'decrease' && pick.decrease) out.push({ ...r, kind: 'variance', dir: 'decrease' });
    else if (r.status === 'missing_sys' && pick.missingSys) out.push({ ...r, kind: 'variance', dir: 'missing_sys' });
  }
  return out;
}
