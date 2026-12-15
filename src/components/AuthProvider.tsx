'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';

export type AuthStatus = 'loading' | 'signed-out' | 'pending' | 'denied' | 'ready';

interface AuthCtx {
  status: AuthStatus;
  profile: Profile | null;
  email: string | null;
  error: string | null;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthCtx | null>(null);

export function useAuth(): AuthCtx {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
  return v;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [booted, setBooted] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [status, setStatus] = useState<AuthStatus>('loading');
  const [error, setError] = useState<string | null>(null);

  // 1) track the Supabase session (callback only stores it, no awaits inside)
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setBooted(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => {
      setSession(s);
      setBooted(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  // 2) whenever the signed-in user changes, ask the DB if the email is registered
  const userId = session?.user.id ?? null;
  useEffect(() => {
    if (!booted) return;
    if (!userId) {
      setProfile(null);
      setStatus('signed-out');
      return;
    }
    let cancelled = false;
    setStatus('loading');
    (async () => {
      const { data, error: rpcError } = await supabase.rpc('claim_profile');
      if (cancelled) return;
      if (rpcError) {
        setError(rpcError.message);
        setStatus('denied');
        return;
      }
      if (!data) {
        // not registered: put the account on the admin's waiting list (or learn it was rejected / deactivated)
        const req = await supabase.rpc('request_access');
        if (cancelled) return;
        setProfile(null);
        setStatus(!req.error && req.data === 'pending' ? 'pending' : 'denied');
        return;
      }
      setError(null);
      setProfile(data as Profile);
      setStatus('ready');
    })();
    return () => {
      cancelled = true;
    };
  }, [booted, userId]);

  // waiting for approval: check again every 15 seconds
  useEffect(() => {
    if (status !== 'pending') return;
    const id = setInterval(async () => {
      const { data } = await supabase.rpc('claim_profile');
      if (data) {
        setProfile(data as Profile);
        setStatus('ready');
      }
    }, 15_000);
    return () => clearInterval(id);
  }, [status]);

  const signIn = useCallback(async () => {
    setError(null);
    const { error: e } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/`, queryParams: { prompt: 'select_account' } },
    });
    if (e) setError(e.message);
  }, []);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setProfile(null);
    setStatus('signed-out');
  }, []);

  const value = useMemo<AuthCtx>(
    () => ({ status, profile, email: session?.user.email ?? null, error, signIn, signOut }),
    [status, profile, session, error, signIn, signOut],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
