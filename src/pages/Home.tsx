import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/session';
import { useOnline } from '../lib/useOnline';
import { acquirePosition, GeoError, type Reading } from '../lib/geo';
import { NetworkError, recordAttendance, reverseGeocode, rpc, type AttendanceEvent } from '../lib/api';
import { newIdempotencyKey } from '../lib/idempotency';
import { removedOfficeIds } from '../lib/directorRemove';
import { thaiDateLong, thaiTime, thaiTimeShort } from '../lib/thaiDate';
import { EVENT_TYPE_LABEL, WORK_TYPES, WORK_TYPE_LABEL, flagText } from '../lib/labels';
import { StatusBadge } from '../components/StatusBadge';
import { MapView, type MapOffice } from '../components/MapView';
import { deviceStatus, verifyForAttendance } from '../lib/device';
import { collectDiag } from '../lib/gpsHelp';
import { reportGpsFailure, type FailureInfo } from '../lib/gpsApi';
import { GpsFallbackPanel } from '../components/GpsFallbackPanel';

type Phase = 'idle' | 'locating' | 'sending' | 'done' | 'error' | 'unknown';
type EventType = 'CHECK_IN' | 'CHECK_OUT';
const NEEDS_FORM = new Set(['WORK_TYPE_REQUIRED', 'WORK_DETAIL_REQUIRED', 'OUTSIDE_REASON_REQUIRED']);
// รหัสปฏิเสธจากการตรวจอุปกรณ์ (คำสั่ง 029/2569) → แสดงทางเลือก: จัดการอุปกรณ์ / ยื่นคำขอลงเวลาด้วยเหตุจำเป็น
const DEVICE_CODES = new Set(['DEVICE_NOT_VERIFIED', 'NO_ACTIVE_DEVICE', 'UNREGISTERED_DEVICE', 'DEVICE_OWNED_BY_OTHER', 'DEVICE_PENDING', 'DEVICE_REVOKED',
  'DEVICE_REJECTED', 'DEVICE_SIGNATURE_INVALID', 'CREDENTIAL_MISMATCH', 'USER_NOT_VERIFIED', 'WEBAUTHN_CANCELLED', 'SERVER_ERROR', 'DEVICE_SERVICE_UNAVAILABLE',
  'CHALLENGE_INVALID', 'SIGN_COUNT_REPLAY', 'UNSUPPORTED_DEVICE']);

