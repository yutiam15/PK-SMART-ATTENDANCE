import { useEffect, useMemo, useState } from 'react';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';
import { workDateThai, bangkokDateISO } from '../lib/thaiDate';
import { LEAVE_TYPES, LEAVE_SHORT, MAIN_TYPES, fiscalRange, fiscalYear, fmtDays, summarizeLeaves, workingDays, type LeaveRecord } from '../lib/leave';
import { MyLeave } from '../components/LeavePanel';

export interface LeaveRequest {
  id: string; user_id: string; leave_type: string; start_date: string; end_date: string; days: number | string;
  reason: string; contact: string | null; status: string; decided_by: string | null; decided_at: string | null;
  decision_note: string | null; created_at: string;
}

export const REQ_STATUS: Record<string, [string, string]> = {
  PENDING: ['รอผู้อำนวยการพิจารณา', 'warning'],
  APPROVED: ['อนุมัติแล้ว', 'success'],
  REJECTED: ['ไม่อนุมัติ', 'danger'],
  CANCELLED: ['ยกเลิกแล้ว', 'neutral'],
};
const ReqBadge = ({ s }: { s: string }) => <span className={`badge tone-${REQ_STATUS[s]?.[1] ?? 'neutral'}`}>{REQ_STATUS[s]?.[0] ?? s}</span>;
const period = (r: { start_date: string; end_date: string }) => `${workDateThai(r.start_date)}${r.end_date !== r.start_date ? ` – ${workDateThai(r.end_date)}` : ''}`;
const errText = (m: string) => (/row-level security|42501|permission/i.test(m) ? 'ไม่มีสิทธิ์ทำรายการนี้' : m);

