import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../lib/session';
import { deviceApi, deviceStatus, deviceSupport, registerThisDevice, registerThisKiosk, type DeviceResult, type DeviceStatus } from '../lib/device';
import { thaiDateTime } from '../lib/thaiDate';

const MODE_TEXT: Record<string, [string, string]> = {
  OFF: ['ปิด', 'ยังไม่ตรวจอุปกรณ์ — ลงเวลาได้ตามเดิม'],
  MONITOR: ['เฝ้าระวัง', 'ตรวจอุปกรณ์และบันทึกความผิดปกติ แต่ยังไม่ปฏิเสธการลงเวลา (ใช้ช่วงลงทะเบียนเครื่อง)'],
  ENFORCE: ['บังคับใช้', 'ลงเวลาได้เฉพาะจากโทรศัพท์ที่อนุมัติแล้ว + ปลดล็อกเครื่องยืนยันตัวตน'],
};
const STATUS_TEXT: Record<string, [string, string]> = {
  ACTIVE: ['ใช้งานได้', 'success'], PENDING: ['รออนุมัติ', 'warning'], REJECTED: ['ไม่อนุมัติ', 'danger'], REVOKED: ['ยกเลิก/ระงับแล้ว', 'neutral'],
};
const EVENT_TEXT: Record<string, string> = {
  ACCOUNT_SWITCH_BLOCKED: 'สลับบัญชีบนเครื่องของผู้อื่น (ปฏิเสธ)', ACCOUNT_SWITCH_SEEN: 'เข้าสู่ระบบบนเครื่องของผู้อื่น',
  DEVICE_OWNED_BY_OTHER: 'ลงทะเบียนเครื่องของผู้อื่น (ปฏิเสธ)', UNREGISTERED_DEVICE: 'ลงเวลาจากเครื่อง/เบราว์เซอร์ที่ไม่ได้ลงทะเบียน',
  DEVICE_SIGNATURE_INVALID: 'ลายมือชื่อเครื่องไม่ถูกต้อง (อาจคัดลอกข้อมูล)', CHECK_SIGN_COUNT_REPLAY: 'Passkey อาจถูกโคลน',
  CHALLENGE_INVALID: 'ส่งคำขอยืนยันซ้ำ/หมดอายุ', NO_DEVICE_PASS: 'ลงเวลาโดยไม่ผ่านการตรวจ (โหมดเฝ้าระวัง)',
  KIOSK_PUNCH: 'ลงเวลาที่เครื่องกลาง', KIOSK_PIN_FAILED: 'เครื่องกลาง: PIN/รหัสบุคลากรไม่ถูกต้อง', KIOSK_PIN_LOCKED: 'เครื่องกลาง: PIN ถูกล็อก',
  KIOSK_THROTTLED: 'เครื่องกลาง: ใส่ PIN ผิดถี่ผิดปกติ (พักการใช้งาน)', KIOSK_SIGNATURE_INVALID: 'เครื่องกลาง: ลายมือชื่อไม่ถูกต้อง',
  KIOSK_REGISTERED: 'ตั้งจุดลงเวลาเครื่องกลาง', KIOSK_REVOKED: 'ระงับจุดลงเวลาเครื่องกลาง', KIOSK_PIN_SET: 'ตั้ง/เปลี่ยน PIN เครื่องกลาง',
  KIOSK_PIN_CLEARED: 'ยกเลิก PIN เครื่องกลาง', KIOSK_PIN_UNLOCKED: 'ปลดล็อก PIN เครื่องกลาง',
  KIOSK_KEY_AS_PHONE: 'ลงทะเบียนเครื่องกลางเป็นโทรศัพท์ส่วนตัว (ปฏิเสธ)', PHONE_AS_KIOSK: 'ตั้งโทรศัพท์บุคลากรเป็นเครื่องกลาง (ปฏิเสธ)',
  DEVICE_CHECK_PASSED: 'ยืนยันอุปกรณ์ผ่าน', DEVICE_REGISTER_REQUESTED: 'ขอลงทะเบียนเครื่อง', DEVICE_CHANGE_REQUESTED: 'ขอเปลี่ยนเครื่อง',
  DEVICE_APPROVED: 'อนุมัติเครื่อง', DEVICE_CHANGE_APPROVED: 'อนุมัติเปลี่ยนเครื่อง', DEVICE_REJECTED: 'ไม่อนุมัติเครื่อง',
  DEVICE_REVOKED: 'ระงับเครื่อง', DEVICE_REPORTED_LOST: 'แจ้งเครื่องสูญหาย', MODE_CHANGED: 'เปลี่ยนโหมด', NO_ACTIVE_DEVICE: 'ไม่มีเครื่องที่อนุมัติ',
  DEVICE_PENDING: 'ใช้เครื่องที่รออนุมัติ', DEVICE_REVOKED_USE: 'ใช้เครื่องที่ถูกระงับ', CREDENTIAL_MISMATCH: 'Passkey ไม่ตรง',
};
const SUSPICIOUS = new Set(['ACCOUNT_SWITCH_BLOCKED', 'ACCOUNT_SWITCH_SEEN', 'DEVICE_OWNED_BY_OTHER', 'UNREGISTERED_DEVICE', 'DEVICE_SIGNATURE_INVALID',
  'CHECK_SIGN_COUNT_REPLAY', 'CHALLENGE_INVALID', 'NO_DEVICE_PASS', 'CREDENTIAL_MISMATCH', 'DEVICE_REVOKED', 'DEVICE_PENDING',
  'KIOSK_PIN_FAILED', 'KIOSK_PIN_LOCKED', 'KIOSK_THROTTLED', 'KIOSK_SIGNATURE_INVALID', 'KIOSK_KEY_AS_PHONE', 'PHONE_AS_KIOSK']);
