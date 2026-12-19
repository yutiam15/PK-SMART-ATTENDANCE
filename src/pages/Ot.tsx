// ปฏิบัติงานนอกเวลาราชการ (OT) — คำสั่งที่ 037/2569 · แยกจากการลงเวลาราชการปกติ
// สิทธิ์/เวลา/พิกัด/อุปกรณ์ ตรวจที่ฐานข้อมูลทั้งหมด (Trigger + RLS) — หน้านี้แสดงผลและส่งคำขอเท่านั้น
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';
import { acquirePosition, GeoError } from '../lib/geo';
import { newIdempotencyKey } from '../lib/idempotency';
import { deviceStatus, verifyForAttendance } from '../lib/device';
import { bangkokDateISO, monthRange, thaiDateTime, toBuddhistYear, workDateThai } from '../lib/thaiDate';
import { LOCATION_STATUS, label } from '../lib/labels';
import {
  DAY_KIND, OT_FLAG, OT_REPORTS, OT_STATUS, fmtMinutes, fullName, nextDay, otErrorText, slotAction, slotRange, slotText, sumByPerson, sumOrg,
  type OtDaily, type OtOrder, type OtRecord, type OtReportKind, type OtSettings, type OtSlot,
} from '../lib/ot';
import { downloadWorkbook } from '../lib/excel';
import { buildOtWorkbook } from '../lib/otExcel';

type Tab = 'mine' | 'orders' | 'certify' | 'reports' | 'settings';
type Msg = { ok: boolean; t: string } | null;
const Badge = ({ s }: { s: OtRecord['status'] }) => <span className={`badge tone-${OT_STATUS[s]?.[1] ?? 'neutral'}`}>{OT_STATUS[s]?.[0] ?? s}</span>;
const Alert = ({ m }: { m: Msg }) => (m ? <div className={`alert ${m.ok ? 'success' : 'error'}`} role="status">{m.t}</div> : null);
const err = (e: { message: string } | null | undefined) => otErrorText(e?.message ?? '').text;

export function Ot() {
  const { status, hasRole } = useAuth();
  const me = status?.profile.id ?? '';
  const manager = Boolean(status?.can_approve);                       // ผอ. หรือผู้อนุมัติสำรอง (ตรงกับ Backend)
  const viewer = manager || hasRole('HR_OFFICER') || hasRole('DIRECTOR');
  const [settings, setSettings] = useState<OtSettings | null | undefined>(undefined);
  const [installed, setInstalled] = useState(true);
  const [tab, setTab] = useState<Tab>('mine');
  const [tick, setTick] = useState(0);
  const reload = () => setTick((x) => x + 1);

  useEffect(() => {
    sb().from('ot_settings').select('*').maybeSingle().then(({ data, error }) => {
      if (error) { setInstalled(otErrorText(error.message).code !== 'NOT_INSTALLED'); setSettings(null); return; }
      setSettings((data as OtSettings) ?? null);
    });
  }, [tick]);

  if (!status) return null;
  if (!installed) return <section className="card"><h1>ปฏิบัติงานนอกเวลาราชการ (OT)</h1><div className="alert warn">ระบบ OT ยังไม่ได้ติดตั้งบนฐานข้อมูลนี้</div></section>;
  const today = bangkokDateISO();
  const open = Boolean(settings?.enabled) && (!settings?.active_until || settings.active_until >= today);
  const tabs: [Tab, string, boolean][] = [
    ['mine', 'ลงเวลา OT ของฉัน', true], ['orders', 'คำสั่ง OT', manager], ['certify', 'รับรองรายการ', manager],
    ['reports', 'รายงาน OT', true], ['settings', 'ตั้งค่า OT', manager],
  ];
  return (
    <>
      <section className="card">
        <h1>ปฏิบัติงานนอกเวลาราชการ (OT)</h1>
        <p className="hint">แยกจากการลงเวลาราชการปกติ · ใช้เวลาเซิร์ฟเวอร์ · ตรวจพิกัดและอุปกรณ์ตามนโยบายเดียวกับการลงเวลา</p>
        <div data-testid="ot-state" className={`alert ${open ? 'success' : 'warn'}`}>
          {settings === undefined ? 'กำลังโหลด…' : open
            ? `เปิดใช้อยู่${settings?.active_until ? ` ถึงวันที่ ${workDateThai(settings.active_until)}` : ''}`
            : settings?.enabled ? `สิ้นสุดการเปิดใช้แล้ว (${workDateThai(settings.active_until!)}) — ดูประวัติและรายงานได้ตามเดิม` : 'ยังไม่เปิดใช้ — ผู้อำนวยการเป็นผู้เปิดใช้'}
        </div>
        <div className="row" role="tablist" aria-label="เมนู OT">
          {tabs.filter((t) => t[2]).map(([k, text]) => (
            <button key={k} role="tab" aria-selected={tab === k} className={`btn ${tab === k ? '' : 'secondary'}`} onClick={() => setTab(k)}>{text}</button>
          ))}
        </div>
      </section>
      {tab === 'mine' && <MyOt me={me} open={open} settings={settings ?? null} tick={tick} onChange={reload} />}
      {tab === 'orders' && manager && <Orders org={status.organization.id} tick={tick} onChange={reload} />}
      {tab === 'certify' && manager && <Certify me={me} tick={tick} onChange={reload} />}
      {tab === 'reports' && <OtReports me={me} viewer={viewer} org={status.organization.name_th} />}
      {tab === 'settings' && manager && <Settings org={status.organization.id} settings={settings ?? null} onChange={reload} />}
    </>
  );
}

