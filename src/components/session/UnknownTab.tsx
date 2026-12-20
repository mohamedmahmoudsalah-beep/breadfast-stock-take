'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { usePrefs } from '../Prefs';
import { Btn, ErrorBox, card, fmt, timeAgo } from '../ui';
import { diffBarcode, type SimilarHit } from '@/lib/barcodeDiff';

interface UnknownRow {
  barcode: string;
  qty: number;
  counter_name: string;
  stand_number: string | null;
  round_no: number;
  created_at: string;
}
interface Group {
  barcode: string;
  total: number;
  scans: number;
  who: string[];
  stands: string[];
  last: string;
  rounds: number[];
}
interface Hit {
  product_id: string;
  name: string;
  internal_category: string | null;
}

export const groupUnknown = (rows: UnknownRow[]): Group[] => {
  const m = new Map<string, Group>();
  for (const r of rows) {
    const g = m.get(r.barcode) ?? { barcode: r.barcode, total: 0, scans: 0, who: [], stands: [], last: r.created_at, rounds: [] };
    g.total += Number(r.qty);
    g.scans += 1;
    if (!g.who.includes(r.counter_name)) g.who.push(r.counter_name);
    if (r.stand_number && !g.stands.includes(r.stand_number)) g.stands.push(r.stand_number);
    if (!g.rounds.includes(r.round_no)) g.rounds.push(r.round_no);
    if (r.created_at > g.last) g.last = r.created_at;
    m.set(r.barcode, g);
  }
  return [...m.values()].sort((a, b) => (a.last < b.last ? 1 : -1));
};

const explain = (m: string) =>
  m.includes('session is closed') ? 'الجلسة مقفولة.'
  : m.includes('unknown product') ? 'الصنف ده مش موجود في المنتجات.'
  : m.includes('nothing to') ? 'الباركود ده اتعالج قبل كده. حدّث الصفحة.'
  : m;

/** "Scanned, no data": barcodes guards scanned that are not in the catalog. Staff link one to a product (its quantity is added
 *  to that product), delete it, or leave it alone. */