const Badge = ({ s }: { s: string }) => <span className={`badge tone-${STATUS_TEXT[s]?.[1] ?? 'neutral'}`}>{STATUS_TEXT[s]?.[0] ?? s}</span>;

export function Devices() {
  const { status } = useAuth();
  const me = status?.profile.id ?? '';
  const [st, setSt] = useState<DeviceStatus | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [label, setLabel] = useState('');
  const [tick, setTick] = useState(0);
  const support = deviceSupport();

  useEffect(() => { deviceStatus().then(setSt); }, [tick]);
  const show = (r: DeviceResult, okText?: string) => { setMsg({ ok: r.ok, t: (r.ok ? okText ?? r.message : r.message) ?? (r.ok ? 'สำเร็จ' : 'ไม่สำเร็จ') }); setTick((x) => x + 1); };

  const active = st?.devices?.find((d) => d.status === 'ACTIVE');
  const pending = st?.devices?.find((d) => d.status === 'PENDING');
  const thisText: Record<string, string> = {
    ACTIVE: 'เครื่องนี้คือโทรศัพท์ที่ลงทะเบียนของท่าน ✔', PENDING: 'เครื่องนี้รอผู้มีอำนาจอนุมัติ', REVOKED: 'เครื่องนี้ถูกยกเลิก/ระงับแล้ว',
    REJECTED: 'คำขอของเครื่องนี้ไม่ได้รับอนุมัติ', OTHER_USER: 'เครื่องนี้ลงทะเบียนกับบุคลากรอื่นแล้ว — ใช้ลงเวลาของท่านไม่ได้',
    UNKNOWN: 'เครื่อง/เบราว์เซอร์นี้ยังไม่ได้ลงทะเบียน',
  };

  async function register() {
    setBusy(true); setMsg(null);
    const r = await registerThisDevice(me, label || 'โทรศัพท์ของฉัน');
    setBusy(false); show(r);
  }

  return (
    <>
      <section className="card">
        <h1>อุปกรณ์ลงเวลาของฉัน</h1>
        {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.t}</div>}
        {!st ? <p className="hint">กำลังตรวจสอบ…</p> : !st.ok ? <div className="alert warn">{st.message}</div> : <>
          <p>โหมดของหน่วยงาน: <b>{MODE_TEXT[st.mode ?? 'OFF']?.[0]}</b> — <span className="hint">{MODE_TEXT[st.mode ?? 'OFF']?.[1]}</span></p>
          <div className={`alert ${st.this_device === 'ACTIVE' ? 'ok' : st.this_device === 'OTHER_USER' ? 'error' : 'info'}`} role="note" aria-label="สถานะเครื่องนี้">{thisText[st.this_device ?? 'UNKNOWN']}</div>
          {active && <p>โทรศัพท์ที่ใช้งาน: <b>{active.label ?? 'โทรศัพท์'}</b> <Badge s="ACTIVE" /> <span className="hint">รหัสอ้างอิง {active.device_ref}</span></p>}
          {pending && <p>คำขอรออนุมัติ: <b>{pending.label ?? 'โทรศัพท์'}</b> <Badge s="PENDING" /> <span className="hint">{pending.replaces_device_id ? '(ขอเปลี่ยนเครื่อง — เครื่องเดิมใช้ได้จนกว่าจะอนุมัติ)' : ''}</span>
            <button className="btn small secondary" onClick={async () => show(await deviceApi('cancel-pending'))}>ยกเลิกคำขอ</button></p>}
          {!support.ok && <div className="alert warn">{support.reason}</div>}
          {support.ok && st.this_device !== 'ACTIVE' && st.this_device !== 'PENDING' && st.this_device !== 'OTHER_USER' && (
            <div>
              <h2>{active ? 'ขอเปลี่ยนเป็นเครื่องนี้' : 'ลงทะเบียนเครื่องนี้'}</h2>
              <ol className="hint">
                <li>ใช้โทรศัพท์ของท่านเอง และเปิดจากแอปที่ติดตั้งบนหน้าจอหลัก (ใช้แอปเดียวกันทุกครั้ง)</li>
                <li>เมื่อกดปุ่ม โทรศัพท์จะขอให้ปลดล็อก (ลายนิ้วมือ ใบหน้า หรือรหัสเครื่อง) — ข้อมูลชีวมิติไม่ถูกส่งมาที่ระบบ</li>
                <li>รอผู้อำนวยการ/ผู้ดูแลระบบอนุมัติ {active ? '— เมื่ออนุมัติแล้วเครื่องเดิมจะถูกยกเลิกอัตโนมัติ' : ''}</li>
              </ol>
              <input placeholder="ชื่อเรียกเครื่อง เช่น Samsung A54" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} aria-label="ชื่อเรียกเครื่อง" />
              <button className="btn" style={{ marginTop: 8 }} disabled={busy} onClick={register}>{busy ? 'กำลังลงทะเบียน…' : active ? 'ขอเปลี่ยนเป็นเครื่องนี้' : 'ลงทะเบียนเครื่องนี้'}</button>
            </div>
          )}
          {active && <p style={{ marginTop: 12 }}>
            <button className="btn small danger" onClick={async () => { if (window.confirm('ระงับโทรศัพท์เครื่องเดิมทันที? (ใช้เมื่อเครื่องหาย/เสีย — ต้องลงทะเบียนเครื่องใหม่และรออนุมัติ)')) show(await deviceApi('report-lost')); }}>แจ้งเครื่องหาย/เสีย (ระงับทันที)</button>
          </p>}
          <p className="hint">หากลงเวลาไม่ได้เพราะเครื่องหาย เสีย หรือระบบขัดข้อง ให้ยื่น “คำขอลงเวลาด้วยเหตุจำเป็น” ที่เมนูคำขอแก้ไข (ผู้อำนวยการพิจารณาและตรวจสอบย้อนหลังได้)</p>
        </>}
      </section>
      {st?.ok && st.kiosk?.eligible && <KioskPinCard pin={st.kiosk_pin} onDone={show} />}
      {st?.approver && <DeviceAdmin me={me} refresh={tick} thisKiosk={st.this_kiosk ?? null} onChange={() => setTick((x) => x + 1)} />}
    </>
  );
}

