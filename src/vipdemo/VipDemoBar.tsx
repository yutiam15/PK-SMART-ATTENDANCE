// แถบระบบทดลอง VIP (เฉพาะ build VIP Demo): แสดงทุกหน้า · ระบุชัดว่าเป็นข้อมูลจำลอง · วันสิ้นสุดสิทธิ์ · เครื่องมือข้อมูลตัวอย่าง
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '../lib/session';
import { sb } from '../lib/supabase';
import { VIP_DISCLAIMER } from '../branding';
import { DEMO_BANNER, REVOKED_EVENT, VIP_PERSONAS, demoAddStaff, demoEvidence, getSession, resetDemo } from './backend';

const thai = (iso: string) => new Date(iso).toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', dateStyle: 'long', timeStyle: 'short' });

export function VipDemoBar() {
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState('');
  const [evidence, setEvidence] = useState('');
  const [ask, setAsk] = useState(false);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 30_000); return () => clearInterval(t); }, []);
  const { status } = useAuth();   // เรนเดอร์ใหม่เมื่อเข้า/ออกจากระบบ
  const se = status ? getSession() : null;
  // สิทธิ์ทดลองหมดอายุ/ถูกเพิกถอนระหว่างใช้งาน → ออกจากระบบและกลับหน้าเข้าสู่ระบบ
  useEffect(() => {
    const out = () => { void sb().auth.signOut().finally(() => { sessionStorage.setItem('pksa-vipdemo-ended', '1'); location.reload(); }); };
    window.addEventListener(REVOKED_EVENT, out);
    if (status && !getSession()) out();
    return () => window.removeEventListener(REVOKED_EVENT, out);
  });
  if (se) sessionStorage.removeItem('pksa-vipdemo-ended');
  const ended = !status && sessionStorage.getItem('pksa-vipdemo-ended') === '1';
  const isDir = se ? VIP_PERSONAS[se.email]?.vipRole === 'VIP_DIRECTOR' : false;
  const build = `${__APP_VERSION__}+${__BUILD_ID__}`;
  // D3: แถบติดขอบบนตลอดการเลื่อนหน้า · แถบหัวแอป (sticky) เลื่อนลงไปติดใต้แถบนี้ตามความสูงจริง (วัดด้วย ResizeObserver)
  // D5: วัดความสูงแถบหัวแอปด้วย → scroll-padding-top ให้เบราว์เซอร์เลื่อนช่องที่โฟกัส (Tab/ปุ่มถัดไป) มาอยู่ใต้แถบทั้งสอง ไม่ถูกบัง
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bar.current; if (!el) return;
    const root = document.documentElement; root.classList.add('vip-demo-active');
    let header: Element | null = null;
    const set = () => {
      root.style.setProperty('--vip-bar-h', `${Math.ceil(el.getBoundingClientRect().height)}px`);
      const h = document.querySelector('.header');
      if (h !== header) { if (header) ro.unobserve(header); header = h; if (h) ro.observe(h); }
      root.style.setProperty('--vip-header-h', `${h ? Math.ceil(h.getBoundingClientRect().height) : 0}px`);
    };
    const ro = new ResizeObserver(set); ro.observe(el);
    const mo = new MutationObserver(set); mo.observe(document.body, { childList: true, subtree: true });   // แถบหัวแอปถูกสร้างใหม่เมื่อเข้า/ออกจากระบบ
    set();
    return () => { ro.disconnect(); mo.disconnect(); root.classList.remove('vip-demo-active'); root.style.removeProperty('--vip-bar-h'); root.style.removeProperty('--vip-header-h'); };
  }, []);
  return (
    <div ref={bar} role="note" data-testid="vip-demo-bar" className="vip-demo-bar">
      <style>{VIP_BAR_CSS}</style>
      <div className="vip-demo-line">
        <b data-testid="vip-demo-banner" className="vip-demo-banner">{DEMO_BANNER}</b>
        <button type="button" className="vip-demo-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'ปิด' : 'รายละเอียด'}</button>
      </div>
      <div className="vip-demo-sub">
        Public Synthetic Demo{se && <> · รหัสเชิญใช้ได้ถึง <b data-testid="vip-expires">{thai(se.grant.expires_at)}</b></>}
      </div>
      {ended && <div role="alert" data-testid="vip-ended" style={{ fontWeight: 700 }}>สิทธิ์ทดลองหมดอายุหรือถูกเพิกถอนโดยเจ้าของโครงการ — ออกจากระบบแล้ว</div>}
      {open && (
        <div className="vip-demo-panel" data-testid="vip-demo-panel">
          <div data-testid="vip-demo-disclaimer">Public Synthetic Demo — {VIP_DISCLAIMER} · ไม่เชื่อมต่อระบบจริง · ข้อมูลอยู่ในเบราว์เซอร์นี้เท่านั้น · รหัสเชิญเป็นเพียงตัวกรองการใช้งานในเบราว์เซอร์ ไม่ใช่การควบคุมสิทธิ์</div>
          <div>บัญชีทดลอง (รหัสผ่าน = รหัสเชิญที่ได้รับจากเจ้าของโครงการ):</div>
          <ul style={{ margin: '2px 0 6px 18px' }}>{Object.entries(VIP_PERSONAS).map(([e, p]) => <li key={e}><span className="mono">{e}</span> — {p.label}</li>)}</ul>
          {isDir && <button type="button" className="btn small" data-testid="vip-add-staff" onClick={() => { const n = demoAddStaff(); setMsg(n ? `เพิ่มบุคลากรตัวอย่าง ${n} แล้ว — เปิดหน้าใหม่เพื่อดูรายชื่อ` : 'ทำไม่ได้'); }}>เพิ่มบุคลากรตัวอย่าง</button>}{' '}
          {se && <button type="button" className="btn small secondary" data-testid="vip-evidence" onClick={() => setEvidence(demoEvidence(build))}>แสดงบันทึกการทดลอง</button>}{' '}
          {se && !ask && <button type="button" className="btn small danger" onClick={() => setAsk(true)}>ล้างข้อมูลทดลอง</button>}
          {ask && <span> ล้างข้อมูลทดลองทั้งหมดในเครื่องนี้แล้วสร้างใหม่? <button type="button" className="btn small danger" data-testid="vip-reset" onClick={() => { resetDemo(); location.reload(); }}>ยืนยันล้าง</button> <button type="button" className="btn small secondary" onClick={() => setAsk(false)}>ยกเลิก</button></span>}
          {msg && <div role="status" style={{ marginTop: 4 }}>{msg}</div>}
          {evidence && <textarea readOnly aria-label="บันทึกการทดลอง" value={evidence} style={{ width: '100%', height: 160, marginTop: 6, fontSize: 12 }} />}
          <div className="hint" style={{ color: '#fed7aa', marginTop: 4 }}>build <span className="mono">{build}</span> · ห้ามบันทึกข้อมูลบุคคลจริงในระบบทดลอง</div>
        </div>
      )}
    </div>
  );
}

