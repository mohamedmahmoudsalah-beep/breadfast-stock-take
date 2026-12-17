'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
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
  const [sess, setSess] = useState<Sess | null>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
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
  useEffect(() => {
    void refreshUnknown();
    const poll = setInterval(() => void refreshUnknown(), 30_000);
    return () => clearInterval(poll);
  }, [refreshUnknown]);

  const load = useCallback(async () => {
    if (!id) return;
    const { data, error } = await supabase.from('sessions').select('id,branch_id,session_date,day_no,status,current_round,branches(name)').eq('id', id).single();
    if (error) return setErr(error.message);
    setSess(data as unknown as Sess);
    try {
      setRows(await fetchResults(id));
      setErr(null);
    } catch (e) {
      setErr((e as Error).message);
    }
  }, [id]);

  useEffect(() => { void load(); }, [load]);
  // keep results fresh while counters work
  useEffect(() => {
    if (!id) return;
    const iv = setInterval(() => void fetchResults(id).then(setRows).catch(() => undefined), 20_000);
    return () => clearInterval(iv);
  }, [id]);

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
    downloadWorkbook(buildExportSheets(input), `${input.branchName} ${sess.session_date} Day ${sess.day_no}.xlsx`);
  }, [id, sess, loadInput]);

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
        <Btn disabled={exporting || rows.length === 0} onClick={() => void exportXlsx()}>{exporting ? '…' : `⬇ ${t('تصدير Excel')}`}</Btn>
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
      {tab === 'dash' ? <><DashboardTab sessionId={sess.id} rows={rows} /><PerformanceCard sessionId={sess.id} /></> : null}
      {tab === 'results' ? <div className="space-y-3"><DownloadBar input={loadInput} filename={`${sess.branches?.name ?? 'Branch'} ${sess.session_date} Day ${sess.day_no}`} only={['increase', 'decrease', 'missing_phy', 'missing_sys']} /><ResultsTab rows={rows} /></div> : null}
      {tab === 'unknown' ? <UnknownTab sessionId={sess.id} closed={closed} onChanged={() => { void load(); void refreshUnknown(); }} /> : null}
      {tab === 'alldata' ? <AllDataTab data={allData} load={loadInput} filename={`${sess.branches?.name ?? 'Branch'} ${sess.session_date} Day ${sess.day_no}`} sessionId={sess.id} onEdited={() => { void load(); void loadInput().then(setAllData); }} /> : null}
      {tab === 'rounds' ? <RoundsTab sessionId={sess.id} branchId={sess.branch_id} round={sess.current_round} closed={closed} rows={rows} onChanged={() => void load()} /> : null}
      {tab === 'sum' ? <SumTab rows={rows} /> : null}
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
