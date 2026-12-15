// แถบสภาพแวดล้อมทดสอบ (เฉพาะ build Sandbox): ระบุชัดว่าไม่ใช่ระบบจริง + บัญชีทดลอง + ส่งออกหลักฐาน + ล้างข้อมูล
import { useState } from 'react';
import { SANDBOX_USERS, sandboxExport, sandboxReset } from './backend';

export function SandboxBar() {
  const [open, setOpen] = useState(false);
  const build = `${__APP_VERSION__}+${__BUILD_ID__}`;
  function download() {
    const blob = new Blob([sandboxExport(build)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `pksa-040-sandbox-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return (
    <div role="note" data-testid="sandbox-bar" style={{ background: '#5b21b6', color: '#fff', padding: '6px 10px', fontSize: 13 }}>
      <b>SANDBOX ทดสอบคำสั่ง 040</b> — ไม่ใช่ระบบจริง · ข้อมูลสมมติ · ไม่ส่งข้อมูลออกนอกเครื่อง · build <span className="mono">{build}</span>{' '}
      <button type="button" className="btn small secondary" onClick={() => setOpen(!open)} style={{ marginLeft: 6 }}>{open ? 'ปิด' : 'เครื่องมือทดสอบ'}</button>
      {open && (
        <div style={{ marginTop: 6 }}>
          <div>บัญชีทดลอง (รหัสผ่าน {Object.values(SANDBOX_USERS)[0].password}):</div>
          <ul style={{ margin: '2px 0 6px 18px' }}>{Object.entries(SANDBOX_USERS).map(([e, u]) => <li key={e} className="mono">{e} — {u.roles.includes('DIRECTOR') ? 'ผู้อนุมัติ' : 'ผู้ปฏิบัติงาน'}</li>)}</ul>
          <button type="button" className="btn small" data-testid="sandbox-export" onClick={download}>ส่งออกบันทึกการทดสอบ (.json)</button>{' '}
          <button type="button" className="btn small danger" onClick={() => { if (confirm('ล้างข้อมูลทดสอบทั้งหมดในเครื่องนี้?')) { sandboxReset(); location.reload(); } }}>ล้างข้อมูลทดสอบ</button>
        </div>
      )}
    </div>
  );
}
