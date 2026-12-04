import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/session';
import { rpc } from '../lib/api';
import { BRAND } from '../branding';

export function PrivacyNoticeText() {
  return (
    <div>
      <p className="alert warn">ร่างประกาศ — หน่วยงานต้องพิจารณาฐานทางกฎหมาย ระยะเวลาการเก็บรักษา และผู้รับผิดชอบ ก่อนเปิดใช้งานจริง</p>
      <h3>1. วัตถุประสงค์</h3>
      <p>เพื่อบันทึกเวลาปฏิบัติราชการ ยืนยันพื้นที่ปฏิบัติงาน ณ เวลาที่ลงเวลา และใช้ประกอบการบริหารงานบุคคลของ{BRAND.organization}</p>
      <h3>2. ข้อมูลที่จัดเก็บ</h3>
      <ul>
        <li>ข้อมูลบัญชี: ชื่อ–นามสกุล รหัสบุคลากรภายใน ตำแหน่ง กลุ่มตรวจสอบ อีเมล บทบาทในระบบ</li>
        <li>ข้อมูลการลงเวลา: วันที่และเวลาจากเซิร์ฟเวอร์ ประเภทการปฏิบัติราชการ รายละเอียดภารกิจ เหตุผล และคำขอแก้ไข</li>
        <li>ข้อมูลตำแหน่ง: ละติจูด ลองจิจูด ความแม่นยำ และเวลาของพิกัด <b>เฉพาะขณะกดลงเวลา</b></li>
        <li>ข้อมูลทางเทคนิคเท่าที่จำเป็น: เวลาของอุปกรณ์ขณะส่ง (เพื่อตรวจความคลาดเคลื่อนของนาฬิกา)</li>
      </ul>
      <p><b>ไม่จัดเก็บ</b> ภาพใบหน้า เลขบัตรประจำตัวประชาชน ข้อมูลชีวมิติ เส้นทางการเดินทาง หรือข้อมูลระบุตัวอุปกรณ์ (Device Fingerprint)</p>
      <h3>3. การขอพิกัด</h3>
      <p>ระบบขอตำแหน่งที่ตั้งจากอุปกรณ์เฉพาะเมื่อท่านกดปุ่มลงเวลาเข้า/ออกเท่านั้น ไม่ติดตามตำแหน่งเบื้องหลัง และไม่มีการติดตามแบบ Live Tracking</p>
      <h3>4. ผู้มีสิทธิ์เข้าถึง</h3>
      <p>ท่านเห็นข้อมูลของตนเอง · เจ้าหน้าที่บริหารงานบุคคลและผู้บริหารของหน่วยงานเห็นข้อมูลบุคลากรในหน่วยงานตามหน้าที่ · ผู้ดูแลระบบด้านเทคนิคไม่เห็นพิกัดการลงเวลาของบุคลากร · การเข้าถึงบังคับด้วย Row Level Security ที่ฐานข้อมูล และมีบันทึกการตรวจสอบ (Audit Log)</p>
      <h3>5. ระยะเวลาการเก็บรักษา</h3>
      <p>ตามนโยบายที่หน่วยงานอนุมัติ (ยังไม่กำหนดในฉบับร่าง) เมื่อครบกำหนด ระบบจะลบพิกัดและข้อความรายละเอียด โดยคงเวลาปฏิบัติราชการไว้ตามที่ระเบียบกำหนด</p>
      <h3>6. การเปิดเผยแก่ผู้ให้บริการภายนอก</h3>
      <ul>
        <li>Supabase (ผู้ให้บริการฐานข้อมูลและระบบยืนยันตัวตน) — ประมวลผลข้อมูลตามสัญญาของหน่วยงาน (ต้องตรวจสอบภูมิภาคที่จัดเก็บ)</li>
        <li>GitHub Pages (เผยแพร่ไฟล์โปรแกรมเท่านั้น ไม่เก็บข้อมูลบุคลากร)</li>
        <li>OpenStreetMap (ภาพแผนที่) และบริการชื่อพื้นที่ (ถ้าเปิดใช้) — ส่งเฉพาะพิกัด/ขอบเขตแผนที่ <b>ไม่ส่งชื่อหรือข้อมูลบุคคล</b></li>
      </ul>
      <h3>7. ช่องทางติดต่อ</h3>
      <p>ผู้รับผิดชอบข้อมูลส่วนบุคคลของหน่วยงาน: (หน่วยงานกำหนด — ชื่อ/ตำแหน่ง/ช่องทางติดต่อ) · ท่านมีสิทธิ์ขอเข้าถึง ขอแก้ไข และสอบถามการประมวลผลข้อมูลของท่านตามกฎหมาย</p>
      <p className="hint">การกด "รับทราบ" เป็นการยืนยันว่าท่านได้อ่านประกาศนี้แล้ว ไม่ถือเป็นการให้ความยินยอมทางกฎหมายโดยอัตโนมัติ</p>
    </div>
  );
}

export function Privacy() {
  const { status, refresh } = useAuth();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function acknowledge() {
    if (!status) return;
    setBusy(true); setErr(null);
    try { await rpc('acknowledge_privacy_notice', { p_version: status.settings.privacy_notice_version }); await refresh(); nav('/'); }
    catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }
  return (
    <section className="card">
      <h1>ประกาศความเป็นส่วนตัว (Privacy Notice) <span className="muted">ฉบับ {status?.settings.privacy_notice_version}</span></h1>
      <PrivacyNoticeText />
      {err && <div className="alert error">{err}</div>}
      {status && (status.privacy_acknowledged
        ? <div className="alert ok">ท่านรับทราบประกาศฉบับนี้แล้ว</div>
        : <button className="btn" onClick={acknowledge} disabled={busy} data-testid="ack-privacy">รับทราบประกาศความเป็นส่วนตัว</button>)}
    </section>
  );
}
