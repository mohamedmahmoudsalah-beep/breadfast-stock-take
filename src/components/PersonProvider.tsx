'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { getMeta, setMeta } from '@/lib/db';
import { matchPerson, type Person, type StoredPerson } from '@/lib/people';
import { useAuth } from './AuthProvider';
import { useSync } from './SyncProvider';

/** loading: still reading the device cache / server · ready: we know whether this login has people ·
 *  unknown: offline on a fresh device, so we cannot tell yet (the gate asks for one connection) */
type PeopleStatus = 'loading' | 'ready' | 'unknown';

interface PersonCtx {
  status: PeopleStatus;
  /** this login has named people, so a PIN is needed before counting */
  required: boolean;
  /** the person who typed their PIN on this device (null = nobody yet) */
  person: Person | null;
  unlock: (pin: string) => Promise<Person | null>;
  lock: () => void;
  reload: () => void;
}
const Ctx = createContext<PersonCtx | null>(null);

export function usePerson() {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePerson outside <PersonProvider>');
  return v;
}

const key = (userId: string) => `bf_person:${userId}`;
const readSaved = (userId: string): Person | null => {
  try {
    const raw = sessionStorage.getItem(key(userId));
    return raw ? (JSON.parse(raw) as Person) : null;
  } catch {
    return null;
  }
};
const writeSaved = (userId: string, p: Person | null) => {
  try {
    if (p) sessionStorage.setItem(key(userId), JSON.stringify(p));
    else sessionStorage.removeItem(key(userId));
  } catch { /* storage blocked: the person just has to type the PIN again after a reload */ }
};

export function PersonProvider({ children }: { children: React.ReactNode }) {
  const { profile } = useAuth();
  const { db, online } = useSync();
  const userId = profile?.id ?? null;
  const [people, setPeople] = useState<StoredPerson[] | null>(null);
  const [status, setStatus] = useState<PeopleStatus>('loading');
  const [person, setPerson] = useState<Person | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!userId || !db) {
      setPeople(null);
      setPerson(null);
      setStatus('loading');
      return;
    }
    let cancelled = false;
    (async () => {
      const cached = await getMeta<StoredPerson[]>(db, `people:${userId}`);
      if (cancelled) return;
      let list: StoredPerson[] | null = cached ?? null;
      if (list) {
        // the screen opens with the device's copy; the server's answer only refreshes it (a removed person is dropped then)
        setPeople(list);
        setStatus('ready');
        const saved0 = readSaved(userId);
        setPerson(saved0 && list.some((p) => p.id === saved0.id) ? saved0 : null);
      }
      if (navigator.onLine) {
        const { data, error } = await supabase.rpc('my_people');
        if (cancelled) return;
        if (!error && data) {
          list = (data as StoredPerson[]).map((p) => ({ id: p.id, name: p.name, pin_hash: p.pin_hash }));
          await setMeta(db, `people:${userId}`, list);
        } else if (!list) {
          list = []; // function missing (migration 0009 not applied yet) or no answer: behave like before, no PIN
        }
      }
      if (list === null) {
        setPeople(null);
        setStatus('unknown');
        return;
      }
      setPeople(list);
      setStatus('ready');
      // keep the signed-in person only while the admin still has them on the list
      const saved = readSaved(userId);
      setPerson(saved && list.some((p) => p.id === saved.id) ? saved : null);
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, db, online, tick]);

  const unlock = useCallback(
    async (pin: string) => {
      if (!userId || !people) return null;
      const p = await matchPerson(people, userId, pin);
      if (p) {
        writeSaved(userId, p);
        setPerson(p);
      }
      return p;
    },
    [userId, people],
  );
  const lock = useCallback(() => {
    if (userId) writeSaved(userId, null);
    setPerson(null);
  }, [userId]);
  const reload = useCallback(() => setTick((n) => n + 1), []);

  const value = useMemo<PersonCtx>(
    () => ({ status, required: (people?.length ?? 0) > 0, person, unlock, lock, reload }),
    [status, people, person, unlock, lock, reload],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
