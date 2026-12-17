'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { usePrefs } from '../Prefs';
import { Btn, ErrorBox, card, fmt } from '../ui';

interface Line {
  product_id: string;
  name: string;
  internal_category: string | null;
  qty: number | null; // system qty in the current pull (null = not in the pull)
  draft: string;
  saved?: boolean;
}

const PAGE = 50;

/** Search the products by code / name / barcode and/or category, and edit the system quantity of the current pull. */
export function SystemQtyEditor({ sessionId, closed, hasPull, onEdited }: { sessionId: string; closed: boolean; hasPull: boolean; onEdited: () => void }) {
  const { t } = usePrefs();
  const [term, setTerm] = useState('');
  const [cat, setCat] = useState('');
  const [cats, setCats] = useState<string[]>([]);
  const [limit, setLimit] = useState(PAGE);
  const [lines, setLines] = useState<Line[]>([]);
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!hasPull) return setCats([]);
    void supabase.rpc('list_categories', { p_session: sessionId }).then(({ data }) => setCats(((data ?? []) as { internal_category: string }[]).map((r) => r.internal_category)));
  }, [sessionId, hasPull]);
  useEffect(() => setLimit(PAGE), [term, cat]);

  const search = useCallback(async () => {
    const q = term.trim();
    if (!hasPull || (q.length < 2 && !cat)) return setLines([]);
    // the category is the one from the system pull; the DB search also matches code / name / barcode
    const { data, error } = await supabase.rpc('search_stock', { p_session: sessionId, p_term: q.length >= 2 ? q : '', p_cat: cat, p_limit: limit + 1 });
    if (error) return setErr(error.message);
    const all = (data ?? []) as { product_id: string; name: string; internal_category: string | null; system_qty: number | null }[];
    setMore(all.length > limit);
    setErr(null);
    setLines(all.slice(0, limit).map((h) => {
      const qty = h.system_qty === null ? null : Number(h.system_qty);
      return { product_id: h.product_id, name: h.name, internal_category: h.internal_category, qty, draft: qty === null ? '' : String(qty) };
    }));
  }, [term, cat, limit, sessionId, hasPull]);

  useEffect(() => {
    const h = setTimeout(() => void search(), 300);
    return () => clearTimeout(h);
  }, [search]);

  async function save(l: Line) {
    const v = Number(l.draft.replace(',', '.'));
    if (l.draft.trim() === '' || !Number.isFinite(v)) return setErr(t('اكتب كمية صحيحة.'));
    setBusy(l.product_id);
    setErr(null);
    const { error } = await supabase.rpc('edit_system_qty', { p_session: sessionId, p_product: l.product_id, p_qty: v });
    setBusy(null);
    if (error) return setErr(error.message);
    setLines((ls) => ls.map((x) => (x.product_id === l.product_id ? { ...x, qty: v, draft: String(v), saved: true } : x)));
    onEdited();
  }

  return (
    <div className={`${card} space-y-3`}>
      <h2 className="text-xl font-extrabold">{t('تعديل كميات السيستم')}</h2>
      {!hasPull ? <p className="text-sm font-semibold text-amber-700">{t('ارفع السحبة الأول وبعدها تقدر تعدّل.')}</p> : null}
      {closed ? <ErrorBox>{t('الجلسة مقفولة.')}</ErrorBox> : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder={t('كود الصنف أو اسمه أو الباركود')} className="h-14 rounded-xl border border-black/10 px-4 text-lg outline-none focus:border-brand focus:ring-4 focus:ring-brand/20" />
        <select value={cat} onChange={(e) => setCat(e.target.value)} className="h-14 rounded-xl border border-black/10 px-3 text-lg">
          <option value="">{t('كل الكاتيجوري')}</option>
          {cats.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <ErrorBox>{err}</ErrorBox>
      {hasPull && term.trim().length < 2 && !cat ? <p className="text-sm text-ink/60">{t('اكتب حرفين على الأقل أو اختار كاتيجوري.')}</p> : null}
      {hasPull && (term.trim().length >= 2 || cat) && lines.length === 0 ? <p className="text-sm font-semibold text-ink/60">{t('مفيش نتايج.')}</p> : null}
      <ul className="divide-y divide-black/5">
        {lines.map((l) => (
          <li key={l.product_id} className="space-y-2 py-3">
            <p className="font-bold leading-snug">{l.name}</p>
            <p className="text-xs text-ink/60">{l.internal_category ?? '—'} · ID <span dir="ltr" className="font-bold">{l.product_id}</span> · {t('السيستم')}: <span dir="ltr" className="font-bold">{l.qty === null ? t('مش في السحبة') : fmt(l.qty, 3)}</span></p>
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <input
                value={l.draft}
                onChange={(e) => setLines((ls) => ls.map((x) => (x.product_id === l.product_id ? { ...x, draft: e.target.value, saved: false } : x)))}
                onKeyDown={(e) => e.key === 'Enter' && void save(l)}
                inputMode="decimal"
                dir="ltr"
                disabled={closed}
                placeholder={t('كمية السيستم')}
                className="h-14 rounded-xl border-2 border-brand/40 px-4 text-start text-2xl font-extrabold outline-none focus:border-brand focus:ring-4 focus:ring-brand/20 disabled:opacity-60"
              />
              <Btn className="h-14 px-6" disabled={closed || busy === l.product_id || l.draft === (l.qty === null ? '' : String(l.qty))} onClick={() => void save(l)}>
                {l.saved ? '✓' : t('حفظ')}
              </Btn>
            </div>
          </li>
        ))}
      </ul>
      {more ? <Btn variant="soft" className="h-12 w-full" onClick={() => setLimit((n) => n + PAGE)}>{t('عرض أكتر')}</Btn> : null}
    </div>
  );
}
