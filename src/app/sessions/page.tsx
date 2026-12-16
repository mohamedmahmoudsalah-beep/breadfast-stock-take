'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AppShell } from '@/components/AppShell';
import { useAuth } from '@/components/AuthProvider';
import { usePrefs } from '@/components/Prefs';
import { Btn, ErrorBox, card, today } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import type { Branch } from '@/lib/types';
import { SchedulePanel } from '@/components/SchedulePanel';
import { dateLabel } from '@/lib/export';

export default function SessionsPage() {
  return (
    <AppShell roles={['admin', 'accountant']}>
      <Sessions />
    </AppShell>
  );
}

interface Row { id: string; session_date: string; day_no: number; status: string; current_round: number; branches: { name: string } | null }

function Sessions() {
  const { t } = usePrefs();
  const router = useRouter();
  const { profile } = useAuth();
  const [rows, setRows] = useState<Row[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchId, setBranchId] = useState('');
  const [date, setDate] = useState(today());
  const [day, setDay] = useState(1);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [s, b] = await Promise.all([
      supabase.from('sessions').select('id,session_date,day_no,status,current_round,branches(name)').order('session_date', { ascending: false }).order('created_at', { ascending: false }).limit(60),
      supabase.from('branches').select('id,name,active').eq('active', true).order('name'),
    ]);
    if (s.error) setErr(s.error.message);
    setRows((s.data ?? []) as unknown as Row[]);
    const bl = (b.data ?? []) as Branch[];
    setBranches(bl);
    if (!branchId && bl[0]) setBranchId(bl[0].id);
    setLoading(false);
  }, [branchId]);
  useEffect(() => { void load(); }, [load]);

  async function create() {
    if (!branchId) return;
    setErr(null);
    const { data, error } = await supabase.from('sessions').insert({ branch_id: branchId, session_date: date, day_no: day }).select('id').single();
    if (error) return setErr(error.message);
    router.push(`/session/?s=${(data as { id: string }).id}`);
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold">{t('الجلسات')}</h1>
      <div className={`${card} space-y-3`}>
        <p className="font-extrabold">{t('جلسة جرد جديدة')}</p>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
          <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="h-14 rounded-xl border border-black/10 px-3 text-lg">
            {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </select>
          <input type="date" dir="ltr" value={date} onChange={(e) => setDate(e.target.value)} className="h-14 rounded-xl border border-black/10 px-3 text-lg" />
          <select value={day} onChange={(e) => setDay(Number(e.target.value))} className="h-14 rounded-xl border border-black/10 px-3 text-lg">
            <option value={1}>Day 1</option><option value={2}>Day 2</option><option value={3}>Day 3</option>
          </select>
          <Btn className="h-14 text-lg" disabled={!branchId} onClick={() => void create()}>{t('ابدأ جلسة')}</Btn>
        </div>
        {branches.length === 0 && !loading ? <p className="text-sm text-ink/70">{profile?.role === 'admin' ? t('ضيف فروع الأول من صفحة الفروع.') : t('مفيش فروع مضافة لحسابك.')}</p> : null}
      </div>
      <SchedulePanel branches={branches} />
      <ErrorBox>{err}</ErrorBox>
      <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
        {loading ? <p className="p-6 text-center text-ink/60">{t('جاري التحميل…')}</p> : rows.length === 0 ? (
          <p className="p-8 text-center text-lg font-semibold text-ink/70">{t('لسه مفيش جلسات.')}</p>
        ) : (
          <ul className="divide-y divide-black/5">
            {rows.map((r) => (
              <li key={r.id}>
                <Link href={`/session/?s=${r.id}`} className="flex min-h-16 items-center gap-3 p-4 hover:bg-mist">
                  <span className="min-w-0 flex-1 truncate text-lg font-bold">{r.branches?.name}</span>
                  <span dir="ltr" className="text-sm text-ink/60">{dateLabel(r.session_date, r.day_no)}</span>
                  <span dir="ltr" className="text-sm font-bold">C{r.current_round}</span>
                  <span className={`rounded-full px-3 py-1 text-sm font-bold ${r.status === 'open' ? 'bg-emerald-50 text-emerald-700' : 'bg-mist text-ink/60'}`}>{r.status === 'open' ? t('مفتوحة') : t('مقفولة')}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
