-- LOCAL TEST ONLY: บัญชี Auth สมมติสำหรับ Demo (บน Supabase จริงใช้ scripts/create-demo-users.mjs)
insert into auth.users(id, email) values
 ('00000000-0000-4000-a000-000000000001', 'admin@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000002', 'director@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000003', 'hr@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000004', 'staff1@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000005', 'staff2@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000006', 'staff3@demo.pksa.invalid'),
 ('00000000-0000-4000-a000-000000000099', 'other-org@demo.pksa.invalid')
on conflict do nothing;
