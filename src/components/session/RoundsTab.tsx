'use client';

import { useEffect, useMemo, useState } from 'react';
import { Btn, ErrorBox, card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';
import { distributeByCategory, recountCandidates, type ResultRow } from '@/lib/calc';
import { fetchAll } from '@/lib/results';

interface Counter { id: string; name: string }
interface Cmp { product_id: string; name: string; round_no: number; qty: number }

export function RoundsTab({
  sessionId, branchId, round, closed, rows, onChanged,
}: { sessionId: string; branchId: string; round: number; closed: boolean; rows: ResultRow[]; onChanged: () => void }) {
  const { t } = usePrefs();
  const [notCounted, setNotCounted] = useState(true);
  const [withVariance, setWithVariance] = useState(true);
  const [counters, setCounters] = useState<Counter[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [assign, setAssign] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cmp, setCmp] = useState<Cmp[]>([]);
  const [onlyDiff, setOnlyDiff] = useState(true);

  useEffect(() => {
    (async () => {
      const { data: ub } = await supabase.from('user_branches').select('user_id').eq('branch_id', branchId);
      const ids = (ub ?? []).map((x: { user_id: string }) => x.user_id);
      if (!ids.length) return setCounters([]);
      const { data } = await supabase.from('users').select('id,name,role,active').in('id', ids).eq('active', true).eq('role', 'counter').order('name');
      const list = (data ?? []) as Counter[];
      setCounters(list);
      setChosen(new Set(list.map((c) => c.id)));
    })();
  }, [branchId]);

  useEffect(() => {
    if (round < 2) return setCmp([]);
    fetchAll<Cmp>((a, b) => supabase.rpc('round_compare', { p_session: sessionId }).order('product_id').order('round_no').range(a, b))
      .then((d) => setCmp(d.map((x) => ({ ...x, qty: Number(x.qty) }))))
      .catch(() => undefined);
  }, [sessionId, round]);

  const candidates = useMemo(() => recountCandidates(rows, { notCounted, withVariance }), [rows, notCounted, withVariance]);

  async function start() {
    if (!candidates.length) return;
    if (!window.confirm(`${t('هتبدأ الجولة')} ${round + 1} ${t('بـ')} ${candidates.length} ${t('صنف. الجاردين هيشوفوا القايمة بس. متأكد؟')}`)) return;
    setBusy(true); setErr(null);
    const items = assign ? distributeByCategory(candidates, [...chosen]) : candidates.map((c) => ({ product_id: c.product_id, assigned_to: null }));
    const { error } = await supabase.rpc('start_next_round', { p_session: sessionId, p_items: items });
    setBusy(false);
    if (error) return setErr(error.message);
    onChanged();
  }

  async function close() {
    if (!window.confirm(t('قفل الجلسة هيمنع أي سكان جديد ويثبّت النتيجة. متأكد؟'))) return;
    setBusy(true);
    const { error } = await supabase.rpc('close_session', { p_session: sessionId });
    setBusy(false);
    if (error) return setErr(error.message);
    onChanged();
  }

  const pivot = useMemo(() => {
    const m = new Map<string, { name: string; q: Record<number, number> }>();
    for (const c of cmp) {
      const e = m.get(c.product_id) ?? { name: c.name, q: {} };
      e.q[c.round_no] = c.qty;
      m.set(c.product_id, e);
    }
    const rounds = Array.from({ length: round }, (_, i) => i + 1);
    let list = [...m.entries()].map(([id, e]) => ({ id, ...e }));
    if (onlyDiff) list = list.filter((x) => new Set(rounds.map((r) => x.q[r]).filter((v) => v !== undefined)).size > 1);
    return { rounds, list };
  }, [cmp, round, onlyDiff]);

  return (
    <div className="space-y-4">
      <ErrorBox>{err}</ErrorBox>
      <div className={`${card} space-y-4`}>
        <h2 className="text-xl font-extrabold">{t('ابعت للجرد التاني')} <span dir="ltr" className="text-brand">(R{round} → R{round + 1})</span></h2>
        {closed ? <ErrorBox>{t('الجلسة مقفولة.')}</ErrorBox> : null}
        <label className="flex min-h-12 items-center gap-3"><input type="checkbox" className="h-5 w-5 accent-brand" checked={notCounted} onChange={(e) => setNotCounted(e.target.checked)} /><span className="font-semibold">{t('الأصناف اللي ما اتجردتش')}</span></label>
        <label className="flex min-h-12 items-center gap-3"><input type="checkbox" className="h-5 w-5 accent-brand" checked={withVariance} onChange={(e) => setWithVariance(e.target.checked)} /><span className="font-semibold">{t('الأصناف اللي فيها فرق (زيادة / نقص / مجرود بدون سيستم)')}</span></label>
        <label className="flex min-h-12 items-center gap-3"><input type="checkbox" className="h-5 w-5 accent-brand" checked={assign} onChange={(e) => setAssign(e.target.checked)} /><span className="font-semibold">{t('وزّع على الجاردين حسب الكاتيجوري')}</span></label>
        {assign ? (
          <div className="grid gap-1 sm:grid-cols-2">
            {counters.length === 0 ? <p className="text-sm text-ink/60">{t('مفيش جاردين مضافين على الفرع. القايمة هتظهر للكل.')}</p> : null}
            {counters.map((c) => (
              <label key={c.id} className="flex min-h-12 items-center gap-3 rounded-lg px-2 hover:bg-mist">
                <input type="checkbox" className="h-5 w-5 accent-brand" checked={chosen.has(c.id)} onChange={() => { const n = new Set(chosen); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); setChosen(n); }} />
                <span className="font-semibold">{c.name}</span>
              </label>
            ))}
          </div>
        ) : null}
        <p className="text-lg font-bold">{t('عدد الأصناف:')} <span dir="ltr" className="text-brand">{fmt(candidates.length, 0)}</span></p>
        <Btn className="h-14 w-full text-lg" disabled={busy || closed || candidates.length === 0} onClick={() => void start()}>{t('ابدأ الجولة')} {round + 1}</Btn>
      </div>

      {round >= 2 ? (
        <div className={`${card} space-y-3`}>
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-extrabold">{t('مقارنة الجولات')}</h3>
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-brand" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />{t('الاختلافات بس')}</label>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-sm">
              <thead className="bg-mist"><tr><th className="px-3 py-2 text-start">{t('الصنف')}</th>{pivot.rounds.map((r) => <th key={r} dir="ltr" className="px-3 py-2 text-end">R{r}</th>)}</tr></thead>
              <tbody>
                {pivot.list.slice(0, 300).map((x) => (
                  <tr key={x.id} className="border-t border-black/5">
                    <td className="px-3 py-2 font-semibold">{x.name}</td>
                    {pivot.rounds.map((r) => <td key={r} dir="ltr" className="px-3 py-2 text-end">{x.q[r] === undefined ? '—' : fmt(x.q[r], 3)}</td>)}
                  </tr>
                ))}
                {pivot.list.length === 0 ? <tr><td colSpan={pivot.rounds.length + 1} className="p-6 text-center text-ink/60">{t('مفيش اختلافات.')}</td></tr> : null}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      <div className={`${card} space-y-3`}>
        <h3 className="text-lg font-extrabold">{t('قفل الجلسة')}</h3>
        <p className="text-sm text-ink/70">{t('بيقفل السكان ويثبّت النتيجة النهائية.')}</p>
        <Btn variant="danger" className="h-14 w-full" disabled={busy || closed} onClick={() => void close()}>{closed ? t('الجلسة مقفولة') : t('قفل الجلسة')}</Btn>
      </div>
    </div>
  );
}
