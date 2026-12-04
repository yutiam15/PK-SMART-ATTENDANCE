import { useEffect, useState } from 'react';
import { sb } from '../lib/supabase';
import { rpc } from '../lib/api';
import { useAuth } from '../lib/session';
import { REPORTS, type ReportKind } from '../lib/reports';
import { bangkokDateISO, monthRange, thaiDateTime, toBuddhistYear, workDateThai } from '../lib/thaiDate';
import { buildReportWorkbook, downloadWorkbook } from '../lib/excel';

const MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];

export function Reports() {
  const { status, hasRole } = useAuth();
  const staff = hasRole('HR_OFFICER') || hasRole('DIRECTOR');
  const today = bangkokDateISO();
  const [kind, setKind] = useState<ReportKind>(staff ? 'DAILY' : 'INDIVIDUAL');
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [group, setGroup] = useState('');
  const [user, setUser] = useState('');
  const [groups, setGroups] = useState<any[]>([]);
  const [people, setPeople] = useState<any[]>([]);
  const [data, setData] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!staff) return;
    sb().from('work_groups').select('id,name').order('name').then(({ data }) => setGroups(data ?? []));
    sb().from('profiles').select('id, first_name, last_name, employee_code').order('first_name').then(({ data }) => setPeople(data ?? []));
  }, [staff]);

  function setMonth(y: number, m: number) { const r = monthRange(y, m); setFrom(r.from); setTo(r.to); }
  const [y, m] = from.split('-').map(Number);

  async function run() {
    setBusy(true); setErr(null); setData(null);
    try {
      const r = await rpc<any>('get_report', { p_kind: kind, p_from: kind === 'DAILY' ? from : from, p_to: kind === 'DAILY' ? from : to,
        p_work_group_id: group || null, p_user_id: staff ? (user || null) : status?.profile.id });
      if (r.ok) setData(r); else setErr(r.message ?? r.code);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  const filterNote = [group && `กลุ่ม: ${groups.find((g) => g.id === group)?.name}`, user && `บุคลากร: ${people.find((p) => p.id === user)?.first_name ?? ''}`].filter(Boolean).join(' · ');

  async function exportXlsx() {
    if (!data) return;
    const { wb, fileName } = await buildReportWorkbook(kind, data, filterNote);
    await downloadWorkbook(wb, fileName);
    void rpc('log_report_export', { p_kind: kind, p_format: 'XLSX', p_from: data.from, p_to: data.to }).catch(() => {});
  }
  function print() {
    void rpc('log_report_export', { p_kind: kind, p_format: 'PRINT', p_from: data.from, p_to: data.to }).catch(() => {});
    window.print();
  }
  const def = REPORTS[kind];
  const kinds = (Object.keys(REPORTS) as ReportKind[]).filter((k) => staff || k === 'INDIVIDUAL');

  return (
    <>
      <section className="card no-print">
        <h1>รายงาน</h1>
        <div className="grid grid-2">
          <div><label htmlFor="r-kind">ประเภทรายงาน</label>
            <select id="r-kind" value={kind} onChange={(e) => { setKind(e.target.value as ReportKind); setData(null); }}>
              {kinds.map((k) => <option key={k} value={k}>{REPORTS[k].title}</option>)}</select></div>
          {kind === 'MONTHLY' ? (
            <div className="row">
              <div><label htmlFor="r-m">เดือน</label><select id="r-m" value={m} onChange={(e) => setMonth(y, Number(e.target.value))}>{MONTHS.map((n, i) => <option key={i} value={i + 1}>{n}</option>)}</select></div>
              <div><label htmlFor="r-y">ปี (พ.ศ.)</label><select id="r-y" value={y} onChange={(e) => setMonth(Number(e.target.value), m)}>{[0, 1, 2].map((d) => { const yy = Number(today.slice(0, 4)) - d; return <option key={yy} value={yy}>{toBuddhistYear(yy)}</option>; })}</select></div>
            </div>
          ) : kind === 'DAILY' ? (
            <div><label htmlFor="r-d">วันที่</label><input id="r-d" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setTo(e.target.value); }} /></div>
          ) : (
            <div className="row">
              <div><label htmlFor="r-f">ตั้งแต่</label><input id="r-f" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></div>
              <div><label htmlFor="r-t">ถึง</label><input id="r-t" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
            </div>
          )}
          {staff && (<>
            <div><label htmlFor="r-g">กลุ่มตรวจสอบ</label><select id="r-g" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">ทุกกลุ่ม</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select></div>
            <div><label htmlFor="r-u">บุคลากร</label><select id="r-u" value={user} onChange={(e) => setUser(e.target.value)}><option value="">ทุกคน</option>{people.map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name} ({p.employee_code})</option>)}</select></div>
          </>)}
        </div>
        <div className="row" style={{ marginTop: 12 }}>
          <button className="btn" onClick={run} disabled={busy}>{busy ? 'กำลังประมวลผล…' : 'แสดงรายงาน'}</button>
          <button className="btn secondary" onClick={exportXlsx} disabled={!data} data-testid="export-xlsx">ส่งออก Excel</button>
          <button className="btn secondary" onClick={print} disabled={!data}>พิมพ์ / บันทึก PDF</button>
        </div>
        {def.hasCoordinates && <p className="hint">รายงานนี้มีพิกัดละเอียด — ใช้เฉพาะผู้มีหน้าที่ และไม่เผยแพร่ต่อ</p>}
        {err && <div className="alert error">{err}</div>}
      </section>
      {data && (
        <section className="card report">
          <div className="center">
            <h2 style={{ marginBottom: 0 }}>{data.organization}</h2>
            <h3>{def.title}</h3>
            <div>ช่วงเวลา: {workDateThai(data.from)}{data.from !== data.to && ` ถึง ${workDateThai(data.to)}`}{filterNote && ` · ${filterNote}`}</div>
            <div className="hint">วันที่จัดทำ: {thaiDateTime(data.generated_at)} · จำนวน {data.rows.length} รายการ</div>
          </div>
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <table>
              <thead><tr><th>#</th>{def.columns.map((c) => <th key={c.key}>{c.header}</th>)}</tr></thead>
              <tbody>
                {data.rows.map((r: any, i: number) => <tr key={i}><td>{i + 1}</td>{def.columns.map((c) => <td key={c.key}>{c.value(r)}</td>)}</tr>)}
                {data.rows.length === 0 && <tr><td colSpan={def.columns.length + 1} className="center muted">ไม่มีข้อมูล</td></tr>}
              </tbody>
            </table>
          </div>
          <p className="print-only hint">พิมพ์จากระบบ PK Smart Attendance · เวลาแสดงตามเขตเวลา Asia/Bangkok</p>
        </section>
      )}
    </>
  );
}