interface AdminData extends DeviceResult {
  mode: string; me: string;
  kiosks: { id: string; label: string; status: string; device_ref: string; registered_at: string; registered_by: string; last_used_at: string | null }[];
  kiosk_pins: { user_id: string; locked: boolean; updated_at: string }[];
  kiosk_settings?: { mode: 'OFF' | 'PILOT' | 'ALL'; pilot_user_ids: string[] };
  devices: { id: string; user_id: string; status: string; label: string | null; platform: string | null; device_ref: string; backup_eligible: boolean; requested_at: string; replaces_device_id: string | null; revoke_reason: string | null; last_used_at: string | null }[];
  events: { user_id: string | null; related_user_id?: string | null; event_type: string; result: string; reason?: string | null; device_ref?: string | null; created_at: string }[];
  people: { id: string; first_name: string; last_name: string }[];
}
function KioskPinCard({ pin, onDone }: { pin?: { set: boolean; locked: boolean; updated_at?: string }; onDone: (r: DeviceResult) => void }) {
  const [a, setA] = useState(''); const [b, setB] = useState(''); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  async function save() {
    setErr('');
    if (!/^\d{6}$/.test(a)) return setErr('PIN ต้องเป็นตัวเลข 6 หลัก');
    if (a !== b) return setErr('PIN ทั้งสองช่องไม่ตรงกัน');
    setBusy(true); const r = await deviceApi('kiosk-pin-set', { pin: a }); setBusy(false);
    if (!r.ok) return setErr(r.message ?? 'ตั้ง PIN ไม่สำเร็จ');
    setA(''); setB(''); onDone(r);
  }
  return (
    <section className="card">
      <h2>PIN สำหรับจุดลงเวลาเครื่องกลาง</h2>
      <p className="hint">ใช้เมื่อลงเวลาที่เครื่องกลางของสำนักงาน (แทนโทรศัพท์ส่วนตัว) ด้วยรหัสบุคลากร + PIN · ห้ามบอก PIN แก่ผู้อื่น — การลงเวลาด้วย PIN ของท่านถือเป็นการลงเวลาของท่าน</p>
      <p>สถานะ: <b>{pin?.set ? (pin.locked ? 'ถูกล็อกชั่วคราว (ใส่ผิดหลายครั้ง)' : 'ตั้งแล้ว') : 'ยังไม่ได้ตั้ง'}</b>{pin?.updated_at ? <span className="hint"> · ปรับล่าสุด {thaiDateTime(pin.updated_at)}</span> : null}</p>
      {err && <div className="alert error" role="alert">{err}</div>}
      <div className="row">
        <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} placeholder="PIN 6 หลัก" aria-label="PIN ใหม่" value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ''))} />
        <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={6} placeholder="ยืนยัน PIN" aria-label="ยืนยัน PIN ใหม่" value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ''))} />
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <button className="btn" disabled={busy} onClick={save}>{pin?.set ? 'เปลี่ยน PIN' : 'ตั้ง PIN'}</button>
        {pin?.set && <button className="btn secondary" onClick={async () => { if (window.confirm('ยกเลิก PIN เครื่องกลาง? (จะลงเวลาที่เครื่องกลางไม่ได้จนกว่าจะตั้งใหม่)')) onDone(await deviceApi('kiosk-pin-clear')); }}>ยกเลิก PIN</button>}
      </div>
      <p className="hint">ห้ามใช้เลขซ้ำ (เช่น 111111) หรือเลขเรียง (เช่น 123456) · ใส่ผิด 5 ครั้งจะล็อก 15 นาที</p>
    </section>
  );
}

