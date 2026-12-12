import { useEffect } from 'react';
import { MapView } from './MapView';
import { StatusBadge } from './StatusBadge';
import { EVENT_TYPE_LABEL, WORK_TYPE_LABEL } from '../lib/labels';
import { thaiDateTime } from '../lib/thaiDate';

export type MapDialogState = { loading: true } | { ev: any } | { error: string } | null;

const ERR: Record<string, string> = {
  NOT_FOUND: 'ไม่พบรายการนี้ หรือท่านไม่มีสิทธิ์ดูตำแหน่งของรายการนี้',
  NOT_AUTHORIZED: 'ท่านไม่มีสิทธิ์ดูตำแหน่งของรายการนี้',
};
/** ข้อความผิดพลาดจากผลเรียก get_event_location */
export const mapError = (r: { code?: string; message?: string }) => (r.code && ERR[r.code]) || r.message || 'เปิดแผนที่ไม่สำเร็จ กรุณาลองใหม่';

/** หน้าต่างแผนที่ลอยกลางจอ (มองเห็นทันทีบนมือถือ ไม่ต้องเลื่อนหา) */
export function MapDialog({ state, onClose }: { state: MapDialogState; onClose: () => void }) {
  useEffect(() => {
    if (!state) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [!!state]);
  if (!state) return null;
  const ev = 'ev' in state ? state.ev : null;
  const title = ev ? `${ev.user_name ?? ''} · ${EVENT_TYPE_LABEL[ev.event_type] ?? ''}`.replace(/^ · /, '') : 'ตำแหน่งที่ลงเวลา';
  const hasPoint = ev && ev.latitude != null && ev.longitude != null;
  return (
    <div className="map-dialog" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="map-dialog-box" onClick={(e) => e.stopPropagation()}>
        <div className="map-dialog-head">
          <h2>{title}</h2>
          <button className="btn small secondary" onClick={onClose} autoFocus>ปิด</button>
        </div>
        {'loading' in state && <p className="muted">กำลังโหลดแผนที่…</p>}
        {'error' in state && <div className="alert error" role="alert">{state.error}</div>}
        {ev && (<>
          <p className="hint" style={{ margin: '4px 0 8px' }}>
            {thaiDateTime(ev.effective_time ?? ev.server_timestamp)} · <StatusBadge kind="location" value={ev.location_status} /> · <StatusBadge kind="approval" value={ev.approval_status} />
            {ev.work_type && <> · {WORK_TYPE_LABEL[ev.work_type] ?? ev.work_type}</>}
            {ev.distance_from_office != null && <> · ห่างสำนักงาน {Math.round(Number(ev.distance_from_office)).toLocaleString('th-TH')} ม.</>}
            {ev.accuracy_meters != null && <> · ความแม่นยำ ±{Math.round(Number(ev.accuracy_meters))} ม.</>}
            {ev.work_detail && <><br />{ev.work_detail}</>}
            <br /><span className="mono">{ev.reference_no}</span>
          </p>
          {hasPoint
            ? <MapView points={[{ lat: ev.latitude, lng: ev.longitude, accuracy: ev.accuracy_meters, label: ev.reference_no }]} offices={ev.office ? [ev.office] : []} height={360} />
            : <div className="alert warn">รายการนี้ไม่มีข้อมูลพิกัด (เช่น ลงเวลาโดยการแก้ไขตามคำขอ หรืออ่านตำแหน่งไม่ได้)</div>}
        </>)}
      </div>
    </div>
  );
}
