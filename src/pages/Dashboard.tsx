import { useEffect, useMemo, useState } from 'react';
import { sb } from '../lib/supabase';
import { rpc } from '../lib/api';
import { bangkokDateISO, thaiTimeShort, workDateThaiLong } from '../lib/thaiDate';
import { ATTENDANCE_STATUS, LOCATION_STATUS, WORK_TYPE_LABEL } from '../lib/labels';
import { StatusBadge } from '../components/StatusBadge';
import { MapView } from '../components/MapView';

const KPIS: [string, string][] = [
  ['total', 'บุคลากรทั้งหมด'], ['checked_in', 'ลงเวลาแล้ว'], ['not_checked_in', 'ยังไม่ลงเวลา'], ['late', 'ลงเวลาหลังกำหนด'],
  ['at_office', 'ในสำนักงาน'], ['inside_province', 'ในจังหวัด (นอกสำนักงาน)'], ['outside_province', 'นอกจังหวัด'],
  ['on_leave', 'ลาราชการ'], ['pending_approval', 'รออนุมัติ'], ['location_unverified', 'ยืนยันพิกัดไม่ได้'],
];

export function Dashboard() {
  const [date, setDate] = useState(bangkokDateISO());
  const [group, setGroup] = useState('');
  const [statusF, setStatusF] = useState('');
  const [locF, setLocF] = useState('');
  const [q, setQ] = useState('');
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mapEv, setMapEv] = useState<any>(null);

  useEffect(() => { sb().from('work_groups').select('id,name').eq('is_active', true).order('name').then(({ data }) => setGroups(data ?? [])); }, []);
  useEffect(() => {
    setErr(null);
    rpc<any>('get_dashboard', { p_date: date, p_work_group_id: group || null })
      .then((r) => (r.ok ? setD(r) : setErr(r.message ?? 'ไม่มีสิทธิ์'))).catch((e) => setErr(e.message));
  }, [date, group]);

  const rows = useMemo(() => (d?.rows ?? []).filter((r: any) =>
    (!statusF || r.attendance_status === statusF) && (!locF || r.location_status_in === locF) &&
    (!q || `${r.first_name} ${r.last_name} ${r.employee_code}`.includes(q.trim()))), [d, statusF, locF, q]);

  async function openMap(id: string) {
    const r = await rpc<any>('get_event_location', { p_event_id: id });
    if (r.ok) setMapEv(r.event);
  }

  return (
    <>
      <section className="card">
        <h1>Executive Dashboard</h1>
        <div className="grid grid-2">
          <div><label htmlFor="d-date">วันที่</label><input id="d-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><label htmlFor="d-group">กลุ่มตรวจสอบ</label><select id="d-group" value={group} onChange={(e) => setGroup(e.target.value)}>
            <option value="">ทุกกลุ่ม</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
        </div>
        <p className="muted">{workDateThaiLong(date)} {d && !d.is_working_day && '· ไม่ใช่วันทำงาน'}</p>
        {err && <div className="alert error">{err}</div>}
        {d && <div className="grid grid-kpi">{KPIS.map(([k, t]) => <div className="kpi" key={k} data-kpi={k}><b>{d.counts[k]}</b><span>{t}</span></div>)}</div>}
        <p className="hint">"ยังไม่ลงเวลา" ไม่ได้หมายถึงขาดราชการ — ต้องตรวจสอบการลา การไปราชการ และเหตุจำเป็นก่อน · ระบบไม่มีการติดตามตำแหน่งแบบ Live Tracking</p>
      </section>
      <section className="card">
        <div className="grid grid-2">
          <div><label htmlFor="d-st">สถานะการลงเวลา</label><select id="d-st" value={statusF} onChange={(e) => setStatusF(e.target.value)}>
            <option value="">ทั้งหมด</option>{Object.entries(ATTENDANCE_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
          <div><label htmlFor="d-loc">สถานะพื้นที่</label><select id="d-loc" value={locF} onChange={(e) => setLocF(e.target.value)}>
            <option value="">ทั้งหมด</option>{Object.entries(LOCATION_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></div>
        </div>
        <label htmlFor="d-q">ค้นหาบุคลากร</label><input id="d-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="ชื่อ หรือรหัสบุคลากร" />
        <div className="table-wrap" style={{ marginTop: 10 }}><table>
          <thead><tr><th>ชื่อ–นามสกุล</th><th>กลุ่ม</th><th>เวลาเข้า</th><th>เวลาออก</th><th>ประเภทงาน</th><th>สถานที่ลงเวลา</th><th>สถานะ</th><th>อนุมัติ</th></tr></thead>
          <tbody>
            {rows.map((r: any) => (
              <tr key={r.id}>
                <td>{r.first_name} {r.last_name}<div className="hint">{r.employee_code}</div></td>
                <td>{r.group_name ?? '–'}</td>
                <td>{thaiTimeShort(r.check_in_at)}{r.check_in_event_id && <> <button className="btn small secondary" onClick={() => openMap(r.check_in_event_id)}>แผนที่</button></>}</td>
                <td>{thaiTimeShort(r.check_out_at)}{r.check_out_event_id && <> <button className="btn small secondary" onClick={() => openMap(r.check_out_event_id)}>แผนที่</button></>}</td>
                <td>{WORK_TYPE_LABEL[r.work_type] ?? '–'}</td>
                <td><StatusBadge kind="location" value={r.location_status_in} />{r.location_status_out && r.location_status_out !== r.location_status_in && <div style={{ marginTop: 4 }}><StatusBadge kind="location" value={r.location_status_out} /></div>}</td>
                <td><StatusBadge kind="attendance" value={r.attendance_status} /></td>
                <td><StatusBadge kind="approval" value={r.approval_status} /></td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
      {mapEv && (
        <section className="card">
          <h2>{mapEv.user_name} · {mapEv.reference_no}</h2>
          <MapView points={[{ lat: mapEv.latitude, lng: mapEv.longitude, accuracy: mapEv.accuracy_meters, label: `${mapEv.reference_no}` }]} offices={mapEv.office ? [mapEv.office] : []} />
        </section>
      )}
    </>
  );
}
