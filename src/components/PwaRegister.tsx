'use client';

import { useEffect } from 'react';
import { captureInstallPrompt } from '@/lib/install';

export function PwaRegister() {
  useEffect(() => {
    captureInstallPrompt();
    if (!('serviceWorker' in navigator)) return;
    if (process.env.NODE_ENV !== 'production') return; // avoid stale caches while developing
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);
  return null;
}
