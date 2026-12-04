// วันที่ภาษาไทย ปีพุทธศักราช เลขอารบิก · เขตเวลา Asia/Bangkok (ไม่ขึ้นกับเขตเวลาของเครื่อง)
export const TZ = 'Asia/Bangkok';
const LOCALE = 'th-TH-u-ca-buddhist-nu-latn';

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE, { timeZone: TZ, ...o });
const fDateLong = fmt({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const fDate = fmt({ day: 'numeric', month: 'long', year: 'numeric' });
const fDateShort = fmt({ day: 'numeric', month: 'short', year: 'numeric' });
const fTime = fmt({ hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const fTimeShort = fmt({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

const toDate = (v: string | number | Date) => (v instanceof Date ? v : new Date(v));
/** แปลง 'YYYY-MM-DD' (วันที่ทางราชการ) เป็นเที่ยงวันเวลาไทย เพื่อไม่ให้วันเลื่อน */
const fromWorkDate = (d: string) => new Date(`${d}T12:00:00+07:00`);

export const thaiDateLong = (v: string | number | Date) => fDateLong.format(toDate(v));
export const thaiDate = (v: string | number | Date) => fDate.format(toDate(v));
export const thaiDateShort = (v: string | number | Date) => fDateShort.format(toDate(v));
export const thaiTime = (v: string | number | Date) => `${fTime.format(toDate(v))} น.`;
export const thaiTimeShort = (v: string | number | Date | null | undefined) => (v ? `${fTimeShort.format(toDate(v))} น.` : '–');
export const thaiDateTime = (v: string | number | Date | null | undefined) => (v ? `${thaiDateShort(v)} ${thaiTimeShort(v)}` : '–');
export const workDateThai = (d: string) => fDate.format(fromWorkDate(d));
export const workDateThaiLong = (d: string) => fDateLong.format(fromWorkDate(d));

/** วันที่ปัจจุบันตามเวลาไทยในรูป YYYY-MM-DD */
export function bangkokDateISO(v: string | number | Date = new Date()): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(toDate(v));
  return p; // en-CA ให้รูปแบบ YYYY-MM-DD
}
/** แปลงวันที่ + เวลา (HH:mm) ตามเวลาไทย → ISO UTC */
export function bangkokToISO(date: string, hhmm: string): string {
  return new Date(`${date}T${hhmm}:00+07:00`).toISOString();
}
export function monthRange(year: number, month: number): { from: string; to: string } {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, '0');
  return { from: `${year}-${mm}-01`, to: `${year}-${mm}-${String(last).padStart(2, '0')}` };
}
export const toBuddhistYear = (y: number) => y + 543;
