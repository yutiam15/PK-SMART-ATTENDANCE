// การลาราชการ: ประเภทการลา · ปีงบประมาณ · วันทำการ · สรุปยอดรายบุคคล · นำเข้ารายงานการลารายบุคคล (R0703)
import { stripPrefix } from './bulkInvite';

/** ประเภทการลา (ตรงกับข้อจำกัดในฐานข้อมูล leave_records_leave_type_check) */
export const LEAVE_TYPES: Record<string, string> = {
  SICK: 'ลาป่วย',
  PERSONAL: 'ลากิจส่วนตัว',
  VACATION: 'ลาพักผ่อน',
  MATERNITY: 'ลาคลอดบุตร',
  PATERNITY: 'ลาไปช่วยเหลือภริยาที่คลอดบุตร',
  CHILDCARE: 'ลากิจส่วนตัวเพื่อเลี้ยงดูบุตร',
  ORDINATION: 'ลาอุปสมบท / ประกอบพิธีฮัจย์',
  MILITARY: 'ลาเข้ารับการตรวจเลือก / เตรียมพล',
  STUDY: 'ลาไปศึกษา / ฝึกอบรม / ดูงาน',
  INTERNATIONAL: 'ลาไปปฏิบัติงานในองค์การระหว่างประเทศ',
  FOLLOW_SPOUSE: 'ลาติดตามคู่สมรส',
  REHABILITATION: 'ลาไปฟื้นฟูสมรรถภาพด้านอาชีพ',
  SICK_NECESSARY: 'ลาป่วยจำเป็น',
  OTHER: 'ลาอื่น ๆ',
};
/** ชื่อย่อสำหรับหัวตารางสรุป */
export const LEAVE_SHORT: Record<string, string> = {
  SICK: 'ป่วย', PERSONAL: 'กิจ', VACATION: 'พักผ่อน', MATERNITY: 'คลอด', PATERNITY: 'ช่วยภริยาคลอด', CHILDCARE: 'กิจเลี้ยงบุตร',
  ORDINATION: 'อุปสมบท/ฮัจย์', MILITARY: 'ตรวจเลือก', STUDY: 'ศึกษา/ดูงาน', INTERNATIONAL: 'ระหว่างประเทศ', FOLLOW_SPOUSE: 'ติดตามคู่สมรส',
  REHABILITATION: 'ฟื้นฟูอาชีพ', SICK_NECESSARY: 'ป่วยจำเป็น', OTHER: 'อื่น ๆ',
};
/** ประเภทหลักที่แสดงในตารางสรุปเสมอ */
export const MAIN_TYPES = ['SICK', 'PERSONAL', 'VACATION'];

export interface LeaveRecord { id?: string; user_id: string; leave_type: string; start_date: string; end_date: string; days?: number | string | null; note?: string | null; source?: string }

// ---------- ปีงบประมาณ (1 ต.ค. – 30 ก.ย.) ----------
/** ปีงบประมาณ (พ.ศ.) ของวันที่ 'YYYY-MM-DD' */
export function fiscalYear(dateISO: string): number {
  const [y, m] = dateISO.split('-').map(Number);
  return (m >= 10 ? y + 1 : y) + 543;
}
export function fiscalRange(fyBE: number): { from: string; to: string } {
  const y = fyBE - 543;
  return { from: `${y - 1}-10-01`, to: `${y}-09-30` };
}

// ---------- วันทำการ ----------
const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const calendarDays = (start: string, end: string) => Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000) + 1;
/** จำนวนวันทำการ (จันทร์–ศุกร์ ไม่นับวันหยุดในปฏิทินของหน่วยงาน) */
export function workingDays(start: string, end: string, holidays: Set<string> = new Set()): number {
  if (!start || !end || end < start) return 0;
  let n = 0;
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    if (wd !== 0 && wd !== 6 && !holidays.has(d)) n++;
  }
  return n;
}
/** จำนวนวันลาของรายการ: ใช้ค่าที่บันทึกไว้ ถ้าไม่มี (รายการเก่า) นับวันทำการ */
export function leaveDays(r: LeaveRecord, holidays?: Set<string>): number {
  const v = r.days == null || r.days === '' ? NaN : Number(r.days);
  return Number.isFinite(v) ? v : workingDays(r.start_date, r.end_date, holidays);
}

