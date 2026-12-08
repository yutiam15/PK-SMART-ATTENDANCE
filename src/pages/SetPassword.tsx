import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';

export function validatePassword(p: string): string | null {
  if (p.length < 10) return 'รหัสผ่านต้องยาวอย่างน้อย 10 ตัวอักษร';
  if (!/[A-Za-z]/.test(p) || !/[0-9]/.test(p)) return 'รหัสผ่านต้องมีทั้งตัวอักษรและตัวเลข';
  return null;
}

export function SetPassword() {
  const { clearRecovery } = useAuth();
  const nav = useNavigate();
  const [p1, setP1] = useState(''); const [p2, setP2] = useState('');
  const [err, setErr] = useState<string | null>(null); const [ok, setOk] = useState(false); const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null);
    const v = validatePassword(p1); if (v) return setErr(v);
    if (p1 !== p2) return setErr('รหัสผ่านทั้งสองช่องไม่ตรงกัน');
    setBusy(true);
    const { error } = await sb().auth.updateUser({ password: p1 });
    setBusy(false);
    if (error) setErr(error.message); else { setOk(true); setTimeout(() => { clearRecovery(); nav('/'); }, 1500); } // แสดงผลสำเร็จก่อนเข้าหน้าหลัก
  }
  return (
    <div className="card" style={{ maxWidth: 440, margin: '24px auto' }}>
      <h1>ตั้งรหัสผ่านใหม่</h1>
      <form onSubmit={submit}>
        <label htmlFor="p1">รหัสผ่านใหม่</label>
        <input id="p1" type="password" autoComplete="new-password" value={p1} onChange={(e) => setP1(e.target.value)} />
        <label htmlFor="p2">ยืนยันรหัสผ่านใหม่</label>
        <input id="p2" type="password" autoComplete="new-password" value={p2} onChange={(e) => setP2(e.target.value)} />
        <p className="hint">อย่างน้อย 10 ตัวอักษร มีทั้งตัวอักษรและตัวเลข</p>
        {err && <div className="alert error">{err}</div>}
        {ok && <div className="alert ok">ตั้งรหัสผ่านใหม่เรียบร้อย</div>}
        <button className="btn" style={{ width: '100%' }} disabled={busy}>บันทึกรหัสผ่าน</button>
      </form>
    </div>
  );
}
