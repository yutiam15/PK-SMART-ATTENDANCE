import { useEffect, useState } from 'react';
import { sb } from '../lib/supabase';
import { useAuth } from '../lib/session';
import { thaiDateTime, workDateThai, bangkokDateISO } from '../lib/thaiDate';
import { EVENT_TYPE_LABEL, FLAG_LABEL, WORK_TYPE_LABEL } from '../lib/labels';
import { StatusBadge } from '../components/StatusBadge';
import { MapView } from '../components/MapView';
import { rpc, type AttendanceEvent } from '../lib/api';
import { MyLeave } from '../components/LeavePanel';

export function History() {
  const { status } = useAuth();
  const [rows, setRows] = useState<(AttendanceEvent & { effective: string })[]>([]);
  const [sel, setSel] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [from, setFrom] = useState(() => bangkokDateISO(Date.now() - 31 * 86400_000));

  useEffect(() => {
    if (!status) return;
    sb().from('attendance_events')
      .select('id, reference_no, event_type, source, server_timestamp, effective_time, work_date, latitude, longitude, accuracy_meters, distance_from_office, location_status, work_type, work_detail, approval_status, attendance_flags, boundary_version, office_config_version')
      .eq('user_id', status.profile.id).gte('work_date', from).order('server_timestamp', { ascending: false }).limit(200)
      .then(({ data, error }) => { if (error) setErr(error.message); else setRows((data ?? []) as any); });
  }, [status?.profile.id, from]);

  async function open(id: string) {
    const r = await rpc<any>('get_event_location', { p_event_id: id });
    setSel(r.ok ? r.event : null);
  }

  return (
    <>
      <section className="card">
        <h1>ประวัติการลงเวลาของฉัน</h1>
        <div className="row"><label htmlFor="from" style={{ flex: '0 0 auto' }}>ตั้งแต่วันที่</label><input id="from" type="date" value={from} onChange={(e) => setFrom(e.target.value)} style={{ maxWidth: 200 }} /></div>
        {err && <div className="alert error">{err}</div>}
        <div className="table-wrap">
          <table>
            <thead><tr><th>วันที่</th><th>รายการ</th><th>เวลา</th><th>สถานที่</th><th>ประเภทงาน</th><th>อนุมัติ</th><th>เลขอ้างอิง</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{workDateThai(r.work_date)}</td>
                  <td>{EVENT_TYPE_LABEL[r.event_type]}{r.source === 'CORRECTION' && <div className="hint">(แก้ไขตามคำขอ)</div>}</td>
                  <td>{thaiDateTime(r.effective_time)}</td>
                  <td><StatusBadge kind="location" value={r.location_status} /></td>
                  <td>{WORK_TYPE_LABEL[r.work_type]}{r.work_detail && <div className="hint">{r.work_detail}</div>}</td>
                  <td><StatusBadge kind="approval" value={r.approval_status} /><div className="hint">{r.attendance_flags.map((f) => FLAG_LABEL[f] ?? f).join(' · ')}</div></td>
                  <td className="mono">{r.reference_no}</td>
                  <td>{r.latitude != null && <button className="btn small secondary" onClick={() => open(r.id)}>แผนที่</button>}</td>
                </tr>
              ))}
              {rows.length === 0 && <tr><td colSpan={8} className="center muted">ไม่มีรายการ</td></tr>}
            </tbody>
          </table>
        </div>
        <p className="hint">สถานะการอนุมัติในตารางนี้เป็นค่าเริ่มต้น ณ เวลาบันทึก ผลการพิจารณาล่าสุดดูได้ที่ปุ่ม "แผนที่" หรือรายงานรายบุคคล</p>
      </section>
      {sel && (
        <section className="card">
          <h2>{EVENT_TYPE_LABEL[sel.event_type]} · {thaiDateTime(sel.server_timestamp)} <StatusBadge kind="approval" value={sel.approval_status} /></h2>
          <MapView points={[{ lat: sel.latitude, lng: sel.longitude, accuracy: sel.accuracy_meters, label: sel.reference_no }]} offices={sel.office ? [sel.office] : []} />
        </section>
      )}
      {status && <MyLeave userId={status.profile.id} />}
    </>
  );
}
