'use client';

import { useEffect, useMemo, useState } from 'react';
import { Btn, ErrorBox, ProgressBar, card, fmt } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';
import { distributeByCategory, recountSelection, type ResultRow } from '@/lib/calc';
import { fetchAll } from '@/lib/results';

interface Counter { id: string; name: string }
interface Cmp { product_id: string; name: string; round_no: number; qty: number }
interface Conflict { product_id: string; name: string; internal_category: string | null; counter_name: string; qty: number }
interface RoundStatus { total: number; done: number; locked: { product_id: string; held_by: string }[] }

export function RoundsTab({
  sessionId, branchId, round, closed, rows, onChanged,
}: { sessionId: string; branchId: string; round: number; closed: boolean; rows: ResultRow[]; onChanged: () => void }) {
  const { t } = usePrefs();
  const [pick, setPick] = useState({ increase: true, decrease: true, missingSys: true, notCounted: true });
  const [status, setStatus] = useState<RoundStatus | null>(null);
  const [conflicts, setConflicts] = useState<Conflict[]>([]);
  const [counters, setCounters] = useState<Counter[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [assign, setAssign] = useState(false);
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

  const candidates = useMemo(() => recountSelection(rows, pick), [rows, pick]);
  const nOf = (st: ResultRow['status']) => rows.filter((r) => r.status === st).length;

  // live status of the running round + conflicts (two people saved the same product)
  useEffect(() => {
    if (round < 2) return;
    let stop = false;
    const tick = async () => {
      const [st, cf] = await Promise.all([
        supabase.rpc('recount_state', { p_session: sessionId }),
        supabase.rpc('round_conflicts', { p_session: sessionId }),
      ]);
      if (stop) return;
      const state = (st.data ?? { total: 0, done_total: 0, locked: [] }) as { total: number; done_total: number; locked: { product_id: string; held_by: string }[] };
      setStatus({ total: Number(state.total), done: Number(state.done_total), locked: state.locked });
      setConflicts(((cf.data ?? []) as Conflict[]).map((c) => ({ ...c, qty: Number(c.qty) })));
    };
    void tick();
    const id = setInterval(() => void tick(), 10_000);
    return () => { stop = true; clearInterval(id); };
  }, [sessionId, round]);

  async function resolve(productId: string, qty: number) {
    const { error } = await supabase.rpc('resolve_conflict', { p_session: sessionId, p_product: productId, p_qty: qty });
    if (error) return setErr(error.message);
    setConflicts((c) => c.filter((x) => x.product_id !== productId));
    onChanged();
  }

  async function start() {
    if (!candidates.length) return;
    if (!window.confirm(`${t('هتبدأ الجولة')} ${round + 1} ${t('بـ')} ${candidates.length} ${t('صنف. الجاردين هيشوفوا القايمة بس. متأكد؟')}`)) return;
    setBusy(true); setErr(null);
    const meta = new Map(candidates.map((c) => [c.product_id, { kind: c.kind, dir: c.dir }]));
    const items = (assign ? distributeByCategory(candidates, [...chosen]) : candidates.map((c) => ({ product_id: c.product_id, assigned_to: null }))).map((x) => ({ ...x, kind: meta.get(x.product_id)?.kind, dir: meta.get(x.product_id)?.dir }));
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
        <p className="text-sm text-ink/70">{t('اختار اللي عاوز الجاردين يجرّدوه تاني. هيظهر لهم في قايمة مقسّمة بالكاتيجوري.')}</p>
        {([
          ['increase', t('زيادات'), nOf('increase')],
          ['decrease', t('نواقص'), nOf('decrease')],
          ['missingSys', t('مجرود وملوش سيستم'), nOf('missing_sys')],
          ['notCounted', t('لسه ما اتجردش'), nOf('not_counted')],
        ] as const).map(([k, label, n]) => (
          <label key={k} className="flex min-h-14 items-center gap-3 rounded-xl bg-mist px-3">
            <input type="checkbox" className="h-6 w-6 accent-brand" checked={pick[k]} onChange={(e) => setPick({ ...pick, [k]: e.target.checked })} />
            <span className="flex-1 font-bold">{label}</span>
            <span dir="ltr" className="rounded-full bg-white px-3 py-0.5 font-extrabold text-brand">{fmt(n, 0)}</span>
          </label>
        ))}
        <label className="flex min-h-12 items-center gap-3"><input type="checkbox" className="h-5 w-5 accent-brand" checked={assign} onChange={(e) => setAssign(e.target.checked)} /><span className="font-semibold">{t('خصّص كل كاتيجوري لجارد (اختياري)')}</span></label>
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

      {round >= 2 && status ? (
        <div className={`${card} space-y-3`}>
          <h3 className="text-lg font-extrabold">{t('حالة الجولة')} <span dir="ltr" className="text-brand">R{round}</span></h3>
          <ProgressBar pct={status.total ? (status.done / status.total) * 100 : 0} />
          <p className="font-bold"><span dir="ltr" className="text-brand">{fmt(status.done, 0)}/{fmt(status.total, 0)}</span> {t('صنف اتجرد')} · {t('جوّه دلوقتي:')} <span dir="ltr">{status.locked.length}</span></p>
        </div>
      ) : null}

      {round >= 2 && conflicts.length ? (
        <div className={`${card} space-y-3 border-2 border-amber-400`}>
          <h3 className="text-lg font-extrabold text-amber-800">⚠️ {t('أصناف اتجردت مرتين — اختار الكمية الصح')}</h3>
          {[...new Set(conflicts.map((c) => c.product_id))].map((pid) => {
            const list = conflicts.filter((c) => c.product_id === pid);
            return (
              <div key={pid} className="space-y-2 rounded-xl bg-amber-50 p-3">
                <p className="font-extrabold">{list[0].name} <span className="text-sm font-semibold text-ink/60">· {list[0].internal_category ?? '—'}</span></p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {list.map((c) => (
                    <button key={c.counter_name} onClick={() => void resolve(pid, c.qty)} className="flex h-14 items-center justify-between rounded-xl bg-white px-4 font-bold active:scale-[0.99]">
                      <span>{c.counter_name}</span>
                      <span dir="ltr" className="text-xl font-extrabold text-brand">{fmt(c.qty, 3)}</span>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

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
