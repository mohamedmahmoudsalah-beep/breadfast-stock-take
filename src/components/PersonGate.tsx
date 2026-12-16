'use client';

import { useRef, useState } from 'react';
import { usePrefs } from './Prefs';
import { usePerson } from './PersonProvider';
import { Btn, ErrorBox, card } from './ui';
import { normalizePin } from '@/lib/people';
import { feedbackFail, feedbackOk } from '@/lib/feedback';

const MAX_TRIES = 5;
const WAIT_SECONDS = 30;

/** Wraps the counting screens. A login that has named people (added by the admin) must type a PIN first;
 *  the screen then shows (and every count records) that person's name. A login without people is not affected. */
export function PersonGate({ children }: { children: React.ReactNode }) {
  const { t } = usePrefs();
  const { status, required, person, unlock, lock, reload } = usePerson();
  const [pin, setPin] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const tries = useRef({ n: 0, until: 0 });

  if (status === 'loading') return <p className="p-8 text-center text-lg font-bold">{t('جاري التحميل…')}</p>;
  if (status === 'unknown') {
    return (
      <div className={`${card} space-y-3 text-center`}>
        <p className="text-lg font-bold">{t('محتاج نت مرة واحدة عشان نحمّل الأسماء.')}</p>
        <Btn onClick={reload}>{t('حاول تاني')}</Btn>
      </div>
    );
  }
  if (!required) return <>{children}</>;
  if (person) {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3 rounded-2xl bg-brand-50 px-4 py-2 text-brand">
          <span className="text-xl" aria-hidden="true">👤</span>
          <p className="min-w-0 flex-1 truncate text-lg font-extrabold">{person.name}</p>
          <button onClick={lock} className="h-10 rounded-xl bg-white px-3 text-sm font-bold text-brand shadow-sm">{t('تبديل الشخص')}</button>
        </div>
        {children}
      </div>
    );
  }

  async function submit() {
    const now = Date.now();
    if (now < tries.current.until) return setErr(`${t('استنى')} ${Math.ceil((tries.current.until - now) / 1000)} ${t('ثانية وجرّب تاني.')}`);
    setBusy(true);
    setErr(null);
    const p = await unlock(pin);
    setBusy(false);
    if (p) {
      feedbackOk();
      tries.current = { n: 0, until: 0 };
      setPin('');
      return;
    }
    feedbackFail();
    tries.current.n += 1;
    if (tries.current.n >= MAX_TRIES) {
      tries.current = { n: 0, until: Date.now() + WAIT_SECONDS * 1000 };
      setErr(`${t('محاولات كتير غلط. استنى')} ${WAIT_SECONDS} ${t('ثانية.')}`);
    } else setErr(t('الـ PIN غلط.'));
    setPin('');
  }

  return (
    <div className={`${card} space-y-4 text-center`}>
      <p className="text-3xl" aria-hidden="true">🔐</p>
      <h1 className="text-2xl font-extrabold">{t('اكتب الـ PIN بتاعك')}</h1>
      <p className="text-sm text-ink/70">{t('هيظهر اسمك وكل اللي تجرده هيتسجل باسمك.')}</p>
      <input
        value={pin}
        onChange={(e) => setPin(normalizePin(e.target.value).slice(0, 8))}
        onKeyDown={(e) => e.key === 'Enter' && void submit()}
        type="password"
        inputMode="numeric"
        autoComplete="off"
        autoFocus
        dir="ltr"
        aria-label="PIN"
        className="h-20 w-full rounded-xl border-2 border-brand/40 px-4 text-center text-4xl font-extrabold tracking-[0.4em] outline-none focus:border-brand focus:ring-4 focus:ring-brand/20"
      />
      <ErrorBox>{err}</ErrorBox>
      <Btn className="h-16 w-full text-xl" disabled={busy || pin.length < 4} onClick={() => void submit()}>{t('دخول')}</Btn>
    </div>
  );
}
