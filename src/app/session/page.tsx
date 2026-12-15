'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/AppShell';
import { usePrefs } from '@/components/Prefs';
import { Btn, ErrorBox, Tabs } from '@/components/ui';
import { DashboardTab } from '@/components/session/DashboardTab';
import { ResultsTab } from '@/components/session/ResultsTab';
import { RoundsTab } from '@/components/session/RoundsTab';
import { SumTab } from '@/components/session/SumTab';
import { SnapshotTab } from '@/components/session/SnapshotTab';
import { supabase } from '@/lib/supabase';
import { fetchRawCounts, fetchResults, fetchUnknown } from '@/lib/results';
import { buildExportSheets } from '@/lib/export';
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

type Tab = 'dash' | 'results' | 'rounds' | 'sum' | 'snapshot';
interface Sess { id: string; branch_id: string; session_date: string; status: 'open' | 'closed'; current_round: number; branches: { name: string } | null }

function SessionView() {
  const id = useSearchParams().get('s');
  const { t } = usePrefs();
  const [sess, setSess] = useState<Sess | null>(null);
  const [rows, setRows] = useState<ResultRow[]>([]);
  const [tab, setTab] = useState<Tab>('dash');
  const [err, setErr] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    const { data, error } = await supabase.from('sessions').select('id,branch_id,session_date,status,current_round,branches(name)').eq('id', id).single();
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

  async function exportXlsx() {
    if (!id || !sess) return;
    setExporting(true);
    try {
      const [counts, unknown, results] = await Promise.all([fetchRawCounts(id), fetchUnknown(id), fetchResults(id)]);
      const name = sess.branches?.name ?? 'Branch';
      downloadWorkbook(buildExportSheets({ branchName: name, results, counts, unknown }), `${name} ${sess.session_date}.xlsx`);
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
          <h1 className="text-2xl font-extrabold">{sess.branches?.name} <span dir="ltr" className="text-base font-semibold text-ink/60">{sess.session_date}</span></h1>
          <p className="text-sm font-semibold text-ink/70">{t('الجولة')} <span dir="ltr">{sess.current_round}</span> · {closed ? t('مقفولة') : t('مفتوحة')}</p>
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
          { id: 'rounds', label: t('الجولات') },
          { id: 'sum', label: 'SUM' },
          { id: 'snapshot', label: 'Snapshot' },
        ]}
      />
      {tab === 'dash' ? <DashboardTab sessionId={sess.id} rows={rows} /> : null}
      {tab === 'results' ? <ResultsTab rows={rows} /> : null}
      {tab === 'rounds' ? <RoundsTab sessionId={sess.id} branchId={sess.branch_id} round={sess.current_round} closed={closed} rows={rows} onChanged={() => void load()} /> : null}
      {tab === 'sum' ? <SumTab rows={rows} /> : null}
      {tab === 'snapshot' ? <SnapshotTab sessionId={sess.id} closed={closed} onUploaded={() => void load()} /> : null}
    </div>
  );
}
