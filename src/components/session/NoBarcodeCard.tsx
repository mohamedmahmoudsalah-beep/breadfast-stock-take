'use client';

import { useEffect, useState } from 'react';
import { Btn, ErrorBox, card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';
import { normalizeBarcode } from '@/lib/barcode';
import type { ResultRow } from '@/lib/calc';

/** Products that have system stock but no barcode in the product list: add one so the counters can scan them. */
export function NoBarcodeCard({ rows, onChanged }: { rows: ResultRow[]; onChanged: () => void }) {
  const { t } = usePrefs();
  const [extra, setExtra] = useState<Set<string>>(new Set()); // products that do have a barcode in product_barcodes
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [val, setVal] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);

  const candidates = rows.filter((r) => !r.barcode && Number(r.system_qty) !== 0);
  const key = candidates.map((c) => c.product_id).join('|');
  useEffect(() => {
    let stop = false;
    (async () => {
      const ids = candidates.map((c) => c.product_id);
      const have = new Set<string>();
      for (let i = 0; i < ids.length; i += 200) {
        const { data } = await supabase.from('product_barcodes').select('product_id').in('product_id', ids.slice(i, i + 200));
        (data ?? []).forEach((d: { product_id: string }) => have.add(d.product_id));
      }
      if (!stop) setExtra(have);
    })();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const list = candidates.filter((c) => !extra.has(c.product_id) && !added.has(c.product_id));
  if (list.length === 0) return null;

  async function save(r: ResultRow) {
    const code = normalizeBarcode(val[r.product_id]);
    if (!code) return setErr(t('اكتب الباركود الأول.'));
    setErr(null);
    const a = await supabase.from('product_barcodes').insert({ barcode: code, product_id: r.product_id });
    if (a.error) return setErr(a.error.code === '23505' ? t('الباركود ده مستخدم لصنف تاني.') : a.error.message);
    const b = await supabase.from('products').update({ barcode: code }).eq('product_id', r.product_id);
    if (b.error) return setErr(b.error.message);
    setAdded((s) => new Set(s).add(r.product_id));
    onChanged();
  }

  return (
    <div className={`${card} space-y-3 border-2 border-amber-400`}>
      <h3 className="text-lg font-extrabold text-amber-800">⚠️ {t('أصناف ليها رصيد ومالهاش باركود')} <span dir="ltr">({list.length})</span></h3>
      <p className="text-sm text-ink/70">{t('ضيف لها باركود عشان فريق الجرد يقدر يسكانها. اللي هتضيفه بيتحفظ في قايمة المنتجات.')}</p>
      <ErrorBox>{err}</ErrorBox>
      <ul className="max-h-[28rem] space-y-2 overflow-y-auto">
        {list.slice(0, 100).map((r) => (
          <li key={r.product_id} className="space-y-2 rounded-xl bg-mist p-3">
            <p className="font-bold leading-snug">{r.name}</p>
            <p className="text-xs text-ink/60"><span dir="ltr">{r.product_id}</span> · {r.internal_category ?? '—'} · {t('رصيد')} <span dir="ltr" className="font-bold">{fmt(Number(r.system_qty), 2)}</span></p>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input
                dir="ltr"
                value={val[r.product_id] ?? ''}
                onChange={(e) => setVal({ ...val, [r.product_id]: e.target.value })}
                onKeyDown={(e) => e.key === 'Enter' && void save(r)}
                placeholder={t('باركود')}
                className="h-12 min-w-0 rounded-xl border border-black/10 bg-white px-3 text-start text-lg font-bold outline-none focus:border-brand"
              />
              <Btn className="h-12" onClick={() => void save(r)}>{t('حفظ')}</Btn>
            </div>
          </li>
        ))}
      </ul>
      {list.length > 100 ? <p className="text-xs text-ink/60">{t('بيظهر أول 100 صنف، بعد ما تخلصهم هيظهر الباقي.')}</p> : null}
    </div>
  );
}
