import { OT_REPORTS, otFileName, type OtReportKind } from './ot';
import { thaiDateTime, workDateThai } from './thaiDate';

/** ส่งออกรายงาน OT เป็น Excel (ExcelJS · ภาษาไทย UTF-8) — หัวรายงานแบบเดียวกับรายงานลงเวลา */
export async function buildOtWorkbook(kind: OtReportKind, data: { organization: string; from: string; to: string; generated_at: string; rows: any[] }, filterNote = '') {
  const ExcelJS = (await import('exceljs')).default;
  const def = OT_REPORTS[kind];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PK Smart Attendance'; wb.created = new Date();
  const ws = wb.addWorksheet('OT', {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    headerFooter: { oddFooter: '&Lหน้า &P / &N&R PK Smart Attendance' },
  });
  const n = def.columns.length;
  const font = { name: 'TH Sarabun New', size: 14 };
  const head: [string, object][] = [
    [data.organization, { ...font, size: 18, bold: true }],
    [def.title, { ...font, size: 16, bold: true }],
    [`ช่วงเวลา: ${workDateThai(data.from)}${data.from === data.to ? '' : ` ถึง ${workDateThai(data.to)}`}${filterNote ? ` · ${filterNote}` : ''}`, font],
    [`วันที่จัดทำ: ${thaiDateTime(data.generated_at)}`, font],
  ];
  head.forEach(([text, f], i) => { ws.mergeCells(i + 1, 1, i + 1, n); const c = ws.getCell(i + 1, 1); c.value = text; c.font = f as any; c.alignment = { horizontal: 'center' }; });
  const hr = ws.getRow(6);
  def.columns.forEach((col, i) => {
    const c = hr.getCell(i + 1);
    c.value = col.header; c.font = { ...font, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF8B1E24' } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    ws.getColumn(i + 1).width = col.width ?? 16;
  });
  data.rows.forEach((r, ri) => {
    const row = ws.getRow(7 + ri);
    def.columns.forEach((col, i) => { const c = row.getCell(i + 1); c.value = col.value(r) as any; c.font = font; c.alignment = { vertical: 'top', wrapText: true }; });
  });
  ws.views = [{ state: 'frozen', ySplit: 6 }];
  const end = 8 + data.rows.length;
  ws.getCell(end, 1).value = `จำนวน ${data.rows.length} รายการ · เวลาแสดงตามเขตเวลา Asia/Bangkok`;
  ws.getCell(end + 1, 1).value = 'หมายเหตุ: "อาจใช้ประกอบการเบิก" = เวลาที่รับรองแล้ว อยู่ในช่วงที่อนุมัติ และไม่ทับเวลาราชการ (หลังเพดาน/ตัดเศษตามค่าที่ตั้ง) — ไม่ใช่การคำนวณสิทธิ์รับเงิน ผู้มีหน้าที่ต้องตรวจตามระเบียบที่ใช้บังคับ';
  return { wb, fileName: otFileName(kind, data.from, data.to) };
}
