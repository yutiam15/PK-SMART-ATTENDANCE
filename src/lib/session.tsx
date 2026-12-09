import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { authLink, supabase } from './supabase';
import { getMyStatus, type MyStatus } from './api';

const IDLE_LIMIT_MS = 30 * 60 * 1000; // ออกจากระบบอัตโนมัติเมื่อไม่ใช้งาน 30 นาที

interface Ctx {
  session: Session | null; loading: boolean; status: MyStatus | null; statusError: string | null;
  recovery: boolean; refresh: () => Promise<void>; signOut: (reason?: string) => Promise<void>;
  hasRole: (r: string) => boolean; signOutReason: string | null; clearRecovery: () => void;
  /** บัญชีมี MFA ที่ยืนยันแล้ว แต่ Session ยังเป็น aal1 → ต้องกรอกรหัส 6 หลักก่อนใช้งาน */
  mfaRequired: boolean | null; refreshMfa: () => Promise<void>;
}
const AuthCtx = createContext<Ctx | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<MyStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState(false);
  const [signOutReason, setReason] = useState<string | null>(null);
  const [mfaRequired, setMfaRequired] = useState<boolean | null>(null); // null = กำลังตรวจ
  const refreshMfa = useCallback(async () => {
    if (!supabase) return;
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    setMfaRequired(data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2');
  }, []);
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
    const sb = supabase;
    (async () => {
      if (authLink?.kind === 'tokens') {
        // ลิงก์เชิญ/รีเซ็ต (implicit): Supabase ตรวจโทเคนกับเซิร์ฟเวอร์ (getUser) ก่อนสร้าง session
        const { error } = await sb.auth.setSession({ access_token: authLink.access_token, refresh_token: authLink.refresh_token });
        if (error) setReason('ลิงก์ในอีเมลหมดอายุหรือถูกใช้ไปแล้ว — กรุณาขอลิงก์ใหม่');
        else if (authLink.type === 'invite' || authLink.type === 'recovery') setRecovery(true);
      } else if (authLink?.kind === 'error') {
        setReason(authLink.message);
      }
      const { data } = await sb.auth.getSession();
      if (authLink?.kind === 'pkce') {
        if (!data.session) {
          setReason('เปิดลิงก์ตั้งรหัสผ่านไม่สำเร็จ: ลิงก์หมดอายุ หรือเปิดในเบราว์เซอร์/อุปกรณ์อื่นที่ไม่ใช่เครื่องที่กด “ลืมรหัสผ่าน” — กรุณากด “ลืมรหัสผ่าน” อีกครั้งบนเครื่องเดียวกับที่จะเปิดอีเมล');
        }
        const u = new URL(window.location.href);
        if (u.searchParams.has('code')) { u.searchParams.delete('code'); window.history.replaceState(window.history.state, '', u.pathname + u.search + u.hash); }
      }
      setSession(data.session); setLoading(false);
    })();
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setRecovery(true);
      if (event === 'SIGNED_OUT') setStatus(null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => { if (session) void refresh(); }, [session?.user.id, refresh]);
  useEffect(() => { if (session) void refreshMfa(); else setMfaRequired(null); }, [session?.access_token, refreshMfa]);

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
    <AuthCtx.Provider value={{ session, loading, status, statusError, recovery, refresh, signOut, hasRole, signOutReason, clearRecovery: () => setRecovery(false), mfaRequired, refreshMfa }}>
      {children}
    </AuthCtx.Provider>
  );
}

export function useAuth(): Ctx {
  const c = useContext(AuthCtx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
