import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { ErrorBoundary } from './ErrorBoundary';
import 'leaflet/dist/leaflet.css';

export interface MapPoint { lat: number; lng: number; accuracy?: number | null; label?: string; color?: string }
export interface MapOffice { name: string; latitude: number; longitude: number; radius_m: number; boundary?: GeoJSON.GeoJsonObject | null; is_confirmed?: boolean }

/** แผนที่ Leaflet + OpenStreetMap — แสดงเฉพาะจุด ณ เวลาที่ลงเวลา (ไม่มี Live Tracking) */
function MapInner({ points = [], offices = [], province, height }: {
  points?: MapPoint[]; offices?: MapOffice[]; province?: GeoJSON.GeoJsonObject | null; height?: number;
}) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    // ต้องกำหนด view ก่อนเพิ่ม layer (Circle ต้องใช้ projection ของแผนที่)
    const map = L.map(el.current, { zoomControl: true, attributionControl: true }).setView([14.92, 100.35], 10);
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors',
    }).addTo(map);
    const group = L.featureGroup().addTo(map);
    if (province) {
      L.geoJSON(province as any, { style: { color: '#C5A05C', weight: 2, fill: true, fillOpacity: 0.04, dashArray: '6 4' } })
        .bindTooltip(import.meta.env.VITE_APP_ENV === 'vipdemo' ? 'ขอบเขตพื้นที่ตัวอย่าง' : 'ขอบเขตจังหวัดสิงห์บุรี').addTo(map);
    }
    for (const o of offices) {
      const c = o.is_confirmed === false ? '#BD932D' : '#278761';
      L.circle([o.latitude, o.longitude], { radius: o.radius_m, color: c, weight: 2, fillOpacity: 0.12 })
        .bindTooltip(`${o.name} (รัศมี ${o.radius_m} ม.)${o.is_confirmed === false ? ' — ยังไม่ยืนยัน' : ''}`).addTo(group);
      if (o.boundary) L.geoJSON(o.boundary as any, { style: { color: c, weight: 2, fillOpacity: 0.1 } }).addTo(group);
    }
    for (const p of points) {
      const col = p.color ?? '#3876B7';
      if (p.accuracy) L.circle([p.lat, p.lng], { radius: p.accuracy, color: col, weight: 1, fillOpacity: 0.12, dashArray: '4 4' }).addTo(group);
      L.circleMarker([p.lat, p.lng], { radius: 8, color: '#fff', weight: 2, fillColor: col, fillOpacity: 1 })
        .bindPopup(p.label ?? `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`).addTo(group);
    }
    const b = group.getBounds();
    if (b.isValid()) map.fitBounds(b.pad(0.4), { maxZoom: 17 });
    const t = window.setTimeout(() => map.invalidateSize(), 150);
    return () => { window.clearTimeout(t); map.remove(); };
  }, [JSON.stringify(points), JSON.stringify(offices), province]);
  return <div ref={el} className="map" style={height ? { height } : undefined} role="region" aria-label="แผนที่ตำแหน่งลงเวลา" />;
}

export function MapView(props: Parameters<typeof MapInner>[0]) {
  return <ErrorBoundary label="แสดงแผนที่ไม่ได้ (แสดงพิกัดและผลตรวจสอบพื้นที่ด้านบนแทน)"><MapInner {...props} /></ErrorBoundary>;
}
