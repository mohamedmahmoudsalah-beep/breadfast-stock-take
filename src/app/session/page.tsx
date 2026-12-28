'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { usePrefs } from '@/components/Prefs';
import { useAuth } from '@/components/AuthProvider';
import { Btn, ErrorBox, Tabs } from '@/components/ui';
import { DashboardTab } from '@/components/session/DashboardTab';
import { ResultsTab } from '@/components/session/ResultsTab';
import { RoundsTab } from '@/components/session/RoundsTab';
import { SumTab } from '@/components/session/SumTab';
import { SnapshotTab } from '@/components/session/SnapshotTab';
import { supabase } from '@/lib/supabase';
import { fetchRawCounts, fetchResults, fetchUnknown } from '@/lib/results';
import { buildExportSheets, dateLabel, type ExportInput } from '@/lib/export';
import { AllDataTab } from '@/components/session/AllDataTab';
import { UnknownTab } from '@/components/session/UnknownTab';
import { DownloadBar } from '@/components/session/DownloadBar';
import { NoBarcodeCard } from '@/components/session/NoBarcodeCard';
import { WipeCard } from '@/components/session/WipeCard';
import { PerformanceCard } from '@/components/session/PerformanceCard';
import { downloadWorkbook } from '@/lib/excel';
import { downloadMinutesPdf } from '@/lib/minutes';
import { usePolling } from '@/lib/usePolling';
import { memoGet, memoSet } from '@/lib/memo';
import type { ResultRow } from '@/lib/calc';

export default function SessionPage() {
  return (
    <AppShell roles={['admin', 'accountant']}>
      <Suspense fallback={null}>
        <SessionView />
      </Suspense>
    </AppShell>
  );
}

type Tab = 'dash' | 'results' | 'unknown' | 'alldata' | 'rounds' | 'sum' | 'snapshot';
interface Sess { id: string; branch_id: string; session_date: string; day_no: number; status: 'open' | 'closed'; current_round: number; branches: { name: string } | null }

