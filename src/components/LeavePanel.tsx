import { useEffect, useMemo, useState } from 'react';
import { sb } from '../lib/supabase';
import { workDateThai, bangkokDateISO } from '../lib/thaiDate';
import {
  LEAVE_TYPES, LEAVE_SHORT, MAIN_TYPES, fiscalYear, fiscalRange, workingDays, leaveDays, summarizeLeaves, fmtDays,
  parseR0703, type ImportRow, type LeaveRecord, type Person,
} from '../lib/leave';

export const nowFy = () => fiscalYear(bangkokDateISO());
const fyOptions = () => { const f = nowFy(); return [f, f - 1, f - 2]; };
const cell = (v?: { count: number; days: number }) => (v ? `${v.count} ครั้ง / ${fmtDays(v.days)} วัน` : '–');
const keyOf = (r: { user_id: string; leave_type: string; start_date: string; end_date: string }) => `${r.user_id}|${r.leave_type}|${r.start_date}|${r.end_date}`;

export function FySelect({ fy, setFy }: { fy: number; setFy: (n: number) => void }) {
  return (
    <div className="row"><label htmlFor="fy" style={{ flex: '0 0 auto' }}>ปีงบประมาณ</label>
      <select id="fy" value={fy} onChange={(e) => setFy(Number(e.target.value))} style={{ maxWidth: 160 }}>
        {fyOptions().map((f) => <option key={f} value={f}>{f}</option>)}
      </select></div>
  );
}

