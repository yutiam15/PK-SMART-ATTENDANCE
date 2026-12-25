// แถบระบบทดลอง VIP (เฉพาะ build VIP Demo): แสดงทุกหน้า · ระบุชัดว่าเป็นข้อมูลจำลอง · วันสิ้นสุดสิทธิ์ · เครื่องมือข้อมูลตัวอย่าง
import { useEffect, useState } from 'react';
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
  return (
    <div role="note" data-testid="vip-demo-bar" className="vip-demo-bar" style={{ background: '#9a3412', color: '#fff', padding: '8px 10px', fontSize: 14, lineHeight: 1.5 }}>
      <b data-testid="vip-demo-banner" style={{ fontSize: 15 }}>{DEMO_BANNER}</b>
      <div style={{ fontSize: 13 }}>
        Public Synthetic Demo — {VIP_DISCLAIMER} · ไม่เชื่อมต่อระบบจริง · ข้อมูลอยู่ในเบราว์เซอร์นี้เท่านั้น · รหัสเชิญเป็นเพียงตัวกรองการใช้งานในเบราว์เซอร์ ไม่ใช่การควบคุมสิทธิ์
        {ended && <div role="alert" data-testid="vip-ended" style={{ fontWeight: 700 }}>สิทธิ์ทดลองหมดอายุหรือถูกเพิกถอนโดยเจ้าของโครงการ — ออกจากระบบแล้ว</div>}
        {se && <> · รหัสเชิญใช้ได้ถึง <b data-testid="vip-expires">{thai(se.grant.expires_at)}</b></>}{' '}
        <button type="button" className="btn small secondary" onClick={() => setOpen(!open)} style={{ marginLeft: 4 }}>{open ? 'ปิด' : 'เครื่องมือระบบทดลอง'}</button>
      </div>
      {open && (
        <div style={{ marginTop: 6, fontSize: 13 }}>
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
