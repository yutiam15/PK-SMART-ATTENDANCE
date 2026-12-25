import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';
import { ROLE_LABEL } from '../lib/labels';
import { validatePassword } from './SetPassword';
import { fetchServerVersion } from '../lib/pwa';
import { InstallCard } from '../components/InstallApp';
import { BRAND, VIP_DISCLAIMER } from '../branding';

export function Account() {
  const { status, signOut, hasRole, session } = useAuth();
  const [p1, setP1] = useState(''); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [factors, setFactors] = useState<{ id: string; status: string; friendly_name?: string }[]>([]);
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [serverVer, setServerVer] = useState<string | null>(null);
  const privileged = hasRole('DIRECTOR') || hasRole('SYSTEM_ADMIN');

  const loadFactors = async () => {
    const { data } = await sb().auth.mfa.listFactors();
    setFactors((data?.totp ?? []) as any);
  };
  useEffect(() => { void loadFactors(); void fetchServerVersion().then(setServerVer); }, []);

  async function changePassword() {
    const v = validatePassword(p1); if (v) return setMsg({ ok: false, t: v });
    const { error } = await sb().auth.updateUser({ password: p1 });
    setMsg(error ? { ok: false, t: error.message } : { ok: true, t: 'เปลี่ยนรหัสผ่านเรียบร้อย' }); setP1('');
  }
  async function startEnroll() {
    const { data, error } = await sb().auth.mfa.enroll({ factorType: 'totp', friendlyName: `PK-SA ${new Date().toISOString().slice(0, 19).replace('T', ' ')}` });
    if (error) return setMsg({ ok: false, t: error.message });
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret });
  }
  async function verify(factorId: string) {
    const { data: ch, error: e1 } = await sb().auth.mfa.challenge({ factorId });
    if (e1) return setMsg({ ok: false, t: e1.message });
    const { error } = await sb().auth.mfa.verify({ factorId, challengeId: ch.id, code: code.trim() });
    if (error) return setMsg({ ok: false, t: 'รหัสยืนยันไม่ถูกต้อง' });
    setMsg({ ok: true, t: 'ยืนยัน MFA เรียบร้อย (Session ระดับ aal2)' }); setEnroll(null); setCode(''); void loadFactors();
  }
  const aal = (() => { try { return JSON.parse(atob((session?.access_token ?? '').split('.')[1] ?? '')).aal; } catch { return null; } })();
  const verified = factors.find((f) => f.status === 'verified');

  return (
    <>
      <section className="card">
        <h1>บัญชีของฉัน</h1>
        {status && (
          <dl className="kv">
            <dt>ชื่อ–นามสกุล</dt><dd>{status.profile.first_name} {status.profile.last_name}</dd>
            <dt>รหัสบุคลากร</dt><dd>{status.profile.employee_code}</dd>
            <dt>ตำแหน่ง</dt><dd>{status.profile.position ?? '–'}</dd>
            <dt>กลุ่ม</dt><dd>{status.profile.work_group ?? '–'}</dd>
            <dt>บทบาท</dt><dd>{status.roles.map((r) => ROLE_LABEL[r] ?? r).join(', ')}</dd>
            <dt>อีเมล</dt><dd>{session?.user.email}</dd>
          </dl>
        )}
        <p><Link to="/privacy">ประกาศความเป็นส่วนตัว</Link></p>
        <button className="btn danger" onClick={() => signOut()} data-testid="logout">ออกจากระบบ</button>
      </section>
      <section className="card">
        <h2>เปลี่ยนรหัสผ่าน</h2>
        <input type="password" autoComplete="new-password" placeholder="รหัสผ่านใหม่ (อย่างน้อย 10 ตัว มีตัวอักษรและตัวเลข)" value={p1} onChange={(e) => setP1(e.target.value)} />
        <button className="btn" style={{ marginTop: 8 }} onClick={changePassword} disabled={!p1}>บันทึกรหัสผ่านใหม่</button>
      </section>
      <section className="card">
        <h2>การยืนยันตัวตนสองขั้น (MFA){privileged && <span className="badge tone-gold" style={{ marginLeft: 8 }}>แนะนำสำหรับผู้บริหาร/ผู้ดูแลระบบ</span>}</h2>
        <p className="muted">ระดับ Session ปัจจุบัน: <b>{aal ?? '–'}</b>{status?.settings.require_mfa_for_privileged && privileged && aal !== 'aal2' && ' — หน่วยงานบังคับ MFA: กรุณายืนยันรหัสเพื่อใช้สิทธิ์ผู้บริหาร/ผู้ดูแลระบบ'}</p>
        {verified && (
          <div className="row">
            <span className="badge tone-success" data-testid="mfa-count">เปิดใช้ MFA แล้ว ({factors.filter((f) => f.status === 'verified').length} อุปกรณ์)</span>
            {aal !== 'aal2' && (<>
              <input inputMode="numeric" maxLength={6} placeholder="รหัส 6 หลักจากแอป Authenticator" value={code} onChange={(e) => setCode(e.target.value)} />
              <button className="btn small" onClick={() => verify(verified.id)}>ยืนยัน</button>
            </>)}
          </div>
        )}
        {verified && aal === 'aal2' && !enroll && factors.filter((f) => f.status === 'verified').length < 2 && (
          <p className="hint">แนะนำ: เพิ่มแอป Authenticator บน<b>อุปกรณ์เครื่องที่สอง</b> (เช่น แท็บเล็ต) เป็นวิธีกู้คืน หากโทรศัพท์หาย
            <button className="btn small secondary" style={{ marginLeft: 8 }} onClick={startEnroll}>เพิ่มอุปกรณ์สำรอง</button></p>
        )}
        {enroll ? (
          <div>
            <p>สแกน QR ด้วยแอป Authenticator (เช่น Google Authenticator, Microsoft Authenticator) แล้วกรอกรหัส 6 หลัก</p>
            <img src={enroll.qr} alt="QR สำหรับ MFA" width={180} height={180} />
            <p className="hint mono">รหัสลับ (กรณีสแกนไม่ได้): {enroll.secret}</p>
            <div className="row"><input inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value)} placeholder="รหัส 6 หลัก" />
              <button className="btn small" onClick={() => verify(enroll.id)}>ยืนยัน</button></div>
          </div>
        ) : !verified && <button className="btn secondary" onClick={startEnroll}>เปิดใช้ MFA</button>}
      </section>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`}>{msg.t}</div>}
      <section className="card">
        <h2>เกี่ยวกับโปรแกรม</h2>
        {import.meta.env.VITE_APP_ENV === 'vipdemo' && <p data-testid="vip-about">Public Synthetic Demo · พัฒนาโดย {BRAND.developer}<br />{VIP_DISCLAIMER}</p>}
        <p>เวอร์ชันที่ใช้อยู่: <b>{__APP_VERSION__}+{__BUILD_ID__}</b> · เวอร์ชันล่าสุดบนเซิร์ฟเวอร์: <b>{serverVer ?? 'ตรวจสอบไม่ได้'}</b></p>
        {serverVer && serverVer !== `${__APP_VERSION__}+${__BUILD_ID__}` && (
          <button className="btn gold" onClick={() => window.location.reload()}>โหลดเวอร์ชันใหม่</button>
        )}
      </section>
      <InstallCard />
    </>
  );
}
