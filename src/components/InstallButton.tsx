'use client';

import { useState } from 'react';
import { usePrefs } from './Prefs';
import { useInstall } from '@/lib/install';

/** 📲 Install the app on the phone. Android/Chrome: one tap (native prompt). iPhone: Safari has no prompt, so we show the 3 steps. */
export function InstallButton({ variant = 'icon' }: { variant?: 'icon' | 'wide' }) {
  const { t } = usePrefs();
  const inst = useInstall();
  const [help, setHelp] = useState(false);
  if (inst.installed) return null;

  async function go() {
    const shown = await inst.prompt();
    if (!shown) setHelp(true);
  }

  return (
    <>
      {variant === 'icon' ? (
        <button onClick={() => void go()} aria-label={t('تحميل التطبيق')} title={t('تحميل التطبيق')} className="h-10 w-10 rounded-xl bg-white/15 text-base hover:bg-white/25">
          📲
        </button>
      ) : (
        <button onClick={() => void go()} className="flex h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand-50 text-lg font-bold text-brand active:scale-[0.99]">
          📲 {t('تحميل التطبيق')}
        </button>
      )}
      {help ? (
        <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={() => setHelp(false)}>
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 text-ink shadow-xl" onClick={(e) => e.stopPropagation()}>
            <p className="text-xl font-extrabold">📲 {t('تحميل التطبيق على الموبايل')}</p>
            {inst.ios ? (
              <ol className="list-decimal space-y-2 ps-6 text-base font-semibold">
                <li>{t('افتح الموقع من Safari.')}</li>
                <li>{t('دوس على زرار المشاركة (Share) اللي تحت.')}</li>
                <li>{t('اختار "Add to Home Screen" (إضافة إلى الشاشة الرئيسية) وبعدين Add.')}</li>
              </ol>
            ) : (
              <ol className="list-decimal space-y-2 ps-6 text-base font-semibold">
                <li>{t('افتح الموقع من Chrome.')}</li>
                <li>{t('دوس على النقط التلاتة (⋮) فوق.')}</li>
                <li>{t('اختار "Install app" أو "Add to Home screen" (تثبيت التطبيق).')}</li>
              </ol>
            )}
            <button onClick={() => setHelp(false)} className="h-12 w-full rounded-xl bg-brand text-base font-bold text-white">{t('تمام')}</button>
          </div>
        </div>
      ) : null}
    </>
  );
}
