'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { supabase } from '@/lib/supabase';
import { usePrefs } from '@/components/Prefs';
import { ar, roleLabel } from '@/lib/i18n';
import { AccessRequests } from '@/components/admin/AccessRequests';
import { PeopleManager } from '@/components/admin/PeopleManager';
import type { Branch, Role, UserBranch, UserRow } from '@/lib/types';

export default function UsersPage() {
  return (
    <AppShell roles={['admin']}>
      <Users />
    </AppShell>
  );
}

interface Draft {
  id?: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  is_super: boolean;
  branchIds: string[];
}

const emptyDraft: Draft = { email: '', name: '', role: 'counter', active: true, is_super: false, branchIds: [] };

function Users() {
  const { t } = usePrefs();
  const [users, setUsers] = useState<UserRow[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [links, setLinks] = useState<UserBranch[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [peopleOf, setPeopleOf] = useState<UserRow | null>(null);
  const [peopleCount, setPeopleCount] = useState<Map<string, number>>(new Map());

  const load = useCallback(async () => {
    const [u, b, l] = await Promise.all([
      supabase.from('users').select('id,email,name,role,active,is_super,last_login_at').order('created_at'),
      supabase.from('branches').select('id,name,active').order('name'),
      supabase.from('user_branches').select('user_id,branch_id'),
    ]);
    const pc = await supabase.rpc('list_counter_people'); // fails quietly before migration 0009
    const counts = new Map<string, number>();
    for (const r of (pc.data ?? []) as { user_id: string }[]) counts.set(r.user_id, (counts.get(r.user_id) ?? 0) + 1);
    setPeopleCount(counts);
    const firstError = u.error ?? b.error ?? l.error;
    if (firstError) setError(firstError.message);
    setUsers((u.data ?? []) as UserRow[]);
    setBranches((b.data ?? []) as Branch[]);
    setLinks((l.data ?? []) as UserBranch[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function removeUser(u: UserRow) {
    if (!window.confirm(`${t('تحذف')} ${u.name}؟ ${t('جرده القديم هيفضل باسمه، وتقدر تضيفه تاني من القايمة.')}`)) return;
    setError(null);
    const { error: e } = await supabase.rpc('delete_user', { p_id: u.id });
    if (e) return setError(e.message);
    await load();
  }

  const branchName = useMemo(() => new Map(branches.map((b) => [b.id, b.name])), [branches]);
  const branchesOf = useCallback(
    (userId: string) => links.filter((l) => l.user_id === userId).map((l) => l.branch_id),
    [links],
  );

  function openNew() {
    setError(null);
    setDraft({ ...emptyDraft });
  }

  function openEdit(u: UserRow) {
    setError(null);
    setDraft({ ...u, branchIds: branchesOf(u.id) });
  }

  async function save() {
    if (!draft) return;
    const email = draft.email.trim().toLowerCase();
    const name = draft.name.trim();
    if (!/^\S+@\S+\.\S+$/.test(email)) return setError('اكتب إيميل صحيح.');
    if (!name) return setError('اكتب اسم المستخدم.');
    if (draft.role !== 'admin' && draft.branchIds.length === 0) return setError('اختار فرع واحد على الأقل.');

    setSaving(true);
    setError(null);
    try {
      let id = draft.id;
      if (!id) {
        const { data, error: e } = await supabase
          .from('users')
          .insert({ email, name, role: draft.role, active: draft.active })
          .select('id')
          .single();
        if (e) throw e;
        id = (data as { id: string }).id;
      } else if (!draft.is_super) {
        const { error: e } = await supabase.from('users').update({ email, name, role: draft.role, active: draft.active }).eq('id', id);
        if (e) throw e;
      } else {
        // the Super Admin can only be renamed; role / email / active are locked in the DB
        const { error: e } = await supabase.from('users').update({ name }).eq('id', id);
        if (e) throw e;
      }

      if (!draft.is_super) {
        const { error: d } = await supabase.from('user_branches').delete().eq('user_id', id);
        if (d) throw d;
        const ids = draft.role === 'admin' ? [] : draft.branchIds;
        if (ids.length) {
          const { error: i } = await supabase.from('user_branches').insert(ids.map((branch_id) => ({ user_id: id as string, branch_id })));
          if (i) throw i;
        }
      }
      setDraft(null);
      await load();
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setError(err.code === '23505' ? 'الإيميل ده مضاف قبل كده.' : (err.message ?? 'حصل خطأ.'));
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(u: UserRow) {
    setError(null);
    const { error: e } = await supabase.from('users').update({ active: !u.active }).eq('id', u.id);
    if (e) setError(e.message);
    else await load();
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-extrabold">{t(ar.users)}</h1>
        <button onClick={openNew} className="h-14 rounded-xl bg-brand px-6 text-lg font-bold text-white active:scale-[0.99]">
          + مستخدم جديد
        </button>
      </div>

      <AccessRequests branches={branches} onApproved={() => void load()} />

      {error && !draft ? (
        <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
          {error}
        </p>
      ) : null}

      <div className="overflow-hidden rounded-2xl bg-white shadow-sm">
        {loading ? (
          <p className="p-6 text-center text-ink/60">{t(ar.loading)}</p>
        ) : (
          <ul className="divide-y divide-black/5">
            {users.map((u) => {
              const own = branchesOf(u.id).map((id) => branchName.get(id) ?? '?');
              return (
                <li key={u.id} className="flex flex-wrap items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className={`truncate text-lg font-bold ${u.active ? '' : 'text-ink/40 line-through'}`}>
                      {u.name} {u.is_super ? <span title="Super Admin">🔒</span> : null}
                    </p>
                    <p dir="ltr" className="truncate text-start text-sm text-ink/60">
                      {u.email}
                    </p>
                    <p className="mt-1 text-sm text-ink/70">
                      <span className="rounded-full bg-brand-50 px-2 py-0.5 font-bold text-brand">{t(roleLabel[u.role])}</span>
                      {u.role === 'admin' ? ' كل الفروع' : own.length ? ` · ${own.join('، ')}` : ' · من غير فروع'}
                    </p>
                  </div>
                  {u.role === 'admin' ? null : (
                    <button onClick={() => setPeopleOf(u)} className="h-12 rounded-xl bg-brand-50 px-3 font-bold text-brand">
                      👥 {peopleCount.get(u.id) ?? 0}
                    </button>
                  )}
                  <button onClick={() => openEdit(u)} className="h-12 rounded-xl bg-mist px-4 font-bold">
                    {t(ar.edit)}
                  </button>
                  {u.is_super ? null : (
                    <button onClick={() => void removeUser(u)} aria-label="delete" className="h-12 rounded-xl bg-red-50 px-4 font-bold text-red-700">🗑</button>
                  )}
                  {u.is_super ? null : (
                    <button
                      onClick={() => toggleActive(u)}
                      className={`h-12 rounded-xl px-4 font-bold ${u.active ? 'bg-brand-50 text-brand' : 'bg-mist text-ink/70'}`}
                    >
                      {u.active ? 'شغّال' : 'موقوف'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {peopleOf ? <PeopleManager user={peopleOf} onClose={() => setPeopleOf(null)} onChanged={() => void load()} /> : null}

      {draft ? (
        <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/40 sm:items-center" onClick={() => setDraft(null)}>
          <div
            role="dialog"
            aria-modal="true"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[92vh] w-full max-w-lg space-y-4 overflow-y-auto rounded-t-[28px] bg-white p-6 sm:rounded-[28px]"
          >
            <h2 className="text-xl font-extrabold">{draft.id ? 'تعديل مستخدم' : 'مستخدم جديد'}</h2>

            <Field label="الإيميل (Google)">
              <input
                dir="ltr"
                type="email"
                value={draft.email}
                disabled={draft.is_super}
                onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                className="h-14 w-full rounded-xl border border-black/10 px-4 text-start text-lg outline-none focus:border-brand focus:ring-4 focus:ring-brand/20 disabled:bg-mist"
              />
            </Field>
            <Field label="الاسم">
              <input
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="h-14 w-full rounded-xl border border-black/10 px-4 text-lg outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
              />
            </Field>
            <Field label="الدور">
              <div className="grid grid-cols-3 gap-2">
                {(['counter', 'accountant', 'admin'] as Role[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    disabled={draft.is_super}
                    onClick={() => setDraft({ ...draft, role: r })}
                    className={`h-14 rounded-xl text-base font-bold disabled:opacity-60 ${
                      draft.role === r ? 'bg-brand text-white' : 'bg-mist text-ink'
                    }`}
                  >
                    {t(roleLabel[r])}
                  </button>
                ))}
              </div>
            </Field>

            {draft.role !== 'admin' ? (
              <Field label="الفروع المسموحة">
                {branches.length === 0 ? (
                  <p className="rounded-xl bg-mist p-3 text-sm text-ink/70">ضيف فروع الأول من صفحة الفروع.</p>
                ) : (
                  <div className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-black/10 p-2">
                    {branches.map((b) => {
                      const on = draft.branchIds.includes(b.id);
                      return (
                        <label key={b.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-mist">
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setDraft({
                                ...draft,
                                branchIds: on ? draft.branchIds.filter((x) => x !== b.id) : [...draft.branchIds, b.id],
                              })
                            }
                            className="h-5 w-5 accent-brand"
                          />
                          <span className="text-base font-semibold">{b.name}</span>
                        </label>
                      );
                    })}
                  </div>
                )}
              </Field>
            ) : null}

            {draft.is_super ? (
              <p className="rounded-xl bg-brand-50 p-3 text-sm font-semibold text-brand">
                ده الـ Super Admin. الإيميل والدور والتفعيل مقفولين ومتحمية من قاعدة البيانات.
              </p>
            ) : null}

            {error ? (
              <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
                {error}
              </p>
            ) : null}

            <div className="flex gap-2 pt-1">
              <button
                onClick={save}
                disabled={saving}
                className="h-14 flex-1 rounded-xl bg-brand text-lg font-bold text-white disabled:opacity-60"
              >
                {saving ? '…' : ar.save}
              </button>
              <button onClick={() => setDraft(null)} className="h-14 rounded-xl bg-mist px-6 text-lg font-bold">
                {t(ar.cancel)}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <p className="text-sm font-bold text-ink/70">{label}</p>
      {children}
    </div>
  );
}