export function Leave() {
  const { status, hasRole } = useAuth();
  const me = status?.profile.id ?? '';
  const org = status?.organization.id;
  const director = hasRole('DIRECTOR');
  const [holidays, setHolidays] = useState<Set<string>>(new Set());
  const [mine, setMine] = useState<LeaveRequest[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [f, setF] = useState({ type: 'SICK', start: '', end: '', half: false, days: '', reason: '', contact: '' });
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    sb().from('holidays').select('holiday_date').limit(1000).then(({ data }) => setHolidays(new Set((data ?? []).map((x: any) => x.holiday_date))));
  }, []);
  useEffect(() => {
    if (!me) return;
    sb().from('leave_requests').select('*').eq('user_id', me).order('created_at', { ascending: false }).limit(50)
      .then(({ data, error }) => { if (error) setMsg({ ok: false, t: errText(error.message) }); else setMine((data ?? []) as LeaveRequest[]); });
  }, [me, tick]);

  const autoDays = f.start && f.end ? (f.half && f.start === f.end ? 0.5 : workingDays(f.start, f.end, holidays)) : 0;
  const days = f.days !== '' ? Number(f.days) : autoDays;
  const valid = f.start && f.end && f.end >= f.start && days > 0 && days * 2 === Math.trunc(days * 2) && f.reason.trim().length > 0;

  async function submit() {
    if (!valid || busy) return;
    setBusy(true); setMsg(null);
    const { error } = await sb().from('leave_requests').insert({
      organization_id: org, leave_type: f.type, start_date: f.start, end_date: f.end, days,
      reason: f.reason.trim(), contact: f.contact.trim() || null,
    });
    setBusy(false);
    if (error) { setMsg({ ok: false, t: /days_check|check constraint/i.test(error.message) ? 'จำนวนวันลาไม่ถูกต้อง (ต้องไม่เกินจำนวนวันในช่วงที่ลา และเป็นทีละครึ่งวัน)' : errText(error.message) }); return; }
    setMsg({ ok: true, t: 'ส่งใบลาแล้ว — รอผู้อำนวยการพิจารณา' });
    setF({ type: f.type, start: '', end: '', half: false, days: '', reason: '', contact: '' });
    setTick((x) => x + 1);
  }

  async function cancel(r: LeaveRequest) {
    if (!window.confirm(`ยกเลิกใบลา${LEAVE_TYPES[r.leave_type] ?? ''} วันที่ ${period(r)} ?`)) return;
    const { data, error } = await sb().from('leave_requests').update({ status: 'CANCELLED' }).eq('id', r.id).eq('status', 'PENDING').select('id');
    if (error) setMsg({ ok: false, t: errText(error.message) });
    else if (!data?.length) setMsg({ ok: false, t: 'ยกเลิกไม่ได้ — ใบลานี้ผู้อำนวยการพิจารณาแล้ว' });
    else setMsg({ ok: true, t: 'ยกเลิกใบลาแล้ว' });
    setTick((x) => x + 1);
  }

  return (
    <>
      {director && <LeaveApprovals org={org} me={me} holidays={holidays} />}

      <section className="card">
        <h1>ยื่นใบลา</h1>
        {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.t}</div>}
        <div className="grid grid-2">
          <select value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })} aria-label="ประเภทการลา">
            {Object.entries(LEAVE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <span />
          <label>ตั้งแต่วันที่<input type="date" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value, end: f.end && f.end >= e.target.value ? f.end : e.target.value, days: '', half: false })} aria-label="ลาตั้งแต่วันที่" /></label>
          <label>ถึงวันที่<input type="date" value={f.end} min={f.start || undefined} onChange={(e) => setF({ ...f, end: e.target.value, days: '', half: false })} aria-label="ลาถึงวันที่" /></label>
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          {f.start && f.start === f.end && <label className="row" style={{ fontWeight: 400, flex: '0 0 auto' }}><input type="checkbox" style={{ width: 22, minHeight: 22, flex: '0 0 auto' }} checked={f.half} onChange={(e) => setF({ ...f, half: e.target.checked, days: '' })} /> ลาครึ่งวัน</label>}
          <label htmlFor="rdays" style={{ flex: '0 0 auto' }}>จำนวนวันลา</label>
          <input id="rdays" type="number" min={0.5} step={0.5} value={f.days} placeholder={String(autoDays)} onChange={(e) => setF({ ...f, days: e.target.value })} style={{ maxWidth: 110 }} />
        </div>
        <p className="hint">ระบบนับวันทำการให้ (ไม่นับเสาร์–อาทิตย์และวันหยุดในปฏิทิน) แก้ได้ถ้าระเบียบนับต่างออกไป</p>
        <label>เหตุผลการลา<textarea value={f.reason} maxLength={500} onChange={(e) => setF({ ...f, reason: e.target.value })} aria-label="เหตุผลการลา" placeholder="เช่น ป่วย / ธุระส่วนตัว / พักผ่อน (ไม่ต้องระบุอาการหรือข้อมูลสุขภาพโดยละเอียด)" /></label>
        <label>ติดต่อได้ที่ (ไม่บังคับ)<input value={f.contact} maxLength={200} onChange={(e) => setF({ ...f, contact: e.target.value })} aria-label="ติดต่อได้ที่" placeholder="เช่น ที่อยู่ระหว่างลา หรือเบอร์โทร" /></label>
        <button className="btn" style={{ marginTop: 8 }} disabled={!valid || busy} onClick={submit}>{busy ? 'กำลังส่ง…' : `ส่งใบลา${days > 0 ? ` (${fmtDays(days)} วัน)` : ''}`}</button>
        {director && <p className="hint">ใบลาของผู้อำนวยการเองไม่สามารถอนุมัติตนเองได้ — ให้เจ้าหน้าที่บุคคลบันทึกการลาตามช่องทางปกติ</p>}
      </section>

      <section className="card">
        <h2>ใบลาของฉัน</h2>
        {mine.length === 0 ? <p className="hint">ยังไม่มีใบลา</p> : (
          <div className="table-wrap"><table aria-label="ใบลาของฉัน"><thead><tr><th>ประเภท</th><th>ช่วงวันที่</th><th>วัน</th><th>สถานะ</th><th></th></tr></thead><tbody>
            {mine.map((r) => <tr key={r.id}>
              <td>{LEAVE_TYPES[r.leave_type] ?? r.leave_type}</td><td>{period(r)}</td><td>{fmtDays(Number(r.days))}</td>
              <td><ReqBadge s={r.status} />{r.decision_note && <div className="hint">หมายเหตุ ผอ.: {r.decision_note}</div>}</td>
              <td>{r.status === 'PENDING' && <button className="btn small secondary" onClick={() => cancel(r)}>ยกเลิก</button>}</td>
            </tr>)}
          </tbody></table></div>
        )}
      </section>

      {me && <MyLeave userId={me} />}
    </>
  );
}

