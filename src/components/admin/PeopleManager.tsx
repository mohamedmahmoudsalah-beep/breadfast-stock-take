'use client';

import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { usePrefs } from '../Prefs';
import { normalizePin, validPin } from '@/lib/people';
import type { UserRow } from '@/lib/types';

interface PersonRow {
  id: string;
  user_id: string;
  name: string;
  /** null for people added long ago whose PIN could not be recovered: set a new one */
  pin: string | null;
}

const explain = (m: string) =>
  m.includes('PIN already used') ? 'الـ PIN ده مستخدم عند شخص تاني على نفس الإيميل. اختار رقم تاني.'
  : m.includes('name already used') ? 'الاسم ده مضاف قبل كده على نفس الإيميل.'
  : m.includes('PIN must be') ? 'الـ PIN لازم يكون من 4 لـ 8 أرقام.'
  : m;

/** Admin: the people who count on one login. Each has a name and a PIN; on /count the PIN shows the name. */
export function PeopleManager({ user, onClose, onChanged }: { user: UserRow; onClose: () => void; onChanged: () => void }) {
  const { t } = usePrefs();
  const [people, setPeople] = useState<PersonRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [newPin, setNewPin] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('list_counter_people', { p_user: user.id });
    if (error) setErr(error.message);
    setPeople((data ?? []) as PersonRow[]);
    setLoading(false);
  }, [user.id]);
  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    setErr(null);
    const { error } = await fn();
    setBusy(false);
    if (error) {
      setErr(explain(error.message));
      return false;
    }
    await load();
    onChanged();
    return true;
  }

  async function add() {
    if (!name.trim()) return setErr('اكتب اسم الشخص.');
    if (!validPin(pin)) return setErr('الـ PIN لازم يكون من 4 لـ 8 أرقام.');
    if (await run(() => supabase.rpc('add_counter_person', { p_user: user.id, p_name: name.trim(), p_pin: pin }))) {
      setName('');
      setPin('');
    }
  }

  async function changePin(p: PersonRow) {
    if (!validPin(newPin)) return setErr('الـ PIN لازم يكون من 4 لـ 8 أرقام.');
    if (await run(() => supabase.rpc('set_person_pin', { p_id: p.id, p_pin: newPin }))) {
      setEditing(null);
      setNewPin('');
    }
  }

  async function remove(p: PersonRow) {
    if (!window.confirm(`${t('تحذف')} ${p.name}؟ ${t('اللي جرده قبل كده هيفضل باسمه.')}`)) return;
    await run(() => supabase.rpc('remove_counter_person', { p_id: p.id }));
  }

  const input = 'h-14 w-full rounded-xl border border-black/10 px-4 text-lg outline-none focus:border-brand focus:ring-4 focus:ring-brand/20';
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-[28px] bg-white p-6 sm:rounded-[28px]">
        <div>
          <h2 className="text-xl font-extrabold">👥 أشخاص الإيميل ده</h2>
          <p dir="ltr" className="text-start text-sm text-ink/60">{user.email}</p>
          <p className="mt-1 text-sm text-ink/70">لو ضفت أسماء هنا، أي حد يفتح الجرد بالإيميل ده لازم يكتب الـ PIN بتاعه، واسمه هو اللي بيتسجل على كل جرد.</p>
        </div>

        {loading ? <p className="text-center text-ink/60">…</p> : people.length === 0 ? (
          <p className="rounded-xl bg-mist p-3 text-center text-sm font-semibold">مفيش أسماء. الإيميل بيجرد باسمه هو ({user.name}) من غير PIN.</p>
        ) : (
          <ul className="divide-y divide-black/5 rounded-xl border border-black/10">
            {people.map((p) => (
              <li key={p.id} className="space-y-2 p-3">
                <div className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-bold">{p.name}</p>
                    {p.pin ? (
                      <p className="text-sm text-ink/70">PIN: <span dir="ltr" className="select-all rounded-lg bg-brand-50 px-2 py-0.5 text-base font-extrabold tracking-widest text-brand">{p.pin}</span></p>
                    ) : (
                      <p className="text-xs font-semibold text-amber-700">PIN غير ظاهر. دوس "PIN" وغيّره مرة واحدة عشان يبان.</p>
                    )}
                  </div>
                  <button onClick={() => { setEditing(editing === p.id ? null : p.id); setNewPin(''); setErr(null); }} className="h-11 rounded-xl bg-mist px-3 text-sm font-bold">PIN</button>
                  <button onClick={() => void remove(p)} aria-label="delete" className="h-11 rounded-xl bg-red-50 px-3 font-bold text-red-700">🗑</button>
                </div>
                {editing === p.id ? (
                  <div className="grid grid-cols-[1fr_auto] gap-2">
                    <input value={newPin} onChange={(e) => setNewPin(normalizePin(e.target.value).slice(0, 8))} inputMode="numeric" dir="ltr" placeholder="PIN جديد" className={input} />
                    <button disabled={busy} onClick={() => void changePin(p)} className="h-14 rounded-xl bg-brand px-4 font-bold text-white disabled:opacity-60">{t('حفظ')}</button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        <div className="space-y-2 rounded-xl bg-mist p-3">
          <p className="font-extrabold">+ شخص جديد</p>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="الاسم" className={input} />
          <input value={pin} onChange={(e) => setPin(normalizePin(e.target.value).slice(0, 8))} inputMode="numeric" dir="ltr" placeholder="PIN (4 لـ 8 أرقام)" className={input} />
          <button disabled={busy} onClick={() => void add()} className="h-14 w-full rounded-xl bg-brand text-lg font-bold text-white disabled:opacity-60">إضافة</button>
        </div>

        {err ? <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">{err}</p> : null}
        <button onClick={onClose} className="h-14 w-full rounded-xl bg-mist text-lg font-bold">{t('تمام')}</button>
      </div>
    </div>
  );
}
