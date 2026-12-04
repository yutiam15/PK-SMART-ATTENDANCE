import { useEffect, useState } from 'react';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';
import { workDateThai } from '../lib/thaiDate';
import { WORK_TYPES, WORK_TYPE_LABEL } from '../lib/labels';

const LEAVE_TYPES: Record<string, string> = { SICK: 'ลาป่วย', PERSONAL: 'ลากิจส่วนตัว', VACATION: 'ลาพักผ่อน', MATERNITY: 'ลาคลอดบุตร', ORDINATION: 'ลาอุปสมบท', OTHER: 'ลาอื่น ๆ' };

export function Hr() {
  const { status, hasRole } = useAuth();
  const org = status?.organization.id;
  const isHr = hasRole('HR_OFFICER');
  const [holidays, setHolidays] = useState<any[]>([]);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [assigns, setAssigns] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [h, setH] = useState({ date: '', name: '', kind: 'PUBLIC' });
  const [l, setL] = useState({ user: '', type: 'SICK', start: '', end: '', note: '' });
  const [a, setA] = useState({ user: '', type: 'AUDIT_FIELD', title: '', loc: '', ref: '', start: '', end: '', approve: true });
  const name = (id: string) => { const p = people.find((x) => x.id === id); return p ? `${p.first_name} ${p.last_name}` : id; };

  const load = () => {
    sb().from('holidays').select('*').order('holiday_date', { ascending: false }).limit(100).then(({ data }) => setHolidays(data ?? []));
    if (isHr) {
      sb().from('leave_records').select('*').order('start_date', { ascending: false }).limit(100).then(({ data }) => setLeaves(data ?? []));
      sb().from('work_assignments').select('*').order('start_date', { ascending: false }).limit(100).then(({ data }) => setAssigns(data ?? []));
      sb().from('profiles').select('id, first_name, last_name, employee_code').eq('status', 'ACTIVE').order('first_name').then(({ data }) => setPeople(data ?? []));
    }
  };
  useEffect(load, [isHr]);
  const done = (error: any, ok: string) => { setMsg(error ? { ok: false, t: error.message } : { ok: true, t: ok }); if (!error) load(); };

  return (
    <>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`}>{msg.t}</div>}
      <section className="card">
        <h1>ปฏิทินวันหยุดราชการ / วันหยุดพิเศษ</h1>
        <p className="hint">กำหนดตามประกาศของทางราชการ — ระบบไม่สร้างวันหยุดให้อัตโนมัติ</p>
        <div className="row">
          <input type="date" value={h.date} onChange={(e) => setH({ ...h, date: e.target.value })} aria-label="วันที่" />
          <input placeholder="ชื่อวันหยุด" value={h.name} onChange={(e) => setH({ ...h, name: e.target.value })} />
          <select value={h.kind} onChange={(e) => setH({ ...h, kind: e.target.value })}><option value="PUBLIC">วันหยุดราชการ</option><option value="SPECIAL">วันหยุดพิเศษ</option></select>
          <button className="btn" disabled={!h.date || !h.name} onClick={async () => {
            const { error } = await sb().from('holidays').insert({ organization_id: org, holiday_date: h.date, name: h.name, kind: h.kind });
            done(error, 'เพิ่มวันหยุดแล้ว'); setH({ date: '', name: '', kind: 'PUBLIC' });
          }}>เพิ่ม</button>
        </div>
        <div className="table-wrap"><table><thead><tr><th>วันที่</th><th>ชื่อ</th><th>ประเภท</th><th></th></tr></thead><tbody>
          {holidays.map((x) => <tr key={x.id}><td>{workDateThai(x.holiday_date)}</td><td>{x.name}</td><td>{x.kind === 'PUBLIC' ? 'วันหยุดราชการ' : 'วันหยุดพิเศษ'}</td>
            <td><button className="btn small secondary" onClick={async () => { const { error } = await sb().from('holidays').delete().eq('id', x.id); done(error, 'ลบแล้ว'); }}>ลบ</button></td></tr>)}
        </tbody></table></div>
      </section>
      {isHr && (<>
        <section className="card">
          <h2>บันทึกการลาราชการ</h2>
          <div className="grid grid-2">
            <select value={l.user} onChange={(e) => setL({ ...l, user: e.target.value })} aria-label="บุคลากร"><option value="">— เลือกบุคลากร —</option>{people.filter((p) => p.id !== status?.profile.id).map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name}</option>)}</select>
            <select value={l.type} onChange={(e) => setL({ ...l, type: e.target.value })} aria-label="ประเภทการลา">{Object.entries(LEAVE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <input type="date" value={l.start} onChange={(e) => setL({ ...l, start: e.target.value, end: l.end || e.target.value })} aria-label="ตั้งแต่" />
            <input type="date" value={l.end} onChange={(e) => setL({ ...l, end: e.target.value })} aria-label="ถึง" />
          </div>
          <input placeholder="หมายเหตุ (ไม่ต้องระบุอาการป่วยหรือข้อมูลอ่อนไหว)" value={l.note} onChange={(e) => setL({ ...l, note: e.target.value })} style={{ marginTop: 8 }} />
          <button className="btn" style={{ marginTop: 8 }} disabled={!l.user || !l.start || !l.end} onClick={async () => {
            const { error } = await sb().from('leave_records').insert({ organization_id: org, user_id: l.user, leave_type: l.type, start_date: l.start, end_date: l.end, note: l.note || null });
            done(error, 'บันทึกการลาแล้ว');
          }}>บันทึกการลา</button>
          <div className="table-wrap"><table><thead><tr><th>บุคลากร</th><th>ประเภท</th><th>ช่วงวันที่</th><th>หมายเหตุ</th><th></th></tr></thead><tbody>
            {leaves.map((x) => <tr key={x.id}><td>{name(x.user_id)}</td><td>{LEAVE_TYPES[x.leave_type]}</td><td>{workDateThai(x.start_date)} – {workDateThai(x.end_date)}</td><td>{x.note}</td>
              <td><button className="btn small secondary" onClick={async () => { const { error } = await sb().from('leave_records').delete().eq('id', x.id); done(error, 'ลบแล้ว'); }}>ลบ</button></td></tr>)}
          </tbody></table></div>
        </section>
        <section className="card">
          <h2>ภารกิจ / คำสั่งไปราชการ</h2>
          <p className="hint">เมื่อมีภารกิจที่อนุมัติแล้ว การลงเวลานอกสำนักงานตามประเภทงานนี้จะไม่ต้องรออนุมัติรายครั้ง</p>
          <div className="grid grid-2">
            <select value={a.user} onChange={(e) => setA({ ...a, user: e.target.value })} aria-label="บุคลากร"><option value="">— เลือกบุคลากร —</option>{people.filter((p) => p.id !== status?.profile.id).map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name}</option>)}</select>
            <select value={a.type} onChange={(e) => setA({ ...a, type: e.target.value })} aria-label="ประเภท">{WORK_TYPES.filter((w) => w.value !== 'OFFICE').map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}</select>
            <input placeholder="ชื่อภารกิจ" value={a.title} onChange={(e) => setA({ ...a, title: e.target.value })} />
            <input placeholder="สถานที่" value={a.loc} onChange={(e) => setA({ ...a, loc: e.target.value })} />
            <input placeholder="เลขที่คำสั่ง/หนังสืออนุมัติ" value={a.ref} onChange={(e) => setA({ ...a, ref: e.target.value })} />
            <div className="row"><input type="date" value={a.start} onChange={(e) => setA({ ...a, start: e.target.value, end: a.end || e.target.value })} aria-label="ตั้งแต่" /><input type="date" value={a.end} onChange={(e) => setA({ ...a, end: e.target.value })} aria-label="ถึง" /></div>
          </div>
          <label className="row" style={{ fontWeight: 400 }}><input type="checkbox" style={{ width: 22, minHeight: 22, flex: '0 0 auto' }} checked={a.approve} onChange={(e) => setA({ ...a, approve: e.target.checked })} /> บันทึกว่าได้รับอนุมัติตามคำสั่งแล้ว (ผู้บันทึกเป็นผู้รับรอง)</label>
          <button className="btn" disabled={!a.user || !a.title || !a.start || !a.end} onClick={async () => {
            const { error } = await sb().from('work_assignments').insert({ organization_id: org, user_id: a.user, work_type: a.type, title: a.title, location_text: a.loc || null, order_ref: a.ref || null,
              start_date: a.start, end_date: a.end, approved_by: a.approve ? status?.profile.id : null, approved_at: a.approve ? new Date().toISOString() : null });
            done(error, 'บันทึกภารกิจแล้ว');
          }}>บันทึกภารกิจ</button>
          <div className="table-wrap"><table><thead><tr><th>บุคลากร</th><th>ประเภท</th><th>ภารกิจ</th><th>ช่วงวันที่</th><th>อนุมัติ</th><th></th></tr></thead><tbody>
            {assigns.map((x) => <tr key={x.id}><td>{name(x.user_id)}</td><td>{WORK_TYPE_LABEL[x.work_type]}</td><td>{x.title}<div className="hint">{x.location_text} {x.order_ref}</div></td>
              <td>{workDateThai(x.start_date)} – {workDateThai(x.end_date)}</td><td>{x.approved_by ? 'อนุมัติแล้ว' : 'ยังไม่อนุมัติ'}</td>
              <td><button className="btn small secondary" onClick={async () => { const { error } = await sb().from('work_assignments').delete().eq('id', x.id); done(error, 'ลบแล้ว'); }}>ลบ</button></td></tr>)}
          </tbody></table></div>
        </section>
      </>)}
    </>
  );
}
