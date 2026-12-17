'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { supabase } from '@/lib/supabase';
import { usePrefs } from '@/components/Prefs';
import { ar } from '@/lib/i18n';
import type { Branch } from '@/lib/types';
import { downloadWorkbook, openWorkbook } from '@/lib/excel';
import { autoMap } from '@/lib/mapping';
import { BRANCH_FIELDS, BRANCH_TEMPLATE_ROWS, parseBranches } from '@/lib/branches';

export default function BranchesPage() {
  return (
    <AppShell roles={['admin']}>
      <Branches />
    </AppShell>
  );
}

function Branches() {
  const { t } = usePrefs();
  const [rows, setRows] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.from('branches').select('id,name,active').order('name');
    if (e) setError(e.message);
    else setRows((data ?? []) as Branch[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function add() {
    const n = name.trim();
    if (!n) return;
    setError(null);
    const { error: e } = await supabase.from('branches').insert({ name: n });
    if (e) setError(e.code === '23505' ? 'اسم الفرع ده موجود قبل كده.' : e.message);
    else {
      setName('');
      await load();
    }
  }

  async function rename() {
    if (!editing) return;
    const n = editing.name.trim();
    if (!n) return;
    setError(null);
    const { error: e } = await supabase.from('branches').update({ name: n }).eq('id', editing.id);
    if (e) setError(e.code === '23505' ? 'اسم الفرع ده موجود قبل كده.' : e.message);
    else {
      setEditing(null);
      await load();
    }
  }

  async function importFile(f?: File) {
    if (!f) return;
    setError(null); setNote(null);
    try {
      const wb = await openWorkbook(f);
      const table = wb.read(wb.sheetNames[0], BRANCH_FIELDS);
      const { names, skipped } = parseBranches(table.rows, table.headers, autoMap(table.headers, BRANCH_FIELDS), rows.map((r) => r.name));
      if (names.length === 0) {
        setNote(skipped.length ? `${t('كل الفروع دي موجودة قبل كده.')} (${skipped.length})` : t('مالقيتش أسماء فروع في الملف. استخدم التمبليت.'));
        return;
      }
      const { error: e } = await supabase.from('branches').insert(names.map((name) => ({ name })));
      if (e) return setError(e.message);
      setNote(`${names.length} ${t('فرع اتضافوا.')}${skipped.length ? ` ${skipped.length} ${t('موجودين قبل كده واتخطّوا.')}` : ''}`);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function remove(b: Branch) {
    setError(null);
    setNote(null);
    if (!window.confirm(`امسح فرع "${b.name}" نهائيًا؟`)) return;
    let res = await supabase.rpc('delete_branch', { p_id: b.id });
    if (res.error?.message.includes('branch has sessions')) {
      const n = res.error.message.match(/sessions: (\d+)/)?.[1] ?? '?';
      if (!window.confirm(`الفرع ده عليه ${n} جلسة. المسح هيمسح الجلسات دي وكل جردها (الكميات والباركودات والسحبات) نهائيًا ومفيش رجعة. تكمل؟`)) return;
      res = await supabase.rpc('delete_branch', { p_id: b.id, p_force: true });
    }
    if (res.error) {
      const m = res.error.message;
      return setError(m.includes('super admin') ? 'مسح فرع عليه جلسات للسوبر أدمن بس. تقدر تخليه "موقوف" بدل المسح.' : m);
    }
    setNote(`اتمسح فرع ${b.name}.`);
    await load();
  }

  async function toggle(b: Branch) {
    const { error: e } = await supabase.from('branches').update({ active: !b.active }).eq('id', b.id);
    if (e) setError(e.message);
    else await load();
  }

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-extrabold">{t(ar.branches)}</h1>

      <div className="flex gap-2 rounded-2xl bg-white p-3 shadow-sm">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
          placeholder="اسم الفرع (مثال: Alexandria FP #1)"
          className="h-14 min-w-0 flex-1 rounded-xl border border-black/10 px-4 text-lg outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
        />
        <button onClick={add} className="h-14 rounded-xl bg-brand px-6 text-lg font-bold text-white active:scale-[0.99]">
          {t(ar.add)}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button onClick={() => downloadWorkbook([{ name: 'Branches', rows: BRANCH_TEMPLATE_ROWS }], 'branches-template.xlsx')} className="h-12 rounded-xl bg-white font-bold shadow-sm">
          ⬇ {t('تحميل التمبليت')}
        </button>
        <label className="flex h-12 cursor-pointer items-center justify-center rounded-xl bg-brand font-bold text-white">
          📥 {t('استيراد فروع من Excel')}
          <input type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => { void importFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>
      {note ? <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-bold text-emerald-700">{note}</p> : null}

      {error ? (
        <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          {error}
        </p>
      ) : null}

      <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
        {loading ? (
          <p className="p-6 text-center text-ink/60">{t(ar.loading)}</p>
        ) : rows.length === 0 ? (
          <p className="p-8 text-center text-lg font-semibold text-ink/70">لسه مفيش فروع. ضيف أول فرع من فوق.</p>
        ) : (
          <ul className="divide-y divide-black/5">
            {rows.map((b) => (
              <li key={b.id} className="flex items-center gap-3 p-4">
                {editing?.id === b.id ? (
                  <>
                    <input
                      autoFocus
                      value={editing.name}
                      onChange={(e) => setEditing({ id: b.id, name: e.target.value })}
                      onKeyDown={(e) => e.key === 'Enter' && rename()}
                      className="h-12 min-w-0 flex-1 rounded-xl border border-black/10 px-3 text-base outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
                    />
                    <button onClick={rename} className="h-12 rounded-xl bg-brand px-4 font-bold text-white">
                      {t(ar.save)}
                    </button>
                    <button onClick={() => setEditing(null)} className="h-12 rounded-xl bg-mist px-4 font-bold">
                      {t(ar.cancel)}
                    </button>
                  </>
                ) : (
                  <>
                    <span className={`min-w-0 flex-1 truncate text-lg font-bold ${b.active ? '' : 'text-ink/40 line-through'}`}>{b.name}</span>
                    <button onClick={() => setEditing({ id: b.id, name: b.name })} className="h-12 rounded-xl bg-mist px-4 font-bold">
                      {t(ar.edit)}
                    </button>
                    <button
                      onClick={() => toggle(b)}
                      className={`h-12 rounded-xl px-4 font-bold ${b.active ? 'bg-brand-50 text-brand' : 'bg-mist text-ink/70'}`}
                    >
                      {b.active ? 'شغّال' : 'موقوف'}
                    </button>
                    <button onClick={() => void remove(b)} aria-label="delete" className="h-12 rounded-xl bg-red-50 px-3 font-bold text-red-700">🗑</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
