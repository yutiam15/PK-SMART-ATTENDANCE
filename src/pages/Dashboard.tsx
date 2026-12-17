import { useEffect, useMemo, useState } from 'react';
import { sb } from '../lib/supabase';
import { rpc } from '../lib/api';
import { bangkokDateISO, thaiTimeShort, workDateThaiLong } from '../lib/thaiDate';
import { ATTENDANCE_STATUS, FIELD_AUDIT_TIME_NOTE, LOCATION_STATUS, WORK_TYPE_LABEL, isFieldAuditDay } from '../lib/labels';
import { StatusBadge } from '../components/StatusBadge';
import { MapDialog, mapError, type MapDialogState } from '../components/MapDialog';
import { listGpsFallbacks, type GpsFallbackRow } from '../lib/gpsApi';
import { EVENT_TYPE_LABEL, FLAG_LABEL, GPS_TIME_LABEL } from '../lib/labels';

const OFFSITE = ['AUDIT_FIELD', 'EXTERNAL_MEETING', 'OFFSITE', 'WFH', 'OTHER'];
const UNVERIFIED = ['LOCATION_UNCERTAIN', 'LOCATION_UNAVAILABLE'];
/** KPI → เงื่อนไขกรองรายชื่อ (หลักเกณฑ์เดียวกับ get_dashboard ฝั่งฐานข้อมูล) · null = ไม่มีรายชื่อ (ตัวเลขสะสม) */
const KPIS: [string, string, ((r: any) => boolean) | null][] = [
  ['total', 'บุคลากรทั้งหมด', () => true],
  ['checked_in', 'ลงเวลาแล้ว', (r) => Boolean(r.check_in_at)],
  ['not_checked_in', 'ยังไม่ลงเวลา', (r) => r.attendance_status === 'NOT_CHECKED_IN'],
  ['late', 'มาหลังเวลาที่กำหนด', (r) => ['LATE', 'LATE_AND_EARLY_LEAVE'].includes(r.attendance_status)],
  ['early_leave', 'ออกก่อนเวลา', (r) => ['EARLY_LEAVE', 'LATE_AND_EARLY_LEAVE'].includes(r.attendance_status)],
  ['at_office', 'ในสำนักงาน', (r) => r.location_status_in === 'OFFICE'],
  ['inside_province', 'ในจังหวัด (นอกสำนักงาน)', (r) => r.location_status_in === 'INSIDE_PROVINCE'],
  ['outside_province', 'นอกจังหวัด', (r) => r.location_status_in === 'OUTSIDE_PROVINCE'],
  ['on_leave', 'ลาราชการ', (r) => r.attendance_status === 'ON_LEAVE'],
  ['offsite', 'ปฏิบัติราชการนอกสถานที่', (r) => Boolean(r.check_in_at) && OFFSITE.includes(r.work_type)],
  ['official_duty', 'เดินทางไปราชการ', (r) => r.attendance_status === 'OFFICIAL_DUTY'],
  ['field_audit', 'ออกตรวจ ณ หน่วยรับตรวจ', (r) => r.attendance_status === 'FIELD_AUDIT'],
  ['field_audit_review', 'รอตรวจสอบประเภทการปฏิบัติงาน', (r) => r.attendance_status === 'FIELD_AUDIT_REVIEW'],
  ['pending_today', 'รออนุมัติ (วันที่เลือก)', (r) => Number(r.pending_items) > 0],
  ['pending_total', 'รออนุมัติสะสมทั้งหมด', null],
  ['not_approved', 'ไม่ได้รับอนุมัติ', (r) => r.attendance_status === 'NOT_APPROVED'],
  ['location_unverified', 'ยืนยันพื้นที่ไม่ได้', (r) => UNVERIFIED.includes(r.location_status_in) || UNVERIFIED.includes(r.location_status_out)],
];