/** ส่วนการลาสำหรับเจ้าหน้าที่บุคคล: บันทึก · นำเข้ารายงาน R0703 · สรุปรายบุคคล · รายการ */
export function LeaveHr({ org, selfId, people, holidays, onMsg }: {
  org?: string; selfId?: string; people: (Person & { employee_code?: string })[]; holidays: Set<string>; onMsg: (ok: boolean, t: string) => void;
}) {
  const [fy, setFy] = useState(nowFy);
  const [leaves, setLeaves] = useState<LeaveRecord[]>([]);
  const [focus, setFocus] = useState('');
  const [l, setL] = useState({ user: '', type: 'SICK', start: '', end: '', days: '', half: false, note: '' });
  const [text, setText] = useState('');
  const [imp, setImp] = useState<{ rows: ImportRow[]; people: number; totalsOk: boolean; period?: string } | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const [existing, setExisting] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const range = fiscalRange(fy);
  const name = (id: string) => { const p = people.find((x) => x.id === id); return p ? `${p.first_name} ${p.last_name}` : 'บุคลากรที่ไม่อยู่ในรายชื่อ'; };

  const load = () => {
    sb().from('leave_records').select('*').gte('start_date', range.from).lte('start_date', range.to).order('start_date', { ascending: false }).limit(2000)
      .then(({ data, error }) => { if (error) onMsg(false, error.message); else setLeaves((data ?? []) as LeaveRecord[]); });
  };
  useEffect(load, [fy]);

  const summary = useMemo(() => summarizeLeaves(leaves, range, holidays), [leaves, fy, holidays]);
  const types = useMemo(() => [...MAIN_TYPES, ...Object.keys(LEAVE_TYPES).filter((t) => !MAIN_TYPES.includes(t) && Object.values(summary).some((u) => u[t]))], [summary]);

  // ---------- บันทึกรายการเดียว ----------
  const autoDays = l.start && l.end ? (l.half && l.start === l.end ? 0.5 : workingDays(l.start, l.end, holidays)) : 0;
  const days = l.days !== '' ? Number(l.days) : autoDays;
  async function save() {
    const { error } = await sb().from('leave_records').insert({ organization_id: org, user_id: l.user, leave_type: l.type, start_date: l.start, end_date: l.end, days, note: l.note || null });
    if (error) onMsg(false, /unique|duplicate/i.test(error.message) ? 'มีรายการลานี้อยู่แล้ว (คน ประเภท และช่วงวันที่เดียวกัน)' : error.message);
    else { onMsg(true, 'บันทึกการลาแล้ว'); setL({ ...l, start: '', end: '', days: '', half: false, note: '' }); load(); }
  }

  // ---------- นำเข้ารายงาน R0703 ----------
  const target = (r: ImportRow) => (r.candidates.length === 1 ? r.candidates[0].id : pick[r.name] ?? '');
  const statusOf = (r: ImportRow): { ready: boolean; t: string } => {
    if (r.problem) return { ready: false, t: r.problem };
    const u = target(r);
    if (!u) return { ready: false, t: `พบชื่อนี้ ${r.candidates.length} บัญชี — เลือกบัญชี` };
    if (u === selfId) return { ready: false, t: 'บันทึกการลาของตนเองไม่ได้ — ให้เจ้าหน้าที่คนอื่นบันทึก' };
    if (existing.has(keyOf({ user_id: u, leave_type: r.leave_type!, start_date: r.start_date, end_date: r.end_date }))) return { ready: false, t: 'มีในระบบแล้ว (ข้าม)' };
    return { ready: true, t: 'พร้อมนำเข้า' };
  };
  async function check() {
    const res = parseR0703(text, people);
    setImp(res); setPick({});
    const dates = res.rows.map((r) => r.start_date).filter(Boolean).sort();
    if (!dates.length) { setExisting(new Set()); return; }
    const { data, error } = await sb().from('leave_records').select('user_id, leave_type, start_date, end_date').gte('start_date', dates[0]).lte('start_date', dates[dates.length - 1]).limit(5000);
    if (error) onMsg(false, error.message);
    setExisting(new Set((data ?? []).map(keyOf)));
  }
  const ready = imp ? imp.rows.filter((r) => statusOf(r).ready) : [];
  async function doImport() {
    setBusy(true);
    const rows = ready.map((r) => ({ organization_id: org, user_id: target(r), leave_type: r.leave_type, start_date: r.start_date, end_date: r.end_date, days: r.days, source: 'IMPORT', note: 'นำเข้าจากรายงานการลารายบุคคล' }));
    const { error } = await sb().from('leave_records').insert(rows);
    setBusy(false);
    if (error) { onMsg(false, `นำเข้าไม่สำเร็จ (ไม่มีรายการใดถูกบันทึก): ${error.message}`); return; }
    onMsg(true, `นำเข้าการลา ${rows.length} รายการแล้ว`);
    setImp(null); setText(''); load();
  }
  const ambiguous = imp ? [...new Map(imp.rows.filter((r) => r.candidates.length > 1).map((r) => [r.name, r.candidates])).entries()] : [];

  const shown = focus ? leaves.filter((x) => x.user_id === focus) : leaves;
  return (
    <>
      <section className="card">
        <h2>สรุปการลารายบุคคล</h2>
        <FySelect fy={fy} setFy={setFy} />
        <p className="hint">ปีงบประมาณ {fy}: {workDateThai(range.from)} – {workDateThai(range.to)} · นับตามวันเริ่มลา · กดชื่อเพื่อดูรายการลาของคนนั้น</p>
        <div className="table-wrap"><table aria-label="สรุปการลารายบุคคล"><thead><tr><th>บุคลากร</th>{types.map((t) => <th key={t}>{LEAVE_SHORT[t]}</th>)}<th>รวม (วัน)</th></tr></thead><tbody>
          {people.map((p) => {
            const u = summary[p.id] ?? {};
            const total = Object.values(u).reduce((s, v) => s + v.days, 0);
            return <tr key={p.id} className={focus === p.id ? 'selected' : ''}>
              <td><button className="btn small secondary" onClick={() => setFocus(focus === p.id ? '' : p.id)}>{p.first_name} {p.last_name}</button></td>
              {types.map((t) => <td key={t}>{cell(u[t])}</td>)}<td><b>{total ? fmtDays(total) : '–'}</b></td></tr>;
          })}
        </tbody></table></div>
      </section>

      <section className="card">
        <h2>บันทึกการลาราชการ</h2>
        <div className="grid grid-2">
          <select value={l.user} onChange={(e) => setL({ ...l, user: e.target.value })} aria-label="บุคลากร"><option value="">— เลือกบุคลากร —</option>{people.filter((p) => p.id !== selfId).map((p) => <option key={p.id} value={p.id}>{p.first_name} {p.last_name}</option>)}</select>
          <select value={l.type} onChange={(e) => setL({ ...l, type: e.target.value })} aria-label="ประเภทการลา">{Object.entries(LEAVE_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
          <input type="date" value={l.start} onChange={(e) => setL({ ...l, start: e.target.value, end: l.end && l.end >= e.target.value ? l.end : e.target.value, days: '' })} aria-label="ตั้งแต่" />
          <input type="date" value={l.end} onChange={(e) => setL({ ...l, end: e.target.value, days: '' })} aria-label="ถึง" />
        </div>
        <div className="row" style={{ marginTop: 8 }}>
          {l.start && l.start === l.end && <label className="row" style={{ fontWeight: 400, flex: '0 0 auto' }}><input type="checkbox" style={{ width: 22, minHeight: 22, flex: '0 0 auto' }} checked={l.half} onChange={(e) => setL({ ...l, half: e.target.checked, days: '' })} /> ลาครึ่งวัน</label>}
          <label htmlFor="ldays" style={{ flex: '0 0 auto' }}>จำนวนวันลา</label>
          <input id="ldays" type="number" min={0.5} step={0.5} value={l.days} placeholder={String(autoDays)} onChange={(e) => setL({ ...l, days: e.target.value })} style={{ maxWidth: 110 }} />
          <span className="hint">ระบบนับวันทำการให้ (ไม่นับเสาร์–อาทิตย์และวันหยุดในปฏิทิน) แก้ได้ถ้าระเบียบนับต่างออกไป</span>
        </div>
        <input placeholder="หมายเหตุ (ไม่ต้องระบุอาการป่วยหรือข้อมูลอ่อนไหว)" value={l.note} onChange={(e) => setL({ ...l, note: e.target.value })} style={{ marginTop: 8 }} />
        <button className="btn" style={{ marginTop: 8 }} disabled={!l.user || !l.start || !l.end || !(days > 0)} onClick={save}>บันทึกการลา</button>
      </section>

      <section className="card">
        <h2>นำเข้ารายงานการลารายบุคคล (R0703)</h2>
        <ol className="hint">
          <li>เปิดไฟล์รายงานการลารายบุคคล (R0703) ใน Excel</li>
          <li>กด Ctrl+A แล้ว Ctrl+C (คัดลอกทั้งแผ่น)</li>
          <li>วางในช่องด้านล่าง แล้วกด “ตรวจรายงานการลา” — ระบบจับคู่บุคลากรด้วยชื่อ-นามสกุล และข้ามรายการที่มีอยู่แล้ว (นำเข้าซ้ำได้)</li>
        </ol>
        <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="วางรายงานการลารายบุคคล (R0703) ที่นี่" aria-label="รายงานการลารายบุคคล" />
        <button className="btn secondary" style={{ marginTop: 8 }} disabled={!text.trim()} onClick={check}>ตรวจรายงานการลา</button>
        {imp && (<>
          <p>{imp.period ? `${imp.period} · ` : ''}พบ {imp.people} คน {imp.rows.length} รายการ · พร้อมนำเข้า <b>{ready.length}</b> รายการ
            {imp.totalsOk ? ' · ผลรวมตรงกับแถว “รวม” ของรายงาน' : <b className="error-text"> · ผลรวมไม่ตรงกับแถว “รวม” — ตรวจการคัดลอกอีกครั้ง</b>}</p>
          {ambiguous.map(([n, cands]) => (
            <div key={n} className="row"><span style={{ flex: '0 0 auto' }}>{n}: พบ {cands.length} บัญชี</span>
              <select value={pick[n] ?? ''} onChange={(e) => setPick({ ...pick, [n]: e.target.value })} aria-label={`เลือกบัญชีของ ${n}`}>
                <option value="">— เลือกบัญชี —</option>{cands.map((c) => <option key={c.id} value={c.id}>{c.first_name} {c.last_name} · รหัส {c.employee_code ?? '-'}{c.id === selfId ? ' (บัญชีของท่าน)' : ''}</option>)}
              </select></div>))}
          <div className="table-wrap"><table aria-label="ตรวจรายงานการลา"><thead><tr><th>ชื่อ</th><th>ประเภท</th><th>ช่วงวันที่</th><th>วัน</th><th>ผลตรวจ</th></tr></thead><tbody>
            {imp.rows.map((r, i) => { const s = statusOf(r); return <tr key={i}><td>{r.name}</td><td>{r.label}</td>
              <td>{r.start_date ? workDateThai(r.start_date) : '?'}{r.end_date && r.end_date !== r.start_date ? ` – ${workDateThai(r.end_date)}` : ''}</td>
              <td>{Number.isFinite(r.days) ? fmtDays(r.days) : '–'}</td><td className={s.ready ? 'ok-text' : 'error-text'}>{s.t}</td></tr>; })}
          </tbody></table></div>
          <button className="btn" disabled={!ready.length || busy} onClick={doImport}>{busy ? 'กำลังนำเข้า…' : `นำเข้าการลา ${ready.length} รายการ`}</button>
        </>)}
      </section>

      <section className="card">
        <h2>รายการลา ปีงบประมาณ {fy}{focus ? ` · ${name(focus)}` : ''}</h2>
        {focus && <button className="btn small secondary" onClick={() => setFocus('')}>แสดงทุกคน</button>}
        <div className="table-wrap"><table aria-label="รายการลา"><thead><tr><th>บุคลากร</th><th>ประเภท</th><th>ช่วงวันที่</th><th>วัน</th><th>ที่มา</th><th>หมายเหตุ</th><th></th></tr></thead><tbody>
          {shown.map((x) => <tr key={x.id}><td>{name(x.user_id)}</td><td>{LEAVE_TYPES[x.leave_type] ?? x.leave_type}</td>
            <td>{workDateThai(x.start_date)}{x.end_date !== x.start_date ? ` – ${workDateThai(x.end_date)}` : ''}</td><td>{fmtDays(leaveDays(x, holidays))}</td>
            <td>{x.source === 'IMPORT' ? 'นำเข้า' : 'บันทึก'}</td><td>{x.note}</td>
            <td><button className="btn small secondary" onClick={async () => {
              if (!window.confirm(`ลบรายการลาของ ${name(x.user_id)} วันที่ ${workDateThai(x.start_date)} ?`)) return;
              const { error } = await sb().from('leave_records').delete().eq('id', x.id!);
              if (error) onMsg(false, error.message); else { onMsg(true, 'ลบแล้ว'); load(); }
            }}>ลบ</button></td></tr>)}
        </tbody></table></div>
      </section>
    </>
  );
}

/** การลาของฉัน (บุคลากรเห็นเฉพาะของตนเองตาม RLS) */
export function MyLeave({ userId }: { userId: string }) {
  const [fy, setFy] = useState(nowFy);
  const [rows, setRows] = useState<LeaveRecord[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const range = fiscalRange(fy);
  useEffect(() => {
    sb().from('leave_records').select('id, user_id, leave_type, start_date, end_date, days').eq('user_id', userId)
      .gte('start_date', range.from).lte('start_date', range.to).order('start_date', { ascending: false })
      .then(({ data, error }) => { if (error) setErr(error.message); else setRows((data ?? []) as LeaveRecord[]); });
  }, [userId, fy]);
  const mine = summarizeLeaves(rows, range)[userId] ?? {};
  const total = Object.values(mine).reduce((s, v) => s + v.days, 0);
  return (
    <section className="card">
      <h2>การลาของฉัน</h2>
      <FySelect fy={fy} setFy={setFy} />
      {err && <div className="alert error">{err}</div>}
      <div className="table-wrap"><table aria-label="สรุปการลาของฉัน"><thead><tr><th>ประเภทการลา</th><th>จำนวนครั้ง</th><th>จำนวนวัน</th></tr></thead><tbody>
        {[...MAIN_TYPES, ...Object.keys(mine).filter((t) => !MAIN_TYPES.includes(t))].map((t) => <tr key={t}><td>{LEAVE_TYPES[t]}</td><td>{mine[t]?.count ?? 0}</td><td>{fmtDays(mine[t]?.days ?? 0)}</td></tr>)}
        <tr><td><b>รวม</b></td><td><b>{rows.length}</b></td><td><b>{fmtDays(total)}</b></td></tr>
      </tbody></table></div>
      {rows.length > 0 && <div className="table-wrap"><table aria-label="รายการลาของฉัน"><thead><tr><th>ประเภท</th><th>ช่วงวันที่</th><th>วัน</th></tr></thead><tbody>
        {rows.map((x) => <tr key={x.id}><td>{LEAVE_TYPES[x.leave_type] ?? x.leave_type}</td><td>{workDateThai(x.start_date)}{x.end_date !== x.start_date ? ` – ${workDateThai(x.end_date)}` : ''}</td><td>{fmtDays(leaveDays(x))}</td></tr>)}
      </tbody></table></div>}
      <p className="hint">ข้อมูลการลามาจากใบลาที่ผู้อำนวยการอนุมัติ และที่เจ้าหน้าที่บุคคลบันทึก หากไม่ถูกต้องให้แจ้งเจ้าหน้าที่บุคคล</p>
    </section>
  );
}