const KIOSK_MODE_TEXT: Record<string, string> = { OFF: 'ปิด (ยังไม่เปิดใช้)', PILOT: 'ทดลองนำร่อง (เฉพาะผู้ที่เลือก)', ALL: 'เปิดใช้ทุกคน' };
function KioskSettingsForm({ value, people, onSave }: { value: { mode: string; pilot_user_ids: string[] }; people: { id: string; first_name: string; last_name: string }[]; onSave: (b: Record<string, unknown>) => void }) {
  const [mode, setMode] = useState(value.mode);
  const [pilot, setPilot] = useState<string[]>(value.pilot_user_ids);
  const changed = mode !== value.mode || JSON.stringify([...pilot].sort()) !== JSON.stringify([...value.pilot_user_ids].sort());
  return (
    <fieldset aria-label="การเปิดใช้เครื่องกลาง" style={{ marginBottom: 12 }}>
      <legend>การเปิดใช้: <b>{KIOSK_MODE_TEXT[value.mode]}</b></legend>
      <div className="row">{(['OFF', 'PILOT', 'ALL'] as const).map((m) => <label key={m}><input type="radio" name="kiosk-mode" checked={mode === m} onChange={() => setMode(m)} /> {KIOSK_MODE_TEXT[m]}</label>)}</div>
      {mode === 'PILOT' && <div aria-label="ผู้ทดลองนำร่อง"><p className="hint">เลือกบุคลากรที่ทดลองนำร่อง (แนะนำ 2–3 คน)</p>
        {people.map((p) => <label key={p.id} style={{ display: 'inline-block', marginRight: 12 }}><input type="checkbox" checked={pilot.includes(p.id)} onChange={(e) => setPilot((x) => e.target.checked ? [...x, p.id] : x.filter((y) => y !== p.id))} /> {p.first_name} {p.last_name}</label>)}</div>}
      <button className="btn small" disabled={!changed || (mode === 'PILOT' && pilot.length === 0)} onClick={() => {
        if (mode === 'ALL' && !window.confirm('เปิดใช้จุดลงเวลาเครื่องกลางกับบุคลากรทุกคน? (ควรทำหลังทดลองนำร่องผ่านและได้รับอนุมัติแล้วเท่านั้น)')) return;
        onSave({ mode, pilot_user_ids: mode === 'PILOT' ? pilot : [] });
      }}>บันทึกการเปิดใช้</button>
    </fieldset>
  );
}

