'use client';

import { useAuth } from './AuthProvider';
import { usePrefs } from './Prefs';
import { ar } from '@/lib/i18n';
import { InstallButton } from './InstallButton';

export function LoginScreen() {
  const { signIn, error } = useAuth();
  const { t } = usePrefs();
  return (
    <main className="flex min-h-screen flex-col bg-brand text-white">
      <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/logo.png" alt="Breadfast" className="mb-6 h-28 w-28 rounded-[28px] shadow-lg shadow-black/20" />
        <h1 className="text-3xl font-extrabold">{t(ar.appName)}</h1>
        <p className="mt-2 max-w-xs text-base text-white/85">{t(ar.signInHint)}</p>
      </div>
      <div className="rounded-t-[32px] bg-white px-6 pb-10 pt-8 text-ink">
        <button
          onClick={signIn}
          className="flex h-14 w-full items-center justify-center gap-3 rounded-2xl border border-black/10 bg-white text-lg font-bold shadow-sm transition active:scale-[0.99] focus-visible:outline focus-visible:outline-4 focus-visible:outline-brand/40"
        >
          <GoogleMark />
          {t(ar.signInGoogle)}
        </button>
        <div className="mt-3"><InstallButton variant="wide" /></div>
        {error ? (
          <p role="alert" className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </p>
        ) : null}
      </div>
    </main>
  );
}

function GoogleMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.6 5.9c4.4-4.1 7-10.1 7-17.6z" />
      <path fill="#FBBC05" d="M10.5 28.7A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.2.8-4.7l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.8l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.6-5.9c-2.1 1.4-4.9 2.3-8.3 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}
