import { useEffect, useState } from 'react';
import { sb } from '../lib/supabase';
import { rpc } from '../lib/api';
import { useAuth } from '../lib/session';
import { thaiDateTime, workDateThai, bangkokDateISO } from '../lib/thaiDate';
import { ROLE_LABEL } from '../lib/labels';
import { MapView, type MapOffice } from '../components/MapView';
import { directorRemove, removedOfficeIds, askRemovalReason, type RemoveKind } from '../lib/directorRemove';
import { parseEmailUpdates, parseStaffTable, type EmailUpdateRow, type StaffRow } from '../lib/bulkInvite';

const ROLES = ['EMPLOYEE', 'HR_OFFICER', 'DIRECTOR', 'SYSTEM_ADMIN'];
const DAYS = [[1, 'จ.'], [2, 'อ.'], [3, 'พ.'], [4, 'พฤ.'], [5, 'ศ.'], [6, 'ส.'], [7, 'อา.']] as const;

export function Admin() {
  const { status, hasRole, refresh } = useAuth();
  const isAdmin = hasRole('SYSTEM_ADMIN');
  const isDirector = hasRole('DIRECTOR');
  const today = bangkokDateISO();
  const [confirmNote, setConfirmNote] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [settings, setSettings] = useState<any>(null);
  const [layers, setLayers] = useState<{ province: any; offices: (MapOffice & { id: string; office_code: string; version: number; effective_from: string; effective_to: string | null })[] } | null>(null);
  const [office, setOffice] = useState({ code: 'HQ', name: '', lat: '', lng: '', radius: '150', from: bangkokDateISO(), boundary: '', reason: '' });
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [groups, setGroups] = useState<any[]>([]);
  const [audit, setAudit] = useState<any[]>([]);
  const [invite, setInvite] = useState({ email: '', code: '', first: '', last: '', position: '', group: '', role: 'EMPLOYEE' });
  const [bulkText, setBulkText] = useState('');
  const [bulk, setBulk] = useState<(StaffRow & { result?: string; done?: boolean })[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [inviteBusy, setInviteBusy] = useState(false);
  const [emailText, setEmailText] = useState('');
  const [emailRows, setEmailRows] = useState<(EmailUpdateRow & { result?: string; done?: boolean })[]>([]);
  const [emailBusy, setEmailBusy] = useState(false);
  const [rowMsg, setRowMsg] = useState<Record<string, { ok: boolean; t: string }>>({});
  const [inviteMsg, setInviteMsg] = useState<{ ok: boolean; t: string } | null>(null);
  const [newGroup, setNewGroup] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);

  const report = (r: { ok: boolean; message?: string; code?: string }, ok = 'บันทึกแล้ว') => setMsg({ ok: r.ok, t: r.ok ? (r.message ?? ok) : (r.message ?? r.code ?? 'ไม่สำเร็จ') });

  /** กำหนด/เปลี่ยนกลุ่มงานของบุคลากร (ใช้ admin_update_profile เดิม · คงชื่อและตำแหน่งเดิม) */
  async function setGroup(u: any, groupId: string) {
    const r = await rpc<any>('admin_update_profile', { p_user: u.id, p_first_name: u.first_name, p_last_name: u.last_name, p_position: u.position ?? null, p_work_group_id: groupId || null });
    const g = groups.find((x) => x.id === groupId)?.name;
    setRowMsg((m) => ({ ...m, [u.id]: { ok: r.ok, t: r.ok ? (g ? `กำหนดกลุ่ม “${g}” แล้ว` : 'ยกเลิกกลุ่มแล้ว') : `กำหนดกลุ่มไม่สำเร็จ: ${r.message ?? r.code ?? ''}` } }));
    if (r.ok) setUsers((list) => list.map((x) => (x.id === u.id ? { ...x, work_group_id: groupId || null } : x)));
  }  const load = () => {
    sb().from('system_settings').select('*').single().then(({ data }) => setSettings(data));
    Promise.all([rpc<any>('get_map_layers'), removedOfficeIds()]).then(([r, gone]) =>
      r.ok && setLayers({ province: r.province, offices: (r.offices ?? []).filter((o: { id: string }) => !gone.has(o.id)) }));
    sb().from('work_groups').select('*').order('name').then(({ data }) => setGroups(data ?? []));
    // รายชื่อที่ผู้อำนวยการนำออกแล้ว (removed_at) ไม่แสดงในรายการ · ประวัติยังอยู่ในฐานข้อมูล
    if (isAdmin || isDirector) sb().from('profiles').select('*').order('employee_code').then(({ data }) => setUsers((data ?? []).filter((u: { removed_at?: string | null }) => !u.removed_at)));
    if (isAdmin) {
      sb().from('user_roles').select('user_id, role').then(({ data }) => setRoles(data ?? []));
    }
    sb().from('audit_logs').select('*').order('id', { ascending: false }).limit(100).then(({ data }) => setAudit(data ?? []));
  };
  useEffect(load, [isAdmin, isDirector]);

  /** คำสั่ง 042: ผู้อำนวยการลบรายชื่อ/พิกัด — Trigger ฝั่งฐานข้อมูลตัดสินว่าลบถาวรหรือนำออกโดยเก็บประวัติ */
  async function remove(kind: RemoveKind, id: string, what: string) {
    const reason = askRemovalReason(what);
    if (!reason || !status) return;
    setRemoving(id);
    const r = await directorRemove(status.organization.id, kind, id, reason);
    setRemoving(null);
    setMsg({ ok: r.ok, t: r.ok ? r.message : `ลบไม่สำเร็จ: ${r.message}` });
    if (r.ok) { load(); void refresh(); }
  }

  async function saveSettings() {
    const keys = ['accuracy_threshold_m', 'max_position_age_s', 'clock_skew_flag_s', 'work_start', 'work_end', 'grace_minutes', 'workdays', 'max_speed_kmh',
      'rate_limit_per_minute', 'correction_window_days', 'backup_approver_id', 'require_mfa_for_privileged', 'reverse_geocoding_enabled', 'privacy_notice_version', 'calendar_note'];
    const p: Record<string, unknown> = {};
    keys.forEach((k) => { p[k] = settings[k] === '' ? null : settings[k]; });
    report(await rpc('admin_update_settings', { p })); load(); void refresh();
  }
  async function saveOffice() {
    let boundary = null;
    if (office.boundary.trim()) { try { boundary = JSON.parse(office.boundary); } catch { return setMsg({ ok: false, t: 'GeoJSON ของขอบเขตไม่ถูกต้อง' }); } }
    report(await rpc('admin_save_office', { p_office_code: office.code, p_name: office.name, p_latitude: Number(office.lat), p_longitude: Number(office.lng),
      p_radius_m: Number(office.radius), p_boundary_geojson: boundary, p_effective_from: office.from, p_reason: office.reason || null }));
    load();
  }
  const redirectTo = () => `${window.location.origin}${import.meta.env.BASE_URL}#/set-password`;
  /** เรียก Edge Function admin-invite-user แล้วคืนข้อความผล (ดึงสาเหตุจริงจาก Edge Function เมื่อไม่สำเร็จ) */
  async function callAdmin(body: Record<string, unknown>, failPrefix: string, okText: string) {
    const { data, error } = await sb().functions.invoke('admin-invite-user', { body: { ...body, redirect_to: redirectTo() } });
    let detail = '';
    if (error) { try { detail = (await (error as { context?: { json?: () => Promise<{ message?: string }> } }).context?.json?.())?.message ?? ''; } catch { /* ไม่มีรายละเอียด */ } }
    return error ? { ok: false, t: `${failPrefix}: ${detail || error.message}` } : { ok: Boolean(data?.ok), t: data?.message ?? okText };
  }
  async function sendInvite(v: { email: string; code: string; first: string; last: string; position: string; group: string; role: string }) {
    return callAdmin({ action: 'invite', email: v.email, employee_code: v.code, first_name: v.first, last_name: v.last, position: v.position,
      work_group_id: v.group || null, roles: Array.from(new Set(['EMPLOYEE', v.role])) }, 'เชิญไม่สำเร็จ', 'ส่งคำเชิญแล้ว');
  }
  const updateEmail = (userId: string, email: string) => callAdmin({ action: 'update_email', user_id: userId, email }, 'แก้อีเมลไม่สำเร็จ', 'แก้อีเมลแล้ว');
  async function editEmail(u: { id: string; email?: string | null; first_name?: string; last_name?: string }) {
    const v = window.prompt(`อีเมลใหม่ของ ${u.first_name ?? ''} ${u.last_name ?? ''}\n(ใช้เข้าสู่ระบบ — ระบบจะส่งลิงก์ตั้งรหัสผ่านไปที่อีเมลใหม่)`, u.email ?? '');
    if (v == null || !v.trim() || v.trim().toLowerCase() === (u.email ?? '').toLowerCase()) return;
    setRowMsg((m) => ({ ...m, [u.id]: { ok: true, t: 'กำลังบันทึก…' } }));
    const r = await updateEmail(u.id, v.trim());
    setRowMsg((m) => ({ ...m, [u.id]: r })); setMsg(r); load();
  }
  async function resendLink(u: { id: string; email?: string | null }) {
    if (!window.confirm(`ส่งลิงก์ตั้งรหัสผ่านไปที่ ${u.email} ?`)) return;
    const r = await callAdmin({ action: 'send_reset', user_id: u.id }, 'ส่งลิงก์ไม่สำเร็จ', 'ส่งลิงก์แล้ว');
    setRowMsg((m) => ({ ...m, [u.id]: r })); setMsg(r);
  }
  async function updateEmailsBulk() {
    setEmailBusy(true);
    const rows = [...emailRows];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].problem || rows[i].done) continue;
      const r = await updateEmail(rows[i].userId!, rows[i].email);
      rows[i] = { ...rows[i], done: r.ok, result: r.t };
      setEmailRows([...rows]);
      if (/rate limit|too many|429/i.test(r.t)) {
        setMsg({ ok: false, t: 'ระบบอีเมลจำกัดจำนวนการส่งต่อชั่วโมง — หยุดไว้ก่อน รอแล้วกดอีกครั้ง ระบบจะทำเฉพาะคนที่ยังไม่สำเร็จ' });
        break;
      }
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    setEmailBusy(false);
    load();
  }
  async function inviteUser() {
    setInviteBusy(true); setInviteMsg(null);
    const r = await sendInvite({ ...invite, email: invite.email.trim().toLowerCase(), code: invite.code.trim(), first: invite.first.trim(), last: invite.last.trim() });
    setInviteBusy(false); setInviteMsg(r); setMsg(r);
    if (r.ok) setInvite({ ...invite, email: '', code: '', first: '', last: '', position: '' });
    load();
  }
  function checkBulk() {
    setBulk(parseStaffTable(bulkText, { emails: users.map((u) => u.email ?? ''), codes: users.map((u) => u.employee_code ?? '') }));
  }
  async function inviteBulk() {
    setBulkBusy(true);
    const rows = [...bulk];
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].problem || rows[i].done) continue;
      const r = await sendInvite({ ...rows[i], group: '', role: 'EMPLOYEE' });
      rows[i] = { ...rows[i], done: r.ok, result: r.t };
      setBulk([...rows]);
      if (!r.ok && /rate limit|too many|429/i.test(r.t)) {
        setMsg({ ok: false, t: 'ระบบอีเมลจำกัดจำนวนการส่งต่อชั่วโมง — หยุดไว้ก่อน รอแล้วกด “เชิญ” อีกครั้ง ระบบจะส่งเฉพาะคนที่ยังไม่สำเร็จ' });
        break;
      }
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    setBulkBusy(false);
    load();
  }
  async function setStatus(userId: string, st: string) {
    const r = await rpc('admin_set_account_status', { p_user: userId, p_status: st });
    report(r);
    if (r.ok && st !== 'ACTIVE') await sb().functions.invoke('admin-invite-user', { body: { action: 'ban', user_id: userId } }).catch(() => {});
    if (r.ok && st === 'ACTIVE') await sb().functions.invoke('admin-invite-user', { body: { action: 'unban', user_id: userId } }).catch(() => {});
    load();
  }
  // ค่าทางเทคนิค = ผู้ดูแลระบบ · ค่าเชิงนโยบาย (ผู้อนุมัติสำรอง, MFA, ประกาศความเป็นส่วนตัว) = ผู้อำนวยการ (ตรวจซ้ำที่ฐานข้อมูล)
  const S = (k: string, type: 'number' | 'text' | 'time' = 'number', gov = false) => (
    <input type={type} value={settings?.[k] ?? ''} disabled={gov ? !isDirector : !isAdmin}
      onChange={(e) => setSettings({ ...settings, [k]: type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })} />
  );

  return (
    <>
      {msg && <div className={`alert ${msg.ok ? 'ok' : 'error'}`} role="status">{msg.t}</div>}
      {settings && (
        <section className="card">
          <h1>ตั้งค่าระบบ</h1>
          <p className="hint">ค่าทางเทคนิคแก้ไขโดยผู้ดูแลระบบ · ค่าเชิงนโยบาย (มีเครื่องหมาย ★) แก้ไขโดยผู้อำนวยการ · ทุกการเปลี่ยนแปลงบันทึก Audit Log พร้อมค่าก่อน/หลัง</p>
          <div className="alert warn">{settings.calendar_note}</div>
          <div className="grid grid-2">
            <div><label>เกณฑ์ความแม่นยำพิกัด (เมตร)</label>{S('accuracy_threshold_m')}</div>
            <div><label>อายุพิกัดสูงสุด (วินาที)</label>{S('max_position_age_s')}</div>
            <div><label>เวลาเริ่มงาน</label>{S('work_start', 'time')}</div>
            <div><label>เวลาเลิกงาน</label>{S('work_end', 'time')}</div>
            <div><label>ช่วงเวลาผ่อนผัน (นาที)</label>{S('grace_minutes')}</div>
            <div><label>วันทำงาน</label><div className="row">{DAYS.map(([d, t]) => (
              <label key={d} style={{ flex: '0 0 auto', fontWeight: 400 }}><input type="checkbox" style={{ width: 20, minHeight: 20 }} disabled={!isAdmin}
                checked={settings.workdays?.includes(d)} onChange={(e) => setSettings({ ...settings, workdays: e.target.checked ? [...settings.workdays, d].sort() : settings.workdays.filter((x: number) => x !== d) })} /> {t}</label>))}</div></div>
            <div><label>ความเร็วผิดปกติ (กม./ชม.)</label>{S('max_speed_kmh')}</div>
            <div><label>เกณฑ์นาฬิกาเครื่องคลาดเคลื่อน (วินาที)</label>{S('clock_skew_flag_s')}</div>
            <div><label>จำกัดการกดลงเวลา (ครั้ง/นาที)</label>{S('rate_limit_per_minute')}</div>
            <div><label>ยื่นคำขอแก้ไขย้อนหลังได้ (วัน)</label>{S('correction_window_days')}</div>
            <div><label>★ ผู้อนุมัติสำรอง (กรณีรายการของผู้อำนวยการ)</label>
              <select disabled={!isDirector} value={settings.backup_approver_id ?? ''} onChange={(e) => setSettings({ ...settings, backup_approver_id: e.target.value || null })}>
                <option value="">— ไม่กำหนด —</option>{users.filter((u) => u.status === 'ACTIVE' && u.id !== status?.profile.id).map((u) => <option key={u.id} value={u.id}>{u.first_name} {u.last_name}</option>)}</select></div>
            <div><label>★ ฉบับประกาศความเป็นส่วนตัว</label>{S('privacy_notice_version', 'text', true)}<div className="hint">เปลี่ยนฉบับ = ทุกคนต้องกดรับทราบใหม่</div></div>
          </div>
          <label style={{ fontWeight: 400 }}><input type="checkbox" style={{ width: 20, minHeight: 20 }} disabled={!isDirector} checked={settings.require_mfa_for_privileged} onChange={(e) => setSettings({ ...settings, require_mfa_for_privileged: e.target.checked })} /> ★ บังคับ MFA สำหรับผู้บริหาร/ผู้ดูแลระบบ</label>
          <label style={{ fontWeight: 400 }}><input type="checkbox" style={{ width: 20, minHeight: 20 }} disabled={!isAdmin} checked={settings.reverse_geocoding_enabled} onChange={(e) => setSettings({ ...settings, reverse_geocoding_enabled: e.target.checked })} /> {import.meta.env.VITE_APP_ENV === 'vipdemo' ? <span data-testid="vip-geocode-off">แสดงชื่อพื้นที่ (ค้นชื่อสถานที่) — ปิดในระบบทดลอง ไม่ส่งพิกัดออกภายนอก ไม่ใช่ระบบขัดข้อง</span> : 'แสดงชื่อพื้นที่จาก Reverse Geocoding (Nominatim/OSM — ส่งเฉพาะพิกัด ต้องปฏิบัติตามนโยบายการใช้งาน)'}</label>
          {(isAdmin || isDirector) && <button className="btn" style={{ marginTop: 10 }} onClick={saveSettings}>บันทึกการตั้งค่า</button>}
          <p className="hint">นโยบายเก็บรักษาข้อมูล: {settings.retention_policy_approved ? `อนุมัติแล้ว ${settings.retention_days} วัน` : 'ยังไม่อนุมัติ (ระบบจะไม่ลบข้อมูลอัตโนมัติ) — ตั้งค่าโดยผู้ดูแลฐานข้อมูลตาม ADMIN_GUIDE.md'}</p>
        </section>
      )}

      <section className="card">
        <h2>สำนักงานและเขตพื้นที่ (Geofence)</h2>
        <div className="alert warn">ห้ามใช้พิกัดสมมติในระบบจริง — ผู้ดูแลระบบบันทึกพิกัดที่วัดจริง แล้ว<b>ผู้อำนวยการ</b>ตรวจบนแผนที่และกด "ยืนยันพิกัด" ก่อนมีผลใช้งาน</div>
        {isDirector && layers?.offices.some((o) => !o.is_confirmed) && (
          <div className="alert info" data-testid="confirm-office-steps">
            <b>ขั้นตอนยืนยันพิกัดสำนักงาน (ผู้อำนวยการ)</b>
            <ol style={{ margin: '6px 0 0 18px', padding: 0 }}>
              <li>ตรวจตำแหน่งหมุดและวงรัศมีบนแผนที่ด้านล่างว่าตรงกับอาคารสำนักงานจริง</li>
              <li>หากอยู่ที่สำนักงาน เปิด Google Maps บนมือถือเทียบพิกัดกับตาราง (ทศนิยม 6 ตำแหน่ง)</li>
              <li>ระบุหมายเหตุการตรวจ (ถ้ามี) แล้วกด "ยืนยันพิกัด" ในแถวที่รอยืนยัน</li>
            </ol>
            <label htmlFor="cnote">หมายเหตุการตรวจพิกัด</label>
            <input id="cnote" value={confirmNote} maxLength={500} onChange={(e) => setConfirmNote(e.target.value)} placeholder="เช่น ตรวจหน้างานแล้ว วันที่ …" />
          </div>
        )}
        {layers && <MapView offices={layers.offices} province={layers.province?.geojson} />}
        {layers?.province && <p className="hint">ขอบเขตจังหวัด: {layers.province.name_th} · {layers.province.version} · {layers.province.license}</p>}
        <div className="table-wrap"><table><thead><tr><th>รหัส</th><th>ชื่อ</th><th>พิกัด</th><th>รัศมี</th><th>มีผล</th><th>สถานะ</th><th></th></tr></thead><tbody>
          {layers?.offices.map((o) => (
            <tr key={o.id}><td>{o.office_code} v{o.version}</td><td>{o.name}</td><td className="mono">{o.latitude.toFixed(6)}, {o.longitude.toFixed(6)}</td><td>{o.radius_m} ม.{o.boundary ? ' + Polygon' : ''}</td>
              <td>{workDateThai(o.effective_from)} – {o.effective_to ? workDateThai(o.effective_to) : 'ปัจจุบัน'}</td>
              <td>{o.is_confirmed ? <span className="badge tone-success">ยืนยันแล้ว</span> : <span className="badge tone-warning">รอยืนยัน</span>}</td>
              <td>{!o.is_confirmed && isDirector && <button className="btn small gold" onClick={async () => {
                if (!window.confirm(`ยืนยันพิกัด ${o.office_code} v${o.version}: ${o.latitude.toFixed(6)}, ${o.longitude.toFixed(6)} รัศมี ${o.radius_m} ม. ?`)) return;
                report(await rpc('confirm_office', { p_id: o.id, p_note: confirmNote || null }), 'ยืนยันพิกัดแล้ว'); load(); void refresh(); }}>ยืนยันพิกัด</button>}
                {!o.is_confirmed && !isDirector && <span className="hint">รอผู้อำนวยการยืนยัน</span>}
                {isDirector && <button className="btn small danger" style={{ marginLeft: 6 }} data-testid={`remove-office-${o.office_code}-v${o.version}`} disabled={removing === o.id}
                  onClick={() => remove('OFFICE', o.id, `พิกัด ${o.office_code} v${o.version} (${o.latitude.toFixed(6)}, ${o.longitude.toFixed(6)})`)}>{removing === o.id ? 'กำลังลบ…' : 'ลบพิกัด'}</button>}</td></tr>
          ))}
        </tbody></table></div>
        {isAdmin && (
          <div>
            <h3 style={{ marginTop: 12 }}>เพิ่มสำนักงาน / ย้ายที่ตั้ง (สร้างเวอร์ชันใหม่)</h3>
            <div className="grid grid-2">
              <div><label>รหัสสำนักงาน</label><input value={office.code} onChange={(e) => setOffice({ ...office, code: e.target.value })} /></div>
              <div><label>ชื่อสำนักงาน</label><input value={office.name} onChange={(e) => setOffice({ ...office, name: e.target.value })} /></div>
              <div><label>ละติจูด (WGS84)</label><input inputMode="decimal" value={office.lat} onChange={(e) => setOffice({ ...office, lat: e.target.value })} /></div>
              <div><label>ลองจิจูด (WGS84)</label><input inputMode="decimal" value={office.lng} onChange={(e) => setOffice({ ...office, lng: e.target.value })} /></div>
              <div><label>รัศมี (เมตร)</label><input type="number" value={office.radius} onChange={(e) => setOffice({ ...office, radius: e.target.value })} /></div>
              <div><label>วันที่มีผล</label><input type="date" value={office.from} onChange={(e) => setOffice({ ...office, from: e.target.value })} /></div>
            </div>
            {office.from < today && (<><label htmlFor="oreason">เหตุผล/หลักฐานการกำหนดวันที่มีผลย้อนหลัง (จำเป็น)</label>
              <input id="oreason" value={office.reason} maxLength={500} onChange={(e) => setOffice({ ...office, reason: e.target.value })} placeholder="เช่น ตามหนังสือ ที่ … ลงวันที่ …" /></>)}
            <label>ขอบเขตสำนักงานแบบ Polygon (GeoJSON, ไม่บังคับ)</label>
            <textarea className="mono" value={office.boundary} onChange={(e) => setOffice({ ...office, boundary: e.target.value })} placeholder='{"type":"Polygon","coordinates":[[[100.1,14.9],...]]}' />
            <button className="btn" style={{ marginTop: 8 }} onClick={saveOffice} disabled={!office.name || !office.lat || !office.lng}>บันทึก (รอยืนยัน)</button>
          </div>
        )}
      </section>

      {isDirector && (
        <section className="card" data-testid="director-people">
          <h2>ลบรายชื่อบุคลากร (ผู้อำนวยการ)</h2>
          <p className="hint">ใช้ลบรายชื่อที่เพิ่มผิด เพิ่มซ้ำ หรือรายชื่อทดลอง · ถ้ายังไม่มีข้อมูลใดในระบบ ระบบลบถาวร · ถ้ามีประวัติ (เช่น ลงเวลาแล้ว) ระบบเก็บประวัติไว้ ปิดบัญชี และนำออกจากรายชื่อ · ลบตนเอง รหัส DIR001 ผู้อนุมัติสำรอง และผู้อำนวยการ/ผู้ดูแลระบบคนสุดท้ายไม่ได้ · ทุกการลบมีบันทึกเหตุผลถาวร</p>
          <div className="table-wrap"><table><thead><tr><th>รหัส</th><th>ชื่อ</th><th>ตำแหน่ง</th><th>สถานะ</th><th></th></tr></thead><tbody>
            {users.map((u) => (
              <tr key={u.id}><td>{u.employee_code}</td><td>{u.first_name} {u.last_name}<div className="hint">{u.email}</div></td><td>{u.position ?? '–'}</td>
                <td>{u.status === 'ACTIVE' ? 'ใช้งาน' : u.status === 'SUSPENDED' ? 'ระงับ' : 'ปิดบัญชี'}</td>
                <td>{u.id !== status?.profile.id && <button className="btn small danger" data-testid={`remove-person-${u.employee_code}`} disabled={removing === u.id}
                  onClick={() => remove('PERSON', u.id, `รายชื่อ ${u.first_name} ${u.last_name} (${u.employee_code})`)}>{removing === u.id ? 'กำลังลบ…' : 'ลบรายชื่อ'}</button>}</td></tr>
            ))}
            {users.length === 0 && <tr><td colSpan={5} className="center muted">ไม่มีรายชื่อ</td></tr>}
          </tbody></table></div>
        </section>
      )}

      {isAdmin && (
        <section className="card">
          <h2>บุคลากรและสิทธิ์</h2>
          <p className="hint">ผู้ดูแลระบบไม่สามารถเปลี่ยนสิทธิ์หรือสถานะของตนเองได้ และไม่มีสิทธิ์อนุมัติรายการลงเวลา</p>
          <div className="table-wrap"><table><thead><tr><th>รหัส</th><th>ชื่อ</th><th>กลุ่ม</th><th>บทบาท</th><th>สถานะ</th></tr></thead><tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.employee_code}</td><td>{u.first_name} {u.last_name}<div className="hint">{u.email}</div>
                  {isAdmin && <div className="row" style={{ gap: 6, marginTop: 4 }}>
                    <button className="btn small secondary" onClick={() => editEmail(u)}>แก้อีเมล</button>
                    {u.status === 'ACTIVE' && <button className="btn small secondary" onClick={() => resendLink(u)}>ส่งลิงก์ตั้งรหัสผ่าน</button>}</div>}
                  {rowMsg[u.id] && <div className={`hint`} role="status" style={{ color: rowMsg[u.id].ok ? 'var(--green)' : 'var(--red)' }}>{rowMsg[u.id].t}</div>}</td>
                <td><select value={u.work_group_id ?? ''} aria-label={`กลุ่มของ ${u.first_name} ${u.last_name}`} onChange={(e) => setGroup(u, e.target.value)}
                  style={{ minWidth: 150, borderColor: u.work_group_id ? undefined : 'var(--gold, #C5A059)' }}>
                  <option value="">— ยังไม่กำหนดกลุ่ม —</option>
                  {groups.filter((g) => g.is_active !== false || g.id === u.work_group_id).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select></td>
                <td>{ROLES.map((r) => {
                  const has = roles.some((x) => x.user_id === u.id && x.role === r);
                  return <label key={r} style={{ fontWeight: 400, display: 'block', margin: 0 }}><input type="checkbox" style={{ width: 18, minHeight: 18 }} checked={has} disabled={u.id === status?.profile.id}
                    onChange={async (e) => { report(await rpc('admin_set_role', { p_user: u.id, p_role: r, p_grant: e.target.checked })); load(); }} /> {ROLE_LABEL[r]}</label>;
                })}</td>
                <td><select value={u.status} disabled={u.id === status?.profile.id} onChange={(e) => setStatus(u.id, e.target.value)}>
                  <option value="ACTIVE">ใช้งาน</option><option value="SUSPENDED">ระงับ</option><option value="DISABLED">ปิดบัญชี</option></select></td>
              </tr>
            ))}
          </tbody></table></div>
          <h3 style={{ marginTop: 12 }}>เชิญบุคลากรใหม่ (ผ่าน Edge Function ที่ปลอดภัย)</h3>
          <div className="grid grid-2">
            <input placeholder="อีเมลราชการ" type="email" value={invite.email} onChange={(e) => setInvite({ ...invite, email: e.target.value })} />
            <input placeholder="รหัสบุคลากรภายใน" value={invite.code} onChange={(e) => setInvite({ ...invite, code: e.target.value })} />
            <input placeholder="ชื่อ" value={invite.first} onChange={(e) => setInvite({ ...invite, first: e.target.value })} />
            <input placeholder="นามสกุล" value={invite.last} onChange={(e) => setInvite({ ...invite, last: e.target.value })} />
            <input placeholder="ตำแหน่ง" value={invite.position} onChange={(e) => setInvite({ ...invite, position: e.target.value })} />
            <select value={invite.group} onChange={(e) => setInvite({ ...invite, group: e.target.value })}><option value="">— กลุ่ม —</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
            <select value={invite.role} onChange={(e) => setInvite({ ...invite, role: e.target.value })}>{ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select>
          </div>
          <button className="btn" style={{ marginTop: 8 }} disabled={inviteBusy || !invite.email || !invite.code || !invite.first || !invite.last} onClick={inviteUser}>{inviteBusy ? 'กำลังส่ง…' : 'ส่งคำเชิญ'}</button>
          {inviteMsg && <div className={`alert ${inviteMsg.ok ? 'ok' : 'error'}`} role="status" style={{ marginTop: 8 }}>{inviteMsg.t}</div>}
          <h3 style={{ marginTop: 16 }}>เชิญหลายคนพร้อมกัน (วางตารางจาก Excel)</h3>
          <p className="hint">ใน Excel ลากเลือกตั้งแต่แถวหัวตาราง (ลำดับ · รหัส · ชื่อ · นามสกุล · ตำแหน่ง · เบอร์โทร · E-mail) ถึงคนสุดท้าย → Ctrl+C → คลิกช่องด้านล่าง → Ctrl+V → กด “ตรวจรายการ” · ระบบใช้เฉพาะรหัส ชื่อ นามสกุล ตำแหน่ง และอีเมล ไม่เก็บเบอร์โทร · ทุกคนได้บทบาทเจ้าหน้าที่ (ปรับบทบาทภายหลังในตารางด้านบน)</p>
          <textarea rows={5} style={{ width: '100%' }} value={bulkText} onChange={(e) => { setBulkText(e.target.value); setBulk([]); }} placeholder="วางตารางจาก Excel ที่นี่" />
          <button className="btn secondary" style={{ marginTop: 8 }} disabled={!bulkText.trim() || bulkBusy} onClick={checkBulk}>ตรวจรายการ</button>
          {bulk.length > 0 && (<>
            <div className="table-wrap" style={{ marginTop: 8 }}><table><thead><tr><th>แถว</th><th>รหัส</th><th>ชื่อ</th><th>ตำแหน่ง</th><th>อีเมล</th><th>สถานะ</th></tr></thead><tbody>
              {bulk.map((r) => (
                <tr key={r.line}>
                  <td>{r.line}</td><td>{r.code}</td><td>{r.first} {r.last}</td><td>{r.position}</td><td>{r.email}</td>
                  <td>{r.problem ? <span className="badge tone-warning" style={{ whiteSpace: 'normal' }}>ข้าม: {r.problem}</span>
                    : r.result ? <span className={`badge ${r.done ? 'tone-success' : 'tone-warning'}`} style={{ whiteSpace: 'normal' }}>{r.result}</span>
                    : <span className="badge tone-neutral" style={{ whiteSpace: 'normal' }}>พร้อมเชิญ{r.note ? ` · ${r.note}` : ''}</span>}</td>
                </tr>
              ))}
            </tbody></table></div>
            <button className="btn" style={{ marginTop: 8 }} disabled={bulkBusy || !bulk.some((r) => !r.problem && !r.done)} onClick={inviteBulk}>
              {bulkBusy ? 'กำลังเชิญ…' : `เชิญ ${bulk.filter((r) => !r.problem && !r.done).length} คนที่พร้อม`}</button>
          </>)}
          <h3 style={{ marginTop: 16 }}>แก้อีเมลหลายคน (วางตารางจาก Excel)</h3>
          <p className="hint">ใช้เมื่อบุคลากรรับอีเมลจากระบบไม่ได้ (เช่น อีเมลราชการกันอีเมลภายนอก) · ใน Excel ให้มีคอลัมน์ <b>รหัส</b> และ <b>อีเมลใหม่</b> (Gmail / Hotmail / Yahoo ฯลฯ) → ลากเลือก → Ctrl+C → วางด้านล่าง → “ตรวจรายการอีเมล” · ระบบเปลี่ยนอีเมลเข้าสู่ระบบและส่งลิงก์ตั้งรหัสผ่านไปที่อีเมลใหม่ทีละคน</p>
          <textarea rows={4} style={{ width: '100%' }} value={emailText} onChange={(e) => { setEmailText(e.target.value); setEmailRows([]); }} placeholder="วางตาราง รหัส + อีเมลใหม่ ที่นี่" />
          <button className="btn secondary" style={{ marginTop: 8 }} disabled={!emailText.trim() || emailBusy} onClick={() => setEmailRows(parseEmailUpdates(emailText, users))}>ตรวจรายการอีเมล</button>
          {emailRows.length > 0 && (<>
            <div className="table-wrap" style={{ marginTop: 8 }}><table><thead><tr><th>แถว</th><th>รหัส</th><th>ชื่อ</th><th>อีเมลเดิม</th><th>อีเมลใหม่</th><th>สถานะ</th></tr></thead><tbody>
              {emailRows.map((r) => (
                <tr key={r.line}>
                  <td>{r.line}</td><td>{r.code}</td><td>{r.name ?? '–'}</td><td>{r.oldEmail ?? '–'}</td><td>{r.email || '–'}</td>
                  <td>{r.problem ? <span className="badge tone-warning" style={{ whiteSpace: 'normal' }}>ข้าม: {r.problem}</span>
                    : r.result ? <span className={`badge ${r.done ? 'tone-success' : 'tone-warning'}`} style={{ whiteSpace: 'normal' }}>{r.result}</span>
                    : <span className="badge tone-neutral" style={{ whiteSpace: 'normal' }}>พร้อมแก้{r.note ? ` · ${r.note}` : ''}</span>}</td>
                </tr>
              ))}
            </tbody></table></div>
            <button className="btn" style={{ marginTop: 8 }} disabled={emailBusy || !emailRows.some((r) => !r.problem && !r.done)} onClick={updateEmailsBulk}>
              {emailBusy ? 'กำลังแก้อีเมล…' : `แก้อีเมลและส่งลิงก์ ${emailRows.filter((r) => !r.problem && !r.done).length} คน`}</button>
          </>)}
          <h3 style={{ marginTop: 12 }}>กลุ่มตรวจสอบ</h3>
          <div className="row"><input placeholder="ชื่อกลุ่มใหม่" value={newGroup} onChange={(e) => setNewGroup(e.target.value)} />
            <button className="btn" disabled={!newGroup} onClick={async () => { const { error } = await sb().from('work_groups').insert({ organization_id: status?.organization.id, name: newGroup });
              setMsg(error ? { ok: false, t: error.message } : { ok: true, t: 'เพิ่มกลุ่มแล้ว' }); setNewGroup(''); load(); }}>เพิ่มกลุ่ม</button></div>
        </section>
      )}

      <section className="card">
        <h2>บันทึกการตรวจสอบ (Audit Log) ล่าสุด</h2>
        <div className="table-wrap"><table><thead><tr><th>เวลา</th><th>การกระทำ</th><th>ประเภท</th><th>รายละเอียด</th></tr></thead><tbody>
          {audit.map((a) => <tr key={a.id}><td>{thaiDateTime(a.created_at)}</td><td>{a.action}</td><td>{a.entity_type}</td><td className="hint mono" style={{ maxWidth: 420, wordBreak: 'break-all' }}>{JSON.stringify(a.details).slice(0, 240)}</td></tr>)}
          {audit.length === 0 && <tr><td colSpan={4} className="center muted">ไม่มีสิทธิ์ดู หรือไม่มีรายการ</td></tr>}
        </tbody></table></div>
      </section>
    </>
  );
}
