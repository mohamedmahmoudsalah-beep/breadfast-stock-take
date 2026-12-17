'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePrefs } from '../Prefs';
import { fmt } from '../ui';
import type { ResultRow } from '@/lib/calc';

type Kind = 'increase' | 'decrease' | 'missing_sys' | 'not_counted';
type Sort = 'value' | 'qty';
const PAGE = 100;

/** The quantity that matters for the kind, and its money value (system qty for not counted, counted qty for missing in system). */
export const rowQty = (r: ResultRow) => (r.status === 'not_counted' ? r.system_qty : r.status === 'missing_sys' ? r.counted_qty : r.variance);
export const rowAmount = (r: ResultRow) => rowQty(r) * r.cost;

/** Largest first: by money value then quantity (or the reverse). Always compares absolute values (shortages are negative). */
export function sortRows(rows: ResultRow[], by: Sort): ResultRow[] {
  const v = (r: ResultRow) => Math.abs(rowAmount(r));
  const q = (r: ResultRow) => Math.abs(rowQty(r));
  return [...rows].sort((a, b) => (by === 'value' ? v(b) - v(a) || q(b) - q(a) : q(b) - q(a) || v(b) - v(a)) || a.name.localeCompare(b.name));
}

function Box({ checked, partial, onChange, label }: { checked: boolean; partial?: boolean; onChange: () => void; label: string }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = !!partial && !checked;
  }, [partial, checked]);
  return <input ref={ref} type="checkbox" aria-label={label} className="h-6 w-6 shrink-0 accent-brand" checked={checked} onChange={onChange} />;
}

/** The four groups to send to the next check. Each opens (▾) into its products, biggest first, and each product can be ticked or not. */
export function CheckPicker({ rows, skipped, setSkipped }: { rows: ResultRow[]; skipped: Set<string>; setSkipped: (s: Set<string>) => void }) {
  const { t } = usePrefs();
  const [open, setOpen] = useState<Kind | null>(null);
  const groups: { kind: Kind; label: string }[] = [
    { kind: 'increase', label: t('زيادات') },
    { kind: 'decrease', label: t('نواقص') },
    { kind: 'missing_sys', label: t('مجرود وملوش سيستم') },
    { kind: 'not_counted', label: t('لسه ما اتجردش') },
  ];
  return (
    <div className="space-y-2">
      {groups.map((g) => (
        <Group key={g.kind} kind={g.kind} label={g.label} all={rows.filter((r) => r.status === g.kind)} skipped={skipped} setSkipped={setSkipped} open={open === g.kind} onToggle={() => setOpen(open === g.kind ? null : g.kind)} />
      ))}
    </div>
  );
}

