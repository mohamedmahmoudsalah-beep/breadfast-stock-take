import type { FieldSpec, Mapping } from './mapping';

export const BRANCH_FIELDS: FieldSpec[] = [
  { key: 'name', label: 'Branch Name', required: true, synonyms: ['branchname', 'branch', 'name', 'fpname', 'fp', 'الفرع', 'اسمالفرع', 'فرع', 'اسم'] },
];

export const BRANCH_TEMPLATE_ROWS: (string | number | null)[][] = [['Branch Name'], ['Alexandria FP #1'], ['Cairo FP #2']];

export interface BranchImport { names: string[]; skipped: string[] }

/** Names from the sheet (mapped column, or the first column), de-duplicated, minus the ones that already exist. */
export function parseBranches(rows: Record<string, unknown>[], headers: string[], mapping: Mapping, existing: string[]): BranchImport {
  const col = mapping.name ?? headers[0];
  const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const have = new Set(existing.map(key));
  const seen = new Set<string>();
  const names: string[] = [];
  const skipped: string[] = [];
  for (const r of rows) {
    const raw = String(col ? r[col] ?? '' : '').trim().replace(/\s+/g, ' ');
    if (!raw) continue;
    const k = key(raw);
    if (have.has(k) || seen.has(k)) {
      skipped.push(raw);
      continue;
    }
    seen.add(k);
    names.push(raw);
  }
  return { names, skipped };
}
