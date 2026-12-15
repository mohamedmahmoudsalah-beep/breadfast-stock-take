'use client';

import { useCallback, useEffect, useState } from 'react';
import { Btn, ErrorBox, card } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';
import { roleLabel } from '@/lib/i18n';
import type { Branch, Role } from '@/lib/types';

interface Req { id: string; email: string; name: string; requested_at: string }

/** Waiting list: people who signed in with Google but are not registered yet. Admin approves + picks the branch. */
export function AccessRequests({ branches, onApproved }: { branches: Branch[]; onApproved: () => void }) {
  const { t } = usePrefs();
  const [reqs, setReqs] = useState<Req[]>([]);
  const [role, setRole] = useState<Record<string, Role>>({});
  const [chosen, setChosen] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from('access_requests').select('id,email,name,requested_at').eq('status', 'pending').order('requested_at');
    setReqs((data ?? []) as Req[]);
  }, []);
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 20_000);
    return () => clearInterval(id);
  }, [load]);

  if (reqs.length === 0) return null;

  async function approve(r: Req) {
    const rl = role[r.id] ?? 'counter';
    const bs = chosen[r.id] ?? [];
    if (rl !== 'admin' && bs.length === 0) return setErr(t('اختار فرع واحد على الأقل.'));
    setBusy(r.id); setErr(null);
    const { error } = await supabase.rpc('approve_request', { p_id: r.id, p_role: rl, p_branches: rl === 'admin' ? [] : bs });
    setBusy(null);
    if (error) return setErr(error.message);
    await load();
    onApproved();
  }
  async function reject(r: Req) {
    if (!window.confirm(`${t('رفض طلب')} ${r.name}؟`)) return;
    setBusy(r.id);
    const { error } = await supabase.rpc('reject_request', { p_id: r.id });
    setBusy(null);
    if (error) return setErr(error.message);
    await load();
  }

  return (
    <div className={`${card} space-y-3 border-2 border-amber-400`}>
      <h2 className="text-xl font-extrabold text-amber-800">⏳ {t('طلبات بانتظار الموافقة')} <span dir="ltr">({reqs.length})</span></h2>
      <ErrorBox>{err}</ErrorBox>
      {reqs.map((r) => {
        const rl = role[r.id] ?? 'counter';
        return (
          <div key={r.id} className="space-y-3 rounded-xl bg-amber-50 p-3">
            <div>
              <p className="text-lg font-extrabold">{r.name}</p>
              <p dir="ltr" className="text-start text-sm text-ink/70">{r.email}</p>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['counter', 'accountant', 'admin'] as Role[]).map((x) => (
                <button key={x} onClick={() => setRole({ ...role, [r.id]: x })} className={`h-12 rounded-xl text-sm font-bold ${rl === x ? 'bg-brand text-white' : 'bg-white'}`}>{t(roleLabel[x])}</button>
              ))}
            </div>
            {rl !== 'admin' ? (
              <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl bg-white p-2">
                {branches.filter((b) => b.active).map((b) => {
                  const on = (chosen[r.id] ?? []).includes(b.id);
                  return (
                    <label key={b.id} className="flex min-h-11 items-center gap-3 rounded-lg px-2">
                      <input type="checkbox" className="h-5 w-5 accent-brand" checked={on} onChange={() => setChosen({ ...chosen, [r.id]: on ? (chosen[r.id] ?? []).filter((x) => x !== b.id) : [...(chosen[r.id] ?? []), b.id] })} />
                      <span className="font-semibold">{b.name}</span>
                    </label>
                  );
                })}
              </div>
            ) : null}
            <div className="grid grid-cols-[1fr_auto] gap-2">
              <Btn className="h-12" disabled={busy === r.id} onClick={() => void approve(r)}>{t('موافقة')}</Btn>
              <Btn variant="soft" className="h-12" disabled={busy === r.id} onClick={() => void reject(r)}>{t('رفض')}</Btn>
            </div>
          </div>
        );
      })}
    </div>
  );
}
