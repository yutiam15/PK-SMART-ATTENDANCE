import { useEffect, useState, type FormEvent } from 'react';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';

/** ยืนยันตัวตนขั้นที่สองหลังเข้าสู่ระบบ — บัญชีที่ตั้ง MFA แล้วต้องกรอกรหัส 6 หลักก่อนใช้งาน (Session ระดับ aal2) */
export function MfaChallenge() {
  const { signOut, refreshMfa } = useAuth();
  const [factors, setFactors] = useState<{ id: string; friendly_name?: string }[]>([]);
  const [factorId, setFactorId] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void sb().auth.mfa.listFactors().then(({ data }) => {
      const v = (data?.totp ?? []).filter((f) => f.status === 'verified');
      setFactors(v); setFactorId(v[0]?.id ?? '');
    });
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const { data: ch, error: e1 } = await sb().auth.mfa.challenge({ factorId });
      if (e1) { setErr('ขอรหัสยืนยันไม่สำเร็จ กรุณาลองใหม่'); return; }
      const { error } = await sb().auth.mfa.verify({ factorId, challengeId: ch.id, code: code.trim() });
      if (error) { setErr('รหัสยืนยันไม่ถูกต้องหรือหมดเวลา — ตรวจเวลาในโทรศัพท์ให้ตรง แล้วกรอกรหัสใหม่'); setCode(''); return; }
      await refreshMfa();
    } finally { setBusy(false); }
  }
  return (
    <div className="card" style={{ maxWidth: 440, margin: '24px auto' }}>
      <h1>ยืนยันตัวตนสองขั้น (MFA)</h1>
      <p className="muted">เปิดแอป Authenticator แล้วกรอกรหัส 6 หลักของบัญชี PK Smart Attendance</p>
      <form onSubmit={submit}>
        {factors.length > 1 && (<>
          <label htmlFor="factor">อุปกรณ์</label>
          <select id="factor" value={factorId} onChange={(e) => setFactorId(e.target.value)}>
            {factors.map((f, i) => <option key={f.id} value={f.id}>{f.friendly_name || `อุปกรณ์ที่ ${i + 1}`}{i === 0 ? ' (หลัก)' : ' (สำรอง)'}</option>)}
          </select>
        </>)}
        <label htmlFor="otp">รหัส 6 หลัก</label>
        <input id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
        {err && <div className="alert error" role="alert">{err}</div>}
        <button className="btn" style={{ width: '100%', marginTop: 14 }} disabled={busy || code.length !== 6 || !factorId}>{busy ? 'กำลังตรวจสอบ…' : 'ยืนยัน'}</button>
      </form>
      <p className="hint">โทรศัพท์หาย: ใช้อุปกรณ์สำรองที่ตั้งไว้ หรือติดต่อผู้ดูแลระบบ</p>
      <p className="center"><button className="btn small secondary" onClick={() => signOut()}>ออกจากระบบ</button></p>
    </div>
  );
}
