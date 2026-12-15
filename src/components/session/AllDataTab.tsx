'use client';

import { useMemo, useState } from 'react';
import { card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { DownloadBar } from './DownloadBar';
import { allDataSheet, type ExportInput } from '@/lib/export';

/** ALL DATA tab: every product with the reference sheet's columns, searchable, downloadable as Excel / PDF. */
export function AllDataTab({ data, load, filename }: { data: ExportInput | null; load: () => Promise<ExportInput>; filename: string }) {
  const { t } = usePrefs();
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(200);
  const sheet = useMemo(() => (data ? allDataSheet(data) : null), [data]);
  const rows = useMemo(() => {
    if (!sheet) return [];
    const s = q.trim().toLowerCase();
    const body = sheet.rows.slice(sheet.header! + 1);
    return s ? body.filter((r) => r.some((c) => String(c ?? '').toLowerCase().includes(s))) : body;
  }, [sheet, q]);

  return (
    <div className="space-y-3">
      <DownloadBar input={load} filename={filename} />
      {sheet ? (
        <div className={`${card} grid grid-cols-2 gap-3 p-4 text-sm sm:grid-cols-3`}>
          {(['System Qty', 'Physical Qty', 'Variance Qty', 'System Amount', 'Physical Amount', 'Variance Amount'] as const).map((label, i) => (
            <p key={label}><span className="font-bold text-ink/60">{label}</span><br /><span dir="ltr" className="text-lg font-extrabold">{fmt(Number(sheet.rows[4][4 + i] ?? 0), 2)}</span></p>
          ))}
        </div>
      ) : <p className="p-6 text-center font-bold">{t('جاري التحميل…')}</p>}
      <input value={q} onChange={(e) => { setQ(e.target.value); setLimit(200); }} placeholder={t('بحث في كل البيانات')} className="h-14 w-full rounded-xl border border-black/10 bg-white px-4 text-lg outline-none focus:border-brand focus:ring-4 focus:ring-brand/20" />
      {sheet ? (
        <div className={`${card} overflow-x-auto p-0`}>
          <table dir="ltr" className="w-full min-w-[1400px] text-xs">
            <thead className="bg-mist"><tr>{sheet.rows[sheet.header!].map((h, i) => <th key={i} className="whitespace-nowrap px-2 py-2 text-start">{String(h)}</th>)}</tr></thead>
            <tbody>
              {rows.slice(0, limit).map((r, i) => (
                <tr key={i} className="border-t border-black/5">{r.map((c, j) => <td key={j} className="whitespace-nowrap px-2 py-1.5">{c === null || c === '' ? '' : typeof c === 'number' ? fmt(c, 3) : String(c)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {rows.length > limit ? <button onClick={() => setLimit(limit + 300)} className="h-12 w-full rounded-xl bg-white font-bold shadow-sm">{t('عرض المزيد')} ({fmt(rows.length - limit, 0)})</button> : null}
    </div>
  );
}