// ---------------------------------------------------------------- ลงเวลา OT ของฉัน
function MyOt({ me, open, settings, tick, onChange }: { me: string; open: boolean; settings: OtSettings | null; tick: number; onChange: () => void }) {
  const { status } = useAuth();
  const [slots, setSlots] = useState<(OtSlot & { order: OtOrder })[]>([]);
  const [recs, setRecs] = useState<OtRecord[]>([]);
  const [detail, setDetail] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [mode, setMode] = useState('UNKNOWN');
  const pending = useRef<Record<string, string>>({});   // idempotency key ต่อ (slot, event) — ส่งซ้ำได้อย่างปลอดภัยเมื่อเครือข่ายขัดข้อง
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 15000); return () => window.clearInterval(t); }, []);
  useEffect(() => { deviceStatus().then((r) => setMode(r.ok && r.mode ? r.mode : 'UNKNOWN')).catch(() => setMode('UNKNOWN')); }, []);
  useEffect(() => {
    if (!me) return;
    (async () => {
      const { data: mem } = await sb().from('ot_members').select('order_id').eq('user_id', me);
      const ids = (mem ?? []).map((m: any) => m.order_id);
      const since = new Date(Date.now() - 2 * 86400_000).toISOString();
      const [{ data: s }, { data: o }, { data: r }] = await Promise.all([
        ids.length ? sb().from('ot_slots').select('*').in('order_id', ids).gte('end_at', since).order('start_at') : Promise.resolve({ data: [] as any[] }),
        ids.length ? sb().from('ot_orders').select('*').in('id', ids) : Promise.resolve({ data: [] as any[] }),
        sb().from('ot_records').select('*').eq('user_id', me).order('start_at', { ascending: false }).limit(60),
      ]);
      const orders = new Map((o ?? []).map((x: any) => [x.id, x as OtOrder]));
      setSlots((s ?? []).map((x: any) => ({ ...x, order: orders.get(x.order_id)! })).filter((x) => x.order?.status === 'ACTIVE'));
      setRecs((r ?? []) as OtRecord[]);
    })();
  }, [me, tick]);

  const offset = useMemo(() => (status ? new Date(status.server_time).getTime() - Date.now() : 0), [status?.server_time]);
  const serverNow = new Date(now + offset);
  const recOf = (slotId: string) => recs.find((r) => r.slot_id === slotId) ?? null;

  async function punch(slot: OtSlot, type: 'START' | 'END') {
    if (!status) return;
    if (!status.privacy_acknowledged) { setMsg({ ok: false, t: 'กรุณารับทราบประกาศความเป็นส่วนตัวก่อน (เมนู ลงเวลา)' }); return; }
    const d = (detail[slot.id] ?? '').trim();
    if (type === 'END' && d.length < 5) { setMsg({ ok: false, t: 'กรุณาระบุรายละเอียดงานที่ปฏิบัติ (อย่างน้อย 5 ตัวอักษร)' }); return; }
    setBusy(`${slot.id}:${type}`); setMsg(null);
    try {
      const reading = await acquirePosition({ thresholdM: status.settings.accuracy_threshold_m, maxAgeMs: status.settings.max_position_age_s * 1000, attempts: 3 });
      if (mode !== 'OFF') {
        const v = await verifyForAttendance(me, type === 'START' ? 'OT_START' : 'OT_END').catch((e) => ({ ok: false, code: 'DEVICE_SERVICE_UNAVAILABLE', message: String(e) }));
        if (!v.ok && mode === 'ENFORCE') { setMsg({ ok: false, t: `ยืนยันโทรศัพท์ไม่ผ่าน: ${v.message ?? v.code}` }); return; }
      }
      const k = `${slot.id}:${type}`;
      const idem = (pending.current[k] ??= newIdempotencyKey());
      const { error } = await sb().from('ot_events').insert({
        organization_id: status.organization.id, slot_id: slot.id, event_type: type,
        latitude: reading.latitude, longitude: reading.longitude, accuracy_meters: reading.accuracy,
        position_timestamp: new Date(reading.timestamp).toISOString(), client_reported_time: new Date().toISOString(),
        work_detail: d || null, idempotency_key: idem,
      });
      if (error) {
        const e = otErrorText(error.message);
        if (/fetch|network/i.test(error.message)) { setMsg({ ok: false, t: 'เครือข่ายขัดข้อง — ยังไม่ทราบผล กดอีกครั้งได้ (ระบบไม่บันทึกซ้ำ)' }); return; }
        delete pending.current[k];
        setMsg({ ok: false, t: e.text }); return;
      }
      delete pending.current[k];
      setMsg({ ok: true, t: type === 'START' ? 'บันทึกเวลาเริ่มปฏิบัติงาน OT แล้ว (เวลาเซิร์ฟเวอร์)' : 'บันทึกเวลาสิ้นสุดแล้ว — รอผู้มีอำนาจรับรอง' });
      onChange();
    } catch (e) {
      setMsg({ ok: false, t: e instanceof GeoError ? e.message : e instanceof Error ? e.message : String(e) });
    } finally { setBusy(null); }
  }

  return (
    <>
      <section className="card">
        <h2>ช่วงเวลาที่ได้รับอนุมัติ</h2>
        <Alert m={msg} />
        {!open && <p className="hint">ระบบ OT ยังไม่เปิดใช้หรือสิ้นสุดแล้ว — ลงเวลาไม่ได้</p>}
        {slots.length === 0 && <p className="muted">ไม่มีช่วงเวลา OT ที่ได้รับอนุมัติในขณะนี้</p>}
        {slots.map((s) => {
          const r = recOf(s.id);
          const a = slotAction(s, serverNow, settings?.start_early_minutes ?? 30, r);
          return (
            <div key={s.id} className="card inner" data-testid={`ot-slot-${s.id}`}>
              <strong>{s.order.title}</strong>{s.order.order_ref && <span className="muted"> · {s.order.order_ref}</span>}
              <div>ช่วงที่อนุมัติ: {slotText(s)}</div>
              {r && <div>เริ่ม {thaiDateTime(r.start_at)}{r.end_at && ` · สิ้นสุด ${thaiDateTime(r.end_at)} · ${fmtMinutes(r.actual_minutes)}`} <Badge s={r.status} /></div>}
              {a === 'END' && <><label htmlFor={`d-${s.id}`}>รายละเอียดงานที่ปฏิบัติ</label>
                <textarea id={`d-${s.id}`} maxLength={1000} value={detail[s.id] ?? ''} onChange={(e) => setDetail({ ...detail, [s.id]: e.target.value })} /></>}
              <div className="row">
                {a === 'START' && <button className="btn" disabled={!open || busy !== null} onClick={() => punch(s, 'START')}>{busy === `${s.id}:START` ? 'กำลังบันทึก…' : 'เริ่มปฏิบัติงาน OT'}</button>}
                {a === 'END' && <button className="btn" disabled={!open || busy !== null} onClick={() => punch(s, 'END')}>{busy === `${s.id}:END` ? 'กำลังบันทึก…' : 'สิ้นสุดการปฏิบัติงาน OT'}</button>}
                {a === 'NOT_YET' && <span className="muted">ยังไม่ถึงเวลา (เริ่มได้ก่อนเวลาไม่เกิน {settings?.start_early_minutes ?? 30} นาที)</span>}
                {a === 'EXPIRED' && !r && <span className="muted">หมดช่วงเวลาแล้ว</span>}
              </div>
            </div>
          );
        })}
      </section>
      <section className="card">
        <h2>ประวัติ OT ของฉัน</h2>
        <RecordTable rows={recs} showName={false} />
      </section>
    </>
  );
}

