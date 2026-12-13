// จุดลงเวลาด้วยเครื่องกลางของสำนักงาน — เปิดบนแท็บเล็ต/คอมพิวเตอร์ที่ผู้อำนวยการ/ผู้ดูแลระบบตั้งไว้ (เมนู "อุปกรณ์")
// ไม่ต้องเข้าสู่ระบบ: ยืนยันด้วยกุญแจของเครื่องกลาง (ตรวจที่ Server) + รหัสบุคลากร + PIN · ไม่เก็บข้อมูลผู้ใช้ไว้ในเครื่อง
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../lib/session';
import { existingDeviceKey, KIOSK_KEY, kioskApi, kioskPunch, type DeviceResult, type KioskPosition } from '../lib/device';

const RESULT_MS = 8000;

export function Kiosk() {
  const { session, signOut } = useAuth();
  const [state, setState] = useState<'checking' | 'ready' | 'not-registered' | 'disabled' | 'error'>('checking');
  const [mode, setMode] = useState('');
  const [label, setLabel] = useState('');
  const [info, setInfo] = useState('');
  const [now, setNow] = useState(new Date());
  const [pos, setPos] = useState<KioskPosition | null>(null);
  const [posErr, setPosErr] = useState('');
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<(DeviceResult & { name?: string; event_type?: string; event?: { server_timestamp?: string; reference_no?: string } | null }) | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => { const t = window.setInterval(() => setNow(new Date()), 1000); return () => window.clearInterval(t); }, []);
  useEffect(() => {
    (async () => {
      const spki = await existingDeviceKey(KIOSK_KEY);
      if (!spki) { setState('not-registered'); return; }
      const o = await kioskApi<DeviceResult & { label?: string; mode?: string }>('options', { kiosk_public_key: spki });
      if (o.ok) { setLabel(o.label ?? ''); setMode(o.mode ?? ''); setState('ready'); }
      else if (o.code === 'KIOSK_DISABLED') { setInfo(o.message ?? ''); setState('disabled'); }
      else if (o.code === 'KIOSK_NOT_REGISTERED' || o.code === 'KIOSK_REVOKED') { setInfo(o.message ?? ''); setState('not-registered'); }
      else { setInfo(o.message ?? 'ติดต่อระบบไม่ได้'); setState('error'); }
    })();
  }, []);
  useEffect(() => {
    if (state !== 'ready' || !('geolocation' in navigator)) return;
    const id = navigator.geolocation.watchPosition(
      (p) => { setPos({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy: p.coords.accuracy, timestamp: new Date(p.timestamp).toISOString() }); setPosErr(''); },
      (e) => setPosErr(e.code === e.PERMISSION_DENIED ? 'เครื่องกลางไม่ได้อนุญาตตำแหน่งที่ตั้ง — ผู้ดูแลต้องเปิดสิทธิ์ตำแหน่งให้เบราว์เซอร์นี้' : 'ยังหาตำแหน่งของเครื่องกลางไม่ได้'),
      { enableHighAccuracy: true, maximumAge: 30000, timeout: 30000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [state]);

  async function punch(eventType: 'CHECK_IN' | 'CHECK_OUT') {
    if (!pos) { setResult({ ok: false, code: 'LOCATION_UNAVAILABLE', message: posErr || 'ยังไม่ได้รับตำแหน่งของเครื่องกลาง กรุณารอสักครู่' }); return; }
    setBusy(true); window.clearTimeout(timer.current);
    const r = await kioskPunch(code.trim(), pin, eventType, pos);
    setBusy(false); setPin(''); if (r.ok) setCode('');
    setResult(r);
    timer.current = window.setTimeout(() => setResult(null), RESULT_MS);
  }

  const time = now.toLocaleTimeString('th-TH', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Bangkok' });
  const date = now.toLocaleDateString('th-TH', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Bangkok' });
  return (
    <section className="card kiosk" style={{ maxWidth: 560, margin: '0 auto', textAlign: 'center' }}>
      <h1>จุดลงเวลา{label ? ` — ${label}` : ''}</h1>
      <div style={{ fontSize: '2.6rem', fontWeight: 700 }} aria-label="เวลาปัจจุบัน">{time}</div>
      <p className="hint">{date}</p>
      {session && <div className="alert warn" role="alert">เครื่องนี้ยังเข้าสู่ระบบด้วยบัญชีบุคคลค้างอยู่ — ต้องออกจากระบบก่อน จึงจะเปิดให้บุคลากรลงเวลาได้ (ห้ามใช้บัญชีผู้ดูแลค้างไว้บนเครื่องกลาง) <button className="btn small" onClick={() => signOut()}>ออกจากระบบ</button></div>}
      {state === 'checking' && <p className="hint">กำลังตรวจสอบเครื่องกลาง…</p>}
      {state === 'error' && <div className="alert error" role="alert">{info}</div>}
      {state === 'disabled' && <div className="alert warn" role="alert" data-testid="kiosk-disabled">{info || 'ยังไม่เปิดใช้จุดลงเวลาเครื่องกลาง'} — กรุณาลงเวลาด้วยโทรศัพท์ตามปกติ</div>}
      {state === 'not-registered' && <div className="alert warn" role="alert" data-testid="kiosk-not-registered">{info || 'เครื่องนี้ยังไม่ได้ตั้งเป็นจุดลงเวลา'} — ผู้อำนวยการ/ผู้ดูแลระบบเข้าสู่ระบบบนเครื่องนี้ แล้วตั้งค่าที่เมนู “อุปกรณ์” ▸ จุดลงเวลาเครื่องกลาง</div>}
      {state === 'ready' && !session && <>
        {mode === 'PILOT' && <p className="badge tone-warning" aria-label="ทดลองนำร่อง">ทดลองนำร่อง — เฉพาะบุคลากรที่ได้รับเลือก</p>}
        <p className="hint" aria-label="สถานะตำแหน่ง">{pos ? `ตำแหน่งเครื่องกลาง ±${Math.round(pos.accuracy)} ม.` : posErr || 'กำลังหาตำแหน่งของเครื่องกลาง…'}</p>
        {result && <div className={`alert ${result.ok ? 'ok' : 'error'}`} role="status" data-testid="kiosk-result" data-code={result.code ?? ''} style={{ fontSize: '1.15rem' }}>
          {result.ok ? <>✔ {result.name} — {result.event_type === 'CHECK_OUT' ? 'ลงเวลาออก' : 'ลงเวลาเข้า'} {result.event?.server_timestamp ? new Date(result.event.server_timestamp).toLocaleTimeString('th-TH', { timeZone: 'Asia/Bangkok' }) : ''}
            {result.event?.reference_no ? <div className="hint">เลขอ้างอิง {result.event.reference_no}</div> : null}</> : <>{result.message ?? 'ลงเวลาไม่สำเร็จ'}</>}
        </div>}
        <form onSubmit={(e) => e.preventDefault()} style={{ display: 'grid', gap: 10, marginTop: 12 }}>
          <input aria-label="รหัสบุคลากร" placeholder="รหัสบุคลากร" autoComplete="off" autoCapitalize="characters" maxLength={32} value={code} onChange={(e) => setCode(e.target.value)} style={{ fontSize: '1.3rem', textAlign: 'center' }} />
          <input aria-label="PIN 6 หลัก" placeholder="PIN 6 หลัก" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} style={{ fontSize: '1.3rem', textAlign: 'center', letterSpacing: '0.4em' }} />
          <div className="row" style={{ justifyContent: 'center' }}>
            <button type="button" className="btn" disabled={busy || !code.trim() || pin.length !== 6} onClick={() => punch('CHECK_IN')}>ลงเวลาเข้า</button>
            <button type="button" className="btn secondary" disabled={busy || !code.trim() || pin.length !== 6} onClick={() => punch('CHECK_OUT')}>ลงเวลาออก</button>
          </div>
        </form>
        <p className="hint" style={{ marginTop: 12 }}>ใช้รหัสบุคลากรและ PIN ของท่านเองเท่านั้น · ตั้ง PIN ได้ที่เมนู “อุปกรณ์” ในแอป · ทุกการลงเวลาถูกบันทึกว่าทำที่เครื่องกลางนี้</p>
      </>}
    </section>
  );
}
