'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthProvider';
import { usePrefs } from '@/components/Prefs';
import { useSync } from '@/components/SyncProvider';
import { CameraScanner } from '@/components/CameraScanner';
import { PersonGate } from '@/components/PersonGate';
import { usePolling } from '@/lib/usePolling';
import { qtyTooBig } from '@/lib/limits';
import { usePerson } from '@/components/PersonProvider';
import { Btn, ErrorBox, ProgressBar, card, fmt } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { fetchAll } from '@/lib/results';
import { getMeta, setMeta } from '@/lib/db';
import { lookupLocal } from '@/lib/catalog';
import { barcodeVariants } from '@/lib/barcode';
import { imageSrc } from '@/lib/image';
import { feedbackFail, feedbackOk } from '@/lib/feedback';
import {
  countRemaining, groupRemaining, mergeDone, normalizeItem,
  type Locked, type RecountItem, type RecountKind, type RecountState,
} from '@/lib/recount';

export default function RecountPage() {
  return (
    <AppShell>
      <PersonGate>
        <Recount />
      </PersonGate>
    </AppShell>
  );
}

const lsGet = (k: string) => {
  try { return localStorage.getItem(k); } catch { return null; }
};

interface Sess { id: string; current_round: number; status: string }

function Recount() {
  const { t } = usePrefs();
  const { profile } = useAuth();
  const { db, engine, kick, online } = useSync();
  const { person } = usePerson();
  const personId = person?.id ?? null;
  const who = personId ? { p_person: personId } : {}; // omitted for logins without people (works before migration 0009 too)
  const [branchId, setBranchId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [session, setSession] = useState<Sess | null | undefined>(undefined);
  const [items, setItems] = useState<RecountItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [locked, setLocked] = useState<Locked[]>([]);
  const [tab, setTab] = useState<RecountKind>('variance');
  const [openCat, setOpenCat] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [camera, setCamera] = useState(false);
  const [active, setActive] = useState<RecountItem | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const sinceRef = useRef<string | null>(null);
  const roundRef = useRef<string>('');

  useEffect(() => {
    const stored = lsGet('bf_branch');
    setBranchId(stored ?? (profile?.branches.length === 1 ? profile.branches[0] : null));
    setSessionId(lsGet('bf_session')); // the exact day chosen on the count screen
  }, [profile]);

  const localDone = useCallback(
    async (sessionId: string, round: number) => {
      if (!db) return [] as string[];
      return (await db.getAllFromIndex('mycounts', 'by-session', sessionId)).filter((m) => m.round_no === round).map((m) => m.product_id);
    },
    [db],
  );

  // works offline: session + list come from the device cache; locks/progress only refresh when online
  const painted = useRef(false);
  const poll = useCallback(async () => {
    if ((!branchId && !sessionId) || !db) return;
    const skey = sessionId ? `session:id:${sessionId}` : `session:${branchId}`;
    let s: Sess | null | undefined;
    if (!painted.current) {
      // first run of this visit: show the Check list from the device at once (the round's list never changes), refresh after
      painted.current = true;
      const c = await getMeta<Sess | null>(db, skey);
      if (c) {
        setSession(c);
        if (c.current_round >= 2) {
          const l = await getMeta<RecountItem[]>(db, `recount:${c.id}:${c.current_round}`);
          if (l) {
            roundRef.current = `${c.id}:${c.current_round}`;
            setItems(l);
            setDone(new Set(await localDone(c.id, c.current_round)));
            setLoaded(true);
          }
        }
      }
    }
    if (navigator.onLine) {
      let sq = supabase.from('sessions').select('id,current_round,status');
      sq = sessionId ? sq.eq('id', sessionId) : sq.eq('branch_id', branchId as string).eq('status', 'open').order('created_at', { ascending: false }).limit(1);
      const { data, error } = await sq;
      if (!error) {
        const row = (data?.[0] ?? null) as Sess | null;
        s = row && row.status === 'open' ? row : null;
        const cached = (await getMeta<Record<string, unknown> | null>(db, skey)) ?? null;
        await setMeta(db, skey, s ? { ...(cached ?? {}), ...s, branch_id: branchId } : null);
      }
    }
    if (s === undefined) s = (await getMeta<Sess | null>(db, skey)) ?? null;
    setSession(s);
    if (!s || s.current_round < 2) return;

    const rkey = `${s.id}:${s.current_round}`;
    if (roundRef.current !== rkey) {
      let list: RecountItem[] | null = null;
      if (navigator.onLine) {
        try {
          const rows = await fetchAll<Record<string, unknown>>((a, b) => supabase.rpc('recount_items', { p_session: s!.id }).order('product_id').range(a, b));
          list = rows.map(normalizeItem);
          await setMeta(db, `recount:${rkey}`, list);
        } catch { /* fall back to the cache */ }
      }
      if (!list) list = (await getMeta<RecountItem[]>(db, `recount:${rkey}`)) ?? null;
      if (!list) {
        setLoaded(true);
        return setMsg(t('محتاج نت مرة واحدة عشان تنزّل قايمة Check.'));
      }
      roundRef.current = rkey;
      sinceRef.current = null;
      setItems(list);
      setDone(new Set(await localDone(s.id, s.current_round)));
      setLoaded(true);
    }
    if (!navigator.onLine) return;
    const { data: st, error: e2 } = await supabase.rpc('recount_state', { p_session: s.id, p_since: sinceRef.current, ...who });
    if (e2 || !st) return;
    const state = st as RecountState;
    setDone((d) => mergeDone(d, state));
    setLocked(state.locked);
    sinceRef.current = new Date(new Date(state.now).getTime() - 5000).toISOString();
    setMsg(null);
  }, [branchId, sessionId, db, localDone, t, personId]); // eslint-disable-line react-hooks/exhaustive-deps

  usePolling(poll, 10_000);

  const lockMap = useMemo(() => new Map(locked.map((l) => [l.product_id, l])), [locked]);
  const groups = useMemo(() => groupRemaining(items, tab, done, q), [items, tab, done, q]);
  const remVar = countRemaining(items, 'variance', done);
  const remNc = countRemaining(items, 'not_counted', done);
  const total = items.length;
  const finished = total - remVar - remNc;

  async function open(it: RecountItem) {
    setMsg(null);
    // offline: no lock is possible, count anyway (the admin resolves a double count later)
    if (!navigator.onLine) return setActive(it);
    let r: { ok: boolean; reason?: string; held_by?: string };
    try {
      const { data, error } = await supabase.rpc('claim_item', { p_session: session!.id, p_product: it.product_id, ...who });
      if (error) return setActive(it); // server unreachable: same as offline
      r = data as typeof r;
    } catch {
      return setActive(it);
    }
    if (r.ok) {
      feedbackOk();
      setActive(it);
      return;
    }
    feedbackFail();
    if (r.reason === 'locked') setMsg(`${r.held_by ?? ''} ${t('داخل على الصنف ده دلوقتي.')}`);
    else if (r.reason === 'done') {
      setDone((d) => new Set(d).add(it.product_id));
      setMsg(t('الصنف ده اتجرد خلاص.'));
    } else setMsg(t('الصنف ده مش متاح دلوقتي.'));
    void poll();
  }

  async function onScan(raw: string) {
    const variants = barcodeVariants(raw);
    let hit = items.find((i) => i.barcode && variants.includes(i.barcode));
    if (!hit) {
      // the list only carries each product's main barcode: fall back to the local catalog (extra barcodes)
      const { getDb } = await import('@/lib/db');
      const p = await lookupLocal(await getDb(), raw);
      if (p) hit = items.find((i) => i.product_id === p.product_id);
    }
    if (!hit) {
      feedbackFail();
      return setMsg(t('الصنف ده مش في قايمة Check.'));
    }
    if (done.has(hit.product_id)) {
      feedbackFail();
      return setMsg(t('الصنف ده اتجرد خلاص.'));
    }
    setTab(hit.kind);
    await open(hit);
  }

  async function save(it: RecountItem, qty: number) {
    if (!engine || !session) return;
    const op_id = crypto.randomUUID();
    await engine.enqueue(
      {
        op_id,
        kind: 'count',
        payload: {
          session_id: session.id, round_no: session.current_round, product_id: it.product_id, barcode: it.barcode,
          qty, mode: 'set', stand_number: lsGet('bf_stand') ?? null, client_op_id: op_id, client_ts: new Date().toISOString(),
          ...(personId ? { person_id: personId } : {}),
        },
      },
      { op_id, session_id: session.id, round_no: session.current_round, product_id: it.product_id, name: it.name, qty, mode: 'set', at: Date.now() },
    );
    setDone((d) => new Set(d).add(it.product_id)); // gone from the list right away
    setActive(null);
    feedbackOk();
    kick();
  }

  async function cancel(it: RecountItem) {
    setActive(null);
    if (session && navigator.onLine) await supabase.rpc('release_item', { p_session: session.id, p_product: it.product_id, ...who });
    void poll();
  }

  if (!branchId) {
    return (
      <div className={`${card} space-y-3 text-center`}>
        <p className="text-lg font-bold">{t('اختار الفرع الأول من صفحة الجرد.')}</p>
        <Link href="/count/" className="flex h-14 items-center justify-center rounded-xl bg-brand text-lg font-bold text-white">{t('الجرد')}</Link>
      </div>
    );
  }
  if (session === undefined) return <p className="p-8 text-center font-bold">{t('جاري التحميل…')}</p>;
  if (!session) return <div className={`${card} text-center font-bold`}>{t('مفيش جلسة جرد مفتوحة للفرع ده. كلّم المحاسب.')}</div>;
  if (session.current_round < 2) {
    return (
      <div className={`${card} space-y-3 text-center`}>
        <p className="text-lg font-bold">{t('مفيش Check إعادة جرد شغالة دلوقتي.')}</p>
        <Link href="/count/" className="flex h-14 items-center justify-center rounded-xl bg-brand text-lg font-bold text-white">{t('الجرد')}</Link>
      </div>
    );
  }

  if (active) {
    return <ItemScreen sessionId={session.id} personId={personId} item={active} online={online} onSave={(n) => void save(active, n)} onCancel={() => void cancel(active)} />;
  }

  return (
    <div className="space-y-3">
      {camera ? (
        <CameraScanner onClose={() => setCamera(false)} onResult={(c) => { setCamera(false); void onScan(c); }} />
      ) : null}

      <div className={`${card} space-y-3 p-4`}>
        <div className="flex items-center justify-between">
          <p className="text-xl font-extrabold">{t('Check')} <span dir="ltr">{session.current_round}</span></p>
          <p dir="ltr" className="font-extrabold text-brand">{fmt(finished, 0)}/{fmt(total, 0)}</p>
        </div>
        <ProgressBar pct={total ? (finished / total) * 100 : 0} />
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t('ابحث بالاسم أو الباركود')}
            dir="auto"
            className="h-14 min-w-0 rounded-xl border-2 border-brand/40 px-4 text-lg font-bold outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
          />
          <Btn className="h-14 text-lg" onClick={() => setCamera(true)}>📷</Btn>
        </div>
        {!online ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-700">{t('أوفلاين: الجرد شغال، بس القفل مش شغال لحد ما النت يرجع.')}</p> : null}
      </div>

      <div className="grid grid-cols-2 gap-2">
        {([['variance', t('الزيادات والنواقص'), remVar], ['not_counted', t('لسه ما اتجردش'), remNc]] as const).map(([k, label, n]) => (
          <button
            key={k}
            onClick={() => { setTab(k); setOpenCat(null); }}
            className={`flex h-14 items-center justify-center gap-2 rounded-xl text-base font-bold ${tab === k ? 'bg-brand text-white' : 'bg-white text-ink'}`}
          >
            {label} <span dir="ltr" className={`rounded-full px-2 text-sm ${tab === k ? 'bg-white/25' : 'bg-brand-50 text-brand'}`}>{n}</span>
          </button>
        ))}
      </div>

      <ErrorBox>{msg}</ErrorBox>

      {!loaded ? <p className="p-6 text-center font-bold">{t('جاري التحميل…')}</p> : null}
      {loaded && groups.length === 0 ? (
        <div className={`${card} text-center text-lg font-bold`}>{q ? t('مفيش نتايج.') : t('خلصت القايمة دي 👏')}</div>
      ) : null}

      <div className="space-y-2">
        {groups.map((g) => {
          const expanded = openCat === g.category || q.trim() !== '';
          return (
            <div key={g.category} className="overflow-hidden rounded-2xl bg-white shadow-sm">
              <button onClick={() => setOpenCat(expanded && !q ? null : g.category)} className="flex h-14 w-full items-center justify-between px-4 text-start">
                <span className="min-w-0 truncate text-lg font-extrabold">{g.category}</span>
                <span className="flex items-center gap-2">
                  <span dir="ltr" className="rounded-full bg-brand-50 px-3 py-0.5 text-sm font-extrabold text-brand">{g.items.length}</span>
                  <span aria-hidden="true">{expanded ? '▲' : '▼'}</span>
                </span>
              </button>
              {expanded ? (
                <ul className="divide-y divide-black/5 border-t border-black/5">
                  {g.items.map((it) => {
                    const lk = lockMap.get(it.product_id);
                    const busy = !!lk && !lk.mine;
                    const src = imageSrc(it.image_url);
                    return (
                      <li key={it.product_id}>
                        <button disabled={busy} onClick={() => void open(it)} className={`flex min-h-16 w-full items-center gap-3 px-3 py-2 text-start ${busy ? 'opacity-60' : ''}`}>
                          {src ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" className={`h-12 w-12 shrink-0 rounded-lg bg-mist object-cover ${busy ? 'blur-sm' : ''}`} />
                          ) : (
                            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-mist text-xl">📦</span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className={`block truncate font-bold ${busy ? 'blur-[3px]' : ''}`}>{it.name}</span>
                            {busy ? <span className="block text-sm font-bold text-amber-700">🔒 {lk?.held_by} {t('جواه')}</span> : <span className="flex items-center gap-2"><span dir="ltr" className="truncate text-xs text-ink/60">{it.product_id}</span><DirBadge dir={it.dir} /></span>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ItemScreen({ sessionId, personId, item, online, onSave, onCancel }: { sessionId: string; personId: string | null; item: RecountItem; online: boolean; onSave: (qty: number) => void; onCancel: () => void }) {
  const { t } = usePrefs();
  const [qty, setQty] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  const src = imageSrc(item.image_url);

  // keep the lock alive while the screen is open (it expires after 10 minutes of silence)
  useEffect(() => {
    const id = setInterval(() => {
      void supabase.rpc('claim_item', { p_session: sessionId, p_product: item.product_id, ...(personId ? { p_person: personId } : {}) });
    }, 120_000);
    return () => clearInterval(id);
  }, [item, sessionId, personId]);
  useEffect(() => { ref.current?.focus(); }, []);

  function submit() {
    const n = Number(qty.replace(',', '.'));
    if (qty.trim() === '' || !Number.isFinite(n) || n < 0) {
      feedbackFail();
      return setErr(t('اكتب كمية صحيحة.'));
    }
    if (qtyTooBig(n)) {
      feedbackFail();
      setQty('');
      return setErr(t('الكمية كبيرة أوي (أكتر من 50,000). غالباً الباركود دخل في خانة الكمية. امسحها واكتب الكمية الصح.'));
    }
    onSave(n);
  }

  return (
    <div className="space-y-3">
      <div className={`${card} space-y-3 p-4`}>
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt="" referrerPolicy="no-referrer" className="mx-auto max-h-56 w-full rounded-xl bg-mist object-contain" />
        ) : null}
        <div>
          <p className="text-xl font-extrabold leading-snug">{item.name}</p>
          <p className="mt-1 text-sm text-ink/70">
            {item.internal_category ?? '—'} · ID <span dir="ltr" className="font-bold">{item.product_id}</span>
          </p>
          {item.barcode ? <p dir="ltr" className="text-start text-sm text-ink/60">{item.barcode}</p> : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <DirBadge dir={item.dir} big />
        </div>
        {item.prev_qty !== null ? (
          <div className="flex w-full items-center justify-between rounded-xl bg-amber-50 px-4 py-3">
            <span className="font-bold text-amber-800">{t('آخر عدد اتجرد')}</span>
            <span dir="ltr" className="text-3xl font-extrabold text-amber-800">{fmt(item.prev_qty, 3)}</span>
          </div>
        ) : null}

        <input
          ref={ref}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && submit()}
          inputMode="decimal"
          dir="ltr"
          placeholder={t('الكمية')}
          aria-label={t('الكمية')}
          className="h-20 w-full rounded-xl border-2 border-brand/40 px-4 text-start text-4xl font-extrabold outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
        />
        <ErrorBox>{err}</ErrorBox>
        {!online ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-700">{t('أوفلاين: الكمية هتتحفظ على الجهاز وتترفع لما النت يرجع.')}</p> : null}
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Btn className="h-16 text-xl" onClick={submit}>{t('حفظ')}</Btn>
          <Btn variant="soft" className="h-16" onClick={onCancel}>{t('رجوع')}</Btn>
        </div>
      </div>
    </div>
  );
}

function DirBadge({ dir, big = false }: { dir: RecountItem['dir']; big?: boolean }) {
  const { t } = usePrefs();
  if (!dir) return null;
  const map = {
    increase: { label: 'زيادة', cls: 'bg-emerald-50 text-emerald-700' },
    decrease: { label: 'نقص', cls: 'bg-red-50 text-red-700' },
    missing_sys: { label: 'مجرود وملوش سيستم', cls: 'bg-sky-50 text-sky-700' },
  }[dir];
  return <span className={`rounded-full font-extrabold ${big ? 'px-4 py-1 text-base' : 'px-2 text-xs'} ${map.cls}`}>{t(map.label)}</span>;
}
