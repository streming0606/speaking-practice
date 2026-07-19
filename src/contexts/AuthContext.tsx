import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { getSupabase } from '../lib/supabase';

type AuthState = { user: User | null; session: Session | null; loading: boolean; error: string };
const AuthContext = createContext<AuthState>({ user: null, session: null, loading: true, error: '' });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ user: null, session: null, loading: true, error: '' });
  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};
    getSupabase().then(async (supabase) => {
      const { data } = await supabase.auth.getSession();
      if (active) setState({ session: data.session, user: data.session?.user ?? null, loading: false, error: '' });
      const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
        if (active) setState({ session, user: session?.user ?? null, loading: false, error: '' });
      });
      unsubscribe = () => listener.subscription.unsubscribe();
    }).catch((error) => active && setState({ user: null, session: null, loading: false, error: error.message }));
    return () => { active = false; unsubscribe(); };
  }, []);
  return <AuthContext.Provider value={state}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
