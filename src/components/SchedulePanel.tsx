'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Btn, ErrorBox, card, today } from './ui';
import { usePrefs } from './Prefs';
import { useAuth } from './AuthProvider';
import { supabase } from '@/lib/supabase';
import { openWorkbook } from '@/lib/excel';
import { autoMap } from '@/lib/mapping';
import { SCHEDULE_FIELDS, parseSchedule } from '@/lib/schedule';
import { dateLabel } from '@/lib/export';
import type { Branch } from '@/lib/types';

interface Row { id: string; branch_id: string; count_date: string; day_no: number; session_id: string | null; branches: { name: string } | null }

/** Planned branch counts: admin adds them (one by one or from a sheet), staff start the session from the plan. */
export function SchedulePanel({ branches }: { branches: Branch[] }) {
  const { t } = usePrefs();
  const { profile } = useAuth();
  const router = useRouter();
  const isAdmin = profile?.role === 'admin';
  const [rows, setRows] = useState<Row[]>([]);
  const [branchId, setBranchId] = useState('');
  const [date, setDate] = useState(today());
  const [day, setDay] = useState(1);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.from('count_schedules').select('id,branch_id,count_date,day_no,session_id,branches(name)').order('count_date').limit(300);
    if (error) return setErr(error.message);
    setRows((data ?? []) as unknown as Row[]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (!branchId && branches[0]) setBranchId(branches[0].id); }, [branches, branchId]);

  async function add() {
    setErr(null);
    const { error } = await supabase.from('count_schedules').insert({ branch_id: branchId, count_date: date, day_no: day });
    if (error) return setErr(error.code === '23505' ? t('الميعاد ده متضاف قبل كده.') : error.message);
    await load();
  }
  async function remove(id: string) {
    if (!window.confirm(t('تمسح الميعاد ده؟'))) return;
    const { error } = await supabase.from('count_schedules').delete().eq('id', id);
    if (error) return setErr(error.message);
    await load();
  }
  async function start(r: Row) {
    setErr(null);
    const { data, error } = await supabase.rpc('start_session_from_schedule', { p_id: r.id });
    if (error) return setErr(error.message);
    router.push(`/session/?s=${data as string}`);
  }
  async function onFile(f?: File) {
    if (!f) return;
    setErr(null); setNote(null);
    try {
      const wb = await openWorkbook(f);
      const table = wb.read(wb.sheetNames[0], SCHEDULE_FIELDS);
      const mapping = autoMap(table.headers, SCHEDULE_FIELDS);
      if (!mapping.branch || !mapping.date) return setErr(t('الشيت لازم يكون فيه عمود للفرع وعمود للتاريخ (وعمود اليوم اختياري).'));
      const { items, errors } = parseSchedule(table.rows, mapping, branches);
      if (items.length) {
        const { error } = await supabase.from('count_schedules').upsert(items, { onConflict: 'branch_id,count_date,day_no', ignoreDuplicates: true });
        if (error) return setErr(error.message);
      }
      setNote(`${items.length} ${t('ميعاد اتضافوا.')}${errors.length ? ` ${t('أسطر فيها مشكلة:')} ${errors.slice(0, 8).join(' | ')}` : ''}`);
      await load();
    } catch (e) {
      setErr((e as Error).message);
    }
  }

  const upcoming = rows.filter((r) => !r.session_id);
  const started = rows.filter((r) => r.session_id).slice(-10);

  return (
    <div className={`${card} space-y-3`}>
      <p className="font-extrabold">{t('مواعيد جرد الفروع')}</p>
      {isAdmin ? (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
            <select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="h-12 rounded-xl border border-black/10 px-3 text-base">
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
            <input type="date" dir="ltr" value={date} onChange={(e) => setDate(e.target.value)} className="h-12 rounded-xl border border-black/10 px-3 text-base" />
            <select value={day} onChange={(e) => setDay(Number(e.target.value))} className="h-12 rounded-xl border border-black/10 px-3 text-base">
              <option value={1}>Day 1</option><option value={2}>Day 2</option><option value={3}>Day 3</option>
            </select>
            <Btn className="h-12" disabled={!branchId} onClick={() => void add()}>{t('إضافة')}</Btn>
          </div>
          <label className="flex h-12 cursor-pointer items-center justify-center rounded-xl bg-mist font-bold">
            📥 {t('استيراد من Excel (الفرع - التاريخ - اليوم)')}
            <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </>
      ) : null}
      <ErrorBox>{err}</ErrorBox>
      {note ? <p className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-bold text-emerald-700">{note}</p> : null}
      {upcoming.length === 0 ? <p className="text-sm text-ink/60">{t('مفيش مواعيد جاية.')}</p> : (
        <ul className="divide-y divide-black/5">
          {upcoming.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="min-w-0 flex-1 truncate font-bold">{r.branches?.name}</span>
              <span dir="ltr" className="text-sm font-semibold text-ink/70">{dateLabel(r.count_date, r.day_no)}</span>
              <Btn className="h-10" onClick={() => void start(r)}>{t('ابدأ الجلسة')}</Btn>
              {isAdmin ? <Btn variant="ghost" className="h-10" onClick={() => void remove(r.id)}>🗑</Btn> : null}
            </li>
          ))}
        </ul>
      )}
      {started.length ? <p className="text-xs text-ink/50">{t('اتبدأ قبل كده:')} {started.length}</p> : null}
    </div>
  );
}
