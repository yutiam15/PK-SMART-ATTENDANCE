// จุดลงเวลาเครื่องกลาง (migration 20261214000100): device_guard.kiosk_record → record_attendance เดิม ในนามบุคลากร
// ฐานข้อมูลแยก (pksa_kiosk) · ข้อมูลสมมติจาก supabase/seed
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type pg from 'pg';
import { P, U, ack, asUser, createDb, installTestClock, key, pool } from './db';

const DBNAME = 'pksa_kiosk';
const ORG = '10000000-0000-4000-a000-000000000001';
const T = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`).toISOString();
let db: pg.Pool;
let kiosk: string;
const setKiosk = (mode: string, pilot: string[] = []) => db.query(`insert into public.kiosk_settings(organization_id, mode, pilot_user_ids) values ($1,$2,$3) on conflict (organization_id) do update set mode = excluded.mode, pilot_user_ids = excluded.pilot_user_ids`, [ORG, mode, pilot]);
const setMode = (m: string) => db.query(`insert into public.device_binding_settings(organization_id, mode) values ($1,$2) on conflict (organization_id) do update set mode = excluded.mode`, [ORG, m]);

/** เรียกเหมือน Edge Function "kiosk" (สิทธิ์ service_role) พร้อมนาฬิกาเซิร์ฟเวอร์จำลอง */
/** challenge ของเครื่องกลางที่ Edge Function ตรวจลายมือชื่อและใช้แล้ว (จำลองขั้นก่อนเรียก kiosk_record) */
const usedChallenge = async (kioskId = kiosk, usedAgo = '0 seconds', purpose = 'KIOSK') =>
  (await db.query(`insert into public.device_challenges(kiosk_id, user_id, purpose, challenge, used_at) values ($1, $2, $3, 'c', now() - $4::interval) returning id`,
    [purpose === 'KIOSK' ? kioskId : null, purpose === 'KIOSK' ? null : U.staff1, purpose, usedAgo])).rows[0].id as string;
async function kioskRecord(user: string, now: string, o: { type?: string; lat?: number; lng?: number; acc?: number; kioskId?: string; idem?: string; role?: string; challenge?: string } = {}) {
  const ch = o.challenge ?? await usedChallenge(o.kioskId ?? kiosk);
  const c = await db.connect();
  try {
    await c.query('begin');
    await c.query(`set local role ${o.role ?? 'service_role'}`);
    await c.query(`select set_config('pk.test_now', $1, true)`, [now]);
    const r = await c.query(`select device_guard.kiosk_record($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as r`,
      [o.kioskId ?? kiosk, ch, user, o.type ?? 'CHECK_IN', o.lat ?? P.office.lat, o.lng ?? P.office.lng, o.acc ?? 15, new Date(new Date(now).getTime() - 3000).toISOString(), now, o.idem ?? key()]);
    await c.query('commit');
    return r.rows[0].r as { ok: boolean; code: string; event?: { id: string; source: string; location_status: string } };
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}

beforeAll(async () => {
  createDb(DBNAME); db = pool(DBNAME);
  await installTestClock(db);
  for (const u of [U.staff1, U.staff2, U.director]) await ack(db, u);
  kiosk = (await db.query(`insert into public.kiosk_devices(organization_id, device_key_id, device_public_key, label, registered_by) values ($1,'kiosk-k1','spki','แท็บเล็ตทดสอบ',$2) returning id`, [ORG, U.director])).rows[0].id;
  // ก่อนเปิดใช้ (ค่าเริ่มต้น OFF): ฐานข้อมูลปฏิเสธเอง แม้ Edge Function จะเรียกมา
  expect(await kioskRecord(U.staff1, T('2026-12-13', '08:00'))).toMatchObject({ ok: false, code: 'KIOSK_DISABLED' });
  await setKiosk('ALL');
}, 120_000);
afterAll(async () => { await db?.end(); });

describe('สิทธิ์', () => {
  for (const t of ['kiosk_devices', 'kiosk_pins', 'kiosk_settings']) {
    it(`${t}: authenticated/anon เข้าถึงไม่ได้`, async () => {
      await expect(asUser(db, U.staff1, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
      await expect(asUser(db, U.director, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
      await expect(asUser(db, null, `select * from public.${t} limit 1`)).rejects.toThrow(/permission denied/);
    });
  }
  it('ผู้ใช้/anon เรียก device_guard.kiosk_record ไม่ได้ (ลงเวลาแทนผู้อื่นไม่ได้)', async () => {
    await expect(kioskRecord(U.staff2, T('2026-12-14', '08:00'), { role: 'authenticated' })).rejects.toThrow(/permission denied/);
    await expect(kioskRecord(U.staff2, T('2026-12-14', '08:00'), { role: 'anon' })).rejects.toThrow(/permission denied/);
  });
  it('PIN เก็บได้เฉพาะรูปแบบค่าแฮช', async () => {
    await expect(db.query(`insert into public.kiosk_pins(user_id, organization_id, pin_hash) values ($1,$2,'482916')`, [U.staff1, ORG])).rejects.toThrow(/check/);
  });
  it('บัตรผ่านต้องมาจากโทรศัพท์หรือเครื่องกลางอย่างใดอย่างหนึ่ง', async () => {
    await expect(db.query(`insert into public.device_passes(user_id, event_type) values ($1,'CHECK_IN')`, [U.staff1])).rejects.toThrow(/device_passes_source_check/);
  });
});

describe('บันทึกเวลาจากเครื่องกลาง', () => {
  it('OFF: บันทึกผ่าน record_attendance เดิม (DEVICE_GPS · ตรวจพื้นที่) และผูกบัตรผ่านกับรายการ', async () => {
    const r = await kioskRecord(U.staff1, T('2026-12-14', '08:05'));
    expect(r).toMatchObject({ ok: true, code: 'RECORDED' });
    expect(r.event).toMatchObject({ source: 'DEVICE_GPS', location_status: 'OFFICE' });
    const p = await db.query(`select kiosk_id, device_id, used_at is not null used, event_id from public.device_passes where event_id = $1`, [r.event!.id]);
    expect(p.rows[0]).toMatchObject({ kiosk_id: kiosk, device_id: null, used: true });
    const e = await db.query(`select user_id from public.attendance_events where id = $1`, [r.event!.id]);
    expect(e.rows[0].user_id).toBe(U.staff1);
  });
  it('ENFORCE: เครื่องกลางลงเวลาได้ (บัตรผ่านของเครื่องกลาง) · RPC ตรงยังถูกปฏิเสธ', async () => {
    await setMode('ENFORCE');
    expect(await kioskRecord(U.staff2, T('2026-12-15', '08:02'))).toMatchObject({ ok: true, code: 'RECORDED' });
    const u = await db.query(`select count(*)::int n from public.device_passes where user_id=$1 and used_at is null`, [U.staff2]);
    expect(u.rows[0].n).toBe(0);
    await expect(asUser(db, U.staff1, `select public.record_attendance('CHECK_IN',$1,$2,15,now(),now(),'OFFICE',null,null,null,$3)`, [P.office.lat, P.office.lng, key()], { now: T('2026-12-15', '08:03') }))
      .rejects.toThrow(/DEVICE_NOT_VERIFIED/);
  });
  it('ใช้ตรรกะเดิมครบ: กันกดซ้ำ (idempotency) และเครื่องกลางอยู่นอกพื้นที่ → ไม่ใช่ OFFICE', async () => {
    const idem = key();
    const a = await kioskRecord(U.staff2, T('2026-12-15', '16:40'), { type: 'CHECK_OUT', idem });
    const b = await kioskRecord(U.staff2, T('2026-12-15', '16:40'), { type: 'CHECK_OUT', idem });
    expect(a.ok).toBe(true); expect(b).toMatchObject({ ok: true, code: 'REPLAYED' });
    const far = await kioskRecord(U.director, T('2026-12-16', '08:00'), { lat: P.bangkok.lat, lng: P.bangkok.lng });
    expect(far.event?.location_status ?? far.code).not.toBe('OFFICE');
  });
  it('ไม่ทิ้งสิทธิ์ผู้ใช้ค้างในธุรกรรม (auth.uid ว่างหลังบันทึก)', async () => {
    const c = await db.connect();
    try {
      await c.query('begin');
      await c.query(`select set_config('pk.test_now', $1, true)`, [T('2026-12-17', '08:00')]);
      await c.query(`select device_guard.kiosk_record($1,$2,$3,'CHECK_IN',$4,$5,15,now(),now(),$6)`, [kiosk, await usedChallenge(), U.staff2, P.office.lat, P.office.lng, key()]);
      expect((await c.query(`select current_setting('pk.kiosk_pass', true) k`)).rows[0].k || null).toBeNull();
      const r = await c.query(`select auth.uid() u`);
      expect(r.rows[0].u).toBeNull();
      await c.query('rollback');
    } finally { c.release(); }
  });
  it('เครื่องกลางที่ถูกระงับ / บุคลากรต่างหน่วยงาน → ไม่บันทึก', async () => {
    await db.query(`update public.kiosk_devices set status='REVOKED', revoked_at=now(), revoked_by=$2 where id=$1`, [kiosk, U.director]);
    expect(await kioskRecord(U.staff1, T('2026-12-18', '08:00'))).toMatchObject({ ok: false, code: 'KIOSK_REVOKED' });
    await db.query(`update public.kiosk_devices set status='ACTIVE', revoked_at=null, revoked_by=null where id=$1`, [kiosk]);
    expect(await kioskRecord(U.other, T('2026-12-18', '08:00'))).toMatchObject({ ok: false });
  });
  it('การเปลี่ยนแปลงเครื่องกลางถูกบันทึกใน audit_logs', async () => {
    const r = await db.query(`select count(*)::int n from public.audit_logs where entity_type = 'kiosk_devices'`);
    expect(r.rows[0].n).toBeGreaterThan(0);
  });
});

describe('คำสั่ง 032: เปิดใช้แบบนำร่อง (ตรวจซ้ำในฐานข้อมูล)', () => {
  it('PILOT: เฉพาะผู้ที่ได้รับเลือก · ผู้อื่นถูกปฏิเสธและไม่มีรายการเกิดขึ้น · OFF หยุดทันที · การเปลี่ยนค่าบันทึกใน audit', async () => {
    await setMode('OFF');
    await setKiosk('PILOT', [U.director]);
    const before = (await db.query(`select count(*)::int n from public.attendance_events`)).rows[0].n;
    expect(await kioskRecord(U.staff1, T('2026-12-21', '08:01'))).toMatchObject({ ok: false, code: 'KIOSK_NOT_IN_PILOT' });
    expect(await kioskRecord(U.director, T('2026-12-21', '08:02'))).toMatchObject({ ok: true, code: 'RECORDED' });
    await setKiosk('OFF');
    expect(await kioskRecord(U.director, T('2026-12-21', '17:00'), { type: 'CHECK_OUT' })).toMatchObject({ ok: false, code: 'KIOSK_DISABLED' });
    expect((await db.query(`select count(*)::int n from public.attendance_events`)).rows[0].n).toBe(before + 1);
    const a = await db.query(`select count(*)::int n from public.audit_logs where entity_type = 'kiosk_settings'`);
    expect(a.rows[0].n).toBeGreaterThan(0);
    await expect(db.query(`insert into public.kiosk_settings(organization_id, mode) values ($1,'ON')`, ['10000000-0000-4000-a000-000000000002'])).rejects.toThrow(/check|foreign/);
  });
});

describe('คำสั่ง 033: ตรวจความปลอดภัย kiosk_record (SECURITY DEFINER / claims / สิทธิ์ / พร้อมกัน)', () => {
  const NOW = (d: string, t = '08:00') => T(d, t);
  const events = async () => (await db.query(`select count(*)::int n from public.attendance_events`)).rows[0].n as number;
  const KR = 'device_guard.kiosk_record(uuid,uuid,uuid,text,double precision,double precision,double precision,timestamptz,timestamptz,text)';
  beforeAll(async () => { await setKiosk('ALL'); await setMode('OFF'); });

  it('สิทธิ์: anon/authenticated เรียกฟังก์ชันใน device_guard ไม่ได้เลย · service_role เรียกได้เฉพาะ kiosk_record', async () => {
    const r = await db.query(`select p.oid::regprocedure::text f, has_function_privilege('anon', p.oid, 'execute') a, has_function_privilege('authenticated', p.oid, 'execute') u,
      has_function_privilege('service_role', p.oid, 'execute') s from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'device_guard'`);
    expect(r.rows.length).toBeGreaterThan(1);
    for (const x of r.rows) { expect(x.a).toBe(false); expect(x.u).toBe(false); }
    const kr = (await db.query(`select $1::regprocedure::text f`, [KR])).rows[0].f;
    expect(r.rows.filter((x) => x.s).map((x) => x.f)).toEqual([kr]);
    const sch = await db.query(`select has_schema_privilege('anon','device_guard','usage') a, has_schema_privilege('authenticated','device_guard','usage') u`);
    expect(sch.rows[0]).toEqual({ a: false, u: false });
  });
  it('บุคลากรปลอมหลักฐานเองไม่ได้: สร้างบัตรผ่าน/challenge ของเครื่องกลาง แก้การเปิดใช้ หรือเรียก kiosk_record แม้มี challenge จริง → ปฏิเสธ', async () => {
    const ch = await usedChallenge();
    await expect(asUser(db, U.staff1, `insert into public.device_passes(user_id, kiosk_id, kiosk_challenge_id, event_type) values ($1,$2,$3,'CHECK_IN')`, [U.staff1, kiosk, ch])).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.staff1, `insert into public.device_challenges(kiosk_id, purpose, challenge) values ($1,'KIOSK','x')`, [kiosk])).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.director, `update public.kiosk_settings set mode='ALL'`)).rejects.toThrow(/permission denied/);
    await expect(asUser(db, U.staff1, `select ${KR.split('(')[0]}($1,$2,$3,'CHECK_IN',14.9,100.4,15,now(),now(),'abcdefgh12')`, [kiosk, ch, U.staff2])).rejects.toThrow(/permission denied/);
    await expect(kioskRecord(U.staff2, NOW('2026-12-22'), { role: 'authenticated', challenge: ch })).rejects.toThrow(/permission denied/);
  });
  it('ต้องมี challenge ของเครื่องกลางนี้ ที่ผ่านการตรวจแล้วภายใน 2 นาที และใช้ได้ครั้งเดียว', async () => {
    const before = await events();
    const other = (await db.query(`insert into public.kiosk_devices(organization_id, device_key_id, device_public_key, label, registered_by) values ($1,'kiosk-k2','spki','เครื่องที่ 2',$2) returning id`, [ORG, U.director])).rows[0].id;
    const notUsed = (await db.query(`insert into public.device_challenges(kiosk_id, purpose, challenge) values ($1,'KIOSK','c') returning id`, [kiosk])).rows[0].id;
    for (const challenge of ['00000000-0000-4000-a000-00000000dead', await usedChallenge(other), notUsed, await usedChallenge(kiosk, '3 minutes'), await usedChallenge(kiosk, '0 seconds', 'CHECK')]) {
      expect(await kioskRecord(U.staff1, NOW('2026-12-22'), { challenge })).toMatchObject({ ok: false, code: 'CHALLENGE_INVALID' });
    }
    const ch = await usedChallenge();
    expect(await kioskRecord(U.staff1, NOW('2026-12-22'), { challenge: ch })).toMatchObject({ ok: true, code: 'RECORDED' });
    expect(await kioskRecord(U.staff2, NOW('2026-12-22'), { challenge: ch })).toMatchObject({ ok: false, code: 'CHALLENGE_REUSED' });   // ใช้ challenge เดิมลงเวลาให้อีกคน
    expect(await events()).toBe(before + 1);
  });
  it('ปลอมข้อมูลบุคลากร: ไม่มีอยู่จริง / ต่างหน่วยงาน / บัญชีระงับ → ไม่บันทึก', async () => {
    const before = await events();
    expect(await kioskRecord('00000000-0000-4000-a000-0000000000ee', NOW('2026-12-23'))).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    expect(await kioskRecord(U.other, NOW('2026-12-23'))).toMatchObject({ ok: false, code: 'NOT_FOUND' });
    await db.query(`update public.profiles set status='SUSPENDED' where id=$1`, [U.staff3]);
    try { expect(await kioskRecord(U.staff3, NOW('2026-12-23'))).toMatchObject({ ok: false, code: 'ACCOUNT_INACTIVE' }); }
    finally { await db.query(`update public.profiles set status='ACTIVE' where id=$1`, [U.staff3]); }
    expect(await events()).toBe(before);
  });
  it('พร้อมกัน: challenge เดียวยิง 8 คำขอ → บันทึก 1 · คนเดียวลงเวลาเข้าพร้อมกัน 6 คำขอ (คนละ challenge) → บันทึก 1 · ไม่มีบัตรผ่านค้าง', async () => {
    await ack(db, U.staff3);
    const ch = await usedChallenge();
    const a = await Promise.all(Array.from({ length: 8 }, () => kioskRecord(U.staff3, NOW('2026-12-24'), { challenge: ch })));   // ข้อผิดพลาดใด ๆ (เช่น deadlock) = ล้ม
    expect(a.filter((x) => x.ok).length).toBe(1);
    expect(a.filter((x) => !x.ok).every((x) => x.code === 'CHALLENGE_REUSED')).toBe(true);
    const b = await Promise.all(Array.from({ length: 6 }, () => kioskRecord(U.staff2, NOW('2026-12-24', '08:01'))));
    expect(b.filter((x) => x.code === 'RECORDED').length).toBe(1);
    expect(b.filter((x) => x.code !== 'RECORDED').every((x) => x.code === 'ALREADY_CHECKED_IN')).toBe(true);
    const left = await db.query(`select count(*)::int n from public.device_passes where kiosk_id is not null and used_at is null`);
    expect(left.rows[0].n).toBe(0);
  });
  it('บัตรผ่านไม่ปนกัน: บัตรผ่านโทรศัพท์ที่ค้างอยู่ไม่ถูกใช้กับรายการจากเครื่องกลาง (เฝ้าระวัง/บังคับใช้) และระบบผูกโทรศัพท์เดิมยังทำงาน', async () => {
    for (const [mode, date] of [['MONITOR', '2026-12-25'], ['ENFORCE', '2026-12-26']] as const) {
      await setMode(mode);
      const dev = (await db.query(`insert into public.user_devices(organization_id,user_id,device_key_id,device_public_key,credential_id,credential_jwk,credential_alg,status)
        values ($1,$2,$3,'s',$4,'{}',-7,'ACTIVE') returning id`, [ORG, U.staff1, `dk-${mode}`, `cred-${mode}`])).rows[0].id;
      const phone = (await db.query(`insert into public.device_passes(user_id, device_id, event_type) values ($1,$2,'CHECK_IN') returning id`, [U.staff1, dev])).rows[0].id;
      const r = await kioskRecord(U.staff1, NOW(date));
      expect(r).toMatchObject({ ok: true, code: 'RECORDED' });
      const links = await db.query(`select id, kiosk_id is not null k, used_at is not null used from public.device_passes where event_id = $1`, [r.event!.id]);
      expect(links.rows).toHaveLength(1);
      expect(links.rows[0]).toMatchObject({ k: true, used: true });
      expect((await db.query(`select used_at from public.device_passes where id=$1`, [phone])).rows[0].used_at).toBeNull();
      // ระบบผูกโทรศัพท์เดิม: ลงเวลาออกด้วยโทรศัพท์ ใช้บัตรผ่านโทรศัพท์ (ไม่ใช่ของเครื่องกลาง)
      const p2 = (await db.query(`insert into public.device_passes(user_id, device_id, event_type) values ($1,$2,'CHECK_OUT') returning id`, [U.staff1, dev])).rows[0].id;
      const out = await asUser<{ r: { ok: boolean; event?: { id: string } } }>(db, U.staff1, `select public.record_attendance('CHECK_OUT',$1,$2,15,$3::timestamptz - interval '3 seconds',$3::timestamptz,'OFFICE',null,null,null,$4) r`,
        [P.office.lat, P.office.lng, NOW(date, '16:35'), key()], { now: NOW(date, '16:35') });
      expect(out[0].r.ok).toBe(true);
      expect((await db.query(`select event_id from public.device_passes where id=$1`, [p2])).rows[0].event_id).toBe(out[0].r.event!.id);
      await db.query(`update public.device_passes set used_at = now() where id = $1`, [phone]);
      await db.query(`update public.user_devices set status='REVOKED', revoked_at=now() where id=$1`, [dev]).catch(() => db.query(`delete from public.user_devices where id=$1 and false`, [dev]));
    }
    await setMode('OFF');
  });
  it('ระงับเครื่องกลางระหว่างลงเวลา: kiosk_record ล็อกแถวเครื่อง (for no key update) → การระงับรอจนบันทึกเสร็จ ไม่มีรายการหลังระงับ', async () => {
    const c = await db.connect();
    try {
      await c.query('begin');
      await c.query(`select id from public.kiosk_devices where id=$1 for no key update`, [kiosk]);
      const revoke = db.query(`update public.kiosk_devices set status='REVOKED', revoked_at=now(), revoked_by=$2 where id=$1`, [kiosk, U.director]);
      await new Promise((r) => setTimeout(r, 300));
      await c.query('commit');
      await revoke;
    } finally { c.release(); }
    expect(await kioskRecord(U.staff2, NOW('2026-12-28'))).toMatchObject({ ok: false, code: 'KIOSK_REVOKED' });
    await db.query(`update public.kiosk_devices set status='ACTIVE', revoked_at=null, revoked_by=null where id=$1`, [kiosk]);
  });
});
