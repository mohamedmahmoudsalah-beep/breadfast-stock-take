'use client';

import { useState } from 'react';
import { Btn, ErrorBox, card } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';

/** Super admin only: wipe a branch's count (archived first) after a password. Download the data before using it. */
export function WipeCard({ sessionId, onDone }: { sessionId: string; onDone: () => void }) {
  const { t } = usePrefs();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  async function wipe() {
    if (!window.confirm(t('هتمسح كل جرد الفرع ده (الجولات والكميات)؟ بيتحفظ منه نسخة أرشيف في الداتابيز.'))) return;
    setBusy(true); setErr(null); setOk(null);
    const { data, error } = await supabase.rpc('wipe_session_counts', { p_session: sessionId, p_password: pw });
    setBusy(false);
    if (error) return setErr(error.message.includes('wrong password') ? t('الباسورد غلط.') : error.message);
    const r = data as { counts: number; unknown: number };
    setOk(`${t('اتمسح')} ${r.counts} ${t('عملية جرد')}`);
    setPw('');
    onDone();
  }

  return (
    <div className={`${card} space-y-3 border-2 border-red-300`}>
      <h3 className="text-lg font-extrabold text-red-700">🗑 {t('مسح جرد الفرع (سوبر أدمن)')}</h3>
      <p className="text-sm text-ink/70">{t('حمّل الداتا كلها الأول من زرار التحميل، وبعدين اكتب الباسورد.')}</p>
      <input type="password" dir="ltr" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={t('الباسورد')} className="h-12 w-full rounded-xl border border-black/10 px-3 text-lg outline-none focus:border-red-400" />
      <Btn variant="danger" className="h-12 w-full" disabled={busy || pw.length === 0} onClick={() => void wipe()}>{t('امسح الجرد')}</Btn>
      <ErrorBox>{err}</ErrorBox>
      {ok ? <p className="rounded-xl bg-emerald-50 px-3 py-2 font-bold text-emerald-700">{ok}</p> : null}
    </div>
  );
}
