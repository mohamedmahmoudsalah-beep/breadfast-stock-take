'use client';

import { useState } from 'react';
import { Btn, ErrorBox, card } from '../ui';
import { usePrefs } from '../Prefs';
import { supabase } from '@/lib/supabase';

/**
 * Super admin only. Downloads the branch's whole data first, then (after a password and a last confirmation)
 * deletes the session completely: counts, rounds, the system snapshot — nothing is kept anywhere.
 */
export function WipeCard({ sessionId, download, onWiped }: { sessionId: string; download: () => Promise<void>; onWiped: () => void }) {
  const { t } = usePrefs();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function run() {
    setBusy(true); setErr(null);
    try {
      await download(); // if this fails nothing is deleted
    } catch (e) {
      setBusy(false);
      return setErr(`${t('التحميل فشل، ماتمسحش حاجة:')} ${(e as Error).message}`);
    }
    if (!window.confirm(t('الملف اتحمّل؟ لو أيوه اضغط موافق عشان تمسح الجلسة نهائيًا (السحبة و Checks والكميات). مفيش رجعة.'))) {
      setBusy(false);
      return;
    }
    const { error } = await supabase.rpc('wipe_session', { p_session: sessionId, p_password: pw });
    setBusy(false);
    if (error) return setErr(error.message.includes('wrong password') ? t('الباسورد غلط.') : error.message);
    onWiped();
  }

  return (
    <div className={`${card} space-y-3 border-2 border-red-300`}>
      <h3 className="text-lg font-extrabold text-red-700">🗑 {t('تحميل الداتا ومسح الجلسة (سوبر أدمن)')}</h3>
      <p className="text-sm text-ink/70">{t('الزرار بيحمّل كل داتا الفرع (كل الشيتات) الأول، وبعدين يمسح الجلسة بالكامل. مفيش حاجة بتفضل منها.')}</p>
      <input type="password" dir="ltr" autoComplete="off" value={pw} onChange={(e) => setPw(e.target.value)} placeholder={t('الباسورد')} className="h-12 w-full rounded-xl border border-black/10 px-3 text-lg outline-none focus:border-red-400" />
      <Btn variant="danger" className="h-12 w-full" disabled={busy || pw.length === 0} onClick={() => void run()}>{busy ? '…' : t('حمّل الداتا وامسح الجلسة')}</Btn>
      <ErrorBox>{err}</ErrorBox>
    </div>
  );
}