export function UnknownTab({ sessionId, closed, onChanged }: { sessionId: string; closed: boolean; onChanged: () => void }) {
  const { t, lang } = usePrefs();
  const [groups, setGroups] = useState<Group[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[]>([]);
  const [similar, setSimilar] = useState<SimilarHit[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('unknown_barcodes')
      .select('barcode,qty,counter_name,stand_number,round_no,created_at')
      .eq('session_id', sessionId)
      .eq('status', 'open')
      .order('created_at', { ascending: false })
      .limit(2000);
    if (error) setErr(error.message);
    setGroups(groupUnknown((data ?? []) as UnknownRow[]));
    setLoading(false);
  }, [sessionId]);
  useEffect(() => {
    void load();
  }, [load]);

  // product search: by id, name, or an exact barcode
  useEffect(() => {
    const term = q.trim();
    if (!open || term.length < 2) return setHits([]);
    let stale = false;
    const h = setTimeout(async () => {
      const safe = term.replace(/[%,()]/g, ' ');
      const [byText, byCode] = await Promise.all([
        supabase.from('products').select('product_id,name,internal_category').or(`name.ilike.%${safe}%,product_id.ilike.%${safe}%`).limit(8),
        supabase.from('product_barcodes').select('products(product_id,name,internal_category)').eq('barcode', term).limit(1),
      ]);
      if (stale) return;
      const viaCode = ((byCode.data ?? []) as unknown as { products: Hit | null }[]).map((r) => r.products).filter((x): x is Hit => !!x);
      const all = [...viaCode, ...((byText.data ?? []) as Hit[])];
      setHits(all.filter((x, i) => all.findIndex((y) => y.product_id === x.product_id) === i));
    }, 250);
    return () => {
      stale = true;
      clearTimeout(h);
    };
  }, [q, open]);

  // barcodes one character away from the scanned one (or from the one typed in the box), with the product's name
  useEffect(() => {
    if (!open) return setSimilar([]);
    const typed = q.trim();
    const code = /^[0-9A-Za-z]{4,}$/.test(typed) ? typed : open;
    let stale = false;
    const h = setTimeout(async () => {
      const { data, error } = await supabase.rpc('similar_barcodes', { p_session: sessionId, p_barcode: code, p_limit: 12 });
      if (!stale) setSimilar(error ? [] : ((data ?? []) as SimilarHit[]).map((r) => ({ ...r, system_qty: r.system_qty === null ? null : Number(r.system_qty) })));
    }, typed === '' ? 0 : 300);
    return () => {
      stale = true;
      clearTimeout(h);
    };
  }, [open, q, sessionId]);

  const kindText = (k: SimilarHit['kind']) =>
    k === 'missing' ? t('ناقص رقم') : k === 'extra' ? t('رقم زيادة') : k === 'swapped' ? t('رقمين مقلوبين') : t('رقم مختلف');

  async function link(g: Group, p: Hit) {
    if (!window.confirm(`${t('تضيف')} ${fmt(g.total, 3)} ${t('على')} "${p.name}"؟`)) return;
    setBusy(true);
    setErr(null);
    const { error } = await supabase.rpc('link_unknown', { p_session: sessionId, p_barcode: g.barcode, p_product: p.product_id });
    setBusy(false);
    if (error) return setErr(explain(error.message));
    setNote(`${t('اتضافت')} ${fmt(g.total, 3)} ${t('على')} ${p.name}`);
    setOpen(null);
    setQ('');
    await load();
    onChanged();
  }

  async function remove(g: Group) {
    if (!window.confirm(`${t('تمسح الباركود')} ${g.barcode}؟`)) return;
    setBusy(true);
    setErr(null);
    const { error } = await supabase.rpc('delete_unknown', { p_session: sessionId, p_barcode: g.barcode });
    setBusy(false);
    if (error) return setErr(explain(error.message));
    setNote(t('اتمسح.'));
    await load();
    onChanged();
  }

  return (
    <div className="space-y-3">
      <div className={card}>
        <p className="text-lg font-extrabold">{t('منتجات اسكانت بس ملهاش داتا')}</p>
        <p className="text-sm text-ink/70">{t('باركودات الجاردين مسكوها وملقوهاش في السيستم. اربطها بصنف (الكمية بتتضاف عليه)، أو امسحها، أو سيبها.')}</p>
      </div>
      {note ? <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">{note}</p> : null}
      <ErrorBox>{err}</ErrorBox>
      {loading ? <p className="p-6 text-center text-ink/60">{t('جاري التحميل…')}</p> : groups.length === 0 ? (
        <p className={`${card} text-center text-lg font-semibold text-ink/70`}>{t('مفيش باركودات محتاجة مراجعة.')}</p>
      ) : (
        groups.map((g) => (
          <div key={g.barcode} className={`${card} space-y-2`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p dir="ltr" className="text-xl font-extrabold">{g.barcode}</p>
              <p className="text-lg font-extrabold text-brand">{t('الكمية')} <span dir="ltr">{fmt(g.total, 3)}</span></p>
            </div>
            <p className="text-sm font-semibold text-ink/70">
              {g.who.join('، ')} · {g.scans} {t('مرة')} · Check {g.rounds.join(',')}
              {g.stands.length ? ` · ${t('استاند')} ${g.stands.join(',')}` : ''} · {timeAgo(g.last, lang)}
            </p>
            {closed ? null : open === g.barcode ? (
              <div className="space-y-2 rounded-xl bg-mist p-3">
                <input
                  autoFocus
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                  placeholder={t('ابحث باسم الصنف أو الـ ID أو الباركود الصح')}
                  className="h-14 w-full rounded-xl border border-black/10 bg-white px-4 text-lg outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
                />
                {similar.length ? (
                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-brand">{t('باركودات قريبة من')} <span dir="ltr">{/^[0-9A-Za-z]{4,}$/.test(q.trim()) ? q.trim() : g.barcode}</span></p>
                    <ul className="space-y-1">
                      {similar.map((h) => {
                        const d = diffBarcode(/^[0-9A-Za-z]{4,}$/.test(q.trim()) ? q.trim() : g.barcode, h.barcode);
                        return (
                          <li key={`${h.product_id}-${h.barcode}`}>
                            <button disabled={busy} onClick={() => void link(g, h)} className="w-full rounded-xl bg-white p-3 text-start shadow-sm ring-1 ring-brand/20 active:scale-[0.99] disabled:opacity-60">
                              <span className="block font-bold">{h.name}</span>
                              <span dir="ltr" className="block text-start text-lg font-extrabold tracking-wide">
                                {d.head}<mark className="rounded bg-amber-200 px-0.5 text-red-700">{d.mid || '·'}</mark>{d.tail}
                              </span>
                              <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink/70">
                                <span className="rounded-full bg-brand-50 px-2 py-0.5 font-bold text-brand">{kindText(h.kind)}</span>
                                <span>{h.internal_category ?? '—'} · ID <span dir="ltr">{h.product_id}</span></span>
                                {h.system_qty === null ? <span className="font-bold text-amber-700">{t('مش في السحبة')}</span> : <span>{t('السيستم')}: <span dir="ltr" className="font-bold">{fmt(h.system_qty, 3)}</span></span>}
                                {h.system_qty !== null && !h.counted ? <span className="rounded-full bg-emerald-50 px-2 py-0.5 font-bold text-emerald-700">{t('لسه ما اتجردش')}</span> : null}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ) : null}
                {q.trim().length >= 2 && hits.length === 0 && similar.length === 0 ? <p className="text-sm font-semibold text-ink/60">{t('مفيش نتايج.')}</p> : null}
                <ul className="space-y-1">
                  {hits.map((h) => (
                    <li key={h.product_id}>
                      <button disabled={busy} onClick={() => void link(g, h)} className="w-full rounded-xl bg-white p-3 text-start shadow-sm active:scale-[0.99] disabled:opacity-60">
                        <span className="block font-bold">{h.name}</span>
                        <span className="block text-xs text-ink/60">{h.internal_category ?? '—'} · ID <span dir="ltr">{h.product_id}</span></span>
                      </button>
                    </li>
                  ))}
                </ul>
                <Btn variant="soft" className="h-12 w-full" onClick={() => { setOpen(null); setQ(''); }}>{t('إلغاء')}</Btn>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <Btn className="h-12" onClick={() => { setOpen(g.barcode); setQ(''); setNote(null); }}>🔗 {t('ربط بصنف')}</Btn>
                <Btn variant="soft" className="h-12 text-red-700" disabled={busy} onClick={() => void remove(g)}>🗑 {t('مسح')}</Btn>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}