function RecordTable({ rows, showName, actions }: { rows: OtRecord[]; showName: boolean; actions?: (r: OtRecord) => ReactNode }) {
  if (rows.length === 0) return <p className="muted">ไม่มีรายการ</p>;
  return (
    <div className="table-wrap"><table>
      <thead><tr>{showName && <th>ชื่อ</th>}<th>คำสั่ง</th><th>ช่วงที่อนุมัติ</th><th>เริ่ม</th><th>สิ้นสุด</th><th>เวลาจริง</th><th>ในช่วงอนุมัติ</th><th>รายละเอียดงาน</th><th>สถานที่</th><th>ข้อสังเกต</th><th>สถานะ</th>{actions && <th />}</tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={`${r.slot_id}:${r.user_id}`}>
          {showName && <td>{fullName(r)} ({r.employee_code})</td>}
          <td>{r.order_title}{r.order_ref && <div className="hint">{r.order_ref}</div>}</td>
          <td>{slotText(r)}</td><td>{thaiDateTime(r.start_at)}</td><td>{thaiDateTime(r.end_at)}</td>
          <td>{fmtMinutes(r.actual_minutes)}</td><td>{fmtMinutes(r.within_minutes)}</td><td>{r.work_detail ?? '–'}</td>
          <td>{label(LOCATION_STATUS, r.start_location_status)}{r.end_location_status && ` / ${label(LOCATION_STATUS, r.end_location_status)}`}</td>
          <td>{r.flags.map((f) => OT_FLAG[f] ?? f).join(' · ') || '–'}</td>
          <td><Badge s={r.status} />{r.review_note && <div className="hint">{r.review_note}</div>}</td>
          {actions && <td>{actions(r)}</td>}
        </tr>))}
      </tbody>
    </table></div>
  );
}

