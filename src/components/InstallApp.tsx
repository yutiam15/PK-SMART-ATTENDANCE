import { useEffect, useState } from 'react';
import { canPromptInstall, externalBrowserUrl, inAppBrowser, installPlatform, isStandalone, onInstallChange, promptInstall } from '../lib/pwa';

const HIDE_KEY = import.meta.env.VITE_APP_ENV === 'sandbox' ? 'pksa-sandbox-install-hide-until' : import.meta.env.VITE_APP_ENV === 'vipdemo' ? 'pksa-vipdemo-install-hide-until' : 'pksa-install-hide-until';
const steps: Record<'ios' | 'android' | 'desktop', string[]> = {
  ios: ['เปิดแอปนี้ด้วย Safari (ถ้าเปิดจาก LINE ให้แตะ ⋯ หรือไอคอนเข็มทิศ → “เปิดใน Safari” ก่อน)', 'แตะปุ่ม แชร์ (สี่เหลี่ยมมีลูกศรชี้ขึ้น) ที่แถบล่างหรือมุมขวาบน', 'เลื่อนลงแล้วแตะ “เพิ่มไปยังหน้าจอโฮม” → แตะ “เพิ่ม”'],
  android: ['เปิดแอปนี้ด้วย Chrome — ถ้าหน้าจอมีปุ่ม ✕ มุมซ้ายบน (เปิดจาก Gmail/LINE/Facebook) ให้แตะ ⋮ มุมขวาบน → “เปิดใน Chrome” ก่อน', 'แตะเมนู ⋮ มุมขวาบนของ Chrome', 'แตะ “ติดตั้งแอป” หรือ “เพิ่มลงในหน้าจอหลัก” → แตะ “ติดตั้ง” · Samsung Internet: แตะ ≡ มุมขวาล่าง → “เพิ่มหน้าไปที่” → “หน้าจอหลัก”'],
  desktop: ['เปิดแอปนี้ด้วย Chrome หรือ Microsoft Edge', 'คลิกไอคอนติดตั้ง (จอมีลูกศรลง) ท้ายช่องที่อยู่เว็บ หรือเมนู ⋮ / … → “ติดตั้ง PK Smart Attendance”', 'คลิก “ติดตั้ง” — แอปจะอยู่ในเมนู Start / Dock และเปิดเป็นหน้าต่างของตัวเอง'],
};

function useInstall() {
  const [, tick] = useState(0);
  useEffect(() => onInstallChange(() => tick((n) => n + 1)), []);
  return { installed: isStandalone(), canPrompt: canPromptInstall(), platform: installPlatform(), inApp: inAppBrowser() };
}

/** แถบแนะนำติดตั้งด้านบน — ซ่อนเมื่อติดตั้งแล้ว หรือผู้ใช้กด “ไว้ทีหลัง” (14 วัน)
 *  เปิดจาก LINE/Facebook: แจ้งให้เปิดในเบราว์เซอร์ก่อน (ติดตั้งจากเบราว์เซอร์ในแอปไม่ได้) */
export function InstallBar() {
  const { installed, canPrompt, platform, inApp } = useInstall();
  const [hidden, setHidden] = useState(() => Number(localStorage.getItem(HIDE_KEY) ?? 0) > Date.now());
  const [open, setOpen] = useState(false);
  if (installed || hidden) return null;
  const later = () => { localStorage.setItem(HIDE_KEY, String(Date.now() + 14 * 864e5)); setHidden(true); };
  const list = <ol style={{ textAlign: 'left', margin: '4px 0 0', flexBasis: '100%', maxWidth: 560 }}>{steps[platform].map((s) => <li key={s}>{s}</li>)}</ol>;
  if (inApp) {
    return (
      <div className="update-bar" role="note">
        ติดตั้งเป็นแอปจากในแอป {inApp === 'line' ? 'LINE' : inApp === 'facebook' ? 'Facebook' : 'นี้'} ไม่ได้ — เปิดใน{platform === 'ios' ? ' Safari' : ' Chrome'} ก่อน
        {inApp === 'line' && <a className="btn small gold" href={externalBrowserUrl()}>เปิดใน{platform === 'ios' ? ' Safari' : ' Chrome'}</a>}
        <button className="btn small gold" onClick={() => setOpen(!open)}>วิธีติดตั้ง</button>
        <button className="btn small secondary" onClick={later}>ไว้ทีหลัง</button>
        {open && list}
      </div>
    );
  }
  return (
    <div className="update-bar" role="note">
      ติดตั้ง PK-SA เป็นแอปบนเครื่องนี้ เปิดได้จากหน้าจอหลัก
      {canPrompt
        ? <button className="btn small gold" onClick={() => void promptInstall()}>ติดตั้งแอป</button>
        : <button className="btn small gold" onClick={() => setOpen(!open)}>วิธีติดตั้ง</button>}
      <button className="btn small secondary" onClick={later}>ไว้ทีหลัง</button>
      {open && list}
    </div>
  );
}

/** การ์ดในหน้า “บัญชีของฉัน” — แสดงเสมอ พร้อมวิธีติดตั้งทุกอุปกรณ์ */
export function InstallCard() {
  const { installed, canPrompt, platform } = useInstall();
  const order: ('ios' | 'android' | 'desktop')[] = [platform, ...(['android', 'ios', 'desktop'] as const).filter((p) => p !== platform)];
  const label = { ios: 'iPhone / iPad', android: 'มือถือ/แท็บเล็ต Android', desktop: 'โน้ตบุ๊ก/คอมพิวเตอร์ (Windows, macOS, Chromebook)' };
  return (
    <section className="card">
      <h2>ติดตั้งเป็นแอป</h2>
      {installed
        ? <div className="alert ok">กำลังใช้งานในโหมดแอปที่ติดตั้งแล้ว</div>
        : canPrompt && <button className="btn" onClick={() => void promptInstall()}>ติดตั้งแอปบนเครื่องนี้</button>}
      {order.map((p, i) => (
        <details key={p} open={i === 0 && !installed}>
          <summary>{label[p]}{i === 0 ? ' (เครื่องนี้)' : ''}</summary>
          <ol>{steps[p].map((s) => <li key={s}>{s}</li>)}</ol>
        </details>
      ))}
      <p className="hint">แอปที่ติดตั้งแล้วอัปเดตอัตโนมัติ ไม่ต้องติดตั้งใหม่ · การลงเวลาต้องเปิดตำแหน่ง (GPS) และเชื่อมต่ออินเทอร์เน็ต</p>
    </section>
  );
}
