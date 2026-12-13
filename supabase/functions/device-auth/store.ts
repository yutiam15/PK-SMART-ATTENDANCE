// ที่เก็บข้อมูลของ device-auth บน Supabase (service_role ฝั่งเซิร์ฟเวอร์เท่านั้น — ตารางเหล่านี้ผู้ใช้เข้าถึงตรงไม่ได้)
/* eslint-disable @typescript-eslint/no-explicit-any -- ไคลเอนต์ Supabase ถูกฉีดเข้ามา (npm:@supabase/supabase-js) */
import type { Challenge, Device, DeviceStatus, Kiosk, KioskRecordInput, KioskSettings, Mode, Store } from './handler.ts';

/** kioskRecord: เรียก device_guard.kiosk_record ผ่านการเชื่อมต่อฐานข้อมูลโดยตรง (schema device_guard ไม่เปิดผ่าน REST API) — มีเฉพาะใน Edge Function "kiosk" */
export function supabaseStore(db: any, kioskRecord?: (input: KioskRecordInput) => Promise<Record<string, unknown>>): Store {
  const one = async (q: any) => { const { data, error } = await q; if (error) throw new Error(error.message); return data; };
  const nowISO = () => new Date().toISOString();
  return {
    profile: async (id) => one(db.from('profiles').select('id, organization_id, status, first_name, last_name, employee_code').eq('id', id).maybeSingle()),
    roles: async (id) => ((await one(db.from('user_roles').select('role').eq('user_id', id))) ?? []).map((r: any) => r.role),
    people: async (org) => (await one(db.from('profiles').select('id, first_name, last_name, employee_code').eq('organization_id', org).order('first_name'))) ?? [],
    getMode: async (org) => ((await one(db.from('device_binding_settings').select('mode').eq('organization_id', org).maybeSingle()))?.mode ?? 'OFF') as Mode,
    setMode: async (org, mode, actor) => { await one(db.from('device_binding_settings').upsert({ organization_id: org, mode, updated_by: actor, updated_at: nowISO() })); },
    createChallenge: async (c) => one(db.from('device_challenges').insert(c).select('id, user_id, kiosk_id, purpose, challenge, event_type').single()),
    takeChallenge: async (id, userId, purpose) => {
      const rows = await one(db.from('device_challenges').update({ used_at: nowISO() })
        .eq('id', id).eq('user_id', userId).eq('purpose', purpose).is('used_at', null).gt('expires_at', nowISO())
        .select('id, user_id, purpose, challenge, event_type'));
      return (rows?.[0] ?? null) as Challenge | null;
    },
    deviceByKey: async (k) => one(db.from('user_devices').select('*').eq('device_key_id', k).maybeSingle()),
    deviceByCredential: async (c) => one(db.from('user_devices').select('*').eq('credential_id', c).maybeSingle()),
    deviceById: async (id) => one(db.from('user_devices').select('*').eq('id', id).maybeSingle()),
    devicesOfUser: async (u) => (await one(db.from('user_devices').select('*').eq('user_id', u).order('requested_at', { ascending: false }))) ?? [],
    devicesOfOrg: async (o) => (await one(db.from('user_devices').select('*').eq('organization_id', o).order('requested_at', { ascending: false }).limit(1000))) ?? [],
    insertDevice: async (d) => one(db.from('user_devices').insert(d).select('*').single()) as Promise<Device>,
    updateDevice: async (id, expect: DeviceStatus, patch) => ((await one(db.from('user_devices').update(patch).eq('id', id).eq('status', expect).select('id'))) ?? []).length > 0,
    touchDevice: async (id, signCount) => { await one(db.from('user_devices').update({ sign_count: signCount, last_used_at: nowISO() }).eq('id', id)); },
    issuePass: async (p) => one(db.from('device_passes').insert(p).select('expires_at').single()),
    log: async (e) => { await one(db.from('device_security_events').insert(e)); },
    events: async (org, since) => (await one(db.from('device_security_events').select('*').eq('organization_id', org).gte('created_at', since).order('created_at', { ascending: false }).limit(1000))) ?? [],
    kioskByKey: async (k) => one(db.from('kiosk_devices').select('*').eq('device_key_id', k).maybeSingle()),
    kioskById: async (id) => one(db.from('kiosk_devices').select('*').eq('id', id).maybeSingle()),
    kiosksOfOrg: async (o) => (await one(db.from('kiosk_devices').select('*').eq('organization_id', o).order('registered_at', { ascending: false }))) ?? [],
    insertKiosk: async (k) => one(db.from('kiosk_devices').insert(k).select('*').single()) as Promise<Kiosk>,
    revokeKiosk: async (id, actor) => ((await one(db.from('kiosk_devices').update({ status: 'REVOKED', revoked_by: actor, revoked_at: nowISO() }).eq('id', id).eq('status', 'ACTIVE').select('id'))) ?? []).length > 0,
    takeKioskChallenge: async (id, kioskId) => {
      const rows = await one(db.from('device_challenges').update({ used_at: nowISO() })
        .eq('id', id).eq('kiosk_id', kioskId).eq('purpose', 'KIOSK').is('used_at', null).gt('expires_at', nowISO())
        .select('id, user_id, kiosk_id, purpose, challenge, event_type'));
      return (rows?.[0] ?? null) as Challenge | null;
    },
    profileByCode: async (org, code) => one(db.from('profiles').select('id, organization_id, status, first_name, last_name, employee_code').eq('organization_id', org).eq('employee_code', code).maybeSingle()),
    getPin: async (u) => one(db.from('kiosk_pins').select('*').eq('user_id', u).maybeSingle()),
    savePin: async (u, org, h) => { await one(db.from('kiosk_pins').upsert({ user_id: u, organization_id: org, pin_hash: h, failed_count: 0, lock_count: 0, locked_until: null, updated_at: nowISO() })); },
    updatePin: async (u, patch) => { await one(db.from('kiosk_pins').update(patch).eq('user_id', u)); },
    casPin: async (u, expect, patch) => ((await one(db.from('kiosk_pins').update(patch).eq('user_id', u).eq('failed_count', expect.failed_count).eq('lock_count', expect.lock_count).select('user_id'))) ?? []).length > 0,
    getKioskSettings: async (o) => {
      const r = await one(db.from('kiosk_settings').select('mode, pilot_user_ids').eq('organization_id', o).maybeSingle()) as KioskSettings | null;
      return r ? { mode: r.mode, pilot_user_ids: r.pilot_user_ids ?? [] } : { mode: 'OFF', pilot_user_ids: [] };
    },
    setKioskSettings: async (o, s, actor) => { await one(db.from('kiosk_settings').upsert({ organization_id: o, mode: s.mode, pilot_user_ids: s.pilot_user_ids, updated_by: actor, updated_at: nowISO() })); },
    deletePin: async (u) => { await one(db.from('kiosk_pins').delete().eq('user_id', u)); },
    pinsOfOrg: async (o) => (await one(db.from('kiosk_pins').select('user_id, failed_count, locked_until, updated_at').eq('organization_id', o))) ?? [],
    kioskFailures: async (kioskId, since) => {
      const { count, error } = await db.from('device_security_events').select('id', { count: 'exact', head: true }).eq('kiosk_id', kioskId).eq('event_type', 'KIOSK_PIN_FAILED').gte('created_at', since);
      if (error) throw new Error(error.message); return count ?? 0;
    },
    kioskRecord: async (input) => { if (!kioskRecord) throw new Error('kioskRecord not available'); return kioskRecord(input); },
  };
}
