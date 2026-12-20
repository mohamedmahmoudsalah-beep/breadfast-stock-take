'use client';

import { useEffect, useRef } from 'react';

/**
 * Calls `fn` every `ms` while the page is visible — with ±20% jitter (a hundred phones must not hit the server in the same
 * second), paused while the tab is hidden, run again at once when the user comes back, and slowed down after errors.
 * `immediate` runs it once on mount.
 */
export function usePolling(fn: () => void | Promise<unknown>, ms: number, opts: { immediate?: boolean; enabled?: boolean } = {}) {
  const { immediate = true, enabled = true } = opts;
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let lastRun = 0;
    let failures = 0;
    const delay = () => ms * (0.8 + Math.random() * 0.4) * Math.min(4, 2 ** failures);
    const run = async () => {
      lastRun = Date.now();
      try {
        await ref.current();
        failures = 0;
      } catch {
        failures += 1;
      }
    };
    const schedule = () => {
      if (stopped) return;
      timer = setTimeout(async () => {
        if (typeof document !== 'undefined' && document.hidden) return schedule(); // paused, check again later
        await run();
        schedule();
      }, delay());
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible' && Date.now() - lastRun > ms) void run();
    };
    document.addEventListener('visibilitychange', onVisible);
    if (immediate) void run();
    else lastRun = Date.now();
    schedule();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ms, immediate, enabled]);
}