function Group({ kind, label, all, skipped, setSkipped, open, onToggle }: {
  kind: Kind; label: string; all: ResultRow[]; skipped: Set<string>; setSkipped: (s: Set<string>) => void; open: boolean; onToggle: () => void;
}) {
  const { t } = usePrefs();
  const [sort, setSort] = useState<Sort>('value');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const selected = all.filter((r) => !skipped.has(r.product_id)).length;

  const sorted = useMemo(() => (open ? sortRows(all, sort) : []), [open, all, sort]);
  const term = q.trim().toLowerCase();
  const visible = useMemo(() => (term ? sorted.filter((r) => r.name.toLowerCase().includes(term) || r.product_id.toLowerCase().includes(term) || (r.internal_category ?? '').toLowerCase().includes(term)) : sorted), [sorted, term]);

  const setMany = (list: ResultRow[], on: boolean) => {
    const n = new Set(skipped);
    for (const r of list) (on ? n.delete(r.product_id) : n.add(r.product_id));
    setSkipped(n);
  };
  const toggleOne = (id: string) => {
    const n = new Set(skipped);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    setSkipped(n);
  };

  return (
    <div className="overflow-hidden rounded-xl bg-mist">
      <div className="flex min-h-14 items-center gap-3 px-3">
        <Box checked={all.length > 0 && selected === all.length} partial={selected > 0 && selected < all.length} onChange={() => setMany(all, selected !== all.length)} label={label} />
        <button onClick={onToggle} aria-expanded={open} className="flex min-h-14 flex-1 items-center gap-3 text-start font-bold">
          <span className="flex-1">{label}</span>
        </button>
        <span dir="ltr" className="rounded-full bg-white px-3 py-0.5 font-extrabold text-brand">{fmt(selected, 0)}/{fmt(all.length, 0)}</span>
        <button onClick={onToggle} aria-label={open ? 'close' : 'open'} className="h-10 w-10 rounded-xl bg-white text-lg font-bold text-brand shadow-sm">{open ? '▴' : '▾'}</button>
      </div>

      {open ? (
        <div className="space-y-2 border-t border-black/5 bg-white p-3">
          {all.length === 0 ? <p className="py-2 text-center text-sm font-semibold text-ink/60">{t('مفيش أصناف.')}</p> : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} placeholder={t('بحث بالاسم أو الكود أو الكاتيجوري')} className="h-12 min-w-0 flex-1 rounded-xl border border-black/10 px-3 outline-none focus:border-brand focus:ring-4 focus:ring-brand/20" />
                <button onClick={() => setSort('value')} className={`h-12 rounded-xl px-3 text-sm font-bold ${sort === 'value' ? 'bg-brand text-white' : 'bg-mist'}`}>{t('الأكبر قيمة')}</button>
                <button onClick={() => setSort('qty')} className={`h-12 rounded-xl px-3 text-sm font-bold ${sort === 'qty' ? 'bg-brand text-white' : 'bg-mist'}`}>{t('الأكبر كمية')}</button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button onClick={() => setMany(visible, true)} className="h-10 rounded-xl bg-brand-50 px-3 text-sm font-bold text-brand">{t('تحديد الظاهر')}</button>
                <button onClick={() => setMany(visible, false)} className="h-10 rounded-xl bg-mist px-3 text-sm font-bold">{t('إلغاء تحديد الظاهر')}</button>
                <span dir="ltr" className="ms-auto self-center text-sm font-semibold text-ink/60">{fmt(visible.length, 0)}</span>
              </div>
              <ul className="divide-y divide-black/5">
                {visible.slice(0, limit).map((r) => {
                  const on = !skipped.has(r.product_id);
                  return (
                    <li key={r.product_id}>
                      <label className={`flex cursor-pointer items-center gap-3 py-2 ${on ? '' : 'opacity-50'}`}>
                        <input type="checkbox" className="h-6 w-6 shrink-0 accent-brand" checked={on} onChange={() => toggleOne(r.product_id)} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-bold">{r.name}</span>
                          <span className="block truncate text-xs text-ink/60">{r.internal_category ?? '—'} · ID <span dir="ltr">{r.product_id}</span></span>
                        </span>
                        <span dir="ltr" className="grid shrink-0 grid-cols-[repeat(3,minmax(3.5rem,auto))] gap-x-3 text-end text-sm">
                          <Cell l={t('سيستم')} v={fmt(r.system_qty, 2)} />
                          {kind === 'not_counted' ? <Cell l="" v="" /> : <Cell l={t('مجرود')} v={fmt(r.counted_qty, 2)} />}
                          <Cell l={t('قيمة')} v={fmt(rowAmount(r), 2)} bold />
                        </span>
                        {kind === 'increase' || kind === 'decrease' ? (
                          <span dir="ltr" className={`w-16 shrink-0 text-end text-base font-extrabold ${r.variance > 0 ? 'text-emerald-700' : 'text-red-700'}`}>{r.variance > 0 ? '+' : ''}{fmt(r.variance, 2)}</span>
                        ) : null}
                      </label>
                    </li>
                  );
                })}
              </ul>
              {visible.length > limit ? (
                <button onClick={() => setLimit((n) => n + PAGE)} className="h-12 w-full rounded-xl bg-mist font-bold">{t('عرض أكتر')}</button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Cell({ l, v, bold }: { l: string; v: string; bold?: boolean }) {
  return (
    <span className="block">
      <span className="block text-[10px] font-semibold text-ink/50">{l}</span>
      <span className={bold ? 'font-extrabold' : 'font-semibold'}>{v}</span>
    </span>
  );
}