// ---------- ส่วนของผู้อำนวยการ ----------
function LeaveApprovals({ org, me, holidays }: { org?: string; me: string; holidays: Set<string> }) {
  const [reqs, setReqs] = useState<LeaveRequest[]>([]);
  const [people, setPeople] = useState<Record<string, string>>({});
  const [records, setRecords] = useState<LeaveRecord[]>([]);
  const [linked, setLinked] = useState<Set<string>>(new Set());
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState('');
  const [tick, setTick] = useState(0);
  const fy = fiscalYear(bangkokDateISO());
  const range = fiscalRange(fy);

  useEffect(() => {
    sb().from('profiles').select('id, first_name, last_name').then(({ data }) =>
      setPeople(Object.fromEntries((data ?? []).map((p: any) => [p.id, `${p.first_name} ${p.last_name}`]))));
  }, []);
  useEffect(() => {
    const since = new Date(Date.now() - 45 * 86400000).toISOString().slice(0, 10);
    sb().from('leave_requests').select('*').neq('user_id', me).or(`status.eq.PENDING,decided_at.gte.${since}`)
      .order('created_at', { ascending: true }).limit(300)
      .then(({ data, error }) => { if (error) setMsg({ ok: false, t: errText(error.message) }); else setReqs((data ?? []) as LeaveRequest[]); });
    sb().from('leave_records').select('id, user_id, leave_type, start_date, end_date, days, request_id').gte('start_date', range.from).limit(5000)
      .then(({ data }) => {
        setRecords((data ?? []) as LeaveRecord[]);
        setLinked(new Set((data ?? []).map((x: any) => x.request_id).filter(Boolean)));
      });
  }, [me, tick]);

  const summary = useMemo(() => summarizeLeaves(records, range, holidays), [records, holidays]);
  const pending = reqs.filter((r) => r.status === 'PENDING');
  const key = (r: { user_id: string; leave_type: string; start_date: string; end_date: string }) => `${r.user_id}|${r.leave_type}|${r.start_date}|${r.end_date}`;
  const recKeys = useMemo(() => new Set(records.map(key)), [records]);
  // อนุมัติแล้วแต่ยังไม่มีวันลา (ไม่นับกรณีเจ้าหน้าที่บุคคลบันทึกช่วงเดียวกันไว้แล้ว)
  const unrecorded = reqs.filter((r) => r.status === 'APPROVED' && r.decided_by === me && !linked.has(r.id) && !recKeys.has(key(r)));
  const decided = reqs.filter((r) => r.status === 'APPROVED' || r.status === 'REJECTED').sort((a, b) => (b.decided_at ?? '').localeCompare(a.decided_at ?? ''));
  const who = (id: string) => people[id] ?? 'บุคลากร';

  async function record(r: LeaveRequest): Promise<string | null> {
    const { error } = await sb().from('leave_records').insert({
      organization_id: org, user_id: r.user_id, leave_type: r.leave_type, start_date: r.start_date, end_date: r.end_date,
      days: Number(r.days), source: 'REQUEST', request_id: r.id, note: 'ตามใบลาที่ผู้อำนวยการอนุมัติ',
    });
    if (!error) return null;
    if (/unique|duplicate|23505/i.test(error.message)) return 'มีบันทึกวันลาช่วงนี้อยู่แล้ว (เจ้าหน้าที่บุคคลบันทึกไว้ก่อน) — ไม่ต้องบันทึกซ้ำ';
    return errText(error.message);
  }

  async function decide(r: LeaveRequest, approve: boolean) {
    const note = (notes[r.id] ?? '').trim();
    if (!approve && !note && !window.confirm('ไม่อนุมัติโดยไม่ระบุเหตุผล ?')) return;
    setBusy(r.id); setMsg(null);
    const { data, error } = await sb().from('leave_requests')
      .update({ status: approve ? 'APPROVED' : 'REJECTED', decided_by: me, decided_at: new Date().toISOString(), decision_note: note || null })
      .eq('id', r.id).eq('status', 'PENDING').select('id');
    if (error) { setBusy(''); setMsg({ ok: false, t: errText(error.message) }); return; }
    if (!data?.length) { setBusy(''); setMsg({ ok: false, t: 'ใบลานี้ถูกยกเลิกหรือพิจารณาไปแล้ว' }); setTick((x) => x + 1); return; }
    if (approve) {
      const e = await record(r);
      setMsg(e ? { ok: false, t: `อนุมัติแล้ว แต่ยังบันทึกวันลาไม่สำเร็จ: ${e}` } : { ok: true, t: `อนุมัติใบลาของ ${who(r.user_id)} และบันทึกวันลาแล้ว` });
    } else setMsg({ ok: true, t: `ไม่อนุมัติใบลาของ ${who(r.user_id)} แล้ว` });
    setBusy(''); setTick((x) => x + 1);
  }

  async function retry(r: LeaveRequest) {
    setBusy(r.id);
    const e = await record(r);
    setBusy(''); setMsg(e ? { ok: false, t: e } : { ok: true, t: 'บันทึกวันลาแล้ว' }); setTick((x) => x + 1);
  }

  const used = (uid: string) => {
    const u = summary[uid] ?? {};
    const parts = [...MAIN_TYPES, ...Object.keys(u).filter((t) => !MAIN_TYPES.includes(t))].filter((t) => u[t]).map((t) => `${LEAVE_SHORT[t] ?? LEAVE_TYPES[t]} ${u[t].count} ครั้ง ${fmtDays(u[t].days)} วัน`);
    return parts.length ? parts.join(' · ') : 'ยังไม่มีการลา';
  };

  return (
    <section className="card">
      <h1>ใบลารอพิจารณา {pending.length > 0 && <span className="badge tone-warning">{pending.length} ใบ</span>}</h1>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.t}</div>}
      {pending.length === 0 && <p className="hint">ไม่มีใบลารอพิจารณา</p>}
      {pending.map((r) => (
        <div key={r.id} className="card" role="group" style={{ margin: '10px 0', padding: 12 }} aria-label={`ใบลาของ ${who(r.user_id)}`}>
          <b>{who(r.user_id)}</b> · {LEAVE_TYPES[r.leave_type] ?? r.leave_type} · <b>{fmtDays(Number(r.days))} วัน</b>
          <div>{period(r)}</div>
          <div>เหตุผล: {r.reason}</div>
          {r.contact && <div>ติดต่อได้ที่: {r.contact}</div>}
          <div className="hint">ลามาแล้วในปีงบประมาณ {fy}: {used(r.user_id)}</div>
          <input placeholder="หมายเหตุผู้อำนวยการ (ไม่บังคับ)" maxLength={500} value={notes[r.id] ?? ''} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} aria-label={`หมายเหตุใบลาของ ${who(r.user_id)}`} style={{ marginTop: 8 }} />
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn" disabled={busy === r.id} onClick={() => decide(r, true)}>อนุมัติ</button>
            <button className="btn danger" disabled={busy === r.id} onClick={() => decide(r, false)}>ไม่อนุมัติ</button>
          </div>
        </div>
      ))}

      {unrecorded.length > 0 && <>
        <h2>อนุมัติแล้วแต่ยังไม่ได้บันทึกวันลา</h2>
        {unrecorded.map((r) => <div key={r.id} className="row" style={{ margin: '6px 0' }}>
          <span>{who(r.user_id)} · {LEAVE_TYPES[r.leave_type]} · {period(r)}</span>
          <button className="btn small" disabled={busy === r.id} onClick={() => retry(r)}>บันทึกวันลา</button>
        </div>)}
      </>}

      {decided.length > 0 && <>
        <h2>พิจารณาแล้ว (45 วันล่าสุด)</h2>
        <div className="table-wrap"><table aria-label="ใบลาที่พิจารณาแล้ว"><thead><tr><th>บุคลากร</th><th>ประเภท</th><th>ช่วงวันที่</th><th>วัน</th><th>ผล</th></tr></thead><tbody>
          {decided.map((r) => <tr key={r.id}><td>{who(r.user_id)}</td><td>{LEAVE_TYPES[r.leave_type] ?? r.leave_type}</td><td>{period(r)}</td><td>{fmtDays(Number(r.days))}</td><td><ReqBadge s={r.status} /></td></tr>)}
        </tbody></table></div>
      </>}
    </section>
  );
}