// ---------------------------------------------------------------- คำสั่ง OT (ผอ./ผู้อนุมัติสำรอง)
function Orders({ org, tick, onChange }: { org: string; tick: number; onChange: () => void }) {
  const [people, setPeople] = useState<any[]>([]);
  const [orders, setOrders] = useState<OtOrder[]>([]);
  const [slots, setSlots] = useState<OtSlot[]>([]);
  const [members, setMembers] = useState<{ order_id: string; user_id: string }[]>([]);
  const [f, setF] = useState({ title: '', ref: '', detail: '' });
  const [rows, setRows] = useState([{ date: bangkokDateISO(), start: '16:30', end: '20:30' }]);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    sb().from('profiles').select('id, first_name, last_name, employee_code, status').eq('status', 'ACTIVE').order('employee_code').then(({ data }) => setPeople(data ?? []));
    sb().from('ot_orders').select('*').order('approved_at', { ascending: false }).limit(50).then(({ data }) => setOrders((data ?? []) as OtOrder[]));
    sb().from('ot_slots').select('*').order('start_at').then(({ data }) => setSlots((data ?? []) as OtSlot[]));
    sb().from('ot_members').select('order_id,user_id').then(({ data }) => setMembers(data ?? []));
  }, [tick]);
  const name = (id: string) => { const p = people.find((x) => x.id === id); return p ? `${p.first_name} ${p.last_name}` : id.slice(0, 8); };

  let preview: string | null = null;
  try { preview = rows.map((r) => { const x = slotRange(r.date, r.start, r.end); return `${workDateThai(r.date)} ${r.start}–${r.end}${x.crossesMidnight ? ` (สิ้นสุด ${workDateThai(nextDay(r.date))})` : ''}`; }).join(' · '); } catch { preview = null; }
  const valid = f.title.trim().length >= 3 && preview !== null && pick.size > 0;

  async function create() {
    if (!valid || busy) return;
    setBusy(true); setMsg(null);
    try {
      const { data: o, error } = await sb().from('ot_orders').insert({ organization_id: org, title: f.title.trim(), order_ref: f.ref.trim() || null, detail: f.detail.trim() || null }).select().single();
      if (error) throw error;
      const s = await sb().from('ot_slots').insert(rows.map((r) => ({ organization_id: org, order_id: o.id, ...(({ start_at, end_at }) => ({ start_at, end_at }))(slotRange(r.date, r.start, r.end)) })));
      if (s.error) throw s.error;
      const m = await sb().from('ot_members').insert([...pick].map((u) => ({ organization_id: org, order_id: o.id, user_id: u })));
      if (m.error) throw m.error;
      setMsg({ ok: true, t: `สร้างคำสั่ง OT แล้ว: ${rows.length} ช่วงเวลา · ${pick.size} คน` });
      setF({ title: '', ref: '', detail: '' }); setPick(new Set());
      onChange();
    } catch (e: any) { setMsg({ ok: false, t: err(e) }); } finally { setBusy(false); }
  }
  async function cancel(o: OtOrder) {
    const reason = window.prompt(`เหตุผลการยกเลิกคำสั่ง "${o.title}" (รายการที่ลงเวลาแล้วยังอยู่ครบ)`);
    if (!reason) return;
    const { error } = await sb().from('ot_orders').update({ status: 'CANCELLED', cancel_reason: reason }).eq('id', o.id);
    setMsg(error ? { ok: false, t: err(error) } : { ok: true, t: 'ยกเลิกคำสั่งแล้ว' });
    onChange();
  }

  return (
    <>
      <section className="card">
        <h2>สร้างคำสั่งให้ปฏิบัติงานนอกเวลาราชการ</h2>
        <Alert m={msg} />
        <div className="grid grid-2">
          <div><label htmlFor="o-title">เรื่อง / งานที่มอบหมาย</label><input id="o-title" maxLength={300} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          <div><label htmlFor="o-ref">เลขที่คำสั่ง/หนังสืออนุมัติ</label><input id="o-ref" maxLength={100} value={f.ref} onChange={(e) => setF({ ...f, ref: e.target.value })} /></div>
        </div>
        <label htmlFor="o-detail">รายละเอียด (ถ้ามี)</label><textarea id="o-detail" maxLength={1000} value={f.detail} onChange={(e) => setF({ ...f, detail: e.target.value })} />
        <h3>ช่วงเวลาที่อนุญาต</h3>
        {rows.map((r, i) => (
          <div className="row" key={i}>
            <div><label htmlFor={`s-d-${i}`}>วันที่</label><input id={`s-d-${i}`} type="date" value={r.date} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} /></div>
            <div><label htmlFor={`s-s-${i}`}>เริ่ม</label><input id={`s-s-${i}`} type="time" value={r.start} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))} /></div>
            <div><label htmlFor={`s-e-${i}`}>สิ้นสุด</label><input id={`s-e-${i}`} type="time" value={r.end} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))} /></div>
            {rows.length > 1 && <button className="btn secondary" onClick={() => setRows(rows.filter((_, j) => j !== i))}>ลบ</button>}
          </div>
        ))}
        <button className="btn secondary" onClick={() => setRows([...rows, { ...rows[rows.length - 1] }])}>+ เพิ่มช่วงเวลา</button>
        <p className="hint" data-testid="slot-preview">{preview ?? 'วันที่/เวลาไม่ถูกต้อง'} · เวลาสิ้นสุดน้อยกว่าเวลาเริ่ม = สิ้นสุดวันถัดไป (ไม่เกิน 24 ชม.)</p>
        <h3>ผู้ได้รับอนุมัติ ({pick.size} คน)</h3>
        <div className="grid grid-2">
          {people.map((p) => (
            <label key={p.id} className="check"><input type="checkbox" checked={pick.has(p.id)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(p.id); else n.delete(p.id); setPick(n); }} /> {p.first_name} {p.last_name} ({p.employee_code})</label>
          ))}
        </div>
        <button className="btn" disabled={!valid || busy} onClick={create}>{busy ? 'กำลังบันทึก…' : 'บันทึกคำสั่ง OT'}</button>
      </section>
      <section className="card">
        <h2>คำสั่ง OT</h2>
        {orders.length === 0 && <p className="muted">ยังไม่มีคำสั่ง</p>}
        {orders.map((o) => (
          <div key={o.id} className="card inner">
            <strong>{o.title}</strong>{o.order_ref && <span className="muted"> · {o.order_ref}</span>}{' '}
            <span className={`badge tone-${o.status === 'ACTIVE' ? 'success' : 'neutral'}`}>{o.status === 'ACTIVE' ? 'ใช้อยู่' : 'ยกเลิกแล้ว'}</span>
            <div className="hint">อนุมัติ {thaiDateTime(o.approved_at)}{o.cancel_reason && ` · ยกเลิก: ${o.cancel_reason}`}</div>
            <div>ช่วงเวลา: {slots.filter((s) => s.order_id === o.id).map((s) => slotText(s)).join(' · ') || '–'}</div>
            <div>รายชื่อ: {members.filter((m) => m.order_id === o.id).map((m) => name(m.user_id)).join(', ') || '–'}</div>
            {o.status === 'ACTIVE' && <button className="btn secondary" onClick={() => cancel(o)}>ยกเลิกคำสั่ง</button>}
          </div>
        ))}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- รับรองรายการ
