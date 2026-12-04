import { useEffect, useState } from 'react';
import { rpc } from '../lib/api';
import { thaiDateTime, workDateThai } from '../lib/thaiDate';
import { CORRECTION_TYPE_LABEL, EVENT_TYPE_LABEL, FLAG_LABEL, WORK_TYPE_LABEL } from '../lib/labels';
import { StatusBadge } from '../components/StatusBadge';
import { MapView } from '../components/MapView';

export function Approvals() {
  const [data, setData] = useState<{ events: any[]; corrections: any[] } | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [mapEv, setMapEv] = useState<any>(null);
  // ป้องกันหน้าล้มถ้าได้ผลลัพธ์ที่ไม่มีรายการ (เช่น ข้อผิดพลาดจากเซิร์ฟเวอร์) — แสดงข้อความแทน
  const load = () => rpc<any>('list_pending_approvals').then((r) => {
    setData({ events: Array.isArray(r?.events) ? r.events : [], corrections: Array.isArray(r?.corrections) ? r.corrections : [] });
    if (r && r.ok === false) setMsg({ ok: false, t: r.message ?? 'โหลดรายการไม่สำเร็จ' });
  }).catch((e) => setMsg({ ok: false, t: e.message }));
  useEffect(() => { void load(); }, []);

  async function decide(kind: 'event' | 'correction', id: string, decision: 'APPROVED' | 'REJECTED') {
    const fn = kind === 'event' ? 'decide_attendance_event' : 'decide_correction_request';
    const args = kind === 'event' ? { p_event_id: id, p_decision: decision, p_reason: reasons[id] ?? '' } : { p_id: id, p_decision: decision, p_reason: reasons[id] ?? '' };
    try {
      const r = await rpc(fn, args);
      setMsg({ ok: r.ok, t: r.ok ? (decision === 'APPROVED' ? 'อนุมัติแล้ว' : 'ไม่อนุมัติแล้ว') + (r.reference_no ? ` (เลขอ้างอิงรายการใหม่ ${r.reference_no})` : '') : r.message ?? 'ไม่สำเร็จ' });
      void load();
    } catch (e) { setMsg({ ok: false, t: e instanceof Error ? e.message : String(e) }); }
  }
  const reasonBox = (id: string) => (
    <input placeholder="เหตุผล (จำเป็นเมื่อไม่อนุมัติ)" value={reasons[id] ?? ''} onChange={(e) => setReasons({ ...reasons, [id]: e.target.value })} />
  );

  return (
    <>
      <div className="alert info">ผู้พิจารณาไม่สามารถอนุมัติรายการของตนเองได้ — รายการของผู้อำนวยการจะส่งให้ผู้อนุมัติสำรองที่กำหนดในการตั้งค่า</div>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.t}</div>}
      <section className="card">
        <h1>รายการลงเวลาที่รอพิจารณา ({data?.events.length ?? 0})</h1>
        <div className="table-wrap"><table>
          <thead><tr><th>บุคลากร</th><th>รายการ</th><th>สถานที่</th><th>ภารกิจ/เหตุผล</th><th>หมายเหตุ</th><th>พิจารณา</th></tr></thead>
          <tbody>
            {data?.events.map((e) => (
              <tr key={e.id}>
                <td>{e.user_name}<div className="hint mono">{e.reference_no}</div></td>
                <td>{EVENT_TYPE_LABEL[e.event_type]}<div className="hint">{thaiDateTime(e.server_timestamp)}</div></td>
                <td><StatusBadge kind="location" value={e.location_status} /><div className="hint">{e.distance_from_office != null ? `ห่างสำนักงาน ${Math.round(e.distance_from_office)} ม.` : ''} ±{Math.round(e.accuracy_meters ?? 0)} ม.</div>
                  {e.latitude != null && <button className="btn small secondary" onClick={() => setMapEv(e)}>แผนที่</button>}</td>
                <td>{WORK_TYPE_LABEL[e.work_type]}<div className="hint">{e.work_detail}</div>{e.outside_reason && <div className="hint">เหตุผล: {e.outside_reason}</div>}{e.approval_ref && <div className="hint">อ้างอิง: {e.approval_ref}</div>}</td>
                <td className="hint">{(e.attendance_flags ?? []).map((f: string) => FLAG_LABEL[f] ?? f).join(' · ')}</td>
                <td style={{ minWidth: 220 }}>{reasonBox(e.id)}<div className="row" style={{ marginTop: 6 }}>
                  <button className="btn small success" onClick={() => decide('event', e.id, 'APPROVED')}>อนุมัติ</button>
                  <button className="btn small danger" onClick={() => decide('event', e.id, 'REJECTED')}>ไม่อนุมัติ</button></div></td>
              </tr>
            ))}
            {data && data.events.length === 0 && <tr><td colSpan={6} className="center muted">ไม่มีรายการรอพิจารณา</td></tr>}
          </tbody>
        </table></div>
      </section>
      {mapEv && <section className="card"><h2>{mapEv.user_name} · {thaiDateTime(mapEv.server_timestamp)}</h2>
        <MapView points={[{ lat: mapEv.latitude, lng: mapEv.longitude, accuracy: mapEv.accuracy_meters, label: mapEv.reference_no }]} /></section>}
      <section className="card">
        <h1>คำขอแก้ไข/ลงเวลาด้วยเหตุจำเป็น ({data?.corrections.length ?? 0})</h1>
        <div className="table-wrap"><table>
          <thead><tr><th>บุคลากร</th><th>ประเภท</th><th>ข้อมูลเดิม</th><th>ข้อมูลที่ขอ</th><th>เหตุผล/หลักฐาน</th><th>ยื่นเมื่อ</th><th>พิจารณา</th></tr></thead>
          <tbody>
            {data?.corrections.map((c) => (
              <tr key={c.id}>
                <td>{c.user_name}</td><td>{CORRECTION_TYPE_LABEL[c.request_type]}</td>
                <td>{c.original_data ? <>{c.original_data.reference_no}<div className="hint">{thaiDateTime(c.original_data.effective_time)} · {WORK_TYPE_LABEL[c.original_data.work_type]}</div></> : <span className="muted">ไม่มีรายการเดิม</span>}</td>
                <td>{workDateThai(c.work_date)} · {EVENT_TYPE_LABEL[c.requested_event_type]}<div className="hint">{thaiDateTime(c.requested_time)} · {WORK_TYPE_LABEL[c.requested_work_type]}</div>{c.requested_work_detail && <div className="hint">{c.requested_work_detail}</div>}</td>
                <td>{c.reason}{c.evidence_note && <div className="hint">หลักฐาน: {c.evidence_note}</div>}
                  {(c.review_flags ?? []).length > 0 && <div style={{ marginTop: 4 }}>{c.review_flags.map((f: string) => <span key={f} className="badge tone-warning" style={{ marginRight: 4 }}>{FLAG_LABEL[f] ?? f}</span>)}</div>}</td>
                <td>{thaiDateTime(c.submitted_at)}</td>
                <td style={{ minWidth: 220 }}>{reasonBox(c.id)}<div className="row" style={{ marginTop: 6 }}>
                  <button className="btn small success" onClick={() => decide('correction', c.id, 'APPROVED')}>อนุมัติ</button>
                  <button className="btn small danger" onClick={() => decide('correction', c.id, 'REJECTED')}>ไม่อนุมัติ</button></div></td>
              </tr>
            ))}
            {data && data.corrections.length === 0 && <tr><td colSpan={7} className="center muted">ไม่มีคำขอรอพิจารณา</td></tr>}
          </tbody>
        </table></div>
      </section>
    </>
  );
}
