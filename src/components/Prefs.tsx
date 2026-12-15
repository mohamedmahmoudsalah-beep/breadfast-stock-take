'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { en } from '@/lib/en';

type Lang = 'ar' | 'en';
interface PrefsCtx {
  lang: Lang;
  dark: boolean;
  toggleLang: () => void;
  toggleDark: () => void;
  /** t(arabicText) -> English when the language is EN. Arabic text is the key. */
  t: (ar: string) => string;
}
const Ctx = createContext<PrefsCtx | null>(null);

export function usePrefs() {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePrefs outside <PrefsProvider>');
  return v;
}

export function PrefsProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLang] = useState<Lang>('ar');
  const [dark, setDark] = useState(false);

  useEffect(() => {
    try {
      const l = localStorage.getItem('bf_lang');
      if (l === 'en' || l === 'ar') setLang(l);
      const d = localStorage.getItem('bf_dark');
      setDark(d === null ? window.matchMedia('(prefers-color-scheme: dark)').matches : d === '1');
    } catch {
      /* storage blocked: keep defaults */
    }
  }, []);

  useEffect(() => {
    const el = document.documentElement;
    el.lang = lang;
    el.dir = lang === 'ar' ? 'rtl' : 'ltr';
    el.classList.toggle('dark', dark);
    el.style.colorScheme = dark ? 'dark' : 'light';
  }, [lang, dark]);

  const toggleLang = useCallback(() => {
    setLang((p) => {
      const n = p === 'ar' ? 'en' : 'ar';
      try { localStorage.setItem('bf_lang', n); } catch { /* ignore */ }
      return n;
    });
  }, []);
  const toggleDark = useCallback(() => {
    setDark((p) => {
      try { localStorage.setItem('bf_dark', p ? '0' : '1'); } catch { /* ignore */ }
      return !p;
    });
  }, []);
  const t = useCallback((ar: string) => (lang === 'en' ? en[ar] ?? ar : ar), [lang]);

  const value = useMemo(() => ({ lang, dark, toggleLang, toggleDark, t }), [lang, dark, toggleLang, toggleDark, t]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
