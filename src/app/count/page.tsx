'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthProvider';
import { usePrefs } from '@/components/Prefs';
import { useSync } from '@/components/SyncProvider';
import { CameraScanner } from '@/components/CameraScanner';
import { PersonGate } from '@/components/PersonGate';
import { usePerson } from '@/components/PersonProvider';
import { Btn, ErrorBox, ProgressBar, card, fmt } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { getMeta, setMeta, type MyCount } from '@/lib/db';
import { catalogSize, lookupLocal, syncCatalog } from '@/lib/catalog';
import { fetchCatalogPage } from '@/lib/catalogRemote';
import { feedbackFail, feedbackOk } from '@/lib/feedback';
import { usePolling } from '@/lib/usePolling';
import { qtyTooBig } from '@/lib/limits';
import { BURST_IDLE_MS, BurstDetector, isEnterKey, isTabKey, splitTerminator } from '@/lib/scanner';
import type { Branch } from '@/lib/types';
import { dateLabel } from '@/lib/export';

export default function CountPage() {
  return (
    <AppShell>
      <PersonGate>
        <CountScreen />
      </PersonGate>
    </AppShell>
  );
}

interface SessionInfo {
  id: string;
  branch_id: string;
  current_round: number;
  status: string;
  session_date?: string;
  day_no?: number;
  branch_name?: string;
}
/** an open session as listed on the setup screen: "Alexandria FP #3 · 17 12 2026 Day 1" is one entry, "… Day 2" another */
interface OpenSession { id: string; branch_id: string; branch_name: string; session_date: string; day_no: number; current_round: number }
type SessionRow = Omit<SessionInfo, 'branch_name'> & { branches: { name: string } | null };
const toInfo = (r: SessionRow): SessionInfo => ({ id: r.id, branch_id: r.branch_id, current_round: r.current_round, status: r.status, session_date: r.session_date, day_no: r.day_no, branch_name: r.branches?.name });
interface Found {
  product_id: string;
  name: string;
  internal_category: string | null;
}
interface Existing {
  total: number;
  counters: { name: string; qty: number }[];
  offline: boolean;
}

const ls = {
  get: (k: string) => {
    try { return localStorage.getItem(k); } catch { return null; }
  },
  set: (k: string, v: string) => {
    try { localStorage.setItem(k, v); } catch { /* ignore */ }
  },
};

