import type { FieldSpec, Mapping } from './mapping';

export const SCHEDULE_FIELDS: FieldSpec[] = [
  { key: 'branch', label: 'Branch', required: true, synonyms: ['branch', 'branchname', 'fpname', 'fp', 'الفرع', 'فرع', 'اسمالفرع'] },
  { key: 'date', label: 'Date', required: true, synonyms: ['date', 'countdate', 'التاريخ', 'تاريخ', 'تاريخالجرد'] },
  { key: 'day', label: 'Day', required: false, synonyms: ['day', 'dayno', 'daynumber', 'اليوم', 'يوم', 'رقماليوم'] },
];

export interface ScheduleItem { branch_id: string; count_date: string; day_no: number }
export interface ScheduleResult { items: ScheduleItem[]; errors: string[] }

const pad = (n: number) => String(n).padStart(2, '0');
const valid = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

/** Excel serial number, Date, "2026-12-14", "14/12/2026", "14-12-26" -> "2026-12-14" (day first, like the team writes it). */
export function parseDate(v: unknown): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getUTCFullYear()}-${pad(v.getUTCMonth() + 1)}-${pad(v.getUTCDate())}`;
  if (typeof v === 'number' && v > 30000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  }
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m && valid(+m[1], +m[2], +m[3])) return `${m[1]}-${pad(+m[2])}-${pad(+m[3])}`;
  m = s.match(/^(\d{1,2})[-/. ](\d{1,2})[-/. ](\d{4}|\d{2})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    if (valid(y, +m[2], +m[1])) return `${y}-${pad(+m[2])}-${pad(+m[1])}`;
  }
  return null;
}

/** "Day 2", "2", 2, "اليوم التاني" (not parsed -> 1) -> 1..9 */
export function parseDay(v: unknown): number {
  const m = String(v ?? '').match(/\d/);
  const n = m ? Number(m[0]) : 1;
  return n >= 1 && n <= 9 ? n : 1;
}

export function parseSchedule(rows: Record<string, unknown>[], mapping: Mapping, branches: { id: string; name: string }[]): ScheduleResult {
  const key = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const byName = new Map(branches.map((b) => [key(b.name), b.id]));
  const items = new Map<string, ScheduleItem>();
  const errors: string[] = [];
  rows.forEach((r, i) => {
    const line = i + 2;
    const name = String((mapping.branch ? r[mapping.branch] : '') ?? '').trim();
    if (!name && !(mapping.date && r[mapping.date])) return; // empty row
    const id = byName.get(key(name));
    if (!id) return void errors.push(`#${line}: ${name || '—'}`);
    const date = parseDate(mapping.date ? r[mapping.date] : null);
    if (!date) return void errors.push(`#${line}: ${name} (date)`);
    const day = parseDay(mapping.day ? r[mapping.day] : 1);
    items.set(`${id}|${date}|${day}`, { branch_id: id, count_date: date, day_no: day });
  });
  return { items: [...items.values()], errors };
}
