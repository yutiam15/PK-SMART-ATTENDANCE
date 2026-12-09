// แปลงตารางรายชื่อบุคลากรที่คัดลอกจาก Excel (คั่นด้วย Tab) เป็นรายการเชิญ
// ข้อมูลอยู่ในเบราว์เซอร์ของผู้ดูแลระบบเท่านั้น — ไม่บันทึกเบอร์โทรหรือคอลัมน์อื่นที่ระบบไม่ใช้
export type StaffRow = {
  line: number; code: string; first: string; last: string; position: string; email: string;
  problem?: string; note?: string;
};

const CODE_RE = /^[A-Za-z0-9_-]{1,32}$/;
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const PREFIX_RE = /^(?:นางสาว|น\.ส\.|นาง|นาย|ว่าที่\s*ร(?:้อย)?\.?\s*ต(?:รี)?\.?(?:หญิง)?|ดร\.)\s*/;

const norm = (s: string) => s.replace(/\s+/g, '').toLowerCase();
const HEADERS: Record<keyof Omit<StaffRow, 'line' | 'problem' | 'note'>, string[]> = {
  code: ['รหัส', 'รหัสบุคลากร', 'code'],
  first: ['ชื่อ', 'first', 'firstname'],
  last: ['นามสกุล', 'สกุล', 'last', 'lastname'],
  position: ['ตำแหน่ง', 'position'],
  email: ['e-mail', 'email', 'อีเมล', 'อีเมลราชการ'],
};
// ลำดับคอลัมน์เมื่อไม่มีแถวหัวตาราง: ลำดับ · รหัส · ชื่อ · นามสกุล · ตำแหน่ง · เบอร์โทร · E-mail
const DEFAULT_COLS = { code: 1, first: 2, last: 3, position: 4, email: 6 };

// รหัสลูกจ้างที่ใช้อักษรไทย เช่น "ส 123" → "S123" (ฐานข้อมูลรับเฉพาะ A-Z a-z 0-9 _ -)
const TH: Record<string, string> = { ก: 'K', ข: 'KH', ฃ: 'KH', ค: 'KH', ฅ: 'KH', ฆ: 'KH', ง: 'NG', จ: 'CH', ฉ: 'CH', ช: 'CH', ซ: 'S', ฌ: 'CH',
  ญ: 'Y', ฎ: 'D', ฏ: 'T', ฐ: 'TH', ฑ: 'TH', ฒ: 'TH', ณ: 'N', ด: 'D', ต: 'T', ถ: 'TH', ท: 'TH', ธ: 'TH', น: 'N', บ: 'B', ป: 'P',
  ผ: 'PH', ฝ: 'F', พ: 'PH', ฟ: 'F', ภ: 'PH', ม: 'M', ย: 'Y', ร: 'R', ล: 'L', ว: 'W', ศ: 'S', ษ: 'S', ส: 'S', ห: 'H', ฬ: 'L', อ: 'O', ฮ: 'H' };
export function normalizeCode(code: string): string {
  return code.trim().replace(/[\s.]+/g, '').replace(/[ก-ฮ]/g, (c) => TH[c] ?? c);
}

export function stripPrefix(name: string): string {
  return name.trim().replace(PREFIX_RE, '').trim();
}

export function parseStaffTable(text: string, existing: { emails?: string[]; codes?: string[] } = {}): StaffRow[] {
  const lines = text.replace(/\r/g, '').split('\n');
  let cols: Record<string, number> = { ...DEFAULT_COLS };
  const exEmails = new Set((existing.emails ?? []).map((e) => e.trim().toLowerCase()));
  const exCodes = new Set((existing.codes ?? []).map((c) => c.trim()));
  const seenE = new Set<string>(); const seenC = new Set<string>();
  const out: StaffRow[] = [];
  lines.forEach((raw, i) => {
    const cells = raw.split('\t').map((c) => c.trim());
    if (!cells.some(Boolean)) return;
    const n = cells.map(norm);
    const hit = (Object.keys(HEADERS) as (keyof typeof HEADERS)[]).filter((k) => n.some((c) => HEADERS[k].includes(c)));
    if (hit.length >= 3) {                       // แถวหัวตาราง
      cols = { ...DEFAULT_COLS };
      hit.forEach((k) => { cols[k] = n.findIndex((c) => HEADERS[k].includes(c)); });
      return;
    }
    if (cells.filter(Boolean).length < 3) return; // ชื่อเอกสาร/หน่วยงาน
    const get = (k: string) => (cols[k] >= 0 ? cells[cols[k]] ?? '' : '');
    const row: StaffRow = {
      line: i + 1, code: get('code'), first: stripPrefix(get('first')), last: get('last'),
      position: get('position').slice(0, 150), email: get('email').toLowerCase(),
    };
    const problems: string[] = [];
    if (row.code && !CODE_RE.test(row.code)) {
      const fixed = normalizeCode(row.code);
      if (CODE_RE.test(fixed)) { row.note = `แปลงรหัส "${row.code}" เป็น "${fixed}"`; row.code = fixed; }
    }
    if (!row.email) problems.push('ไม่มีอีเมล');
    else if (!EMAIL_RE.test(row.email)) problems.push('อีเมลไม่ถูกต้อง');
    if (!row.code) problems.push('ไม่มีรหัส');
    else if (!CODE_RE.test(row.code)) problems.push('รหัสต้องเป็นตัวอักษรอังกฤษ/ตัวเลข');
    if (!row.first || !row.last) problems.push('ชื่อหรือนามสกุลว่าง');
    if (row.first.length > 100 || row.last.length > 100) problems.push('ชื่อยาวเกิน 100 ตัวอักษร');
    if (row.email && exEmails.has(row.email)) problems.push('มีบัญชีอยู่แล้ว');
    else if (row.code && exCodes.has(row.code)) problems.push('รหัสซ้ำกับบัญชีที่มีอยู่');
    if (row.email && seenE.has(row.email)) problems.push('อีเมลซ้ำในตาราง');
    if (row.code && seenC.has(row.code)) problems.push('รหัสซ้ำในตาราง');
    if (row.email) seenE.add(row.email);
    if (row.code) seenC.add(row.code);
    if (problems.length) row.problem = problems.join(' · ');
    out.push(row);
  });
  return out;
}
