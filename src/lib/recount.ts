export type RecountKind = 'variance' | 'not_counted';
export type RecountDir = 'increase' | 'decrease' | 'missing_sys';

export interface RecountItem {
  product_id: string;
  name: string;
  internal_category: string | null;
  barcode: string | null;
  image_url: string | null;
  kind: RecountKind;
  dir: RecountDir | null;
  prev_qty: number | null;
}
export interface Locked {
  product_id: string;
  held_by: string;
  mine: boolean;
}
export interface RecountState {
  now: string;
  round: number;
  status: string;
  done: string[];
  locked: Locked[];
}

export function normalizeItem(raw: Record<string, unknown>): RecountItem {
  return {
    product_id: String(raw.product_id),
    name: String(raw.name ?? '?'),
    internal_category: (raw.internal_category as string | null) ?? null,
    barcode: (raw.barcode as string | null) ?? null,
    image_url: (raw.image_url as string | null) ?? null,
    kind: raw.kind === 'not_counted' ? 'not_counted' : 'variance',
    dir: raw.dir === 'increase' || raw.dir === 'decrease' || raw.dir === 'missing_sys' ? raw.dir : null,
    prev_qty: raw.prev_qty === null || raw.prev_qty === undefined ? null : Number(raw.prev_qty),
  };
}

export interface CategoryGroup {
  category: string;
  items: RecountItem[];
}

/** Items still to count (not done/saved), grouped by category, categories A→Z, items A→Z. */
export function groupRemaining(items: RecountItem[], kind: RecountKind, done: Set<string>, q = ''): CategoryGroup[] {
  const needle = q.trim().toLowerCase();
  const groups = new Map<string, RecountItem[]>();
  for (const it of items) {
    if (it.kind !== kind || done.has(it.product_id)) continue;
    if (needle && !(it.name.toLowerCase().includes(needle) || it.product_id.toLowerCase().includes(needle) || (it.barcode ?? '').includes(needle))) continue;
    const k = it.internal_category || '—';
    groups.set(k, [...(groups.get(k) ?? []), it]);
  }
  return [...groups.entries()]
    .map(([category, list]) => ({ category, items: list.sort((a, b) => a.name.localeCompare(b.name)) }))
    .sort((a, b) => a.category.localeCompare(b.category));
}

export function countRemaining(items: RecountItem[], kind: RecountKind, done: Set<string>): number {
  return items.filter((i) => i.kind === kind && !done.has(i.product_id)).length;
}

/** Merge a (possibly delta) state response into what we already know. */
export function mergeDone(prev: Set<string>, st: Pick<RecountState, 'done'>): Set<string> {
  const next = new Set(prev);
  for (const id of st.done) next.add(id);
  return next;
}
