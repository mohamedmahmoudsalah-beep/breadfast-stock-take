'use client';

import { useCallback, useEffect, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { supabase } from '@/lib/supabase';
import { usePrefs } from '@/components/Prefs';
import { ar } from '@/lib/i18n';
import type { Branch } from '@/lib/types';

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