function Certify({ me, tick, onChange }: { me: string; tick: number; onChange: () => void }) {
  const [rows, setRows] = useState<OtRecord[]>([]);
  const [note, setNote] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => {
    sb().from('ot_records').select('*').eq('status', 'SUBMITTED').neq('user_id', me).order('start_at').then(({ data }) => setRows((data ?? []) as OtRecord[]));
  }, [me, tick]);
  async function decide(r: OtRecord, decision: 'CERTIFIED' | 'REJECTED') {
    const k = `${r.slot_id}:${r.user_id}`;
    const { error } = await sb().from('ot_reviews').insert({ organization_id: r.organization_id, slot_id: r.slot_id, user_id: r.user_id, decision, note: note[k]?.trim() || null });
    setMsg(error ? { ok: false, t: err(error) } : { ok: true, t: decision === 'CERTIFIED' ? `รับรองรายการของ ${fullName(r)} แล้ว` : `ไม่รับรองรายการของ ${fullName(r)}` });
    if (!error) onChange();
  }
  return (
    <section className="card">
      <h2>รายการรอรับรอง</h2>
      <p className="hint">รายการของท่านเองไม่แสดงที่นี่ — ต้องให้ผู้มีอำนาจอื่นรับรอง · ไม่รับรองต้องระบุเหตุผล</p>
      <Alert m={msg} />
      <RecordTable rows={rows} showName actions={(r) => {
        const k = `${r.slot_id}:${r.user_id}`;
        return (<div>
          <input aria-label={`หมายเหตุ ${fullName(r)}`} placeholder="หมายเหตุ" value={note[k] ?? ''} onChange={(e) => setNote({ ...note, [k]: e.target.value })} />
          <div className="row"><button className="btn" onClick={() => decide(r, 'CERTIFIED')}>รับรอง</button>
            <button className="btn secondary" onClick={() => decide(r, 'REJECTED')}>ไม่รับรอง</button></div>
        </div>);
      }} />
    </section>
  );
}

