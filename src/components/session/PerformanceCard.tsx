'use client';

import { useEffect, useMemo, useState } from 'react';
import { card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';
import { durationLabel, hhmm, normalizePerf, perfOf, type PerfView } from '@/lib/perf';

/** Per counter: items, pieces, first / last scan, total hours, items per hour (UPH) and pieces per hour (QPH). */
export function PerformanceCard({ sessionId }: { sessionId: string }) {
  const { t } = usePrefs();
  const [rows, setRows] = useState<PerfView[] | null>(null);
  const sorted = useMemo(() => [...(rows ?? [])].sort((a, b) => (b.uph ?? -1) - (a.uph ?? -1) || (b.qph ?? -1) - (a.qph ?? -1)), [rows]);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      const { data } = await supabase.rpc('counter_performance', { p_session: sessionId });
      if (!stop && data) setRows((data as Record<string, unknown>[]).map((r) => perfOf(normalizePerf(r))));
    };
    void load();
    const id = setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => { stop = true; clearInterval(id); };
  }, [sessionId]);

  return (
    <div className={`${card} mt-4 space-y-3`}>
      <h3 className="text-lg font-extrabold">{t('أداء الجاردين')}</h3>
      {!rows ? <p className="text-ink/60">{t('جاري التحميل…')}</p> : rows.length === 0 ? <p className="text-ink/60">{t('لسه محدش بدأ.')}</p> : (
        <div className="overflow-x-auto rounded-xl border border-black/5">
          <table className="w-full min-w-[640px] text-center text-sm">
            <thead className="bg-mist text-xs font-bold text-ink/70">
              <tr>
                <th className="sticky start-0 bg-mist px-3 py-2 text-start">{t('الاسم')}</th>
                <th className="px-3 py-2 text-brand">UPH</th>
                <th className="px-3 py-2 text-brand">QPH</th>
                <th className="px-3 py-2">{t('أصناف')}</th>
                <th className="px-3 py-2">{t('إجمالي الكمية')}</th>
                <th className="px-3 py-2">{t('عدد العمليات')}</th>
                <th className="px-3 py-2">{t('بداية الجرد')}</th>
                <th className="px-3 py-2">{t('نهاية الجرد')}</th>
                <th className="px-3 py-2">{t('إجمالي الساعات')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-black/5">
              {sorted.map((r) => (
                <tr key={r.counter_id}>
                  <td className="sticky start-0 bg-white px-3 py-2 text-start text-base font-extrabold">{r.counter_name}</td>
                  <td dir="ltr" className="px-3 py-2 text-lg font-extrabold text-brand">{r.uph === null ? '—' : fmt(r.uph, 1)}</td>
                  <td dir="ltr" className="px-3 py-2 text-lg font-extrabold text-brand">{r.qph === null ? '—' : fmt(r.qph, 1)}</td>
                  <td dir="ltr" className="px-3 py-2 font-bold">{fmt(r.items, 0)}</td>
                  <td dir="ltr" className="px-3 py-2 font-bold">{fmt(r.qty, 0)}</td>
                  <td dir="ltr" className="px-3 py-2 font-bold">{fmt(r.ops, 0)}</td>
                  <td dir="ltr" className="px-3 py-2 font-bold">{hhmm(r.first_at)}</td>
                  <td dir="ltr" className="px-3 py-2 font-bold">{hhmm(r.last_at)}</td>
                  <td dir="ltr" className="px-3 py-2 font-bold">{durationLabel(r.hours)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
