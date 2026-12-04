import { REPORTS, reportFileName, type ReportKind } from './reports';
import { thaiDateTime, workDateThai } from './thaiDate';

/** สร้างไฟล์ Excel (ExcelJS) — ภาษาไทยเป็น Unicode/UTF-8 ไม่มีตัวอักษรเพี้ยน */
export async function buildReportWorkbook(kind: ReportKind, data: { organization: string; from: string; to: string; generated_at: string; rows: any[] }, filterNote = '') {
  const ExcelJS = (await import('exceljs')).default;
  const def = REPORTS[kind];
  const wb = new ExcelJS.Workbook();
  wb.creator = 'PK Smart Attendance'; wb.created = new Date();
  const ws = wb.addWorksheet(def.title.slice(0, 31), {
    pageSetup: { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.6, bottom: 0.6, header: 0.3, footer: 0.3 } },
    headerFooter: { oddFooter: '&Lหน้า &P / &N&R PK Smart Attendance' },
  });
  const n = def.columns.length;
  const font = { name: 'TH Sarabun New', size: 14 };
  const titleRows = [
    [data.organization, { ...font, size: 18, bold: true }],
    [def.title, { ...font, size: 16, bold: true }],
    [`ช่วงเวลา: ${workDateThai(data.from)}${data.from === data.to ? '' : ` ถึง ${workDateThai(data.to)}`}${filterNote ? ` · ${filterNote}` : ''}`, font],
    [`วันที่จัดทำ: ${thaiDateTime(data.generated_at)}`, font],
  ] as const;
  titleRows.forEach(([text, f], i) => {
    ws.mergeCells(i + 1, 1, i + 1, n);
    const c = ws.getCell(i + 1, 1); c.value = text; c.font = f as any; c.alignment = { horizontal: 'center' };
  });
  const headerRow = ws.getRow(6);
  def.columns.forEach((col, i) => {
    const c = headerRow.getCell(i + 1);
    c.value = col.header; c.font = { ...font, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF142E49' } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    ws.getColumn(i + 1).width = col.width ?? 16;
  });
  data.rows.forEach((r, ri) => {
    const row = ws.getRow(7 + ri);
    def.columns.forEach((col, i) => { const c = row.getCell(i + 1); c.value = col.value(r) as any; c.font = font; c.alignment = { vertical: 'top', wrapText: true }; });
  });
  ws.views = [{ state: 'frozen', ySplit: 6 }];
  ws.autoFilter = { from: { row: 6, column: 1 }, to: { row: 6, column: n } };
  ws.getCell(8 + data.rows.length, 1).value = `จำนวน ${data.rows.length} รายการ · ข้อมูลจากระบบ PK Smart Attendance (เวลาแสดงตามเขตเวลา Asia/Bangkok)`;
  return { wb, fileName: reportFileName(kind, data.from, data.to) };
}

export async function downloadWorkbook(wb: { xlsx: { writeBuffer: () => Promise<ArrayBuffer> } }, fileName: string) {
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = fileName; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