// ---------------------------------------------------------------- รายงาน
const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
function OtReports({ me, viewer, org }: { me: string; viewer: boolean; org: string }) {
  const today = bangkokDateISO();
  const [kind, setKind] = useState<OtReportKind>(viewer ? 'DAY' : 'PERSON');
  const [from, setFrom] = useState(monthRange(Number(today.slice(0, 4)), Number(today.slice(5, 7))).from);
  const [to, setTo] = useState(today);
  const [user, setUser] = useState(viewer ? '' : me);
  const [people, setPeople] = useState<any[]>([]);
  const [data, setData] = useState<{ organization: string; from: string; to: string; generated_at: string; rows: any[] } | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  useEffect(() => { if (viewer) sb().from('profiles').select('id, first_name, last_name, employee_code').order('employee_code').then(({ data }) => setPeople(data ?? [])); }, [viewer]);
  const [y, m] = from.split('-').map(Number);
  const def = OT_REPORTS[kind];

  async function run() {
    setMsg(null); setData(null);
    const f = kind === 'DAY' ? from : from; const t = kind === 'DAY' ? from : to;
    const uid = viewer ? user : me;
    if (def.source === 'records') {
      let q = sb().from('ot_records').select('*').gte('work_date', f).lte('work_date', t).order('start_at');
      if (uid) q = q.eq('user_id', uid);
      const { data: rows, error } = await q;
      if (error) { setMsg({ ok: false, t: err(error) }); return; }
      setData({ organization: org, from: f, to: t, generated_at: new Date().toISOString(), rows: rows ?? [] });
    } else {
      let q = sb().from('ot_daily_totals').select('*').gte('day', f).lte('day', t);
      if (uid) q = q.eq('user_id', uid);
      const { data: d, error } = await q;
      if (error) { setMsg({ ok: false, t: err(error) }); return; }
      const ppl = Object.fromEntries((viewer ? people : [{ id: me }]).map((p: any) => [p.id, p]));
      const rows = kind === 'MONTH' ? sumByPerson((d ?? []) as OtDaily[], ppl) : sumOrg((d ?? []) as OtDaily[]);
      setData({ organization: org, from: f, to: t, generated_at: new Date().toISOString(), rows });
    }
  }
  async function exportXlsx() {
    if (!data) return;
    const { wb, fileName } = await buildOtWorkbook(kind, data, user ? `บุคลากร: ${fullName(people.find((p) => p.id === user) ?? {})}` : '');
    await downloadWorkbook(wb, fileName);
  }
  const kinds = (Object.keys(OT_REPORTS) as OtReportKind[]).filter((k) => viewer || k === 'PERSON' || k === 'MONTH');
  return (
    <>
      <section className="card no-print">
        <h2>รายงาน OT</h2>
        <div className="grid grid-2">
          <div><label htmlFor="ot-kind">ประเภทรายงาน</label>
            <select id="ot-kind" value={kind} onChange={(e) => { setKind(e.target.value as OtReportKind); setData(null); }}>
              {kinds.map((k) => <option key={k} value={k}>{OT_REPORTS[k].title}</option>)}</select></div>
          {kind === 'DAY' ? <div><label htmlFor="ot-d">วันที่</label><input id="ot-d" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setTo(e.target.value); }} /></div>
            : kind === 'MONTH' ? <div className="row">
              <div><label htmlFor="ot-m">เดือน</label><select id="ot-m" value={m} onChange={(e) => { const r = monthRange(y, Number(e.target.value)); setFrom(r.from); setTo(r.to); }}>{MONTHS.map((n, i) => <option key={i} value={i + 1}>{n}</option>)}</select></div>
              <div><label htmlFor="ot-y">ปี (พ.ศ.)</label><select id="ot-y" value={y} onChange={(e) => { const r = monthRange(Number(e.target.value), m); setFrom(r.from); setTo(r.to); }}>{[0, 1].map((d) => { const yy = Number(today.slice(0, 4)) - d; return <option key={yy} value={yy}>{toBuddhistYear(yy)}</option>; })}</select></div>
            </div>
            : <div className="row">
              <div><label htmlFor="ot-f">ตั้งแต่</label><input id="ot-f" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
              <div><label htmlFor="ot-t">ถึง</label><input id="ot-t" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
            </div>}
          {viewer && kind !== 'ORG' && <div><label htmlFor="ot-u">บุคลากร</label><select id="ot-u" value={user} onChange={(e) => setUser(e.target.value)}>
            <option value="">ทุกคน</option>{people.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name} ({p.employee_code})</option>)}</select></div>}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn" onClick={run}>แสดงรายงาน</button>
          <button className="btn secondary" onClick={exportXlsx} disabled={!data} data-testid="ot-export-xlsx">ส่งออก Excel</button>
          <button className="btn secondary" onClick={() => window.print()} disabled={!data}>พิมพ์ / บันทึก PDF</button>
        </div>
        <p className="hint">"อาจใช้ประกอบการเบิก" = เวลาที่รับรองแล้ว อยู่ในช่วงอนุมัติ และไม่ทับเวลาราชการ (หลังเพดาน/ตัดเศษตามค่าตั้ง) — ระบบไม่คำนวณจำนวนเงิน</p>
        <Alert m={msg} />
      </section>
      {data && (
        <section className="card report">
          <div className="center"><h2 style={{ marginBottom: 0 }}>{data.organization}</h2><h3>{def.title}</h3>
            <div>ช่วงเวลา: {workDateThai(data.from)}{data.from !== data.to && ` ถึง ${workDateThai(data.to)}`}</div>
            <div className="hint">วันที่จัดทำ: {thaiDateTime(data.generated_at)} · จำนวน {data.rows.length} รายการ</div></div>
          <div className="table-wrap"><table data-testid="ot-report">
            <thead><tr><th>#</th>{def.columns.map((c) => <th key={c.key}>{c.header}</th>)}</tr></thead>
            <tbody>{data.rows.map((r, i) => <tr key={i}><td>{i + 1}</td>{def.columns.map((c) => <td key={c.key}>{c.value(r)}</td>)}</tr>)}
              {data.rows.length === 0 && <tr><td colSpan={def.columns.length + 1} className="center muted">ไม่มีข้อมูล</td></tr>}</tbody>
          </table></div>
          <p className="print-only hint">พิมพ์จากระบบ PK Smart Attendance · {DAY_KIND.WORKDAY}/{DAY_KIND.HOLIDAY} ตามปฏิทินของหน่วยงาน · ไม่ใช่การคำนวณสิทธิ์รับเงิน</p>
        </section>
      )}
    </>
  );
}

