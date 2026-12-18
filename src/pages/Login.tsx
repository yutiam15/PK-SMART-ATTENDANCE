import { useState, type FormEvent } from 'react';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';
import { BRAND } from '../branding';

export function Login() {
  const { signOutReason } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(signOutReason);
  const [mode, setMode] = useState<'login' | 'reset'>('login');

  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); setInfo(null); setBusy(true);
    try {
      if (mode === 'login') {
        const { error } = await sb().auth.signInWithPassword({ email: email.trim(), password });
        if (error) setErr(/invalid/i.test(error.message) ? 'อีเมลหรือรหัสผ่านไม่ถูกต้อง' : /banned|suspend/i.test(error.message) ? 'บัญชีถูกระงับ กรุณาติดต่อผู้ดูแลระบบ' : error.message);
      } else {
        const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}#/set-password`;
        const { error } = await sb().auth.resetPasswordForEmail(email.trim(), { redirectTo });
        if (error) setErr(error.message);
        else setInfo('หากอีเมลนี้มีบัญชีในระบบ ท่านจะได้รับลิงก์สำหรับตั้งรหัสผ่านใหม่ทางอีเมล');
      }
    } catch (ex) {
      setErr('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาตรวจสอบอินเทอร์เน็ต');
    } finally { setBusy(false); }
  }

  return (
    <div className="card" style={{ maxWidth: 440, margin: '24px auto' }}>
      <div className="center">
        <img src={`${import.meta.env.BASE_URL}${BRAND.logoSrc}`} alt="" width={112} height={112} style={{ borderRadius: 24, background: '#fff', border: '2px solid var(--gold)', objectFit: 'contain' }} />
        <h1 style={{ marginTop: 8 }}>{BRAND.appName}</h1>
        <p className="muted" style={{ marginTop: 0 }}>ระบบลงเวลาปฏิบัติราชการและยืนยันพื้นที่<br />{BRAND.organization}</p>
      </div>
      <form onSubmit={submit} noValidate>
        <label htmlFor="email">อีเมล</label>
        <input id="email" type="email" autoComplete="username" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        {mode === 'login' && (<>
          <label htmlFor="password">รหัสผ่าน</label>
          <input id="password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </>)}
        {err && <div className="alert error" role="alert">{err}</div>}
        {info && <div className="alert info" role="status">{info}</div>}
        <button className="btn" style={{ width: '100%', marginTop: 14 }} disabled={busy || !email || (mode === 'login' && !password)}>
          {busy ? 'กำลังดำเนินการ…' : mode === 'login' ? 'เข้าสู่ระบบ' : 'ส่งลิงก์ตั้งรหัสผ่านใหม่'}
        </button>
      </form>
      <p className="center">
        <button className="btn small secondary" onClick={() => { setMode(mode === 'login' ? 'reset' : 'login'); setErr(null); }}>
          {mode === 'login' ? 'ลืมรหัสผ่าน' : 'กลับไปหน้าเข้าสู่ระบบ'}
        </button>
      </p>
      <p className="hint center">ระบบนี้ไม่เปิดให้สมัครสมาชิกเอง — บัญชีสร้างโดยผู้ดูแลระบบของหน่วยงานเท่านั้น</p>
      <p className="center"><a href={`${import.meta.env.BASE_URL}manual.html`} data-testid="login-manual">คู่มือการใช้งาน</a></p>
    </div>
  );
}
