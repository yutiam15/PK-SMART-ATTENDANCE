-- v1.0.2: ผู้ดูแลระบบแก้อีเมลเข้าสู่ระบบของบุคลากร (เช่น เปลี่ยนจากอีเมลราชการที่รับอีเมลภายนอกไม่ได้ เป็น Gmail/Hotmail/Yahoo)
-- เรียกได้เฉพาะ service_role (Edge Function admin-invite-user ตรวจ JWT ของผู้เรียกแล้ว) — ตรวจสิทธิ์ซ้ำที่ฐานข้อมูล
-- Edge Function แก้อีเมลใน Supabase Auth ก่อน แล้วเรียกฟังก์ชันนี้ให้ profiles.email ตรงกัน (ล้มเหลว → Edge Function คืนอีเมลเดิมใน Auth)
-- รันซ้ำได้ (create or replace)
create or replace function public.service_update_profile_email(p_actor uuid, p_user uuid, p_org uuid, p_email text)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_old text; v_email text := lower(btrim(coalesce(p_email, '')));
begin
  if p_actor is null or p_user is null or p_org is null then raise exception 'INVALID_INPUT' using errcode = '22023'; end if;
  if not exists (select 1 from public.user_roles x join public.profiles a on a.id = x.user_id and a.organization_id = x.organization_id
                 where x.user_id = p_actor and x.role = 'SYSTEM_ADMIN' and x.organization_id = p_org and a.status = 'ACTIVE') then
    raise exception 'ACTOR_NOT_ADMIN' using errcode = '42501';
  end if;
  if v_email !~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v_email) > 254 then raise exception 'INVALID_INPUT' using errcode = '22023'; end if;
  select email into v_old from public.profiles where id = p_user and organization_id = p_org for update;
  if v_old is null then raise exception 'USER_NOT_IN_ORGANIZATION' using errcode = '42501'; end if;
  if exists (select 1 from public.profiles where lower(email) = v_email and id <> p_user) then
    raise exception 'EMAIL_IN_USE' using errcode = '23505';
  end if;
  update public.profiles set email = v_email where id = p_user;
  insert into public.audit_logs(organization_id, actor_id, action, entity_type, entity_id, details)
  values (p_org, p_actor, 'USER_EMAIL_CHANGED', 'profiles', p_user::text,
          jsonb_build_object('old_domain', split_part(v_old, '@', 2), 'new_domain', split_part(v_email, '@', 2)));
  return jsonb_build_object('ok', true);
end $$;
revoke execute on function public.service_update_profile_email(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.service_update_profile_email(uuid, uuid, uuid, text) to service_role;
