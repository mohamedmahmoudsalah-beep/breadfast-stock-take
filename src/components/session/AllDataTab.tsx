'use client';

import { useMemo, useState } from 'react';
import { Btn, ErrorBox, card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { DownloadBar } from './DownloadBar';
import { allDataSheet, type ExportInput } from '@/lib/export';
import { applyFilters, categoriesOf, isFiltered, noFilters, parseQty, peopleOf, type Filters } from '@/lib/alldata';
import { supabase } from '@/lib/supabase';

type EditField = 'cost' | 'system' | 'counted';
// column index in the reference layout -> what it edits
const EDITABLE: Record<number, EditField> = { 3: 'cost', 4: 'system', 5: 'counted' };

const STATUS_LABEL: Record<string, [string, string]> = {
  matched: ['مطابق', 'bg-emerald-50 text-emerald-700'],
  increase: ['زيادة', 'bg-sky-50 text-sky-700'],
  decrease: ['نقص', 'bg-red-50 text-red-700'],
  not_counted: ['ما اتجردش', 'bg-amber-50 text-amber-700'],
  missing_sys: ['مجرود وملوش سيستم', 'bg-violet-50 text-violet-700'],
};

/**
 * ALL DATA: every product in the reference sheet's columns, with filters, editing (cost / system qty / counted qty)
 * and Excel / PDF download of exactly what the filters show.
 */
export function AllDataTab({ data, load, filename, sessionId, onEdited }: {
  data: ExportInput | null;
  load: () => Promise<ExportInput>;
  filename: string;
  sessionId: string;
  onEdited: () => void;
}) {
  const { t } = usePrefs();
  const [f, setF] = useState<Filters>(noFilters);
  const [limit, setLimit] = useState(200);
  const [editing, setEditing] = useState<{ pid: string; field: EditField; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const filtered = useMemo(() => (data ? applyFilters(data.results, data.counts, f) : []), [data, f]);
  const sheet = useMemo(() => (data ? allDataSheet({ ...data, results: filtered }) : null), [data, filtered]);
  const categories = useMemo(() => (data ? categoriesOf(data.results) : []), [data]);
  const people = useMemo(() => (data ? peopleOf(data.counts) : []), [data]);
  const body = sheet ? sheet.rows.slice(sheet.header! + 1) : [];
  const set = (patch: Partial<Filters>) => { setF({ ...f, ...patch }); setLimit(200); };

  async function commit() {
    if (!editing) return;
    const n = parseQty(editing.value);
    const { pid, field } = editing;
    if (n === null || (field !== 'system' && n < 0)) return setErr(t('اكتب رقم صحيح.'));
    setBusy(true); setErr(null);
    const res = field === 'cost'
      ? await supabase.rpc('upsert_costs', { p_items: [{ product_id: pid, cost: n }] })
      : field === 'system'
        ? await supabase.rpc('edit_system_qty', { p_session: sessionId, p_product: pid, p_qty: n })
        : await supabase.rpc('edit_counted_qty', { p_session: sessionId, p_product: pid, p_qty: n });
    setBusy(false);
    if (res.error) return setErr(res.error.message);
    setEditing(null);
    onEdited();
  }

  const input = async () => {
    const d = await load();
    return { ...d, results: applyFilters(d.results, d.counts, f) };
  };

  return (
    <div className="space-y-3">
      {/* filters */}
      <div className={`${card} space-y-3 p-4`}>
        <input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder={t('بحث بالاسم أو الباركود أو الـ ID')} className="h-12 w-full rounded-xl border border-black/10 bg-white px-4 text-base outline-none focus:border-brand focus:ring-4 focus:ring-brand/20" />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <select value={f.status} onChange={(e) => set({ status: e.target.value as Filters['status'] })} className="h-11 rounded-xl border border-black/10 bg-white px-2 text-sm font-bold">
            <option value="">{t('كل الحالات')}</option>
            {Object.entries(STATUS_LABEL).map(([k, [label]]) => <option key={k} value={k}>{t(label)}</option>)}
          </select>
          <select value={f.category} onChange={(e) => set({ category: e.target.value })} className="h-11 rounded-xl border border-black/10 bg-white px-2 text-sm font-bold">
            <option value="">{t('كل الكاتيجوري')}</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select value={f.person} onChange={(e) => set({ person: e.target.value })} className="h-11 rounded-xl border border-black/10 bg-white px-2 text-sm font-bold">
            <option value="">{t('كل الجاردين')}</option>
            {people.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <label className="flex h-11 items-center gap-2 rounded-xl bg-mist px-3 text-sm font-bold">
            <input type="checkbox" className="h-5 w-5 accent-brand" checked={f.onlyVariance} onChange={(e) => set({ onlyVariance: e.target.checked })} />
            {t('اللي فيه فرق بس')}
          </label>
        </div>
        <div className="flex items-center justify-between text-sm">
          <span className="font-bold text-ink/70"><span dir="ltr">{fmt(filtered.length, 0)}</span> / <span dir="ltr">{fmt(data?.results.length ?? 0, 0)}</span> {t('صنف')}</span>
          {isFiltered(f) ? <Btn variant="ghost" className="h-9" onClick={() => set(noFilters)}>{t('مسح الفلاتر')}</Btn> : null}
        </div>
      </div>

      <DownloadBar input={input} filename={filename} only={['all']} />
      {isFiltered(f) ? <p className="-mt-1 text-center text-xs font-semibold text-ink/60">{t('التحميل بيشمل الأصناف اللي ظاهرة بعد الفلتر بس.')}</p> : null}

      {sheet ? (
        <div className={`${card} grid grid-cols-2 gap-3 p-4 text-sm sm:grid-cols-3`}>
          {(['System Qty', 'Physical Qty', 'Variance Qty', 'System Amount', 'Physical Amount', 'Variance Amount'] as const).map((label, i) => (
            <p key={label}><span className="font-bold text-ink/60">{label}</span><br /><span dir="ltr" className="text-lg font-extrabold">{fmt(Number(sheet.rows[4][4 + i] ?? 0), 2)}</span></p>
          ))}
        </div>
      ) : <p className="p-6 text-center font-bold">{t('جاري التحميل…')}</p>}

      <ErrorBox>{err}</ErrorBox>
      <p className="text-xs text-ink/60">✏️ {t('اضغط على التكلفة أو كمية السيستم أو الكمية المجرودة عشان تعدلها. تعديل التكلفة بيأثر على كل الجلسات.')}</p>

      {sheet ? (
        <div className={`${card} overflow-x-auto p-0`}>
          <table dir="ltr" className="w-full min-w-[1500px] border-collapse text-xs">
            <thead className="bg-brand text-white">
              <tr>
                <th className="border border-white/25 px-2 py-2.5 text-center">{t('الحالة')}</th>
                {sheet.rows[sheet.header!].map((h, i) => <th key={i} className="whitespace-nowrap border border-white/25 px-2 py-2.5 text-center">{String(h)}</th>)}
              </tr>
            </thead>
            <tbody>
              {body.slice(0, limit).map((r, i) => {
                const row = filtered[i];
                const [label, cls] = STATUS_LABEL[row.status];
                return (
                  <tr key={row.product_id} className="odd:bg-white even:bg-brand-50/40">
                    <td className="border border-black/15 px-2 py-1.5 text-center"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 font-bold ${cls}`}>{t(label)}</span></td>
                    {r.map((c, j) => {
                      const field = EDITABLE[j];
                      const isEditing = field && editing?.pid === row.product_id && editing.field === field;
                      return (
                        <td key={j} className="whitespace-nowrap border border-black/15 px-2 py-1.5">
                          {isEditing ? (
                            <input
                              autoFocus dir="ltr" inputMode="decimal" value={editing.value} disabled={busy}
                              onChange={(e) => setEditing({ ...editing, value: e.target.value })}
                              onKeyDown={(e) => { if (e.key === 'Enter') void commit(); if (e.key === 'Escape') setEditing(null); }}
                              onBlur={() => void commit()}
                              className="h-8 w-24 rounded-lg border-2 border-brand px-2 text-xs font-bold outline-none"
                            />
                          ) : field ? (
                            <button onClick={() => { setErr(null); setEditing({ pid: row.product_id, field, value: String(c ?? '') }); }} className="rounded-lg bg-brand-50 px-2 py-1 font-bold text-brand hover:bg-brand/10" title={t('تعديل')}>
                              {typeof c === 'number' ? fmt(c, 3) : String(c ?? 0)} ✏️
                            </button>
                          ) : (
                            c === null || c === '' ? '' : typeof c === 'number' ? fmt(c, 3) : String(c)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {body.length > limit ? <button onClick={() => setLimit(limit + 300)} className="h-12 w-full rounded-xl bg-white font-bold shadow-sm">{t('عرض المزيد')} ({fmt(body.length - limit, 0)})</button> : null}
    </div>
  );
}