// ---------------------------------------------------------------- ตั้งค่า
function Settings({ org, settings, onChange }: { org: string; settings: OtSettings | null; onChange: () => void }) {
  const [f, setF] = useState({
    enabled: settings?.enabled ?? false, active_until: settings?.active_until ?? '', start_early_minutes: String(settings?.start_early_minutes ?? 30),
    cap_workday: settings?.cap_workday_minutes == null ? '' : String(settings.cap_workday_minutes / 60),
    cap_holiday: settings?.cap_holiday_minutes == null ? '' : String(settings.cap_holiday_minutes / 60),
    round_down_hour: settings?.round_down_hour ?? false, rule_note: settings?.rule_note ?? '',
  });
  const [msg, setMsg] = useState<Msg>(null);
  const hrs = (v: string) => (v.trim() === '' ? null : Math.round(Number(v) * 60));
  async function save() {
    const row = { organization_id: org, enabled: f.enabled, active_until: f.active_until || null, start_early_minutes: Number(f.start_early_minutes),
      cap_workday_minutes: hrs(f.cap_workday), cap_holiday_minutes: hrs(f.cap_holiday), round_down_hour: f.round_down_hour, rule_note: f.rule_note.trim() || null };
    const { error } = settings ? await sb().from('ot_settings').update(row).eq('organization_id', org) : await sb().from('ot_settings').insert(row);
    setMsg(error ? { ok: false, t: err(error) } : { ok: true, t: 'บันทึกการตั้งค่า OT แล้ว (บันทึกใน Audit Log)' });
    if (!error) onChange();
  }
  return (
    <section className="card">
      <h2>ตั้งค่า OT</h2>
      <Alert m={msg} />
      <label className="check"><input type="checkbox" checked={f.enabled} onChange={(e) => setF({ ...f, enabled: e.target.checked })} /> เปิดใช้การลงเวลา OT</label>
      <div className="grid grid-2">
        <div><label htmlFor="st-until">วันสิ้นสุดการเปิดใช้ (เว้นว่าง = ไม่กำหนด)</label><input id="st-until" type="date" value={f.active_until} onChange={(e) => setF({ ...f, active_until: e.target.value })} /></div>
        <div><label htmlFor="st-early">เริ่มก่อนเวลาที่อนุมัติได้ (นาที)</label><input id="st-early" type="number" min={0} max={180} value={f.start_early_minutes} onChange={(e) => setF({ ...f, start_early_minutes: e.target.value })} /></div>
        <div><label htmlFor="st-cw">เพดานต่อวัน — วันทำการ (ชั่วโมง · เว้นว่าง = ไม่กำหนด)</label><input id="st-cw" type="number" min={0} max={24} step={0.5} value={f.cap_workday} onChange={(e) => setF({ ...f, cap_workday: e.target.value })} /></div>
        <div><label htmlFor="st-ch">เพดานต่อวัน — วันหยุด (ชั่วโมง · เว้นว่าง = ไม่กำหนด)</label><input id="st-ch" type="number" min={0} max={24} step={0.5} value={f.cap_holiday} onChange={(e) => setF({ ...f, cap_holiday: e.target.value })} /></div>
      </div>
      <label className="check"><input type="checkbox" checked={f.round_down_hour} onChange={(e) => setF({ ...f, round_down_hour: e.target.checked })} /> ตัดเศษที่ไม่เต็มชั่วโมง</label>
      <label htmlFor="st-note">ระเบียบอ้างอิงของค่าข้างต้น</label><textarea id="st-note" maxLength={500} value={f.rule_note} onChange={(e) => setF({ ...f, rule_note: e.target.value })} />
      <p className="hint">เพดานและการตัดเศษ ต้องกำหนดตามระเบียบที่ใช้บังคับกับหน่วยงานซึ่งผู้มีหน้าที่ตรวจสอบแล้วเท่านั้น — ระบบไม่คำนวณจำนวนเงิน · การปิดหรือกำหนดวันสิ้นสุดไม่ลบประวัติ</p>
      <button className="btn" onClick={save}>บันทึกการตั้งค่า</button>
    </section>
  );
}
