import { HashRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import type { ReactNode } from 'react';
import { AuthProvider, useAuth } from './lib/session';
import { isConfigured, isSandbox, isVipDemo, secretKeyRejected } from './lib/supabase';
import { SandboxBar } from './sandbox/SandboxBar';
import { VipDemoBar } from './vipdemo/VipDemoBar';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { SetPassword } from './pages/SetPassword';
import { MfaChallenge } from './pages/MfaChallenge';
import { Home } from './pages/Home';
import { History } from './pages/History';
import { Corrections } from './pages/Corrections';
import { Approvals } from './pages/Approvals';
import { Dashboard } from './pages/Dashboard';
import { Reports } from './pages/Reports';
import { Hr } from './pages/Hr';
import { Leave } from './pages/Leave';
import { Ot } from './pages/Ot';
import { Devices } from './pages/Devices';
import { Kiosk } from './pages/Kiosk';
import { Admin } from './pages/Admin';
import { Account } from './pages/Account';
import { Privacy, PrivacyNoticeText } from './pages/Privacy';

function NotConfigured() {
  return (
    <Layout nav={false}>
      <section className="card">
        <h1>ยังไม่ได้เชื่อมต่อ Backend</h1>
        <p>โปรแกรมนี้ต้องเชื่อมต่อ Supabase (ฐานข้อมูลและระบบยืนยันตัวตน) จึงจะใช้งานได้ — ไม่มีโหมดจำลองข้อมูลในหน้าเว็บ</p>
        {secretKeyRejected && <div className="alert error">ตรวจพบ Secret/service_role key ในการตั้งค่าหน้าเว็บ ระบบจึงไม่เชื่อมต่อ — ให้เปลี่ยนเป็น Publishable key และเพิกถอน (rotate) คีย์ที่รั่วทันที</div>}
        <p>ผู้พัฒนา: กำหนด GitHub Actions Variables <code>VITE_SUPABASE_URL</code> และ <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> (หรือ <code>VITE_SUPABASE_ANON_KEY</code>) ตาม DEPLOYMENT_GUIDE.md แล้ว Build ใหม่</p>
      </section>
    </Layout>
  );
}

function Guard({ when, children }: { when: boolean; children: ReactNode }) {
  return when ? <>{children}</> : <section className="card"><h1>ไม่มีสิทธิ์เข้าถึงหน้านี้</h1><p>{import.meta.env.VITE_APP_ENV === 'vipdemo' ? 'บัญชีทดลองนี้ไม่มีสิทธิ์เปิดหน้านี้ (ระบบทดลองตรวจสิทธิ์ในเบราว์เซอร์ด้วยข้อมูลจำลอง) — ลองเข้าด้วยบัญชีผู้อำนวยการทดลองเพื่อดูหน้าผู้บริหาร' : 'สิทธิ์ถูกตรวจสอบที่ฐานข้อมูลด้วย หากท่านควรมีสิทธิ์ กรุณาติดต่อผู้ดูแลระบบ'}</p></section>;
}

function Routed() {
  const { session, loading, status, statusError, recovery, hasRole, signOut, mfaRequired } = useAuth();
  const location = useLocation();
  // จุดลงเวลาเครื่องกลาง: ไม่ต้องเข้าสู่ระบบ (ยืนยันด้วยกุญแจเครื่องกลาง + รหัสบุคลากร + PIN ที่ Server)
  if (location.pathname === '/kiosk') return <Layout nav={false}><Kiosk /></Layout>;
  if (loading) return <Layout nav={false}><p className="center muted">กำลังโหลด…</p></Layout>;
  if (recovery) return <Layout nav={false}><SetPassword /></Layout>;
  if (!session) {
    return (
      <Layout nav={false}>
        <Routes>
          <Route path="/privacy" element={<section className="card"><h1>ประกาศความเป็นส่วนตัว</h1><PrivacyNoticeText /></section>} />
          <Route path="*" element={<Login />} />
        </Routes>
      </Layout>
    );
  }
  if (mfaRequired === null) return <Layout nav={false}><p className="center muted">กำลังตรวจสอบการยืนยันตัวตน…</p></Layout>;
  if (mfaRequired) return <Layout nav={false}><MfaChallenge /></Layout>;
  if (!status) {
    return (
      <Layout nav={false}>
        <section className="card">
          {statusError ? <><div className="alert error">{statusError}</div><button className="btn" onClick={() => signOut()}>ออกจากระบบ</button></> : <p className="center muted">กำลังโหลดข้อมูลผู้ใช้…</p>}
        </section>
      </Layout>
    );
  }
  if (status.profile.status !== 'ACTIVE') {
    return <Layout nav={false}><section className="card"><div className="alert error">บัญชีของท่านถูกระงับหรือปิดการใช้งาน กรุณาติดต่อผู้ดูแลระบบ</div>
      <button className="btn" onClick={() => signOut()}>ออกจากระบบ</button></section></Layout>;
  }
  const staff = hasRole('HR_OFFICER') || hasRole('DIRECTOR');
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/history" element={<History />} />
        <Route path="/corrections" element={<Corrections />} />
        <Route path="/leave" element={<Leave />} />
        <Route path="/ot" element={<Ot />} />
        <Route path="/devices" element={<Devices />} />
        <Route path="/approvals" element={<Guard when={status.can_approve}><Approvals /></Guard>} />
        <Route path="/dashboard" element={<Guard when={staff}><Dashboard /></Guard>} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/hr" element={<Guard when={hasRole('HR_OFFICER') || hasRole('SYSTEM_ADMIN')}><Hr /></Guard>} />
        <Route path="/admin" element={<Guard when={hasRole('SYSTEM_ADMIN') || hasRole('DIRECTOR')}><Admin /></Guard>} />
        <Route path="/account" element={<Account />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/set-password" element={<SetPassword />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Layout>
  );
}

export function App() {
  return (
    <AuthProvider>
      <HashRouter>
        {isSandbox && <SandboxBar />}
        {isVipDemo && <VipDemoBar />}
        {isConfigured ? <Routed /> : <NotConfigured />}
      </HashRouter>
    </AuthProvider>
  );
}
