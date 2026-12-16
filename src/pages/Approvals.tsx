import { useEffect, useState } from 'react';
import { rpc } from '../lib/api';
import { thaiDateTime, workDateThai } from '../lib/thaiDate';
import { CORRECTION_TYPE_LABEL, EVENT_TYPE_LABEL, FLAG_LABEL, GPS_TIME_LABEL, WORK_TYPE_LABEL } from '../lib/labels';
import { certifyGpsFallback, listGpsFallbacks, type GpsFallback } from '../lib/gpsApi';
import { StatusBadge } from '../components/StatusBadge';
import { MapView } from '../components/MapView';

export function Approvals() {
  const [data, setData] = useState<{ events: any[]; corrections: any[] } | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [mapEv, setMapEv] = useState<any>(null);
  // คำสั่ง 040/2569: คำขอลงเวลาสำรอง (GPS ขัดข้อง) — ผูกกับคำขอแก้ไขเดิม · ต้องรับรองเวลาก่อนอนุมัติ
  const [gps, setGps] = useState<Record<string, GpsFallback>>({});
  const [basis, setBasis] = useState<Record<string, 'REPORTED' | 'SUBMITTED'>>({});
  const [cert, setCert] = useState<Record<string, { reason: string; evidence: string }>>({});
  const loadGps = () => listGpsFallbacks().then((rows) => setGps(Object.fromEntries(rows.map((r) => [r.correction_request_id, r])))).catch(() => setGps({}));
  // ป้องกันหน้าล้มถ้าได้ผลลัพธ์ที่ไม่มีรายการ (เช่น ข้อผิดพลาดจากเซิร์ฟเวอร์) — แสดงข้อความแทน
  const load = () => rpc<any>('list_pending_approvals').then((r) => {
    setData({ events: Array.isArray(r?.events) ? r.events : [], corrections: Array.isArray(r?.corrections) ? r.corrections : [] });
    if (r && r.ok === false) setMsg({ ok: false, t: r.message ?? 'โหลดรายการไม่สำเร็จ' });
  }).catch((e) => setMsg({ ok: false, t: e.message }));
  useEffect(() => { void load(); void loadGps(); }, []);

  async function decide(kind: 'event' | 'correction', id: string, decision: 'APPROVED' | 'REJECTED') {
    const fn = kind === 'event' ? 'decide_attendance_event' : 'decide_correction_request';
    const args = kind === 'event' ? { p_event_id: id, p_decision: decision, p_reason: reasons[id] ?? '' } : { p_id: id, p_decision: decision, p_reason: reasons[id] ?? '' };
    try {
      const r = await rpc(fn, args);
      setMsg({ ok: r.ok, t: r.ok ? (decision === 'APPROVED' ? 'อนุมัติแล้ว' : 'ไม่อนุมัติแล้ว') + (r.reference_no ? ` (เลขอ้างอิงรายการใหม่ ${r.reference_no})` : '') : r.message ?? 'ไม่สำเร็จ' });
      void load(); void loadGps();
    } catch (e) { setMsg({ ok: false, t: e instanceof Error ? e.message : String(e) }); }
  }
  async function certify(g: GpsFallback) {
    const b = basis[g.id];
    const c = cert[g.id] ?? { reason: '', evidence: '' };
    if (!b) { setMsg({ ok: false, t: 'กรุณาเลือกเวลาที่รับรองก่อน' }); return; }
    try {
      const r = await certifyGpsFallback(g.id, b, c.reason, c.evidence);
      setMsg({ ok: true, t: `รับรองเวลาปฏิบัติราชการ ${thaiDateTime(r.certified_time!)} แล้ว — กด "อนุมัติ" เพื่อบันทึกตามกระบวนการเดิม` });
      void load(); void loadGps();
    } catch (e) { setMsg({ ok: false, t: e instanceof Error ? e.message : String(e) }); }
  }
  const gpsBox = (g: GpsFallback) => (
    <div className="gps-certify" data-testid="gps-certify" style={{ marginTop: 6 }}>
      <div className="gps-times">
        <div><span className="hint">{GPS_TIME_LABEL.reported}</span><div><b>{g.failure_reported_at ? thaiDateTime(g.failure_reported_at) : 'ไม่มีบันทึก'}</b></div></div>
        <div><span className="hint">{GPS_TIME_LABEL.submitted}</span><div><b>{thaiDateTime(g.submitted_at)}</b></div></div>
        <div><span className="hint">{GPS_TIME_LABEL.certified}</span><div data-testid="gps-certified"><b>{g.certified_time ? thaiDateTime(g.certified_time) : 'ยังไม่รับรอง'}</b></div></div>
        {g.certified_time && <>
          <div><span className="hint">เหตุผลการรับรอง</span><div>{g.certified_reason}</div></div>
          <div><span className="hint">หลักฐานที่ใช้ตรวจสอบ</span><div>{g.certified_evidence}</div></div>
        </>}
      </div>
      <div className="hint">อุปกรณ์: {g.platform ?? '–'}{g.is_pwa ? ' (PWA)' : ''} · สิทธิ์ตำแหน่ง: {g.permission_state ?? '–'}{g.best_accuracy_m != null ? ` · ความแม่นยำดีที่สุด ±${Math.round(g.best_accuracy_m)} ม.` : ''} · ไม่มีพิกัด</div>
      {!g.certified_time && <fieldset style={{ border: 0, padding: 0, marginTop: 4 }}>
        <legend className="hint">เลือกเวลาที่รับรอง (ไม่มีค่าเริ่มต้น)</legend>
        {g.failure_reported_at && <label style={{ display: 'block' }}><input type="radio" name={`b-${g.id}`} checked={basis[g.id] === 'REPORTED'} onChange={() => setBasis({ ...basis, [g.id]: 'REPORTED' })} /> {GPS_TIME_LABEL.reported}</label>}
        <label style={{ display: 'block' }}><input type="radio" name={`b-${g.id}`} checked={basis[g.id] === 'SUBMITTED'} onChange={() => setBasis({ ...basis, [g.id]: 'SUBMITTED' })} /> {GPS_TIME_LABEL.submitted}</label>
        <label htmlFor={`cr-${g.id}`} className="hint">เหตุผลการรับรอง (อย่างน้อย 10 ตัวอักษร)</label>
        <input id={`cr-${g.id}`} value={cert[g.id]?.reason ?? ''} maxLength={500} placeholder="เช่น ตรวจสอบแล้วว่าปฏิบัติงานอยู่ที่สำนักงานจริง"
          onChange={(e) => setCert({ ...cert, [g.id]: { reason: e.target.value, evidence: cert[g.id]?.evidence ?? '' } })} />
        <label htmlFor={`ce-${g.id}`} className="hint">หลักฐานที่ใช้ตรวจสอบ (อย่างน้อย 5 ตัวอักษร)</label>
        <input id={`ce-${g.id}`} value={cert[g.id]?.evidence ?? ''} maxLength={500} placeholder="เช่น หัวหน้ากลุ่มยืนยัน / สมุดลงเวลาสำรอง / กล้องวงจรปิด"
          onChange={(e) => setCert({ ...cert, [g.id]: { reason: cert[g.id]?.reason ?? '', evidence: e.target.value } })} />
        <button className="btn small" data-testid="btn-gps-certify" style={{ marginTop: 6 }}
          disabled={!basis[g.id] || (cert[g.id]?.reason ?? '').trim().length < 10 || (cert[g.id]?.evidence ?? '').trim().length < 5}
          onClick={() => certify(g)}>บันทึกการรับรองเวลา</button>
      </fieldset>}
    </div>
  );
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
                  {(c.review_flags ?? []).length > 0 && <div style={{ marginTop: 4 }}>{c.review_flags.map((f: string) => <span key={f} className="badge tone-warning" style={{ marginRight: 4 }}>{FLAG_LABEL[f] ?? f}</span>)}</div>}
                  {gps[c.id] && gpsBox(gps[c.id])}</td>
                <td>{thaiDateTime(c.submitted_at)}</td>
                <td style={{ minWidth: 220 }}>{reasonBox(c.id)}<div className="row" style={{ marginTop: 6 }}>
                  <button className="btn small success" disabled={Boolean(gps[c.id] && !gps[c.id].certified_time)} title={gps[c.id] && !gps[c.id].certified_time ? 'ต้องรับรองเวลาก่อนอนุมัติ' : undefined} onClick={() => decide('correction', c.id, 'APPROVED')}>อนุมัติ</button>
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