function DeviceAdmin({ me, refresh, thisKiosk, onChange }: { me: string; refresh: number; thisKiosk: string | null; onChange: () => void }) {
  const [d, setD] = useState<AdminData | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [onlySuspicious, setOnlySuspicious] = useState(true);
  const [tick, setTick] = useState(0);
  const [kioskLabel, setKioskLabel] = useState('');
  const { signOut } = useAuth();
  useEffect(() => { deviceApi<AdminData>('admin-list', { days: 30 }).then(setD); }, [tick, refresh]);
  const who = (id?: string | null) => { const p = d?.people.find((x) => x.id === id); return p ? `${p.first_name} ${p.last_name}` : '–'; };
  const act = async (action: string, body: Record<string, unknown>) => { const r = await deviceApi(action, body); setMsg({ ok: r.ok, t: r.message ?? (r.ok ? 'สำเร็จ' : 'ไม่สำเร็จ') }); setTick((x) => x + 1); onChange(); };
  const summary = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of d?.events ?? []) if (SUSPICIOUS.has(e.event_type)) m.set(e.event_type, (m.get(e.event_type) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [d]);
  if (!d) return null;
  if (!d.ok) return <section className="card"><div className="alert error">{d.message}</div></section>;
  const pending = d.devices.filter((x) => x.status === 'PENDING');
  const active = d.devices.filter((x) => x.status === 'ACTIVE');
  const enrolled = new Set(active.map((x) => x.user_id));
  const events = onlySuspicious ? d.events.filter((e) => SUSPICIOUS.has(e.event_type)) : d.events;
  return (
    <>
      <section className="card">
        <h1>อนุมัติอุปกรณ์ {pending.length > 0 && <span className="badge tone-warning">{pending.length} คำขอ</span>}</h1>
        {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.t}</div>}
        <p className="hint">ควรอนุมัติเมื่อเห็นบุคลากรถือโทรศัพท์ของตนเองต่อหน้า (ระบบระบุ “ตัวเครื่อง” จริงไม่ได้ 100% ผ่านเว็บแอป)</p>
        {pending.length === 0 ? <p className="hint">ไม่มีคำขอรออนุมัติ</p> : pending.map((x) => (
          <div key={x.id} className="card" role="group" aria-label={`คำขออุปกรณ์ของ ${who(x.user_id)}`} style={{ margin: '8px 0', padding: 12 }}>
            <b>{who(x.user_id)}</b> · {x.label ?? 'โทรศัพท์'} ({x.platform ?? '–'}) · รหัส {x.device_ref} · {thaiDateTime(x.requested_at)}
            {x.replaces_device_id && <div className="hint">ขอเปลี่ยนเครื่อง — อนุมัติแล้วเครื่องเดิมจะถูกยกเลิก</div>}
            {x.backup_eligible && <div className="hint">Passkey ชนิดซิงก์ข้ามอุปกรณ์ได้ (ระบบใช้กุญแจประจำเครื่องผูกตัวเครื่องแทน)</div>}
            <div className="row" style={{ marginTop: 8 }}>
              <button className="btn" disabled={x.user_id === me} onClick={() => act('decide', { device_id: x.id, approve: true })}>อนุมัติ</button>
              <button className="btn danger" disabled={x.user_id === me} onClick={() => act('decide', { device_id: x.id, approve: false })}>ไม่อนุมัติ</button>
              {x.user_id === me && <span className="hint">อนุมัติของตนเองไม่ได้</span>}
            </div>
          </div>
        ))}
      </section>

      <section className="card">
        <h2>โหมดการบังคับใช้</h2>
        <div className="row">
          {(['OFF', 'MONITOR', 'ENFORCE'] as const).map((m) => (
            <button key={m} className={`btn small ${d.mode === m ? '' : 'secondary'}`} aria-pressed={d.mode === m}
              onClick={() => { if (d.mode !== m && window.confirm(`เปลี่ยนเป็นโหมด "${MODE_TEXT[m][0]}"?\n${MODE_TEXT[m][1]}`)) void act('set-mode', { mode: m }); }}>{MODE_TEXT[m][0]}</button>
          ))}
        </div>
        <p className="hint">{MODE_TEXT[d.mode]?.[1]} · ลงทะเบียนแล้ว {enrolled.size}/{d.people.length} คน — แนะนำให้เปิด “บังคับใช้” เมื่อทุกคนลงทะเบียนครบ</p>
      </section>

      <section className="card">
        <h2>อุปกรณ์ที่ใช้งาน ({active.length})</h2>
        <div className="table-wrap"><table aria-label="อุปกรณ์ที่ใช้งาน"><thead><tr><th>บุคลากร</th><th>เครื่อง</th><th>รหัส</th><th>ใช้ล่าสุด</th><th></th></tr></thead><tbody>
          {active.map((x) => <tr key={x.id}><td>{who(x.user_id)}</td><td>{x.label ?? '–'} ({x.platform ?? '–'})</td><td>{x.device_ref}</td><td>{x.last_used_at ? thaiDateTime(x.last_used_at) : '–'}</td>
            <td><button className="btn small secondary" onClick={() => { if (window.confirm(`ระงับอุปกรณ์ของ ${who(x.user_id)} ทันที?`)) void act('revoke', { device_id: x.id, reason: 'ADMIN' }); }}>ระงับ</button></td></tr>)}
        </tbody></table></div>
        <p className="hint">ยังไม่ลงทะเบียน: {d.people.filter((p) => !enrolled.has(p.id)).map((p) => `${p.first_name} ${p.last_name}`).join(', ') || 'ไม่มี'}</p>
      </section>

      {d.kiosk_settings && <section className="card">
        <h2>จุดลงเวลาเครื่องกลาง</h2>
        <KioskSettingsForm key={JSON.stringify(d.kiosk_settings)} value={d.kiosk_settings} people={d.people} onSave={(b) => act('kiosk-settings', b)} />
        <p className="hint">สำหรับบุคลากรที่ไม่ประสงค์ใช้โทรศัพท์ส่วนตัว: ตั้งแท็บเล็ต/คอมพิวเตอร์ของสำนักงานเป็นจุดลงเวลา แล้วบุคลากรลงเวลาด้วยรหัสบุคลากร + PIN ที่ตั้งเอง · ใช้ตรวจพื้นที่สำนักงานด้วยตำแหน่งของเครื่องกลาง · ควรตั้งในจุดที่มองเห็นได้</p>
        {thisKiosk ? <div className="alert ok" role="note" aria-label="สถานะเครื่องกลาง">เบราว์เซอร์นี้คือจุดลงเวลา “{thisKiosk}” <button className="btn small" onClick={async () => { await signOut(); window.location.hash = '#/kiosk'; }}>ออกจากระบบและเปิดหน้าจุดลงเวลา</button> (ห้ามใช้บัญชีผู้ดูแลค้างไว้บนเครื่องกลาง)</div> : (
          <div>
            <p>ตั้ง <b>เครื่องนี้</b> เป็นจุดลงเวลา (ทำบนเครื่องของสำนักงานเท่านั้น ห้ามใช้โทรศัพท์ส่วนตัว):</p>
            <div className="row">
              <input placeholder="ชื่อจุดลงเวลา เช่น แท็บเล็ตหน้าห้องธุรการ" maxLength={80} value={kioskLabel} onChange={(e) => setKioskLabel(e.target.value)} aria-label="ชื่อจุดลงเวลา" />
              <button className="btn" disabled={!kioskLabel.trim()} onClick={async () => {
                if (!window.confirm(`ตั้งเครื่องนี้เป็นจุดลงเวลา "${kioskLabel.trim()}"?`)) return;
                const r = await registerThisKiosk(me, kioskLabel.trim()); setMsg({ ok: r.ok, t: r.message ?? (r.ok ? 'สำเร็จ' : 'ไม่สำเร็จ') }); setTick((x) => x + 1); onChange();
              }}>ตั้งเครื่องนี้เป็นจุดลงเวลา</button>
            </div>
          </div>
        )}
        <div className="table-wrap"><table aria-label="จุดลงเวลาเครื่องกลาง"><thead><tr><th>ชื่อ</th><th>สถานะ</th><th>รหัส</th><th>ใช้ล่าสุด</th><th></th></tr></thead><tbody>
          {d.kiosks.map((k) => <tr key={k.id}><td>{k.label}</td><td><Badge s={k.status} /></td><td>{k.device_ref}</td><td>{k.last_used_at ? thaiDateTime(k.last_used_at) : '–'}</td>
            <td>{k.status === 'ACTIVE' && <button className="btn small secondary" onClick={() => { if (window.confirm(`ระงับจุดลงเวลา "${k.label}" ทันที?`)) void act('kiosk-revoke', { kiosk_id: k.id }); }}>ระงับ</button>}</td></tr>)}
        </tbody></table></div>
        <p className="hint">ตั้ง PIN แล้ว {d.kiosk_pins.length}/{d.people.length} คน</p>
        {d.kiosk_pins.filter((x) => x.locked).map((x) => <p key={x.user_id}>PIN ของ <b>{who(x.user_id)}</b> ถูกล็อก <button className="btn small secondary" onClick={() => act('kiosk-pin-unlock', { user_id: x.user_id })}>ปลดล็อก</button></p>)}
      </section>}

      <section className="card">
        <h2>รายงานความผิดปกติ (30 วัน)</h2>
        {summary.length === 0 ? <p className="hint">ไม่พบความผิดปกติ</p> : <ul>{summary.map(([k, n]) => <li key={k}>{EVENT_TEXT[k] ?? k}: <b>{n}</b> ครั้ง</li>)}</ul>}
        <label className="row" style={{ fontWeight: 400 }}><input type="checkbox" style={{ width: 22, minHeight: 22, flex: '0 0 auto' }} checked={onlySuspicious} onChange={(e) => setOnlySuspicious(e.target.checked)} /> แสดงเฉพาะเหตุผิดปกติ</label>
        <div className="table-wrap"><table aria-label="บันทึกเหตุการณ์อุปกรณ์"><thead><tr><th>เวลา</th><th>บุคลากร</th><th>เหตุการณ์</th><th>ผล</th><th>เกี่ยวข้องกับ</th><th>รายละเอียด</th></tr></thead><tbody>
          {events.slice(0, 300).map((e, i) => <tr key={i}><td>{thaiDateTime(e.created_at)}</td><td>{who(e.user_id)}</td><td>{EVENT_TEXT[e.event_type] ?? e.event_type}</td>
            <td><span className={`badge tone-${e.result === 'DENY' ? 'danger' : e.result === 'ALLOW' ? 'success' : 'neutral'}`}>{e.result}</span></td>
            <td>{e.related_user_id ? who(e.related_user_id) : '–'}</td><td className="hint">{e.reason ?? ''}{e.device_ref ? ` · ${e.device_ref}` : ''}</td></tr>)}
        </tbody></table></div>
      </section>
    </>
  );
}