function SessionView() {
  const id = useSearchParams().get('s');
  const { t } = usePrefs();
  const { profile } = useAuth();
  const router = useRouter();
  const [sess, setSess] = useState<Sess | null>(() => (id ? memoGet<Sess>(`sess:${id}`) ?? null : null));
  const [rows, setRows] = useState<ResultRow[]>(() => (id ? memoGet<ResultRow[]>(`rows:${id}`) ?? [] : []));
  const [tab, setTab] = useState<Tab>('dash');
  const [err, setErr] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [allData, setAllData] = useState<ExportInput | null>(null);
  const [unknownCount, setUnknownCount] = useState(0);

  const refreshUnknown = useCallback(async () => {
    if (!id) return;
    const { data } = await supabase.from('unknown_barcodes').select('barcode').eq('session_id', id).eq('status', 'open').limit(2000);
    setUnknownCount(new Set((data ?? []).map((r: { barcode: string }) => r.barcode)).size);
  }, [id]);
  usePolling(refreshUnknown, 60_000);

  const load = useCallback(async () => {
    if (!id) return;
    const { data, error } = await supabase.from('sessions').select('id,branch_id,session_date,day_no,status,current_round,branches(name)').eq('id', id).single();
    if (error) return setErr(error.message);
    setSess(data as unknown as Sess);
    memoSet(`sess:${id}`, data);
    try {
      const fresh = await fetchResults(id);
      memoSet(`rows:${id}`, fresh);
      setRows(fresh);
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);
  // The result rows are big (one per item). The dashboard gets its numbers from a small server call, so the rows are only
  // refreshed on the tabs that list them: every 3 minutes while visible, when a tab is opened after a minute, or by the button.
  const lastRows = useRef(Date.now());
  const refreshRows = useCallback(async () => {
    if (!id) return;
    try {
      const fresh = await fetchResults(id);
      memoSet(`rows:${id}`, fresh);
      setRows(fresh);
      lastRows.current = Date.now();
    } catch { /* keep the previous rows */ }
  }, [id]);
  const rowTab = tab === 'results' || tab === 'sum' || tab === 'rounds' || tab === 'snapshot';
  usePolling(refreshRows, 180_000, { immediate: false, enabled: !!id && rowTab });
  useEffect(() => {
    if (rowTab && Date.now() - lastRows.current > 60_000) void refreshRows();
  }, [tab, rowTab, refreshRows]);

  const loadInput = useCallback(async (): Promise<ExportInput> => {
    const [counts, unknown, results] = await Promise.all([fetchRawCounts(id!), fetchUnknown(id!), fetchResults(id!)]);
    return { branchName: sess?.branches?.name ?? 'Branch', results, counts, unknown, dateLabel: sess ? dateLabel(sess.session_date, sess.day_no) : '' };
  }, [id, sess]);

  // the ALL DATA tab loads its own copy when opened
  useEffect(() => {
    if (tab === 'alldata' && sess) void loadInput().then(setAllData).catch((e) => setErr((e as Error).message));
  }, [tab, sess, loadInput]);

  // all sheets as one Excel file; throws on failure (the wipe relies on that)
  const downloadAll = useCallback(async () => {
    if (!id || !sess) throw new Error('no session');
    const input = await loadInput();
    await downloadWorkbook(buildExportSheets(input), `${input.branchName} ${sess.session_date} Day ${sess.day_no}.xlsx`);
  }, [id, sess, loadInput]);

  const [minutesBusy, setMinutesBusy] = useState(false);
  async function exportMinutes() {
    if (!id || !sess) return;
    setMinutesBusy(true);
    setErr(null);
    try {
      const results = await fetchResults(id);
      await downloadMinutesPdf({ branchName: sess.branches?.name ?? 'Branch', sessionDate: sess.session_date, dayNo: sess.day_no, results }, `Inventory Minutes - ${sess.branches?.name ?? 'Branch'} ${sess.session_date} Day ${sess.day_no}.pdf`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setMinutesBusy(false);
    }
  }

  async function exportXlsx() {
    setExporting(true);
    try {
      await downloadAll();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  if (!id) return <p className="p-6 text-center font-bold">{t('مفيش جلسة محددة.')} <Link href="/sessions/" className="text-brand underline">{t('الجلسات')}</Link></p>;
  if (!sess) return err ? <ErrorBox>{err}</ErrorBox> : <p className="p-8 text-center">{t('جاري التحميل…')}</p>;
  const closed = sess.status === 'closed';
  const notCounted = rows.filter((r) => r.status === 'not_counted').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Link href="/sessions/" className="text-sm font-bold text-brand">← {t('الجلسات')}</Link>
          <h1 className="text-2xl font-extrabold">{sess.branches?.name} <span dir="ltr" className="text-base font-semibold text-ink/60">{dateLabel(sess.session_date, sess.day_no)}</span></h1>
          <p className="text-sm font-semibold text-ink/70">{t('Check')} <span dir="ltr">{sess.current_round}</span> · {closed ? t('مقفولة') : t('مفتوحة')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Btn variant="soft" onClick={() => void load()}>🔄 {t('تحديث')}</Btn>
          {closed ? <Btn variant="ghost" disabled={minutesBusy || rows.length === 0} onClick={() => void exportMinutes()}>{minutesBusy ? '…' : `📄 ${t('تحميل محضر الجرد PDF')}`}</Btn> : null}
          <Btn disabled={exporting || rows.length === 0} onClick={() => void exportXlsx()}>{exporting ? '…' : `⬇ ${t('تصدير Excel')}`}</Btn>
        </div>
      </div>
      <ErrorBox>{err}</ErrorBox>
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'dash', label: t('لوحة المتابعة') },
          { id: 'results', label: t('النتايج'), badge: notCounted || undefined },
          { id: 'unknown', label: t('منتجات اسكانت بس ملهاش داتا'), badge: unknownCount || undefined },
          { id: 'alldata', label: 'ALL DATA' },
          { id: 'rounds', label: t('Checks') },
          { id: 'sum', label: 'SUM' },
          { id: 'snapshot', label: 'Snapshot' },
        ]}
      />
      {tab === 'dash' ? <><DashboardTab sessionId={sess.id} /><PerformanceCard sessionId={sess.id} /></> : null}
      {tab === 'results' ? <div className="space-y-3"><DownloadBar input={loadInput} filename={`${sess.branches?.name ?? 'Branch'} ${sess.session_date} Day ${sess.day_no}`} only={['increase', 'decrease', 'missing_phy', 'missing_sys']} /><ResultsTab rows={rows} /></div> : null}
      {tab === 'unknown' ? <UnknownTab sessionId={sess.id} closed={closed} onChanged={() => { void load(); void refreshUnknown(); }} /> : null}
      {tab === 'alldata' ? <AllDataTab data={allData} load={loadInput} filename={`${sess.branches?.name ?? 'Branch'} ${sess.session_date} Day ${sess.day_no}`} sessionId={sess.id} onEdited={() => { void load(); void loadInput().then(setAllData); }} /> : null}
      {tab === 'rounds' ? <RoundsTab sessionId={sess.id} branchId={sess.branch_id} round={sess.current_round} closed={closed} rows={rows} onChanged={() => void load()} /> : null}
      {tab === 'sum' ? <SumTab rows={rows} branchName={sess.branches?.name ?? 'Branch'} loadInput={loadInput} filename={`${sess.branches?.name ?? 'Branch'} ${sess.session_date} Day ${sess.day_no}`} /> : null}
      {tab === 'snapshot' ? (
        <div className="space-y-4">
          <SnapshotTab sessionId={sess.id} closed={closed} onUploaded={() => void load()} />
          <NoBarcodeCard rows={rows} onChanged={() => void load()} />
          {profile?.is_super ? <WipeCard sessionId={sess.id} download={downloadAll} onWiped={() => router.replace('/sessions/')} /> : null}
        </div>
      ) : null}
    </div>
  );
}