function CountScreen() {
  const { profile } = useAuth();
  const { person } = usePerson();
  const { t } = usePrefs();
  const { db, engine, state, online, kick } = useSync();
  const staff = profile?.role !== 'counter';

  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [openSessions, setOpenSessions] = useState<OpenSession[]>([]);
  const [stand, setStand] = useState('');
  const [editingSetup, setEditingSetup] = useState(false);
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sessionMsg, setSessionMsg] = useState<string | null>(null);
  const [cat, setCat] = useState<{ status: 'checking' | 'loading' | 'ready' | 'error'; loaded: number; size: number; msg?: string }>({ status: 'checking', loaded: 0, size: 0 });
  const [roundList, setRoundList] = useState<string[] | null>(null);

  useEffect(() => {
    setBranchId(ls.get('bf_branch'));
    setSessionId(ls.get('bf_session'));
    setStand(ls.get('bf_stand') ?? '');
  }, []);

  // the open sessions this login can count in (cached for offline)
  useEffect(() => {
    if (!db) return;
    (async () => {
      const cached = await getMeta<OpenSession[]>(db, 'open_sessions');
      if (cached) setOpenSessions(cached);
      if (!navigator.onLine) return;
      const { data, error } = await supabase
        .from('sessions')
        .select('id,branch_id,current_round,session_date,day_no,branches(name)')
        .eq('status', 'open')
        .order('session_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(100);
      if (error || !data) return;
      const list = (data as unknown as (Omit<OpenSession, 'branch_name'> & { branches: { name: string } | null })[]).map((r) => ({
        id: r.id, branch_id: r.branch_id, branch_name: r.branches?.name ?? '', session_date: r.session_date, day_no: r.day_no, current_round: r.current_round,
      }));
      setOpenSessions(list);
      await setMeta(db, 'open_sessions', list);
    })();
  }, [db, editingSetup, online]);

  // branches (cached for offline)
  useEffect(() => {
    if (!db) return;
    (async () => {
      const cached = await getMeta<Branch[]>(db, 'branches');
      if (cached) setBranches(cached);
      if (!navigator.onLine) return;
      const { data } = await supabase.from('branches').select('id,name,active').eq('active', true).order('name');
      if (data) {
        setBranches(data as Branch[]);
        await setMeta(db, 'branches', data);
      }
    })();
  }, [db]);

  // catalog: first open downloads everything, later opens only pull the delta
  useEffect(() => {
    if (!db) return;
    let cancelled = false;
    (async () => {
      const size = await catalogSize(db);
      if (size === 0 && !navigator.onLine) {
        setCat({ status: 'error', loaded: 0, size: 0, msg: t('محتاج نت أول مرة عشان ننزّل المنتجات.') });
        return;
      }
      setCat({ status: size === 0 ? 'loading' : 'ready', loaded: 0, size });
      if (!navigator.onLine) return;
      try {
        await syncCatalog(db, fetchCatalogPage, (n) => !cancelled && setCat((c) => ({ ...c, loaded: n })));
        if (!cancelled) setCat({ status: 'ready', loaded: 0, size: await catalogSize(db) });
      } catch (e) {
        if (!cancelled) setCat((c) => (c.size > 0 ? c : { status: 'error', loaded: 0, size: 0, msg: (e as Error).message }));
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, online]);

  // the chosen session (cached for offline), refreshed while online. An old device that only knows its branch gets the newest open one.
  const loadSession = useCallback(async () => {
    if (!db || (!branchId && !sessionId)) return;
    const key = sessionId ? `session:id:${sessionId}` : `session:${branchId}`;
    const known = (await getMeta<SessionInfo | null>(db, key)) ?? null;
    if (known) setSession((cur) => cur ?? known); // open at once with what the phone knows, then refresh below
    if (navigator.onLine) {
      let q = supabase.from('sessions').select('id,branch_id,current_round,status,session_date,day_no,branches(name)');
      q = sessionId ? q.eq('id', sessionId) : q.eq('branch_id', branchId as string).eq('status', 'open').order('created_at', { ascending: false }).limit(1);
      const { data, error } = await q;
      if (!error) {
        const row = (data?.[0] ?? null) as unknown as SessionRow | null;
        const s = row && row.status === 'open' ? toInfo(row) : null;
        await setMeta(db, key, s);
        setSession(s);
        setSessionMsg(s ? null : sessionId ? t('الجلسة دي اتقفلت أو اتمسحت. اختار جلسة تانية.') : t('مفيش جلسة جرد مفتوحة للفرع ده. كلّم المحاسب.'));
        return;
      }
    }
    const cached = (await getMeta<SessionInfo | null>(db, key)) ?? null;
    setSession(cached);
    setSessionMsg(cached ? null : t('مفيش جلسة محفوظة على الجهاز. اتصل بالنت مرة.'));
  }, [db, branchId, sessionId, t]);

  usePolling(() => (navigator.onLine ? loadSession() : undefined), 30_000);

  // recount list for round > 1
  const round = session?.current_round ?? 1;
  useEffect(() => {
    if (!db || !session || round <= 1) {
      setRoundList(null);
      return;
    }
    (async () => {
      const key = `round:${session.id}:${round}`;
      if (navigator.onLine) {
        const { data, error } = await supabase.from('round_items').select('product_id').eq('session_id', session.id).eq('round_no', round);
        if (!error && data) {
          const ids = data.map((r: { product_id: string }) => r.product_id);
          await setMeta(db, key, ids);
          setRoundList(ids);
          return;
        }
      }
      setRoundList((await getMeta<string[]>(db, key)) ?? []);
    })();
  }, [db, session, round]);

  const branchName = session?.branch_name ?? branches.find((b) => b.id === (session?.branch_id ?? branchId))?.name ?? '';
  const dayText = session?.session_date && session.day_no ? dateLabel(session.session_date, session.day_no) : '';
  const needSetup = (!branchId && !sessionId) || !stand || editingSetup;

  if (!db) return <p className="p-8 text-center text-lg font-bold">{t('جاري التحميل…')}</p>;

  if (needSetup) {
    const allowed = profile?.role === 'admin' ? openSessions : openSessions.filter((x) => profile?.branches.includes(x.branch_id));
    return (
      <Setup
        sessions={allowed}
        sessionId={sessionId}
        stand={stand}
        onDone={(x, st) => {
          ls.set('bf_session', x.id);
          ls.set('bf_branch', x.branch_id);
          ls.set('bf_stand', st);
          setSessionId(x.id);
          setBranchId(x.branch_id);
          setSession(null);
          setStand(st);
          setEditingSetup(false);
        }}
      />
    );
  }

  if (cat.status === 'loading' || cat.status === 'checking') {
    return (
      <div className={`${card} space-y-4 text-center`}>
        <p className="text-xl font-extrabold">{t('بنحمّل المنتجات على الجهاز…')}</p>
        <p className="text-sm text-ink/70">{t('مرة واحدة بس. بعد كده الجرد بيشتغل حتى من غير نت.')}</p>
        <p dir="ltr" className="text-3xl font-extrabold text-brand">{fmt(cat.loaded, 0)}</p>
      </div>
    );
  }
  if (cat.status === 'error') return <ErrorBox>{cat.msg}</ErrorBox>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-xl font-extrabold">{branchName}</p>
          {dayText ? <p dir="ltr" className="text-start text-sm font-bold text-brand">{dayText}</p> : null}
          <p className="text-sm text-ink/70">
            {t('استاند')} <span dir="ltr" className="font-bold">{stand}</span> · {t('Check')} <span dir="ltr" className="font-bold">{round}</span>
          </p>
        </div>
        <Btn variant="soft" onClick={() => setEditingSetup(true)}>{t('تغيير الفرع / اليوم / الاستاند')}</Btn>
      </div>

      {!session ? (
        <div className={`${card} space-y-3 text-center`}>
          <p className="text-lg font-bold">{sessionMsg ?? t('جاري التحميل…')}</p>
          <Btn onClick={() => void loadSession()}>{t('حاول تاني')}</Btn>
          {sessionId ? <Btn variant="soft" onClick={() => setEditingSetup(true)}>{t('اختار جلسة تانية')}</Btn> : null}
        </div>
      ) : session.current_round > 1 && !staff ? (
        <div className={`${card} space-y-3`}>
          <p className="text-xl font-extrabold">{t('Check')} <span dir="ltr">{session.current_round}</span> {t('شغالة')}</p>
          <p className="text-sm text-ink/70">{t('افتح قايمة Check، اختار الكاتيجوري وجرّد الأصناف المطلوبة.')}</p>
          <Link href="/recount/" className="flex h-16 items-center justify-center rounded-xl bg-brand text-xl font-bold text-white">{t('قايمة Check')}</Link>
        </div>
      ) : (
        <>
          {session.current_round > 1 ? (
            <Link href="/recount/" className="flex h-14 items-center justify-center rounded-xl bg-brand-50 text-lg font-bold text-brand">{t('قايمة Check')} →</Link>
          ) : null}
          <Scanner
          session={session}
          stand={stand}
          personId={person?.id ?? null}
          roundList={roundList}
          onSaved={kick}
          engine={engine}
          pending={state.pending}
          online={online}
          />
        </>
      )}
    </div>
  );
}

function Setup({ sessions, sessionId, stand, onDone }: { sessions: OpenSession[]; sessionId: string | null; stand: string; onDone: (s: OpenSession, stand: string) => void }) {
  const { t } = usePrefs();
  const [pickId, setPickId] = useState<string | null>(sessionId ?? (sessions.length === 1 ? sessions[0].id : null));
  const [s, setS] = useState(stand);
  const picked = sessions.find((x) => x.id === pickId) ?? null;
  return (
    <div className={`${card} space-y-5`}>
      <h1 className="text-2xl font-extrabold">{t('ابدأ الجرد')}</h1>
      <div className="space-y-2">
        <p className="text-sm font-bold text-ink/70">{t('اختار الفرع واليوم')}</p>
        {sessions.length === 0 ? (
          <p className="rounded-xl bg-mist p-4 font-semibold">{t('مفيش جلسات جرد مفتوحة ليك. كلّم المحاسب.')}</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sessions.map((x) => (
              <button
                key={x.id}
                onClick={() => setPickId(x.id)}
                className={`flex min-h-16 flex-col items-center justify-center rounded-xl px-4 py-2 text-center ${pickId === x.id ? 'bg-brand text-white' : 'bg-mist'}`}
              >
                <span className="text-lg font-extrabold">{x.branch_name}</span>
                <span dir="ltr" className={`text-sm font-bold ${pickId === x.id ? 'text-white/90' : 'text-brand'}`}>{dateLabel(x.session_date, x.day_no)}</span>
                {x.current_round > 1 ? <span dir="ltr" className="text-xs opacity-80">Check {x.current_round}</span> : null}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-bold text-ink/70">{t('رقم الاستاند')}</p>
        <input
          value={s}
          onChange={(e) => setS(e.target.value)}
          inputMode="numeric"
          dir="ltr"
          className="h-16 w-full rounded-xl border border-black/10 px-4 text-start text-2xl font-bold outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
        />
      </div>
      <Btn className="h-16 w-full text-xl" disabled={!picked || !s.trim()} onClick={() => picked && onDone(picked, s.trim())}>
        {t('ابدأ')}
      </Btn>
    </div>
  );
}

function Scanner({
  session, stand, personId, roundList, onSaved, engine, pending, online,
}: {
  session: SessionInfo; stand: string; personId: string | null; roundList: string[] | null; onSaved: () => void;
  engine: ReturnType<typeof useSync>['engine']; pending: number; online: boolean;
}) {
  const { t, lang } = usePrefs();
  const { db } = useSync();
  const barcodeRef = useRef<HTMLInputElement>(null);
  const qtyRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [qty, setQty] = useState('');
  const [found, setFound] = useState<Found | null>(null);
  const [scanned, setScanned] = useState('');
  const [existing, setExisting] = useState<Existing | null>(null);
  const [mode, setMode] = useState<'add' | 'set'>('add');
  const [unknown, setUnknown] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [camera, setCamera] = useState(false);
  const [mine, setMine] = useState<MyCount[]>([]);
  const [queued, setQueued] = useState<Set<string>>(new Set());
  const round = session.current_round;

  const refreshMine = useCallback(async () => {
    if (!db) return;
    const all = (await db.getAllFromIndex('mycounts', 'by-session', session.id)).filter((m) => m.round_no === round);
    setMine(all.sort((a, b) => b.at - a.at));
    setQueued(new Set((await db.getAll('queue')).map((o) => o.op_id)));
  }, [db, session.id, round]);

  useEffect(() => {
    void refreshMine();
  }, [refreshMine, pending]);

  // The barcode box is a normal text box, so a PDA's scanner types into it straight away (no "typing" button needed).
  // Focusing it from code must not pop the on-screen keyboard up, so it is briefly read-only while it takes the focus;
  // tapping the box yourself opens the keyboard as usual.
  const focusBarcode = useCallback(() => {
    const el = barcodeRef.current;
    if (!el) return;
    el.readOnly = true;
    el.focus();
    setTimeout(() => {
      el.readOnly = false;
    }, 40);
  }, []);
  useEffect(() => {
    focusBarcode();
  }, [focusBarcode]);

  // the cursor goes to the quantity box the moment a product (or an unknown barcode) is on screen — not after a network call
  useEffect(() => {
    if (!found && !unknown) return;
    const el = qtyRef.current;
    el?.focus();
    const again = setTimeout(() => qtyRef.current?.focus(), 80); // a scanner's trailing key can steal it back on some PDAs
    return () => clearTimeout(again);
  }, [found, unknown]);

  const countedItems = useMemo(() => new Set(mine.map((m) => m.product_id)).size, [mine]);

  function reset() {
    setCode('');
    setQty('');
    setFound(null);
    setExisting(null);
    setUnknown(null);
    setMode('add');
    setErr(null);
    setTimeout(() => focusBarcode(), 0);
  }

  // A scan must never wait for the network. The product is found in the phone's own catalog, the quantity box gets the
  // cursor at once, and "who already counted this" arrives a moment later (or never, offline).
  const scanSeq = useRef(0);
  const lastCommit = useRef({ code: '', at: 0 });

  async function onScan(raw: string) {
    const c = raw.trim();
    if (!c || !db) return;
    // Enter + idle-timer + camera can all report the same scan: the first one wins
    const now = Date.now();
    if (lastCommit.current.code === c && now - lastCommit.current.at < 500) return;
    lastCommit.current = { code: c, at: now };
    const seq = ++scanSeq.current;
    setErr(null);
    const p = await lookupLocal(db, c);
    if (seq !== scanSeq.current) return;
    if (!p) {
      feedbackFail();
      setFound(null);
      setExisting(null);
      setScanned(c);
      setUnknown(c);
      setCode(c);
      setQty('');
      return;
    }
    feedbackOk();
    setUnknown(null);
    setScanned(c);
    setFound(p);
    setCode(c); // the number stays on screen while the quantity is typed
    setExisting(null);
    void loadExisting(p.product_id, seq);
  }

  /** already counted in this round? (everyone's total + who) — never shows system qty */
  async function loadExisting(productId: string, seq: number) {
    if (!db) return;
    const local = (await db.getAllFromIndex('mycounts', 'by-session', session.id)).filter((m) => m.round_no === round && m.product_id === productId);
    const pendingIds = new Set((await db.getAllKeys('queue')) as string[]);
    const localPending = local.filter((m) => pendingIds.has(m.op_id)).reduce((s2, m) => s2 + m.qty, 0);
    const localTotal = local.reduce((s2, m) => s2 + m.qty, 0);
    const fromLocal: Existing | null = local.length ? { total: localTotal, counters: [{ name: t('أنت'), qty: localTotal }], offline: true } : null;
    if (seq !== scanSeq.current) return;
    setExisting(fromLocal);
    if (!navigator.onLine) return;
    try {
      const res = await Promise.race([
        supabase.rpc('product_count_info', { p_session: session.id, p_round: round, p_product: productId }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 6000)),
      ]);
      if (seq !== scanSeq.current) return; // the guard already scanned something else
      if (!res.error && res.data) {
        const d = res.data as { total: number; counters: { name: string; qty: number }[] };
        const info: Existing = { total: Number(d.total) + localPending, counters: d.counters.map((x) => ({ name: x.name, qty: Number(x.qty) })), offline: false };
        setExisting(info.total + info.counters.length > 0 ? info : null);
        if (info.total > 0) feedbackFail();
      }
    } catch { /* keep what the phone knows */ }
  }

  async function save() {
    if (!found || !engine) return;
    const q = Number(qty.replace(',', '.'));
    if (qty.trim() === '' || !Number.isFinite(q) || q < 0) {
      setErr(t('اكتب كمية صحيحة.'));
      feedbackFail();
      return;
    }
    if (qtyTooBig(q)) {
      setErr(t('الكمية كبيرة أوي (أكتر من 50,000). غالباً الباركود دخل في خانة الكمية. امسحها واكتب الكمية الصح.'));
      setQty('');
      feedbackFail();
      return;
    }
    const op_id = crypto.randomUUID();
    await engine.enqueue(
      {
        op_id,
        kind: 'count',
        payload: {
          session_id: session.id, round_no: round, product_id: found.product_id, barcode: scanned || null,
          qty: q, mode, stand_number: stand, client_op_id: op_id, client_ts: new Date().toISOString(),
          ...(personId ? { person_id: personId } : {}),
        },
      },
      { op_id, session_id: session.id, round_no: round, product_id: found.product_id, name: found.name, qty: q, mode, at: Date.now() },
    );
    feedbackOk();
    onSaved();
    reset();
    void refreshMine();
  }

  async function saveUnknown() {
    if (!unknown || !engine) return;
    const q = Number(qty.replace(',', '.'));
    if (qty.trim() === '' || !Number.isFinite(q) || q < 0) return setErr(t('اكتب كمية صحيحة.'));
    if (qtyTooBig(q)) {
      setQty('');
      feedbackFail();
      return setErr(t('الكمية كبيرة أوي (أكتر من 50,000). غالباً الباركود دخل في خانة الكمية. امسحها واكتب الكمية الصح.'));
    }
    const op_id = crypto.randomUUID();
    await engine.enqueue({
      op_id,
      kind: 'unknown',
      payload: { session_id: session.id, round_no: round, barcode: unknown, qty: q, stand_number: stand, client_op_id: op_id, ...(personId ? { person_id: personId } : {}) },
    });
    feedbackOk();
    onSaved();
    reset();
  }

  async function undo() {
    if (!engine) return;
    const u = await engine.undoLast(session.id);
    if (!u) setErr(t('مينفعش تتراجع: آخر عملية اترفعت خلاص.'));
    else {
      setErr(null);
      await refreshMine();
    }
  }

  const inList = !roundList || !found ? true : roundList.includes(found.product_id);
  const doneInList = roundList ? roundList.filter((id) => mine.some((m) => m.product_id === id)).length : 0;
  const latest = mine[0];
  const canUndo = latest && queued.has(latest.op_id);

  const qtyReady = !!found || !!unknown;
  // ---- reading a scan: whatever way the scanner ends it (Enter, Tab, a line break in the text, or no ending at all) ----
  const burst = useRef(new BurstDetector());
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const codeRef = useRef('');
  codeRef.current = code;
  const commitCode = (value: string) => {
    if (idle.current) clearTimeout(idle.current);
    burst.current.reset();
    void onScan(value);
  };
  const onCodeChange = (value: string) => {
    const { text, ended } = splitTerminator(value);
    setCode(text);
    if (idle.current) clearTimeout(idle.current);
    if (ended) return commitCode(text); // the scanner typed its own line break / tab into the field
    burst.current.push(Date.now());
    if (burst.current.isScan(text.length)) {
      // no terminator at all: characters came in as a burst, so once they stop it was a scan
      idle.current = setTimeout(() => {
        if (codeRef.current === text) commitCode(text);
      }, BURST_IDLE_MS);
    }
  };
  // some Android PDA builds report the scanner's Enter only as a "line break" input event
  useEffect(() => {
    const el = barcodeRef.current;
    if (!el) return;
    const h = (ev: Event) => {
      if ((ev as InputEvent).inputType === 'insertLineBreak') {
        ev.preventDefault();
        commitCode(el.value);
      }
    };
    el.addEventListener('beforeinput', h);
    return () => el.removeEventListener('beforeinput', h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onScan]);
  // If the focus was lost (a tap on the page, the camera closing...), a scanner would type into nothing. Printable keys that
  // arrive while no field is focused are sent to the barcode box instead, and Enter finishes the scan.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (camera || e.ctrlKey || e.metaKey || e.altKey) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA' || tgt.tagName === 'SELECT' || tgt.isContentEditable)) return;
      const el = barcodeRef.current;
      if (!el) return;
      if (e.key.length === 1) {
        e.preventDefault();
        const fresh = codeRef.current === lastCommit.current.code; // the previous scan is still on screen: start a new one
        focusBarcode();
        el.value = (fresh ? '' : codeRef.current) + e.key;
        el.setSelectionRange(el.value.length, el.value.length);
        onCodeChange(el.value);
      } else if (isEnterKey(e) && codeRef.current && codeRef.current !== lastCommit.current.code) {
        e.preventDefault();
        commitCode(codeRef.current);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [camera, onScan]);

  // A scan that lands in the QUANTITY box (focus was there) is a barcode, not a quantity: scanners type fast and long.
  const qtyBurst = useRef(new BurstDetector());
  const qtyIdle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onQtyChange = (value: string) => {
    setQty(value);
    if (qtyIdle.current) clearTimeout(qtyIdle.current);
    const { text, ended } = splitTerminator(value);
    qtyBurst.current.push(Date.now());
    const looksScanned = text.length >= 6 && /^[0-9A-Za-z]+$/.test(text) && (ended || qtyBurst.current.isScan(text.length));
    if (!looksScanned) return;
    const move = () => {
      qtyBurst.current.reset();
      setQty('');
      commitCode(text);
    };
    if (ended) move();
    else qtyIdle.current = setTimeout(move, BURST_IDLE_MS);
  };
  const submit = () => void (unknown ? saveUnknown() : save());

  return (
    <div className="space-y-3">
      {camera ? (
        <CameraScanner
          onClose={() => setCamera(false)}
          onResult={(c) => {
            setCamera(false);
            void onScan(c);
          }}
        />
      ) : null}

      <div className={`${card} space-y-3 p-4`}>
        {/* 1) barcode field, full width */}
        <input
          ref={barcodeRef}
          value={code}
          onChange={(e) => onCodeChange(e.target.value)}
          onKeyDown={(e) => {
            // Enter (most PDAs), Tab (some wedge setups) or any "Enter" the device reports in another way ends the scan
            if (isEnterKey(e.nativeEvent) || isTabKey(e.nativeEvent)) {
              e.preventDefault();
              commitCode(code);
            }
          }}
          onFocus={(e) => e.currentTarget.select()} /* the next scan replaces the old number */
          inputMode="text"
          enterKeyHint="done"
          autoComplete="off"
          autoCapitalize="off"
          spellCheck={false}
          dir="ltr"
          placeholder={t('امسح الباركود')}
          aria-label={t('باركود')}
          className="h-14 w-full rounded-xl border-2 border-brand/40 px-4 text-start text-xl font-bold outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
        />

        {/* 2) camera, right under it */}
        <Btn className="h-14 w-full text-lg" onClick={() => setCamera(true)}>📷 {t('كاميرا')}</Btn>

        {/* 3) what was found + quantity */}
        {found ? (
          <div className="space-y-1 rounded-xl bg-mist p-3">
            <p className="text-lg font-extrabold leading-snug">{found.name}</p>
            <p className="text-xs text-ink/70">
              {found.internal_category ?? '—'} · ID <span dir="ltr" className="font-bold">{found.product_id}</span>
            </p>
            {!inList ? <p className="rounded-lg bg-amber-50 px-2 py-1 text-sm font-bold text-amber-700">{t('الصنف ده مش في قايمة المطلوب في Check دي.')}</p> : null}
          </div>
        ) : unknown ? (
          <div className="space-y-1 rounded-xl border-2 border-red-300 bg-red-50 p-3">
            <p className="text-lg font-extrabold text-red-700">{t('الباركود مش موجود')}</p>
            <p dir="ltr" className="text-start font-bold">{unknown}</p>
            <p className="text-sm font-semibold">{t('اتأكد من الباركود الأول. لو تمام اكتب الكمية واضغط حفظ، والمحاسب هيراجعه.')}</p>
          </div>
        ) : (
          <p className="rounded-xl bg-mist px-3 py-3 text-center text-sm font-semibold text-ink/60">{t('امسح أو اكتب باركود الصنف')}</p>
        )}

        {existing && existing.total > 0 && found ? (
          <div className="space-y-2 rounded-xl border-2 border-amber-400 bg-amber-50 p-3 text-ink">
            <p className="text-sm font-extrabold text-amber-800">
              ⚠️ {t('اتجرد قبل كده')} — {t('الإجمالي')} <span dir="ltr">{fmt(existing.total, 3)}</span>
              {existing.offline ? ` (${t('من الجهاز بس')})` : ''}
            </p>
            <ul className="text-sm font-semibold">
              {existing.counters.map((c) => (
                <li key={c.name}>{c.name}: <span dir="ltr">{fmt(c.qty, 3)}</span></li>
              ))}
            </ul>
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setMode('add')} className={`h-12 rounded-xl text-base font-bold ${mode === 'add' ? 'bg-brand text-white' : 'bg-white text-ink'}`}>＋ {t('إضافة للكمية')}</button>
              <button onClick={() => setMode('set')} className={`h-12 rounded-xl text-base font-bold ${mode === 'set' ? 'bg-brand text-white' : 'bg-white text-ink'}`}>✎ {t('تعديل (استبدال)')}</button>
            </div>
          </div>
        ) : null}

        <input
          ref={qtyRef}
          value={qty}
          disabled={!qtyReady}
          onChange={(e) => onQtyChange(e.target.value)}
          onKeyDown={(e) => {
            if (isEnterKey(e.nativeEvent)) {
              e.preventDefault();
              submit();
            }
          }}
          enterKeyHint="done"
          inputMode="decimal"
          dir="ltr"
          placeholder={t('الكمية')}
          aria-label={t('الكمية')}
          className="h-16 w-full rounded-xl border-2 border-brand/40 px-4 text-start text-3xl font-extrabold outline-none focus:border-brand focus:ring-4 focus:ring-brand/20 disabled:bg-mist disabled:opacity-60"
        />
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <Btn className="h-14 text-xl" disabled={!qtyReady} onClick={submit}>{t('حفظ')}</Btn>
          <Btn variant="soft" className="h-14" disabled={!found && !unknown} onClick={reset}>{t('إلغاء')}</Btn>
        </div>
        <ErrorBox>{err}</ErrorBox>

        <p className="text-sm font-semibold text-ink/70">
          {t('جردت النهارده:')} <span dir="ltr" className="font-extrabold text-brand">{countedItems}</span> {t('صنف')}
          {roundList ? <> · {t('من القايمة:')} <span dir="ltr" className="font-extrabold text-brand">{doneInList}/{roundList.length}</span></> : null}
        </p>
        {roundList && roundList.length ? <ProgressBar pct={(doneInList / roundList.length) * 100} /> : null}
        {!online ? <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm font-bold text-amber-700">{t('أوفلاين: كل حاجة بتتحفظ على الجهاز وهتترفع لما النت يرجع.')}</p> : null}
      </div>

      {mine.length ? (
        <div className={`${card} space-y-2 p-4`}>
          <div className="flex items-center justify-between">
            <p className="font-extrabold">{t('آخر عملياتك')}</p>
            <Btn variant="ghost" disabled={!canUndo} onClick={() => void undo()}>↶ {t('تراجع عن آخر عملية')}</Btn>
          </div>
          <ul className="divide-y divide-black/5">
            {mine.slice(0, 5).map((m) => (
              <li key={m.op_id} className="flex items-center gap-3 py-2">
                <span className="min-w-0 flex-1 truncate font-semibold">{m.name}</span>
                <span dir="ltr" className="font-extrabold">{m.mode === 'set' ? '= ' : '+ '}{fmt(m.qty, 3)}</span>
                <span aria-label={queued.has(m.op_id) ? 'pending' : 'synced'}>{queued.has(m.op_id) ? '🟠' : '✅'}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <span className="hidden">{lang}</span>
    </div>
  );
}