export function Home() {
  const { status, refresh } = useAuth();
  const online = useOnline();
  const nav = useNavigate();
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState('');
  const [message, setMessage] = useState<{ kind: 'error' | 'warn' | 'info'; text: string; code?: string } | null>(null);
  const [receipt, setReceipt] = useState<AttendanceEvent | null>(null);
  const [workType, setWorkType] = useState('OFFICE');
  const [detail, setDetail] = useState('');
  const [reason, setReason] = useState('');
  const [approvalRef, setApprovalRef] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [layers, setLayers] = useState<{ province: any; offices: MapOffice[] } | null>(null);
  const [placeName, setPlaceName] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  const pending = useRef<{ key: string; type: EventType; reading: Reading } | null>(null);
  const [deviceMode, setDeviceMode] = useState<string>('UNKNOWN');
  const verifiedKey = useRef<string | null>(null);
  const [gpsFail, setGpsFail] = useState<FailureInfo | null>(null);   // คำสั่ง 040/2569
  useEffect(() => { deviceStatus().then((r) => setDeviceMode(r.ok && r.mode ? r.mode : 'UNKNOWN')).catch(() => setDeviceMode('UNKNOWN')); }, []);

  // นาฬิกาอ้างอิงเวลาเซิร์ฟเวอร์ (แสดงผลเท่านั้น — เวลาทางการกำหนดโดย Backend)
  const offset = useMemo(() => (status ? new Date(status.server_time).getTime() - Date.now() : 0), [status?.server_time]);
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  const serverNow = new Date(now + offset);

  useEffect(() => {
    Promise.all([rpc<{ ok: boolean; province: any; offices: (MapOffice & { id?: string })[] }>('get_map_layers'), removedOfficeIds()])
      .then(([r, gone]) => r.ok && setLayers({ province: r.province?.geojson ?? null, offices: (r.offices ?? []).filter((o) => o.is_confirmed && !(o.id && gone.has(o.id))) }))
      .catch(() => setLayers(null));
  }, []);

  if (!status) return null;
  const checkIn = status.today.filter((e) => e.event_type === 'CHECK_IN').at(-1);
  const checkOut = status.today.filter((e) => e.event_type === 'CHECK_OUT').at(-1);
  const busy = phase === 'locating' || phase === 'sending';
  const needsDetail = WORK_TYPES.find((w) => w.value === workType)?.needsDetail;

  async function send(type: EventType, reading: Reading, key: string) {
    // ยืนยันโทรศัพท์ที่ลงทะเบียน + ปลดล็อกเครื่อง → Server ออกบัตรผ่านใช้ครั้งเดียว (ฐานข้อมูลตรวจบัตรผ่านเองเมื่อโหมด ENFORCE)
    if (deviceMode !== 'OFF' && verifiedKey.current !== key && status) {
      setPhase('sending'); setProgress('กำลังยืนยันโทรศัพท์และตัวตน — กรุณาปลดล็อกเครื่อง (ลายนิ้วมือ/ใบหน้า/รหัสเครื่อง)…');
      const v = await verifyForAttendance(status.profile.id, type).catch((e) => ({ ok: false, code: 'DEVICE_SERVICE_UNAVAILABLE', message: e instanceof Error ? e.message : String(e) }));
      if (v.ok) verifiedKey.current = key;
      else if (deviceMode === 'ENFORCE') {
        pending.current = null;
        setPhase('error'); setMessage({ kind: 'error', code: v.code === 'UNSUPPORTED' ? 'UNSUPPORTED_DEVICE' : v.code, text: `ยืนยันโทรศัพท์ไม่ผ่าน: ${v.message ?? v.code}` });
        return;
      } // โหมดเฝ้าระวัง/ไม่ทราบโหมด: ส่งต่อ — ฐานข้อมูลตัดสินและบันทึกเหตุการณ์เอง
    }
    setPhase('sending'); setProgress('กำลังส่งข้อมูลไปยังเซิร์ฟเวอร์เพื่อตรวจสอบและบันทึก…');
    try {
      const r = await recordAttendance({
        eventType: type, latitude: reading.latitude, longitude: reading.longitude, accuracy: reading.accuracy,
        positionTimestamp: reading.timestamp, workType, workDetail: needsDetail ? detail : undefined,
        outsideReason: reason || undefined, approvalRef: approvalRef || undefined, idempotencyKey: key,
      });
      pending.current = null; // ได้คำตอบที่แน่นอนจาก Backend แล้ว
      if (r.ok && r.event) {
        setReceipt(r.event); setPhase('done'); setMessage(null); setShowForm(false);
        setPlaceName(null);
        if (status?.settings.reverse_geocoding_enabled && r.event.latitude && r.event.longitude) {
          reverseGeocode(r.event.latitude, r.event.longitude).then(setPlaceName);
        }
        void refresh();
      } else {
        setPhase('error');
        if (NEEDS_FORM.has(r.code ?? '')) {
          setShowForm(true);
          if (r.code === 'WORK_TYPE_REQUIRED' && workType === 'OFFICE') setWorkType('AUDIT_FIELD');
        }
        setMessage({ kind: r.code === 'ACCURACY_TOO_LOW' || NEEDS_FORM.has(r.code ?? '') ? 'warn' : 'error', text: r.message ?? 'บันทึกไม่สำเร็จ', code: r.code });
      }
    } catch (e) {
      if (e instanceof NetworkError) {
        // ไม่ทราบผล: เก็บคีย์เดิมไว้ ส่งซ้ำได้อย่างปลอดภัย (Backend กันซ้ำด้วย idempotency key)
        setPhase('unknown');
        setMessage({ kind: 'warn', text: 'เครือข่ายขัดข้องระหว่างบันทึก — ยังไม่ทราบผลการบันทึก กรุณากด "ส่งอีกครั้ง" (ระบบจะไม่บันทึกซ้ำ) หรือตรวจสอบในประวัติ' });
      } else {
        pending.current = null;
        const text = e instanceof Error ? e.message : String(e);
        setPhase('error'); setMessage({ kind: 'error', text, code: /DEVICE_NOT_VERIFIED/.test(text) ? 'DEVICE_NOT_VERIFIED' : undefined });
      }
    }
  }

  async function start(type: EventType) {
    if (!online) { setMessage({ kind: 'error', text: 'ขณะนี้ออฟไลน์ ไม่สามารถลงเวลาได้ กรุณาเชื่อมต่ออินเทอร์เน็ต' }); return; }
    if (!status?.privacy_acknowledged) { nav('/privacy'); return; }
    setMessage(null); setReceipt(null); setGpsFail(null); setPhase('locating');
    let reading: Reading;
    let tries = 0;
    try {
      reading = await acquirePosition({
        thresholdM: status.settings.accuracy_threshold_m, maxAgeMs: status.settings.max_position_age_s * 1000, attempts: 3,
        onProgress: (i, best) => (tries = i, setProgress(`กำลังอ่านพิกัด ครั้งที่ ${i}/3${best ? ` (ดีที่สุด ±${Math.round(best.accuracy)} ม.)` : ''} — กรุณาถือเครื่องนิ่ง ๆ`)),
      });
    } catch (e) {
      setPhase('error');
      const ge = e instanceof GeoError ? e : null;
      setMessage({ kind: 'error', code: ge?.code, text: (ge?.message ?? String(e)) + (ge?.best ? ` (ความแม่นยำที่ได้ ±${Math.round(ge.best.accuracy)} ม. เกณฑ์ ${status.settings.accuracy_threshold_m} ม.)` : '') });
      if (ge) {
        // บันทึกเหตุขัดข้อง (เวลา Server · ไม่มีพิกัด) เพื่อเป็นหลักฐาน "เวลารับแจ้งเหตุ" และสถิติสาเหตุ
        const info: FailureInfo = { eventType: type, code: ge.code, attempts: tries, bestAccuracy: ge.best?.accuracy ?? null, diag: await collectDiag() };
        setGpsFail(info);
        void reportGpsFailure(status.organization.id, info);
      }
      return;
    }
    const key = newIdempotencyKey();
    pending.current = { key, type, reading };
    await send(type, reading, key);
  }

  function retryUnknown() {
    const p = pending.current;
    if (p) void send(p.type, p.reading, p.key);
  }

  const points = receipt?.latitude != null && receipt.longitude != null
    ? [{ lat: receipt.latitude, lng: receipt.longitude, accuracy: receipt.accuracy_meters, label: `${EVENT_TYPE_LABEL[receipt.event_type]} ${thaiTimeShort(receipt.server_timestamp)}` }]
    : [];

  return (
    <>
      <section className="card" aria-labelledby="hello">
        <h1 id="hello">สวัสดี คุณ{status.profile.first_name} {status.profile.last_name}</h1>
        <div className="muted">{status.profile.position ?? ''}{status.profile.work_group ? ` · ${status.profile.work_group}` : ''}</div>
        <div className="muted" data-testid="org-name">{status.organization.name_th}</div>
        <div className="row" style={{ marginTop: 8 }}>
          <div>
            <div>{thaiDateLong(serverNow)}</div>
            <div className="clock" aria-live="off">{thaiTime(serverNow)}</div>
            <div className="hint">เวลาอ้างอิงจากเซิร์ฟเวอร์ · เวลาทำงาน {status.settings.work_start.slice(0, 5)}–{status.settings.work_end.slice(0, 5)} น.</div>
          </div>
          <div>
            {status.is_working_day === false && <div className="alert info">วันนี้ไม่ใช่วันทำงาน{status.holiday ? ` (${status.holiday})` : ''}</div>}
            <div className="row" style={{ gap: 6 }}>
              <span>สถานะวันนี้:</span>
              <StatusBadge kind="attendance" value={status.summary?.attendance_status ?? (checkIn ? undefined : 'NOT_CHECKED_IN')} />
            </div>
            <dl className="kv" style={{ marginTop: 8 }}>
              <dt>เวลาเข้า</dt><dd data-testid="today-in">{checkIn ? `${thaiTimeShort(checkIn.effective_time)} · ${checkIn.reference_no}` : 'ยังไม่ลงเวลา'}</dd>
              <dt>เวลาออก</dt><dd data-testid="today-out">{checkOut ? `${thaiTimeShort(checkOut.effective_time)} · ${checkOut.reference_no}` : '–'}</dd>
              <dt>ประเภทงาน</dt><dd>{WORK_TYPE_LABEL[status.summary?.work_type ?? ''] ?? '–'}</dd>
              {checkIn && <><dt>พื้นที่ขณะลงเวลาเข้า</dt><dd><StatusBadge kind="location" value={checkIn.location_status} />
                <div className="hint">{checkIn.distance_from_office != null ? `ห่างสำนักงาน ${Math.round(checkIn.distance_from_office).toLocaleString('th-TH-u-nu-latn')} ม. · ` : ''}
                  {checkIn.accuracy_meters != null ? `ความแม่นยำ ±${Math.round(checkIn.accuracy_meters)} ม.` : ''}</div></dd></>}
            </dl>
            <Link to="/history" className="hint">ดูประวัติการลงเวลา</Link>
          </div>
        </div>
      </section>

      {status.office_setup && (!status.office_setup.confirmed || !status.office_setup.boundary) && (
        <div className="alert warn" data-testid="setup-warning">
          {!status.office_setup.confirmed && <div>ยังไม่มีพิกัดสำนักงานที่ผู้อำนวยการยืนยัน — ระบบจะบันทึกเวลาได้ แต่จะแสดง "ยืนยันพื้นที่ไม่ได้แน่ชัด" และส่งให้ผู้มีอำนาจพิจารณา
            {status.roles.includes('DIRECTOR') && status.office_setup.pending > 0 && <> · <Link to="/admin">ไปยืนยันพิกัดสำนักงาน</Link></>}</div>}
          {!status.office_setup.boundary && <div>ยังไม่ได้นำเข้าขอบเขตจังหวัด — ระบบจะไม่แสดงว่าอยู่ในหรือนอกจังหวัด</div>}
        </div>
      )}

      {!status.privacy_acknowledged && (
        <div className="alert warn">ก่อนลงเวลาครั้งแรก กรุณาอ่านและรับทราบ <Link to="/privacy">ประกาศความเป็นส่วนตัว</Link></div>
      )}

      <section className="card">
        <label htmlFor="worktype">ประเภทการปฏิบัติราชการ</label>
        <select id="worktype" value={workType} onChange={(e) => setWorkType(e.target.value)} disabled={busy}>
          {WORK_TYPES.map((w) => <option key={w.value} value={w.value}>{w.label}</option>)}
        </select>
        {(needsDetail || showForm) && (
          <>
            <label htmlFor="detail">{workType === 'AUDIT_FIELD' ? 'หน่วยรับตรวจ / รายละเอียดภารกิจ' : 'รายละเอียดภารกิจ / สถานที่'} {needsDetail && <span className="muted">(จำเป็น)</span>}</label>
            <input id="detail" value={detail} maxLength={500} onChange={(e) => setDetail(e.target.value)} placeholder="เช่น ตรวจสอบ อบต. … / ประชุมที่ …" disabled={busy} />
          </>
        )}
        {showForm && (message?.code === 'OUTSIDE_REASON_REQUIRED' || reason) && (
          <>
            <label htmlFor="reason">เหตุผลที่ปฏิบัติราชการนอกจังหวัด</label>
            <textarea id="reason" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} disabled={busy} />
            <label htmlFor="aref">เลขที่หนังสือ/คำสั่งอนุมัติ (ถ้ามี)</label>
            <input id="aref" value={approvalRef} maxLength={100} onChange={(e) => setApprovalRef(e.target.value)} disabled={busy} />
          </>
        )}

        <div className="grid grid-2" style={{ marginTop: 14 }}>
          <button className="btn btn-xl btn-in" disabled={busy || !online || Boolean(checkIn)} onClick={() => start('CHECK_IN')} data-testid="btn-check-in">
            ลงเวลาเข้าปฏิบัติราชการ<small>Check-in</small>
          </button>
          <button className="btn btn-xl btn-out" disabled={busy || !online || !checkIn || Boolean(checkOut)} onClick={() => start('CHECK_OUT')} data-testid="btn-check-out">
            ลงเวลาออกจากการปฏิบัติราชการ<small>Check-out</small>
          </button>
        </div>
        <p className="hint">ระบบจะขอตำแหน่งที่ตั้ง <b>เฉพาะตอนกดปุ่มลงเวลา</b> เท่านั้น ไม่ติดตามตำแหน่งเบื้องหลัง</p>

        {busy && <div className="alert info" role="status" aria-live="polite"><span>{progress}</span></div>}
        {message && (
          <div className={`alert ${message.kind}`} role="alert" data-testid="attendance-message" data-code={message.code}>
            {message.text}
            <div className="row" style={{ marginTop: 8 }}>
              {phase === 'unknown' && <button className="btn small" onClick={retryUnknown}>ส่งอีกครั้ง</button>}
              {message.code && ['ACCURACY_TOO_LOW', 'TIMEOUT', 'POSITION_UNAVAILABLE', 'PERMISSION_DENIED', 'UNSUPPORTED', 'STALE', 'POSITION_STALE', 'LOCATION_UNAVAILABLE'].includes(message.code) && (
                <Link className="btn small secondary" to="/corrections?type=GPS_UNAVAILABLE">ยื่นคำขอลงเวลาด้วยเหตุจำเป็น</Link>
              )}
              {message.code && DEVICE_CODES.has(message.code) && <>
                <Link className="btn small" to="/devices">อุปกรณ์ของฉัน</Link>
                <Link className="btn small secondary" to="/corrections">ยื่นคำขอลงเวลาด้วยเหตุจำเป็น</Link>
              </>}
            </div>
            {gpsFail && message.code === gpsFail.code && (
              <GpsFallbackPanel orgId={status.organization.id} failure={gpsFail} online={online} workType={workType} detail={detail} onSubmitted={() => void refresh()} />
            )}
          </div>
        )}
      </section>

      {receipt && (
        <section className="card receipt" data-testid="receipt" aria-live="polite">
          <h2>✅ บันทึกเวลาเรียบร้อย (ยืนยันโดยเซิร์ฟเวอร์)</h2>
          <dl className="kv">
            <dt>เลขอ้างอิง</dt><dd className="ref" data-testid="receipt-ref">{receipt.reference_no}</dd>
            <dt>รายการ</dt><dd>{EVENT_TYPE_LABEL[receipt.event_type]}</dd>
            <dt>วันที่</dt><dd>{thaiDateLong(receipt.server_timestamp)}</dd>
            <dt>เวลาทางการ</dt><dd>{thaiTime(receipt.server_timestamp)}</dd>
            <dt>สถานะพื้นที่</dt><dd><StatusBadge kind="location" value={receipt.location_status} /></dd>
            <dt>ระยะจากสำนักงาน</dt><dd>{receipt.distance_from_office != null ? `${Math.round(receipt.distance_from_office).toLocaleString('th-TH-u-nu-latn')} ม.` : '–'}</dd>
            <dt>ความแม่นยำพิกัด</dt><dd>±{Math.round(receipt.accuracy_meters ?? 0)} ม.</dd>
            <dt>พิกัด</dt><dd className="mono">{receipt.latitude?.toFixed(6)}, {receipt.longitude?.toFixed(6)}</dd>
            {placeName && <><dt>พื้นที่</dt><dd>{placeName}</dd></>}
            <dt>ประเภทงาน</dt><dd>{WORK_TYPE_LABEL[receipt.work_type]}</dd>
            <dt>การอนุมัติ</dt><dd><StatusBadge kind="approval" value={receipt.approval_status} /></dd>
            {flagText(receipt.attendance_flags, receipt.work_type) && <><dt>หมายเหตุ</dt><dd>{flagText(receipt.attendance_flags, receipt.work_type)}</dd></>}
          </dl>
          <p className="hint">ข้อมูลอ้างอิง: ขอบเขตจังหวัด {receipt.boundary_version ?? '–'} · สำนักงาน {receipt.office_config_version ?? '–'}</p>
          {points.length > 0 && <MapView points={points} offices={layers?.offices ?? []} province={layers?.province} />}
        </section>
      )}
    </>
  );
}
