import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { BRAND, VIP_DISCLAIMER } from '../branding';
import { useAuth } from '../lib/session';
import { useOnline } from '../lib/useOnline';
import { appEnv } from '../lib/supabase';
import { ErrorBoundary } from './ErrorBoundary';
import { applyUpdate, onUpdateAvailable } from '../lib/pwa';
import { InstallBar } from './InstallApp';
import { sb } from '../lib/supabase';
import { deviceStatus } from '../lib/device';

export function Header() {
  const { status } = useAuth();
  const base = import.meta.env.BASE_URL;
  return (
    <header className="header">
      <img className="logo" src={`${base}${BRAND.logoSrc}`} alt={`โลโก้ ${BRAND.appName}`} width={52} height={52} data-testid="header-logo" />
      <div className="title">
        <b>{BRAND.appName}</b>
        <small>{status?.organization.name_th ?? BRAND.organization}</small>
      </div>
      {BRAND.emblemSrc && (
        <div className="emblem-slot has-img" data-testid="header-emblem">
          <img src={`${base}${BRAND.emblemSrc}`} alt="" width={52} height={52} />
        </div>
      )}
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <div><b>{BRAND.appName}</b> v{__APP_VERSION__} ({__BUILD_ID__}) · {BRAND.concept}</div>
      {import.meta.env.VITE_APP_ENV === 'vipdemo'
        ? <><div>พัฒนาโดย {BRAND.developer}</div><div data-testid="vip-disclaimer">{VIP_DISCLAIMER}</div></>
        : <div>{BRAND.organization} · พัฒนาโดย {BRAND.developer}</div>}
      <div><a href={`${import.meta.env.BASE_URL}manual.html`} data-testid="footer-manual">คู่มือการใช้งาน</a></div>
      <div>แผนที่ © ผู้ร่วมให้ข้อมูล OpenStreetMap · ขอบเขตจังหวัด: geoBoundaries (ODbL)</div>
    </footer>
  );
}

function Banners() {
  const online = useOnline();
  const { status } = useAuth();
  const [reg, setReg] = useState<ServiceWorkerRegistration | null>(null);
  useEffect(() => { const off = onUpdateAvailable(setReg); return () => { off(); }; }, []);
  const demo = appEnv !== 'vipdemo' && (appEnv === 'demo' || status?.organization.is_demo);   // VIP Demo มีแถบของตนเอง (VipDemoBar)
  return (
    <>
      {demo && <div className="demo-ribbon" role="note">ระบบสาธิต (DEMO) — ข้อมูลสมมติ ไม่ใช่การลงเวลาทางราชการ</div>}
      {!online && <div className="offline-bar" role="alert">ออฟไลน์ — ไม่สามารถลงเวลาได้ในขณะนี้ เมื่อกลับมาออนไลน์ให้ลงเวลาหรือยื่นคำขอลงเวลาด้วยเหตุจำเป็น</div>}
      {reg && (
        <div className="update-bar" role="status">
          มีโปรแกรมเวอร์ชันใหม่
          <button className="btn small gold" onClick={() => applyUpdate(reg)}>อัปเดตตอนนี้</button>
        </div>
      )}
      {!reg && <InstallBar />}
    </>
  );
}

export function Nav() {
  const { hasRole, status } = useAuth();
  const staff = hasRole('HR_OFFICER') || hasRole('DIRECTOR');
  const director = hasRole('DIRECTOR');
  const me = status?.profile.id;
  const loc = useLocation();
  const [pendingLeave, setPendingLeave] = useState(0);
  useEffect(() => {
    if (!director || !me) return;
    sb().from('leave_requests').select('id', { count: 'exact', head: true }).eq('status', 'PENDING').neq('user_id', me)
      .then(({ count }) => setPendingLeave(count ?? 0));
  }, [director, me, loc.pathname]);
  const approver = director || hasRole('SYSTEM_ADMIN');
  const [pendingDevices, setPendingDevices] = useState(0);
  useEffect(() => {
    if (!approver || !me) return;
    deviceStatus().then((r) => setPendingDevices(r.ok ? r.pending_approvals ?? 0 : 0)).catch(() => setPendingDevices(0));
  }, [approver, me, loc.pathname === '/devices']);
  // เมนู OT (คำสั่ง 037/2569): แสดงเมื่อฐานข้อมูลติดตั้งโมดูล OT แล้ว และ (เปิดใช้อยู่ หรือผู้มีหน้าที่ตั้งค่า/ดูรายงาน)
  const [otMenu, setOtMenu] = useState(false);
  const otManager = Boolean(status?.can_approve) || staff;
  useEffect(() => {
    if (!me) return;
    sb().from('ot_settings').select('enabled').maybeSingle()
      .then(({ data, error }) => setOtMenu(!error && (otManager || Boolean(data?.enabled))), () => setOtMenu(false));
  }, [me, otManager]);
  const items: [string, string, boolean][] = [
    ['/', 'ลงเวลา', true],
    ['/history', 'ประวัติของฉัน', true],
    ['/corrections', 'คำขอแก้ไข', true],
    ['/leave', 'ใบลา', true],
    ['/ot', 'ปฏิบัติงานนอกเวลา (OT)', otMenu],
    ['/approvals', 'อนุมัติ', Boolean(status?.can_approve)],
    ['/dashboard', 'Dashboard', staff],
    ['/reports', 'รายงาน', true],
    ['/hr', 'วันหยุด/ลา/ภารกิจ', hasRole('HR_OFFICER') || hasRole('SYSTEM_ADMIN')],
    ['/admin', 'ตั้งค่าระบบ', hasRole('SYSTEM_ADMIN') || hasRole('DIRECTOR')],
    ['/devices', 'อุปกรณ์', true],
    ['/account', 'บัญชีของฉัน', true],
  ];
  return (
    <nav className="nav" aria-label="เมนูหลัก">
      {items.filter((i) => i[2]).map(([to, text]) => (
        <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => (isActive ? 'active' : '')}>
          {text}{to === '/leave' && pendingLeave > 0 && <span className="nav-count" aria-label={`รอพิจารณา ${pendingLeave} ใบ`}>{pendingLeave}</span>}
          {to === '/devices' && pendingDevices > 0 && <span className="nav-count" aria-label={`อุปกรณ์รออนุมัติ ${pendingDevices}`}>{pendingDevices}</span>}
        </NavLink>
      ))}
      <a href={`${import.meta.env.BASE_URL}manual.html`} data-testid="nav-manual">คู่มือ</a>
    </nav>
  );
}

export function Layout({ children, nav = true }: { children: ReactNode; nav?: boolean }) {
  const { pathname } = useLocation();
  return (
    <div className="app">
      <Header />
      <Banners />
      {nav && <Nav />}
      {/* key = เส้นทาง: เปลี่ยนเมนูแล้วล้างสถานะข้อผิดพลาดของหน้าก่อน (ไม่ให้ค้างทุกหน้า) */}
      <main><ErrorBoundary key={pathname} label="หน้านี้เกิดข้อผิดพลาด">{children}</ErrorBoundary></main>
      <Footer />
    </div>
  );
}
