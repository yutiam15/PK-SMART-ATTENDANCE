// ที่เก็บข้อมูลของ device-auth บน Supabase (service_role ฝั่งเซิร์ฟเวอร์เท่านั้น — ตารางเหล่านี้ผู้ใช้เข้าถึงตรงไม่ได้)
/* eslint-disable @typescript-eslint/no-explicit-any -- ไคลเอนต์ Supabase ถูกฉีดเข้ามา (npm:@supabase/supabase-js) */
import type { Challenge, Device, DeviceStatus, Mode, Store } from './handler.ts';

export function supabaseStore(db: any): Store {
  const one = async (q: any) => { const { data, error } = await q; if (error) throw new Error(error.message); return data; };
  const nowISO = () => new Date().toISOString();
  return {
    profile: async (id) => one(db.from('profiles').select('id, organization_id, status, first_name, last_name, employee_code').eq('id', id).maybeSingle()),
    roles: async (id) => ((await one(db.from('user_roles').select('role').eq('user_id', id))) ?? []).map((r: any) => r.role),
    people: async (org) => (await one(db.from('profiles').select('id, first_name, last_name, employee_code').eq('organization_id', org).order('first_name'))) ?? [],
    getMode: async (org) => ((await one(db.from('device_binding_settings').select('mode').eq('organization_id', org).maybeSingle()))?.mode ?? 'OFF') as Mode,
    setMode: async (org, mode, actor) => { await one(db.from('device_binding_settings').upsert({ organization_id: org, mode, updated_by: actor, updated_at: nowISO() })); },
    createChallenge: async (c) => one(db.from('device_challenges').insert(c).select('id, user_id, purpose, challenge, event_type').single()),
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
  };
}
