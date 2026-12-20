'use client';

import { useMemo } from 'react';
import { Stat, card, fmt } from '../ui';
import { DownloadBar } from './DownloadBar';
import { formatCell, sumSheet, type ExportInput } from '@/lib/export';
import { usePrefs } from '../Prefs';
import { summarize, type ResultRow } from '@/lib/calc';

export function SumTab({ rows, branchName, loadInput, filename }: { rows: ResultRow[]; branchName: string; loadInput: () => Promise<ExportInput>; filename: string }) {
  const { t } = usePrefs();
  const s = useMemo(() => summarize(rows), [rows]);
  const sheet = useMemo(() => sumSheet({ branchName, results: rows, counts: [], unknown: [] }), [branchName, rows]);
  const b = s.total;
  const pct = (n: number | null) => (n === null ? '—' : `${fmt(n, 2)}%`);
  const heads = [sheet.header ?? 0, ...(sheet.headers ?? [])];
  const totals = new Set(sheet.totals ?? []);
  const tables = heads.map((h, k) => {
    const end = k + 1 < heads.length ? heads[k + 1] : sheet.rows.length;
    const body: { idx: number; cells: string[] }[] = [];
    for (let r = h + 1; r < end; r++) if (sheet.rows[r].length) body.push({ idx: r, cells: sheet.rows[r].map((c, i) => formatCell(c, sheet.formats?.[i])) });
    return { head: sheet.rows[h].map((c) => String(c ?? '')), body };
  });
  return (
    <div className="space-y-4">
      <DownloadBar input={loadInput} filename={filename} only={['sum']} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Count of Item" value={fmt(b.items, 0)} />
        <Stat label="Accuracy %" value={pct(b.accuracyPct)} tone={b.accuracyPct === null ? undefined : b.accuracyPct >= 95 ? 'good' : b.accuracyPct >= 85 ? 'warn' : 'bad'} />
        <Stat label="Phy vs Sys %" value={pct(b.phyVsSysPct)} />
        <Stat label="Variance Amount" value={fmt(b.varianceAmount, 2)} tone={b.varianceAmount < 0 ? 'bad' : b.varianceAmount > 0 ? 'good' : undefined} />
        <Stat label="System Qty" value={fmt(b.systemQty, 2)} />
        <Stat label="Physical Qty" value={fmt(b.physicalQty, 2)} />
        <Stat label="Variance Qty" value={fmt(b.varianceQty, 2)} tone={b.varianceQty < 0 ? 'bad' : undefined} />
        <Stat label="System Amount" value={fmt(b.systemAmount, 2)} />
        <Stat label="Physical Amount" value={fmt(b.physicalAmount, 2)} />
        <Stat label="Loss Qty" value={fmt(b.lossQty, 2)} tone="bad" sub={`${t('قيمة')} ${fmt(b.lossAmount, 2)}`} />
        <Stat label="Gain Qty" value={fmt(b.gainQty, 2)} tone="good" sub={`${t('قيمة')} ${fmt(b.gainAmount, 2)}`} />
        <Stat label={t('أصناف ما اتجردتش')} value={fmt(b.notCountedItems, 0)} tone={b.notCountedItems ? 'warn' : 'good'} sub={`Qty ${fmt(b.notCountedQty, 2)}`} />
      </div>
      {tables.map((tb, k) => (
        <div key={k} className={`${card} overflow-x-auto p-0`}>
          <table dir="ltr" className="w-full min-w-[1000px] border-collapse text-sm">
            <thead className="bg-brand text-white">
              <tr>{tb.head.map((h, i) => <th key={i} className="border border-white/25 px-2 py-2.5 text-center text-xs font-bold">{h}</th>)}</tr>
            </thead>
            <tbody>
              {tb.body.map((r) => {
                const total = totals.has(r.idx);
                return (
                  <tr key={r.idx} className={total ? 'bg-brand font-extrabold text-white' : 'odd:bg-white even:bg-brand-50/40'}>
                    {r.cells.map((c, i) => (
                      <td key={i} className={`border px-2 py-1.5 ${total ? 'border-white/25' : 'border-black/15'} ${i === 0 ? 'text-start font-bold' : 'text-end'} ${!total && c.startsWith('-') ? 'text-red-600' : ''}`}>{c || '—'}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
