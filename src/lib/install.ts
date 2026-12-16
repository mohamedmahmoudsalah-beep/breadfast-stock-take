'use client';

import { useEffect, useState } from 'react';

/** The browser's "install this app" prompt can fire before any React component exists, so it is captured once here. */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: InstallPromptEvent | null = null;
let installed = false;
let started = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

export const isStandalone = () =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true);

export const isIos = () => typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);

export function captureInstallPrompt() {
  if (started || typeof window === 'undefined') return;
  started = true;
  installed = isStandalone();
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    deferred = null;
    notify();
  });
}

export function useInstall() {
  const [, bump] = useState(0);
  useEffect(() => {
    captureInstallPrompt();
    const l = () => bump((n) => n + 1);
    listeners.add(l);
    l();
    return () => {
      listeners.delete(l);
    };
  }, []);
  return {
    installed,
    canPrompt: deferred !== null,
    ios: isIos(),
    /** true = the browser's own install dialog was shown; false = nothing to show, display manual steps instead */
    async prompt(): Promise<boolean> {
      if (!deferred) return false;
      const d = deferred;
      deferred = null;
      notify();
      await d.prompt();
      const choice = await d.userChoice.catch(() => null);
      if (choice?.outcome === 'accepted') installed = true;
      notify();
      return true;
    },
  };
}
