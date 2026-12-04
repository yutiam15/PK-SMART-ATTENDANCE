import { useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';
import { rpc } from '../lib/api';
import { bangkokDateISO, bangkokToISO, thaiDateTime, workDateThai } from '../lib/thaiDate';
import { CORRECTION_TYPES, CORRECTION_TYPE_LABEL, EVENT_TYPE_LABEL, WORK_TYPES, WORK_TYPE_LABEL } from '../lib/labels';
import { StatusBadge } from '../components/StatusBadge';

export function Corrections() {
  const { status } = useAuth();
  const [params] = useSearchParams();
  const today = bangkokDateISO();
  const [f, setF] = useState({ work_date: today, request_type: params.get('type') ?? 'FORGOT', event_type: 'CHECK_IN', time: '08:30', work_type: 'OFFICE', detail: '', reason: '', evidence: '', target: '' });
  const [list, setList] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });

  const load = () => status && sb().from('correction_requests').select('*').eq('user_id', status.profile.id).order('submitted_at', { ascending: false }).limit(100)
    .then(({ data }) => setList(data ?? []));
  useEffect(() => { void load(); }, [status?.profile.id]);
  useEffect(() => {
    if (!status) return;
    sb().from('attendance_events').select('id, reference_no, event_type, effective_time, work_type').eq('user_id', status.profile.id).eq('work_date', f.work_date)
      .then(({ data }) => setEvents(data ?? []));
  }, [status?.profile.id, f.work_date]);

  async function submit(e: FormEvent) {
    e.preventDefault(); setMsg(null); setBusy(true);
    try {
      const r = await rpc('submit_correction_request', {
        p_work_date: f.work_date, p_request_type: f.request_type, p_requested_event_type: f.event_type,
        p_requested_time: bangkokToISO(f.work_date, f.time), p_requested_work_type: f.work_type,
        p_requested_work_detail: f.detail || null, p_reason: f.reason, p_evidence_note: f.evidence || null,
        p_target_event_id: f.target || null,
      });
      setMsg({ ok: r.ok, t: r.message ?? (r.ok ? 'ส่งคำขอแล้ว' : 'ส่งคำขอไม่สำเร็จ') });
      if (r.ok) { setF({ ...f, reason: '', evidence: '', detail: '' }); void load(); }
    } catch (ex) { setMsg({ ok: false, t: ex instanceof Error ? ex.message : String(ex) }); }
    finally { setBusy(false); }
  }
  async function cancel(id: string) {
    const r = await rpc('cancel_correction_request', { p_id: id });
    setMsg({ ok: r.ok, t: r.ok ? 'ยกเลิกคำขอแล้ว' : r.message ?? 'ยกเลิกไม่ได้' }); void load();
  }

  return (
    <>
      <section className="card">
        <h1>ยื่นคำขอแก้ไข / ลงเวลาด้วยเหตุจำเป็น</h1>
        <p className="hint">ใช้เมื่อลืมลงเวลา อินเทอร์เน็ตขัดข้อง อ่านพิกัดไม่ได้ หรือลงเวลาผิดประเภท — ข้อมูลเดิมจะไม่ถูกแก้ไขหรือลบ ระบบจะบันทึกรายการใหม่เมื่อผู้มีอำนาจอนุมัติเท่านั้น</p>
        <form onSubmit={submit}>
          <div className="grid grid-2">
            <div><label htmlFor="c-type">ประเภทคำขอ</label>
              <select id="c-type" value={f.request_type} onChange={set('request_type')}>{CORRECTION_TYPES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</select></div>
            <div><label htmlFor="c-date">วันที่ปฏิบัติราชการ</label><input id="c-date" type="date" max={today} value={f.work_date} onChange={set('work_date')} /></div>
            <div><label htmlFor="c-ev">รายการ</label>
              <select id="c-ev" value={f.event_type} onChange={set('event_type')}><option value="CHECK_IN">ลงเวลาเข้า</option><option value="CHECK_OUT">ลงเวลาออก</option></select></div>
            <div><label htmlFor="c-time">เวลาที่ขอบันทึก (เวลาไทย)</label><input id="c-time" type="time" value={f.time} onChange={set('time')} /></div>
            <div><label htmlFor="c-wt">ประเภทการปฏิบัติราชการ</label>
              <select id="c-wt" value={f.work_type} onChange={set('work_type')}>{[...WORK_TYPES, { value: 'LEAVE', label: 'ลาราชการ' }].map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}</select></div>
            <div><label htmlFor="c-target">รายการเดิมที่ต้องการแก้ (ถ้ามี)</label>
              <select id="c-target" value={f.target} onChange={set('target')}>
                <option value="">— ไม่มี (ไม่ได้ลงเวลา) —</option>
                {events.filter((e) => e.event_type === f.event_type).map((e) => <option key={e.id} value={e.id}>{e.reference_no} · {thaiDateTime(e.effective_time)} · {WORK_TYPE_LABEL[e.work_type]}</option>)}
              </select></div>
          </div>
          {f.work_type !== 'OFFICE' && f.work_type !== 'LEAVE' && (<><label htmlFor="c-detail">รายละเอียดภารกิจ</label><input id="c-detail" maxLength={500} value={f.detail} onChange={set('detail')} /></>)}
          <label htmlFor="c-reason">เหตุผล (อย่างน้อย 10 ตัวอักษร)</label>
          <textarea id="c-reason" maxLength={1000} value={f.reason} onChange={set('reason')} required />
          <label htmlFor="c-ev2">หลักฐานประกอบ (ถ้ามี) — ระบุเลขที่หนังสือ/คำสั่ง/ผู้รับรอง</label>
          <input id="c-ev2" maxLength={500} value={f.evidence} onChange={set('evidence')} placeholder="ไม่ต้องแนบรูปถ่ายบุคคลหรือเอกสารที่มีเลขบัตรประชาชน" />
          {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.t}</div>}
          <button className="btn" style={{ marginTop: 12 }} disabled={busy}>ส่งคำขอ</button>
        </form>
      </section>
      <section className="card">
        <h2>คำขอของฉัน</h2>
        <div className="table-wrap"><table>
          <thead><tr><th>วันที่ยื่น</th><th>วันที่ขอแก้</th><th>ประเภท</th><th>รายการ/เวลา</th><th>เหตุผล</th><th>สถานะ</th><th>ผลพิจารณา</th><th></th></tr></thead>
          <tbody>
            {list.map((c) => (
              <tr key={c.id}>
                <td>{thaiDateTime(c.submitted_at)}</td><td>{workDateThai(c.work_date)}</td><td>{CORRECTION_TYPE_LABEL[c.request_type]}</td>
                <td>{EVENT_TYPE_LABEL[c.requested_event_type]} {thaiDateTime(c.requested_time)}<div className="hint">{WORK_TYPE_LABEL[c.requested_work_type]}</div></td>
                <td>{c.reason}</td><td><StatusBadge kind="approval" value={c.status} /></td>
                <td>{c.decision_reason ?? ''}{c.decided_at && <div className="hint">{thaiDateTime(c.decided_at)}</div>}</td>
                <td>{c.status === 'PENDING' && <button className="btn small secondary" onClick={() => cancel(c.id)}>ยกเลิก</button>}</td>
              </tr>
            ))}
            {list.length === 0 && <tr><td colSpan={8} className="center muted">ยังไม่มีคำขอ</td></tr>}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
