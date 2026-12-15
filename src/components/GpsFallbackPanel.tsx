// คำสั่ง 040/2569: คำแนะนำแก้ GPS ด้วยตนเอง + ลงเวลาสำรอง (ส่งเป็นคำขอให้ผู้บังคับบัญชาพิจารณา ไม่ใช่การลงเวลาสำเร็จ)
import { useState } from 'react';
import { NetworkError } from '../lib/api';
import { clearFallbackKey, fallbackKey, gpsGuidance, platformLabel } from '../lib/gpsHelp';
import { submitGpsFallback, type FailureInfo, type GpsFallback } from '../lib/gpsApi';
import { EVENT_TYPE_LABEL, FLAG_LABEL, GPS_TIME_LABEL, WORK_TYPES } from '../lib/labels';
import { thaiTime } from '../lib/thaiDate';

const store = () => { try { return window.sessionStorage; } catch { return null; } };

export function GpsFallbackPanel(props: { orgId: string; failure: FailureInfo; online: boolean; workType: string; detail: string; onSubmitted?: () => void }) {
  const { failure: f } = props;
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [evidence, setEvidence] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ text: string; unknown?: boolean } | null>(null);
  const [done, setDone] = useState<GpsFallback | null>(null);
  const scope = `${f.eventType}`;
  const steps = gpsGuidance(f.code, f.diag);
  const needsDetail = WORK_TYPES.find((w) => w.value === props.workType)?.needsDetail;
  const canSend = props.online && !busy && reason.trim().length >= 10 && (!needsDetail || props.detail.trim().length >= 5);

  async function submit() {
    setBusy(true); setErr(null);
    const key = fallbackKey(store(), scope);          // คีย์เดิมจนกว่าจะได้คำตอบที่แน่นอน
    try {
      const r = await submitGpsFallback(props.orgId, f, { workType: props.workType, workDetail: needsDetail ? props.detail : undefined, reason, evidenceNote: evidence, idempotencyKey: key });
      clearFallbackKey(store(), scope);
      setDone(r); setOpen(false);
      props.onSubmitted?.();
    } catch (e) {
      if (e instanceof NetworkError) setErr({ unknown: true, text: 'เครือข่ายขัดข้องระหว่างส่งคำขอ — ยังไม่ทราบผล กรุณากด "ส่งคำขออีกครั้ง" (ระบบจะไม่สร้างคำขอซ้ำ)' });
      else { clearFallbackKey(store(), scope); setErr({ text: e instanceof Error ? e.message : String(e) }); }
    } finally { setBusy(false); }
  }

  return (
    <div className="gps-help" data-testid="gps-help" style={{ marginTop: 10 }}>
      <details open data-testid="gps-guidance">
        <summary><b>วิธีแก้ไขเบื้องต้นด้วยตนเอง</b> <span className="hint">({platformLabel(f.diag.platform, f.diag.isPwa)})</span></summary>
        <ol style={{ margin: '6px 0 0 18px' }}>{steps.map((s) => <li key={s}>{s}</li>)}</ol>
      </details>

      {done ? (
        <div className="alert info" data-testid="gps-fallback-done" style={{ marginTop: 8 }}>
          ส่งคำขอลงเวลาสำรอง ({EVENT_TYPE_LABEL[done.event_type]}) แล้ว — <b>สถานะ: รอผู้บังคับบัญชาพิจารณา</b> ยังไม่ถือเป็นการลงเวลาสำเร็จ
          {/* แสดงแบบซ้อนบรรทัด (ป้ายยาว — ตาราง 2 คอลัมน์ทำให้ค่าตกขอบจอโทรศัพท์) */}
          <div className="gps-times" style={{ marginTop: 6 }}>
            <div><span className="hint">{GPS_TIME_LABEL.reported}</span><div data-testid="gps-reported"><b>{done.failure_reported_at ? thaiTime(done.failure_reported_at) : 'ไม่มีบันทึก'}</b></div></div>
            <div><span className="hint">{GPS_TIME_LABEL.submitted}</span><div data-testid="gps-submitted"><b>{thaiTime(done.submitted_at)}</b></div></div>
            <div><span className="hint">{GPS_TIME_LABEL.certified}</span><div><b>รอผู้อนุมัติรับรอง</b></div></div>
          </div>
          {done.review_flags.length > 0 && <div className="hint">หมายเหตุถึงผู้อนุมัติ: {done.review_flags.map((x) => FLAG_LABEL[x] ?? x).join(' · ')}</div>}
        </div>
      ) : !open ? (
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn small secondary" data-testid="btn-gps-fallback" disabled={!props.online} onClick={() => setOpen(true)}>
            ลงเวลาสำรอง (GPS ขัดข้อง) — ส่งให้ผู้บังคับบัญชาพิจารณา
          </button>
        </div>
      ) : (
        <div className="card" data-testid="gps-fallback-form" style={{ marginTop: 8 }}>
          <p className="hint">ระบบจะบันทึก "เวลารับคำขอ" จากเซิร์ฟเวอร์ ไม่บันทึกพิกัด · ผู้บังคับบัญชาจะเลือกรับรองเวลาปฏิบัติราชการเองก่อนอนุมัติ · การยื่นเท็จมีความผิดทางวินัย</p>
          <div className="hint">รายการ: <b>{EVENT_TYPE_LABEL[f.eventType]}</b> · สาเหตุ: {FLAG_LABEL[`GPS_${f.code}`] ?? f.code}</div>
          {needsDetail && props.detail.trim().length < 5 && <div className="alert warn">กรุณาระบุรายละเอียดภารกิจ/สถานที่ด้านบน (อย่างน้อย 5 ตัวอักษร)</div>}
          <label htmlFor="gpsfb-reason">เหตุผล/สถานที่ปฏิบัติงาน <span className="muted">(อย่างน้อย 10 ตัวอักษร)</span></label>
          <textarea id="gpsfb-reason" value={reason} maxLength={1000} onChange={(e) => setReason(e.target.value)} disabled={busy} placeholder="เช่น อยู่ที่ห้องประชุมชั้น 3 สำนักงาน โทรศัพท์อ่านพิกัดไม่ได้" />
          <label htmlFor="gpsfb-evidence">ผู้รับรอง/หลักฐานประกอบ (ถ้ามี)</label>
          <input id="gpsfb-evidence" value={evidence} maxLength={500} onChange={(e) => setEvidence(e.target.value)} disabled={busy} placeholder="เช่น หัวหน้ากลุ่มทราบ / ลงชื่อในสมุดสำรอง" />
          {err && <div className={`alert ${err.unknown ? 'warn' : 'error'}`} role="alert" data-testid="gps-fallback-error">{err.text}</div>}
          {!props.online && <div className="alert warn">ออฟไลน์ — เชื่อมต่ออินเทอร์เน็ตก่อนส่งคำขอ (ระบบไม่เก็บคำขอไว้ส่งภายหลัง)</div>}
          <div className="row" style={{ marginTop: 8 }}>
            <button className="btn small" data-testid="btn-gps-fallback-send" disabled={!canSend} onClick={submit}>{err?.unknown ? 'ส่งคำขออีกครั้ง' : 'ส่งคำขอลงเวลาสำรอง'}</button>
            <button className="btn small secondary" disabled={busy} onClick={() => setOpen(false)}>ยกเลิก</button>
          </div>
        </div>
      )}
    </div>
  );
}
