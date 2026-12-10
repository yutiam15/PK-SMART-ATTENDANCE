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

// ---------- แก้อีเมลหลายคน (วางตารางที่มีรหัสบุคลากรและอีเมลใหม่) ----------
export type EmailUpdateRow = {
  line: number; code: string; userId?: string; name?: string; oldEmail?: string; email: string; problem?: string; note?: string;
};
type ExistingUser = { id: string; employee_code?: string | null; first_name?: string | null; last_name?: string | null; email?: string | null };

/** จับคู่แต่ละแถวกับบุคลากรในระบบด้วยรหัส (แปลงรหัสอักษรไทยเหมือนตอนเชิญ) แล้วหยิบอีเมลที่ต่างจากอีเมลเดิม
 *  ข้ามแถวหัวตาราง/ชื่อเรื่อง (ไม่มีทั้งอีเมลและรหัสที่ตรงกับระบบ) โดยไม่แจ้งปัญหา */
export function parseEmailUpdates(text: string, users: ExistingUser[]): EmailUpdateRow[] {
  const byCode = new Map(users.filter((u) => u.employee_code).map((u) => [String(u.employee_code).toUpperCase(), u]));
  const owner = new Map(users.filter((u) => u.email).map((u) => [String(u.email).toLowerCase(), u.id]));
  const out: EmailUpdateRow[] = [];
  text.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const cells = (raw.includes('\t') ? raw.split('\t') : raw.trim().split(/\s{2,}|,|;/)).map((c) => c.trim()).filter(Boolean);
    const user = cells.map((c) => byCode.get(normalizeCode(c).toUpperCase())).find(Boolean);
    const emails = cells.filter((c) => c.includes('@')).map((c) => c.toLowerCase().replace(/^mailto:/, ''));
    if (!user && emails.length === 0) return;
    const cur = String(user?.email ?? '').toLowerCase();
    const email = emails.filter((e) => e !== cur).at(-1) ?? emails.at(-1) ?? '';
    const row: EmailUpdateRow = {
      line: i + 1, code: user ? String(user.employee_code) : cells.find((c) => !c.includes('@')) ?? '', userId: user?.id,
      name: user ? `${user.first_name ?? ''} ${user.last_name ?? ''}`.trim() : undefined, oldEmail: user?.email ?? undefined, email,
    };
    if (!user) row.problem = 'ไม่พบรหัสนี้ในระบบ';
    else if (!email) row.problem = 'ไม่มีอีเมลใหม่';
    else if (!EMAIL_RE.test(email) || email.length > 254) row.problem = 'อีเมลไม่ถูกต้อง';
    else if (email === cur) row.problem = 'อีเมลเหมือนเดิม';
    else if (owner.has(email) && owner.get(email) !== user.id) row.problem = 'อีเมลซ้ำกับบัญชีอื่น';
    if (!row.problem && /@oag\.go\.th$/i.test(email)) row.note = 'อีเมลราชการอาจรับลิงก์จากภายนอกไม่ได้';
    out.push(row);
  });
  const seenE = new Map<string, number>(); const seenU = new Map<string, number>();
  for (const r of out) {
    if (r.problem) continue;
    if (seenU.has(r.userId!)) r.problem = `รหัสซ้ำกับแถว ${seenU.get(r.userId!)}`;
    else if (seenE.has(r.email)) r.problem = `อีเมลซ้ำกับแถว ${seenE.get(r.email)}`;
    seenU.set(r.userId!, r.line); seenE.set(r.email, r.line);
  }
  return out;
}