export function Dashboard() {
  const [date, setDate] = useState(bangkokDateISO());
  const [group, setGroup] = useState('');
  const [statusF, setStatusF] = useState('');
  const [locF, setLocF] = useState('');
  const [q, setQ] = useState('');
  const [kpi, setKpi] = useState('total');
  const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
  const [d, setD] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [mapEv, setMapEv] = useState<MapDialogState>(null);
  // คำสั่ง 040/2569: รายการ GPS ขัดข้องที่รอพิจารณา — แยกจากรายการลงเวลาสำเร็จ (ไม่นับใน "ลงเวลาแล้ว")
  const [gpsPending, setGpsPending] = useState<GpsFallbackRow[] | null>(null);
  useEffect(() => { listGpsFallbacks({ date, pendingOnly: true }).then(setGpsPending).catch(() => setGpsPending(null)); }, [date]);
  const nameOf = (uid: string) => { const r = ((d?.rows ?? []) as { id: string; first_name: string; last_name: string }[]).find((x) => x.id === uid); return r ? `${r.first_name} ${r.last_name}` : uid.slice(0, 8); };

  useEffect(() => { sb().from('work_groups').select('id,name').eq('is_active', true).order('name').then(({ data }) => setGroups(data ?? [])); }, []);
  useEffect(() => {
    setErr(null);
    rpc<any>('get_dashboard', { p_date: date, p_work_group_id: group || null })
      .then((r) => (r.ok ? setD(r) : setErr(r.message ?? 'ไม่มีสิทธิ์'))).catch((e) => setErr(e.message));
  }, [date, group]);

  const kpiFilter = KPIS.find(([k]) => k === kpi)?.[2] ?? (() => true);
  const rows = useMemo(() => (d?.rows ?? []).filter((r: any) => kpiFilter(r) &&
    (!statusF || r.attendance_status === statusF) && (!locF || r.location_status_in === locF) &&
    (!q || `${r.first_name} ${r.last_name} ${r.employee_code}`.includes(q.trim()))), [d, statusF, locF, q, kpi]);

  async function openMap(id: string) {
    setMapEv({ loading: true });
    const r = await rpc<any>('get_event_location', { p_event_id: id });
    setMapEv(r.ok ? { ev: r.event } : { error: mapError(r) });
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
        {d && <div className="grid grid-kpi">{KPIS.map(([k, t, f]) => f
          ? <button type="button" className={`kpi kpi-btn${kpi === k ? ' active' : ''}`} key={k} data-kpi={k} aria-pressed={kpi === k}
              onClick={() => setKpi(k)}><b>{d.counts[k] ?? d.rows.filter(f).length}</b><span>{t}</span></button>
          : <div className="kpi" key={k} data-kpi={k}><b>{d.counts[k] ?? 0}</b><span>{t}</span>
              {k === 'pending_total' && <a className="hint" href="#/approvals">ดูรายการ</a>}</div>)}</div>}
        <p className="hint">แตะตัวเลขเพื่อแสดงรายชื่อด้านล่าง</p>
        <p className="hint" data-testid="fa-dash-note">ออกตรวจ ณ หน่วยรับตรวจ: แสดงเวลาเข้า–ออกจริงจาก Server ระบบไม่ประเมินเวลาอัตโนมัติ — ผู้อำนวยการพิจารณาเอง</p>
        <p className="hint">"ยังไม่ลงเวลา" ไม่ได้หมายถึงขาดราชการ — ต้องตรวจสอบการลา การไปราชการ และเหตุจำเป็นก่อน · ระบบไม่มีการติดตามตำแหน่งแบบ Live Tracking</p>
      </section>
      {gpsPending && gpsPending.length > 0 && (
        <section className="card" data-testid="gps-pending">
          <h2>GPS ขัดข้อง — รอพิจารณา ({gpsPending.length} รายการ)</h2>
          <p className="hint">รายการเหล่านี้ <b>ยังไม่ถือเป็นการลงเวลาสำเร็จ</b> และไม่นับใน "ลงเวลาแล้ว" จนกว่าผู้บังคับบัญชาจะรับรองเวลาและอนุมัติ</p>
          <div className="table-wrap"><table>
            <thead><tr><th>ชื่อ–นามสกุล</th><th>รายการ</th><th>{GPS_TIME_LABEL.reported}</th><th>{GPS_TIME_LABEL.submitted}</th><th>{GPS_TIME_LABEL.certified}</th><th>หมายเหตุ</th></tr></thead>
            <tbody>
              {gpsPending.map((g) => (
                <tr key={g.id}>
                  <td>{nameOf(g.user_id)}</td>
                  <td>{EVENT_TYPE_LABEL[g.event_type]}<div className="hint">{FLAG_LABEL[`GPS_${g.error_code}`] ?? g.error_code}</div></td>
                  <td>{g.failure_reported_at ? thaiTimeShort(g.failure_reported_at) : '–'}</td>
                  <td>{thaiTimeShort(g.submitted_at)}</td>
                  <td>{g.certified_time ? thaiTimeShort(g.certified_time) : 'ยังไม่รับรอง'}</td>
                  <td className="hint">{g.review_flags.map((f) => FLAG_LABEL[f] ?? f).join(' · ') || '–'}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <a className="hint" href="#/approvals">ไปหน้าพิจารณา</a>
        </section>
      )}
      <section className="card">
        <h2 data-testid="dash-list-title">รายชื่อ: {KPIS.find(([k]) => k === kpi)?.[1]} ({rows.length} คน)</h2>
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
                <td>{thaiTimeShort(r.check_in_at)}{r.check_in_event_id && <> <button className="btn small secondary" onClick={() => openMap(r.check_in_event_id)}>แผนที่</button></>}{isFieldAuditDay(r) && r.check_in_at && <div className="hint" data-testid="fa-time-note" title={FIELD_AUDIT_TIME_NOTE}>เวลาจริง</div>}</td>
                <td>{thaiTimeShort(r.check_out_at)}{r.check_out_event_id && <> <button className="btn small secondary" onClick={() => openMap(r.check_out_event_id)}>แผนที่</button></>}{isFieldAuditDay(r) && r.check_out_at && <div className="hint" data-testid="fa-time-note" title={FIELD_AUDIT_TIME_NOTE}>เวลาจริง</div>}</td>
                <td>{WORK_TYPE_LABEL[r.work_type] ?? '–'}</td>
                <td><StatusBadge kind="location" value={r.location_status_in} />{r.location_status_out && r.location_status_out !== r.location_status_in && <div style={{ marginTop: 4 }}><StatusBadge kind="location" value={r.location_status_out} /></div>}</td>
                <td><StatusBadge kind="attendance" value={r.attendance_status} /></td>
                <td><StatusBadge kind="approval" value={r.approval_status} />{Number(r.pending_items) > 0 && <div className="hint">รอพิจารณา {r.pending_items} รายการ</div>}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
      </section>
      <MapDialog state={mapEv} onClose={() => setMapEv(null)} />
    </>
  );
}
