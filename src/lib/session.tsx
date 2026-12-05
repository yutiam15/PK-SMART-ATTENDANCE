import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { getMyStatus, type MyStatus } from './api';

const IDLE_LIMIT_MS = 30 * 60 * 1000; // ออกจากระบบอัตโนมัติเมื่อไม่ใช้งาน 30 นาที

interface Ctx {
  session: Session | null; loading: boolean; status: MyStatus | null; statusError: string | null;
  recovery: boolean; refresh: () => Promise<void>; signOut: (reason?: string) => Promise<void>;
  hasRole: (r: string) => boolean; signOutReason: string | null; clearRecovery: () => void;
}
const AuthCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<MyStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [signOutReason, setReason] = useState<string | null>(null);
  const lastActive = useRef(Date.now());

  const refresh = useCallback(async () => {
    try {
      const s = await getMyStatus();
      setStatus(s.ok ? s : null);
      setStatusError(s.ok ? null
        : s.code === 'ACCOUNT_INACTIVE' ? 'บัญชีของท่านถูกระงับหรือปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ'
        : 'ไม่พบข้อมูลบุคลากรของบัญชีนี้ กรุณาติดต่อผู้ดูแลระบบ');
    } catch (e) {
      setStatusError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const signOut = useCallback(async (reason?: string) => {
    setReason(reason ?? null);
    setStatus(null);
    await supabase?.auth.signOut().catch(() => {});
    setSession(null);
  }, []);

  useEffect(() => {
    if (!supabase) { setLoading(false); return; }
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false); });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_OUT') setStatus(null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => { if (session) void refresh(); }, [session?.user.id, refresh]);

  // Session หมดอายุเมื่อไม่ใช้งาน
  useEffect(() => {
    if (!session) return;
    const mark = () => { lastActive.current = Date.now(); };
    const evs = ['pointerdown', 'keydown', 'visibilitychange'];
    evs.forEach((e) => window.addEventListener(e, mark, { passive: true }));
    const t = window.setInterval(() => {
      if (Date.now() - lastActive.current > IDLE_LIMIT_MS) void signOut('ออกจากระบบอัตโนมัติเนื่องจากไม่มีการใช้งานเกิน 30 นาที');
    }, 30_000);
    return () => { evs.forEach((e) => window.removeEventListener(e, mark)); window.clearInterval(t); };
  }, [session, signOut]);

  const hasRole = useCallback((r: string) => Boolean(status?.roles.includes(r)), [status]);

  return (
    <AuthCtx.Provider value={{ session, loading, status, statusError, recovery, refresh, signOut, hasRole, signOutReason, clearRecovery: () => setRecovery(false) }}>
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth(): Ctx {
  const c = useContext(AuthCtx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
