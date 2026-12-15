'use client';

import { useEffect, useState } from 'react';
import { card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';
import { durationLabel, hhmm, normalizePerf, perfOf, type PerfView } from '@/lib/perf';

/** Per counter: items, pieces, first / last scan, total hours, items per hour (UPH) and pieces per hour (QPH). */
export function PerformanceCard({ sessionId }: { sessionId: string }) {
  const { t } = usePrefs();
  const [rows, setRows] = useState<PerfView[] | null>(null);

  useEffect(() => {
    let stop = false;
    const load = async () => {
      const { data } = await supabase.rpc('counter_performance', { p_session: sessionId });
      if (!stop && data) setRows((data as Record<string, unknown>[]).map((r) => perfOf(normalizePerf(r))));
    };
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => { stop = true; clearInterval(id); };
  }, [sessionId]);

  return (
    <div className={`${card} mt-4 space-y-3`}>
      <h3 className="text-lg font-extrabold">{t('أداء الجاردين')}</h3>
      {!rows ? <p className="text-ink/60">{t('جاري التحميل…')}</p> : rows.length === 0 ? <p className="text-ink/60">{t('لسه محدش بدأ.')}</p> : (
        <ul className="space-y-3">
          {rows.map((r) => (
            <li key={r.counter_id} className="space-y-2 rounded-xl bg-mist p-3">
              <p className="text-lg font-extrabold">{r.counter_name}</p>
              <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
                <Cell label={t('أصناف')} value={fmt(r.items, 0)} />
                <Cell label={t('إجمالي الكمية')} value={fmt(r.qty, 0)} />
                <Cell label="UPH" value={r.uph === null ? '—' : fmt(r.uph, 1)} strong />
                <Cell label="QPH" value={r.qph === null ? '—' : fmt(r.qph, 1)} strong />
                <Cell label={t('بداية الجرد')} value={hhmm(r.first_at)} />
                <Cell label={t('نهاية الجرد')} value={hhmm(r.last_at)} />
                <Cell label={t('إجمالي الساعات')} value={durationLabel(r.hours)} />
                <Cell label={t('عدد العمليات')} value={fmt(r.ops, 0)} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Cell({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <p>
      <span className="block text-xs font-bold text-ink/60">{label}</span>
      <span dir="ltr" className={`block text-start ${strong ? 'text-xl text-brand' : 'text-base'} font-extrabold`}>{value}</span>
    </p>
  );
}
