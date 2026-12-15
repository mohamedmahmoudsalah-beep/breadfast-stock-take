'use client';

import { useMemo, useState } from 'react';
import { Tabs, card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { byStatus, type ResultRow, type Status } from '@/lib/calc';

const ORDER: { id: Status; label: string }[] = [
  { id: 'not_counted', label: 'لسه ما اتجردش' },
  { id: 'increase', label: 'زيادة' },
  { id: 'decrease', label: 'نقص' },
  { id: 'matched', label: 'مطابق' },
  { id: 'missing_sys', label: 'مجرود وملوش سيستم' },
];

export function ResultsTab({ rows }: { rows: ResultRow[] }) {
  const { t } = usePrefs();
  const [tab, setTab] = useState<Status>('not_counted');
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(200);

  const counts = useMemo(() => Object.fromEntries(ORDER.map((o) => [o.id, byStatus(rows, o.id).length])) as Record<Status, number>, [rows]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return byStatus(rows, tab).filter((r) => !s || r.name.toLowerCase().includes(s) || r.product_id.toLowerCase().includes(s) || (r.barcode ?? '').includes(s) || (r.internal_category ?? '').toLowerCase().includes(s));
  }, [rows, tab, q]);

  return (
    <div className="space-y-3">
      <Tabs tabs={ORDER.map((o) => ({ id: o.id, label: t(o.label), badge: counts[o.id] }))} value={tab} onChange={(v) => { setTab(v); setLimit(200); }} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('بحث بالاسم أو الباركود أو الكاتيجوري')} className="h-14 w-full rounded-xl border border-black/10 bg-white px-4 text-lg outline-none focus:border-brand focus:ring-4 focus:ring-brand/20" />
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-mist text-start">
            <tr>
              <th className="px-3 py-3 text-start">{t('الصنف')}</th>
              <th className="px-3 py-3 text-start">{t('الكاتيجوري')}</th>
              <th className="px-3 py-3 text-end">Sys</th>
              <th className="px-3 py-3 text-end">{t('الفعلي')}</th>
              <th className="px-3 py-3 text-end">{t('الفرق')}</th>
              <th className="px-3 py-3 text-end">{t('قيمة الفرق')}</th>
            </tr>
          </thead>
          <tbody>
            {list.slice(0, limit).map((r) => (
              <tr key={r.product_id} className="border-t border-black/5">
                <td className="px-3 py-2"><p className="font-bold">{r.name}</p><p dir="ltr" className="text-start text-xs text-ink/50">{r.product_id}{r.barcode ? ` · ${r.barcode}` : ''}</p></td>
                <td className="px-3 py-2">{r.internal_category ?? '—'}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(r.system_qty, 3)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(r.counted_qty, 3)}</td>
                <td dir="ltr" className={`px-3 py-2 text-end font-extrabold ${r.variance < 0 ? 'text-red-600' : r.variance > 0 ? 'text-emerald-600' : ''}`}>{fmt(r.variance, 3)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(r.variance * r.cost, 2)}</td>
              </tr>
            ))}
            {list.length === 0 ? <tr><td colSpan={6} className="p-8 text-center text-ink/60">{t('مفيش أصناف هنا.')}</td></tr> : null}
          </tbody>
        </table>
      </div>
      {list.length > limit ? (
        <button onClick={() => setLimit(limit + 300)} className="h-12 w-full rounded-xl bg-white font-bold shadow-sm">{t('عرض المزيد')} ({fmt(list.length - limit, 0)})</button>
      ) : null}
    </div>
  );
}
