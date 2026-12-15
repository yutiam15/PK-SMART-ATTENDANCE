-- คำสั่ง 039/2569: สถานะรายวันสำหรับ "ออกตรวจ ณ หน่วยรับตรวจ" (แยกไฟล์ เพราะค่า enum ใหม่ต้อง commit ก่อนนำไปใช้)
alter type public.attendance_status add value if not exists 'FIELD_AUDIT';
alter type public.attendance_status add value if not exists 'FIELD_AUDIT_REVIEW';