/** สไตล์ของแถบ (อยู่ใน build VIP Demo เท่านั้น · build ระบบจริงไม่มี) */
const VIP_BAR_CSS = `
.vip-demo-bar { position: sticky; top: 0; z-index: 1100; background: #9a3412; color: #fff; padding: calc(env(safe-area-inset-top) + 4px) 10px 4px; font-size: 13px; line-height: 1.35; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
.vip-demo-line { display: flex; align-items: center; gap: 8px; }
.vip-demo-banner { flex: 1; min-width: 0; font-size: 14px; }
.vip-demo-toggle { flex: none; font: inherit; font-size: 12px; font-weight: 700; color: #9a3412; background: #fff; border: 0; border-radius: 999px; padding: 4px 10px; min-height: 28px; cursor: pointer; }
.vip-demo-sub { font-size: 12px; color: #fed7aa; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.vip-demo-panel { margin-top: 6px; max-height: 55vh; overflow: auto; overscroll-behavior: contain; }
.vip-demo-active .header { top: var(--vip-bar-h, 0px); padding-top: 10px; }
html.vip-demo-active { scroll-padding-top: calc(var(--vip-bar-h, 0px) + var(--vip-header-h, 0px) + 24px); scroll-padding-bottom: 8px; }
@media (max-width: 480px) { .vip-demo-banner { font-size: 13px; } }
`;
