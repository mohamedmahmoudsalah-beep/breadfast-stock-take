'use client';

import { useAuth } from './AuthProvider';
import { usePrefs } from './Prefs';
import { ar } from '@/lib/i18n';

export function DeniedScreen() {
  const { email, error, signOut } = useAuth();
  const { t } = usePrefs();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-mist px-6 text-center">
      <div className="w-full max-w-sm rounded-3xl bg-white p-8 shadow-sm">
        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-brand-50 text-3xl">🔒</div>
        <h1 className="text-2xl font-extrabold text-ink">{t(ar.deniedTitle)}</h1>
        <p className="mt-2 text-base text-ink/70">{t(ar.deniedBody)}</p>
        {email ? (
          <p dir="ltr" className="mt-4 rounded-xl bg-mist px-3 py-2 text-sm font-semibold text-ink/80">
            {email}
          </p>
        ) : null}
        {error ? <p className="mt-3 text-xs text-red-700">{error}</p> : null}
        <button
          onClick={signOut}
          className="mt-6 h-14 w-full rounded-2xl bg-brand text-lg font-bold text-white active:scale-[0.99] focus-visible:outline focus-visible:outline-4 focus-visible:outline-brand/40"
        >
          {t(ar.signOut)}
        </button>
      </div>
    </main>
  );
}
