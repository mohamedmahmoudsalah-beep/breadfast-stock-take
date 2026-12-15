'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ProgressBar, Stat, card, fmt, timeAgo } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';
import { progressOf, type ResultRow } from '@/lib/calc';

interface Progress {
  round: number;
  unknown: number;
  counters: { id: string; name: string; items: number; ops: number; last_at: string }[];
  recent: { name: string; product: string; qty: number; mode: string; stand: string | null; at: string }[];
}

export function DashboardTab({ sessionId, rows }: { sessionId: string; rows: ResultRow[] }) {
  const { t, lang } = usePrefs();
  const [p, setP] = useState<Progress | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.rpc('session_progress', { p_session: sessionId });
    if (data) setP(data as Progress);
  }, [sessionId]);

  useEffect(() => {
    void load();
    // live: any new scan triggers a (debounced) refresh; polling is the safety net
    const ch = supabase
      .channel(`counts-${sessionId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'counts', filter: `session_id=eq.${sessionId}` }, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void load(), 2500);
      })
      .subscribe();
    const poll = setInterval(() => void load(), 30_000);
    return () => {
      clearInterval(poll);
      if (timer.current) clearTimeout(timer.current);
      void supabase.removeChannel(ch);
    };
  }, [sessionId, load]);

  const pr = progressOf(rows);
  const noSnapshot = rows.length === 0;
  return (
    <div className="space-y-4">
      <div className={`${card} space-y-3`}>
        <div className="flex items-end justify-between">
          <p className="text-lg font-extrabold">{t('نسبة الإنجاز')}</p>
          <p dir="ltr" className="text-4xl font-extrabold text-brand">{fmt(pr.pct, 1)}%</p>
        </div>
        <ProgressBar pct={pr.pct} />
        {noSnapshot ? <p className="text-sm font-semibold text-amber-700">{t('لسه مفيش Snapshot. ارفع المخزون من تاب Snapshot عشان النسبة تظهر.')}</p> : null}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label={t('اتجرد')} value={fmt(pr.counted, 0)} tone="good" />
        <Stat label={t('المتبقي')} value={fmt(pr.remaining, 0)} tone={pr.remaining ? 'warn' : 'good'} />
        <Stat label={t('الجولة')} value={p?.round ?? '—'} />
        <Stat label={t('باركود غير معروف')} value={p?.unknown ?? 0} tone={p?.unknown ? 'bad' : undefined} />
      </div>

      <div className={card}>
        <h3 className="mb-2 text-lg font-extrabold">{t('أداء الجاردين')}</h3>
        {p?.counters.length ? (
          <ul className="divide-y divide-black/5">
            {p.counters.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-3">
                <span className="min-w-0 flex-1 truncate text-lg font-bold">{c.name}</span>
                <span dir="ltr" className="font-extrabold">{c.items} {t('صنف')}</span>
                <span dir="ltr" className="text-sm text-ink/60">{c.ops} {t('عملية')}</span>
                <span className="text-sm text-ink/60">{timeAgo(c.last_at, lang)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-ink/60">{t('لسه محدش بدأ.')}</p>}
      </div>

      <div className={card}>
        <h3 className="mb-2 text-lg font-extrabold">{t('آخر السكانات')}</h3>
        {p?.recent.length ? (
          <ul className="divide-y divide-black/5">
            {p.recent.map((r, i) => (
              <li key={i} className="flex items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-semibold">{r.product}</span>
                <span dir="ltr" className="font-extrabold">{r.mode === 'set' ? '=' : '+'}{fmt(Number(r.qty), 3)}</span>
                <span className="text-ink/70">{r.name}</span>
                <span dir="ltr" className="text-ink/50">{r.stand ? `#${r.stand}` : ''}</span>
                <span className="text-ink/50">{timeAgo(r.at, lang)}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-ink/60">—</p>}
      </div>
    </div>
  );
}
