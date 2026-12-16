import type { ResultRow } from './calc';
import type { RawCount } from './results';

export interface Filters {
  q: string;
  status: '' | ResultRow['status'];
  category: string;
  person: string;
  onlyVariance: boolean;
}
export const noFilters: Filters = { q: '', status: '', category: '', person: '', onlyVariance: false };

export const isFiltered = (f: Filters) => !!(f.q.trim() || f.status || f.category || f.person || f.onlyVariance);

/** Filters for the ALL DATA table (and its downloads): text, status, category, who counted, only rows with a variance. */
export function applyFilters(results: ResultRow[], counts: RawCount[], f: Filters): ResultRow[] {
  const q = f.q.trim().toLowerCase();
  const byPerson = new Map<string, Set<string>>();
  if (f.person) {
    for (const c of counts) byPerson.set(c.product_id, (byPerson.get(c.product_id) ?? new Set()).add(c.counter_name));
  }
  return results.filter((r) => {
    if (f.status && r.status !== f.status) return false;
    if (f.category && (r.internal_category ?? '') !== f.category) return false;
    if (f.onlyVariance && Math.abs(r.variance) < 1e-9) return false;
    if (f.person && !byPerson.get(r.product_id)?.has(f.person)) return false;
    if (q && !(r.name.toLowerCase().includes(q) || r.product_id.toLowerCase().includes(q) || (r.barcode ?? '').toLowerCase().includes(q))) return false;
    return true;
  });
}

export const categoriesOf = (results: ResultRow[]) => [...new Set(results.map((r) => r.internal_category ?? ''))].filter(Boolean).sort((a, b) => a.localeCompare(b));
export const peopleOf = (counts: RawCount[]) => [...new Set(counts.map((c) => c.counter_name))].sort((a, b) => a.localeCompare(b));

/** "12", "12.5", "12,5" -> number; blank / junk -> null */
export function parseQty(s: string): number | null {
  const t = s.trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}
