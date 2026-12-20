'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { getDb, type StockDb } from '@/lib/db';
import { SyncEngine, type SyncState } from '@/lib/sync';
import { supabaseTransport } from '@/lib/transport';
import { useAuth } from './AuthProvider';

interface SyncCtx {
  db: StockDb | null;
  engine: SyncEngine | null;
  state: SyncState;
  online: boolean;
  flushNow: () => Promise<void>;
  /** call after enqueue: tries to send right away + asks the browser for a background sync */
  kick: () => void;
}
const initial: SyncState = { pending: 0, failed: 0, syncing: false, lastSyncedAt: null };
const Ctx = createContext<SyncCtx | null>(null);

export function useSync() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSync outside <SyncProvider>');
  return v;
}

export function SyncProvider({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const [db, setDb] = useState<StockDb | null>(null);
  const [engine, setEngine] = useState<SyncEngine | null>(null);
  const [state, setState] = useState<SyncState>(initial);
  const [online, setOnline] = useState(true);
  const engineRef = useRef<SyncEngine | null>(null);

  useEffect(() => {
    if (status !== 'ready') return;
    let off: (() => void) | undefined;
    let cancelled = false;
    getDb().then((d) => {
      if (cancelled) return;
      const e = new SyncEngine(d, supabaseTransport);
      engineRef.current = e;
      setDb(d);
      setEngine(e);
      off = e.subscribe(setState);
      void e.flush({ force: true });
    });
    return () => {
      cancelled = true;
      off?.();
    };
  }, [status]);

  const flushNow = useCallback(async () => {
    await engineRef.current?.flush({ force: true });
  }, []);

  // A save asks for a send. Scans that follow each other within a moment travel in ONE request (the queue is on the phone
  // either way, so nothing is lost if the page closes); at most ~1 request per second per phone however fast they scan.
  const kickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const kick = useCallback(() => {
    if (kickTimer.current) return;
    kickTimer.current = setTimeout(() => {
      kickTimer.current = null;
      void engineRef.current?.flush();
    }, 900);
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.ready
        .then((reg) => (reg as unknown as { sync?: { register: (t: string) => Promise<void> } }).sync?.register('flush-counts'))
        .catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    setOnline(navigator.onLine);
    const on = () => {
      setOnline(true);
      void engineRef.current?.flush({ force: true });
    };
    const off = () => setOnline(false);
    const vis = () => document.visibilityState === 'visible' && void engineRef.current?.flush();
    const msg = (e: MessageEvent) => e.data?.type === 'flush' && void engineRef.current?.flush({ force: true });
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    document.addEventListener('visibilitychange', vis);
    navigator.serviceWorker?.addEventListener('message', msg);
    const timer = setInterval(() => void engineRef.current?.flush(), 15_000);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
      document.removeEventListener('visibilitychange', vis);
      navigator.serviceWorker?.removeEventListener('message', msg);
      clearInterval(timer);
    };
  }, []);

  const value = useMemo(() => ({ db, engine, state, online, flushNow, kick }), [db, engine, state, online, flushNow, kick]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
