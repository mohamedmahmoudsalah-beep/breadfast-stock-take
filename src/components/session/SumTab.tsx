'use client';

import { useMemo } from 'react';
import { Stat, card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { summarize, type ResultRow } from '@/lib/calc';

export function SumTab({ rows }: { rows: ResultRow[] }) {
  const { t } = usePrefs();
  const s = useMemo(() => summarize(rows), [rows]);
  const b = s.total;
  const pct = (n: number | null) => (n === null ? '—' : `${fmt(n, 2)}%`);
  return (
    <div className="space-y-4">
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
      <div className={`${card} overflow-x-auto p-0`}>
        <table className="w-full min-w-[760px] text-sm">
          <thead className="bg-mist">
            <tr>
              {[t('الكاتيجوري'), 'Items', t('أصناف ناقصة'), t('كمية ناقصة'), 'SKU VAR', 'QTY VAR', 'Sys Amount', 'Phy Amount', 'Var Amount', 'Accuracy'].map((h) => (
                <th key={h} className="px-3 py-3 text-start">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.byCategory.map(({ category, block: x }) => (
              <tr key={category} className="border-t border-black/5">
                <td className="px-3 py-2 font-bold">{category}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(x.items, 0)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(x.notCountedItems, 0)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(x.notCountedQty, 2)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(x.skuVar, 0)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(x.qtyVar, 2)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(x.systemAmount, 2)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{fmt(x.physicalAmount, 2)}</td>
                <td dir="ltr" className={`px-3 py-2 text-end font-bold ${x.varianceAmount < 0 ? 'text-red-600' : ''}`}>{fmt(x.varianceAmount, 2)}</td>
                <td dir="ltr" className="px-3 py-2 text-end">{pct(x.accuracyPct)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