// ---------- สรุปรายบุคคล ----------
export type LeaveSummary = Record<string, Record<string, { count: number; days: number }>>;
/** สรุป ครั้ง/วัน แยกบุคคลและประเภท เฉพาะรายการที่เริ่มลาในช่วง from–to */
export function summarizeLeaves(rows: LeaveRecord[], range: { from: string; to: string }, holidays?: Set<string>): LeaveSummary {
  const out: LeaveSummary = {};
  for (const r of rows) {
    if (r.start_date < range.from || r.start_date > range.to) continue;
    const u = (out[r.user_id] ??= {});
    const t = (u[r.leave_type] ??= { count: 0, days: 0 });
    t.count += 1; t.days += leaveDays(r, holidays);
  }
  return out;
}
export const fmtDays = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// ---------- นำเข้ารายงานการลารายบุคคล (R0703) ที่คัดลอกจาก Excel ----------
/** หัวคอลัมน์ในรายงาน → ประเภทการลา (null = ไม่ใช่การลา ไม่นำเข้า) */
const R0703_HEAD: [RegExp, string | null][] = [
  [/^ลาป่วยจำเป็น/, 'SICK_NECESSARY'], [/^ลากิจส่วนตัวเลี้ยงดูบุตร/, 'CHILDCARE'], [/^ลาป่วย/, 'SICK'], [/^ลากิจ/, 'PERSONAL'],
  [/^มาสาย/, null], [/^ลาพักผ่อน/, 'VACATION'], [/^ขาดราชการ/, null], [/^ลาคลอด/, 'MATERNITY'], [/^อุปสมบท/, 'ORDINATION'],
  [/^ตรวจเลือก/, 'MILITARY'], [/^ลาศึกษา/, 'STUDY'], [/^ปฏิบัติงานระหว่างประเทศ/, 'INTERNATIONAL'], [/^ติดตามคู่สมรส/, 'FOLLOW_SPOUSE'],
  [/^ช่วยเหลือภริยา/, 'PATERNITY'], [/^ฟื้นฟูสมรรถภาพ/, 'REHABILITATION'],
];
/** ลำดับคอลัมน์มาตรฐานของรายงาน R0703 (ใช้เมื่อไม่พบหัวตาราง) */
const R0703_DEFAULT: Record<number, string | null> = {
  3: 'SICK', 4: 'PERSONAL', 5: null, 6: 'VACATION', 7: null, 8: 'MATERNITY', 9: 'ORDINATION', 10: 'MILITARY', 11: 'STUDY',
  12: 'INTERNATIONAL', 13: 'FOLLOW_SPOUSE', 14: 'PATERNITY', 15: 'REHABILITATION', 16: 'CHILDCARE', 17: 'SICK_NECESSARY',
};

/** แยกตาราง TSV ที่คัดลอกจาก Excel (รองรับเซลล์ที่มีขึ้นบรรทัดในเครื่องหมายคำพูด) */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  const s = text.replace(/\r\n?/g, '\n');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"' && cell === '') q = true;
    else if (c === '\t') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** 'DD/MM/YYYY' (พ.ศ. หรือ ค.ศ.) → 'YYYY-MM-DD' */
export function parseThaiDate(v: string): string | null {
  const m = v.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!m) return null;
  let y = Number(m[3]); if (y > 2400) y -= 543;
  const iso = `${y}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso;
}

export interface Person { id: string; first_name: string; last_name: string; employee_code?: string; email?: string }
export interface ImportRow {
  line: number; name: string; group: string; candidates: Person[];
  leave_type: string | null; label: string; start_date: string; end_date: string; days: number; problem?: string;
}
const nameKey = (s: string) => stripPrefix(s).replace(/\s+/g, '');
export const personKey = (p: { first_name: string; last_name: string }) => nameKey(p.first_name) + nameKey(p.last_name);

/** อ่านรายงานการลารายบุคคล (R0703) → รายการลาทีละครั้ง จับคู่บุคลากรด้วยชื่อ-นามสกุล */
export function parseR0703(text: string, people: Person[]): { rows: ImportRow[]; people: number; totalsOk: boolean; period?: string } {
  const byName = new Map<string, Person[]>();
  for (const p of people) { const k = personKey(p); byName.set(k, [...(byName.get(k) ?? []), p]); }
  const grid = parseTsv(text);
  const rows: ImportRow[] = [];
  const cols: Record<number, string | null> = { ...R0703_DEFAULT };
  type Block = { name: string; group: string; candidates: Person[]; sum: Record<string, number>; total?: Record<string, number> };
  let cur: Block | null = null as Block | null;
  const blocks: Block[] = [];
  let period: string | undefined;
  grid.forEach((cells, i) => {
    const c = cells.map((x) => x.replace(/\s+/g, ' ').trim());
    const a = c[0] ?? '';
    if (/^ตั้งแต่วันที่/.test(a)) period = a;
    if (/^ชื่อ\s/.test(a)) {
      const full = a.replace(/^ชื่อ\s+/, '');
      const group = (c.find((x) => /^สังกัด/.test(x)) ?? '').replace(/^สังกัด\s*/, '');
      const sp = full.indexOf(' ');
      const key = sp > 0 ? nameKey(full.slice(0, sp)) + nameKey(full.slice(sp + 1)) : nameKey(full);
      cur = { name: full, group, candidates: byName.get(key) ?? [], sum: {} };
      blocks.push(cur);
      return;
    }
    // หัวคอลัมน์ประเภทการลา (ปรับตำแหน่งคอลัมน์ตามที่พบ)
    const heads = c.map((x, j) => [j, x.replace(/\s+/g, '')] as const).filter(([, x]) => R0703_HEAD.some(([re]) => re.test(x)));
    if (heads.length >= 2 && !/^\d/.test(a)) {
      for (const [j, x] of heads) { const hit = R0703_HEAD.find(([re]) => re.test(x)); if (hit) cols[j] = hit[1]; }
      return;
    }
    if (!cur) return;
    const block: Block = cur;
    if (a === 'รวม') {
      block.total = {};
      for (const [j, t] of Object.entries(cols)) { const v = Number(c[+j]); if (c[+j] && Number.isFinite(v) && t) block.total[t] = (block.total[t] ?? 0) + v; }
      return;
    }
    if (!/^\d+(\.0+)?$/.test(a)) return;
    const start = parseThaiDate(c[1] ?? ''); const end = parseThaiDate(c[2] ?? '');
    const vals = Object.entries(cols).filter(([j]) => (c[+j] ?? '') !== '').map(([j, t]) => [t, Number(c[+j])] as const);
    for (const [t, d] of vals.length ? vals : [[null, NaN] as const]) {
      const label = t ? LEAVE_TYPES[t] : vals.length ? 'มาสาย / ขาดราชการ' : '–';
      const r: ImportRow = { line: i + 1, name: block.name, group: block.group, candidates: block.candidates, leave_type: t, label, start_date: start ?? '', end_date: end ?? '', days: d };
      if (!start || !end) r.problem = 'วันที่ไม่ถูกต้อง';
      else if (end < start) r.problem = 'วันสิ้นสุดก่อนวันเริ่ม';
      else if (!vals.length) r.problem = 'ไม่มีจำนวนวันลา';
      else if (!t) r.problem = 'ไม่ใช่การลา (มาสาย/ขาดราชการ) — ไม่นำเข้า';
      else if (!Number.isFinite(d) || d <= 0 || Math.round(d * 2) !== d * 2) r.problem = 'จำนวนวันไม่ถูกต้อง';
      else if (d > calendarDays(start, end)) r.problem = 'จำนวนวันมากกว่าช่วงวันที่';
      else if (!block.candidates.length) r.problem = 'ไม่พบชื่อนี้ในระบบ';
      if (t && Number.isFinite(d)) block.sum[t] = (block.sum[t] ?? 0) + d;
      rows.push(r);
    }
  });
  const totalsOk = blocks.every((b) => !b.total || Object.keys({ ...b.total, ...b.sum }).every((t) => Math.abs(((b.total as Record<string, number>)[t] ?? 0) - (b.sum[t] ?? 0)) < 1e-9));
  return { rows, people: blocks.length, totalsOk, period };
}
