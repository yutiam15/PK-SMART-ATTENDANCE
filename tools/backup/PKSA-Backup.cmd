<# : PKSA-Backup.cmd - PK Smart Attendance database backup tool (double-click to run)
@echo off
setlocal
chcp 65001 >nul
set "PKSA_SELF=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:PKSA_SELF,[Text.Encoding]::UTF8); $i=$t.IndexOf('#PKSA-'+'SCRIPT-START'); & ([ScriptBlock]::Create($t.Substring($i)))" %*
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
#>
#PKSA-SCRIPT-START
# PK Smart Attendance — เครื่องมือสำรองฐานข้อมูล Supabase ไว้ในเครื่องของเจ้าของโครงการ (Windows 11 · ไม่มีค่าใช้จ่าย)
# ไฟล์นี้สร้างจาก tools/backup/src ด้วย scripts/build-backup-tool.py — แก้ที่ src แล้วสร้างใหม่
# อ่านอย่างเดียวต่อฐานข้อมูล Production: ใช้ pg_dump / SELECT เท่านั้น · ไม่เขียน ไม่ลบ ไม่แก้ข้อมูลใน Production
# รหัสผ่านเก็บแบบเข้ารหัส Windows DPAPI (ถอดได้เฉพาะบัญชี Windows ผู้ตั้งค่า) · ไม่ส่งไฟล์สำรองหรือรหัสผ่านออกนอกเครื่อง
param(
  [ValidateSet('', 'menu', 'setup', 'backup', 'verify', 'restore-test', 'status', 'schedule', 'unschedule', 'forget', 'selftest', 'encryption-exception', 'revoke-exception')]
  [string]$Mode = '',
  [string]$BackupDir = '',
  [switch]$Quiet,
  [switch]$IfDue,
  [switch]$NoSchedule
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Set-StrictMode -Version 2

$ToolVersion = '1.0.3'
$ProductionRef = 'ldtzsacbkaoolyyvfyhw'
$TaskName = 'PK Smart Attendance - สำรองข้อมูลอัตโนมัติ'
$KeepBackups = 30
# ตาราง Auth ที่สำรอง (ข้อมูลบัญชีผู้ใช้ที่จำเป็นต่อการกู้คืน) — ตารางชั่วคราว/โทเคน/เซสชันไม่สำรองโดยเจตนา
$AuthInclude = @('users', 'identities', 'mfa_factors', 'audit_log_entries')
# เครื่องมือ PostgreSQL ที่อนุญาต: ตรึงรุ่นและ SHA-256 ของไฟล์ zip ทั้งไฟล์ (ครอบคลุมทุก .exe และ .dll) · ค่าจาก CI Backup tool ที่ดาวน์โหลดจาก EnterpriseDB ตรงกันตั้งแต่ 5 ธ.ค. 2569
$PgVersion = '17.12'
$PgZipSha256 = 'A2CD8A774389347B70BE7748AC4A37EF43CB6EE539C5FC3E85AE264B15E4A04C'
# มาตรการทดแทนเมื่อดิสก์ไม่เข้ารหัส: อายุสูงสุด (วัน)
$ExceptionMaxDays = 30
$AppSchemas = @('public', 'app', 'backup_v100')

$OnWindows = ($PSVersionTable.PSEdition -eq 'Desktop') -or ((Get-Variable -Name IsWindows -ErrorAction SilentlyContinue) -and $IsWindows)
$ExeExt = ''
if ($OnWindows) { $ExeExt = '.exe' }
if ($env:PKSA_ROOT) { $Root = $env:PKSA_ROOT } elseif ($OnWindows) { $Root = 'C:\PKSA-Backup' } else { $Root = Join-Path $HOME 'PKSA-Backup' }
$D = @{
  Backups = Join-Path $Root 'backups'; Tools = Join-Path $Root 'tools'; Config = Join-Path $Root 'config'
  Logs = Join-Path $Root 'logs'; Tool = Join-Path $Root 'tool'; Reports = Join-Path $Root 'reports'
}
$script:PgBin = $null
$script:LogFile = $null
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false } catch { }
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false

$SqlManifest = @'
-- บัญชีรายการสำรองข้อมูล (manifest) — อ่านอย่างเดียว · ผลเป็น JSON 1 แถว
-- ใช้ทั้งตอนสำรอง (ภายใน snapshot เดียวกับ pg_dump) และตอนตรวจหลังกู้คืน เพื่อเทียบกันทุกหมวด
-- ข้อมูลตารางเก็บเฉพาะ "จำนวนแถว" และ "ค่า md5 ของทุกแถว" — ไม่เก็บเนื้อหาข้อมูลในไฟล์นี้
with sch(n) as (values ('public'), ('app'), ('backup_v100')),
rel as (
  select c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relacl, c.relowner,
         format('%I.%I', n.nspname, c.relname) as k
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname in (select n from sch) and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
    and not exists (select 1 from pg_depend d where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype = 'e')
),
tbl as (
  select r.k, (xpath('/row/n/text()', x))[1]::text::bigint as n, (xpath('/row/h/text()', x))[1]::text as h
  from rel r, lateral query_to_xml(format(
    'select count(*) n, md5(coalesce(string_agg(t::text, E''\n'' order by t::text collate "C"), '''')) h from %s t', r.oid::regclass), false, true, '') x
  where r.relkind in ('r', 'p')
),
au as (
  select c.oid, c.relname, has_table_privilege(c.oid, 'SELECT') as can_read,
         exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'id' and not a.attisdropped) as has_id
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'auth' and c.relkind in ('r', 'p')
),
auth_t as (
  select au.relname as k, au.can_read,
         case when au.can_read then (xpath('/row/n/text()', x))[1]::text::bigint end as n,
         case when au.can_read and au.has_id then (xpath('/row/h/text()', x))[1]::text end as h
  from au left join lateral query_to_xml(case when au.can_read then format(
    'select count(*) n %s from %s t',
    case when au.has_id then ', md5(coalesce(string_agg(t.id::text, '','' order by t.id::text collate "C"), '''')) h' else '' end,
    au.oid::regclass) else 'select 1 where false' end, false, true, '') x on true
),
fn as (
  select p.oid, n.nspname, format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)) as k, p.prokind, p.proacl, p.proowner,
         md5(regexp_replace(p.prosrc, E'\r\n?', E'\n', 'g')) as md5,
         concat_ws('; ', 'secdef=' || p.prosecdef, 'config=' || coalesce(array_to_string(p.proconfig, ','), ''), 'vol=' || p.provolatile::text,
           'lang=' || l.lanname, 'owner=' || pg_get_userbyid(p.proowner)) as sec
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
  where n.nspname in (select n from sch)
    and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
),
acl_obj as (
  select case when r.relkind = 'S' then 'SEQUENCE' else 'TABLE' end as t, r.k as o, r.relacl as acl, r.relowner as own,
         case when r.relkind = 'S' then 's' else 'r' end::"char" as d from rel r
  union all select case when f.prokind = 'p' then 'PROCEDURE' else 'FUNCTION' end, f.k, f.proacl, f.proowner, 'f'::"char" from fn f where f.prokind in ('f', 'p', 'w')
  union all select 'SCHEMA', format('%I', n.nspname), n.nspacl, n.nspowner, 'n'::"char" from pg_namespace n where n.nspname in (select n from sch)
),
acl as (
  select o.t, o.o, coalesce(jsonb_agg(jsonb_build_object('g', case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end,
           'p', a.privilege_type, 'o', a.is_grantable)
           order by case a.grantee when 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end, a.privilege_type) filter (where a.grantee is not null), '[]') as e
  from acl_obj o left join lateral aclexplode(coalesce(o.acl, acldefault(o.d, o.own))) a on true
  group by o.t, o.o
)
select jsonb_pretty(jsonb_build_object(
  'format', 'pksa-backup-manifest/1',
  'server_version', current_setting('server_version'),
  'database', current_database(),
  'user', current_user,
  'taken_at', to_char(clock_timestamp() at time zone 'Asia/Bangkok', 'YYYY-MM-DD"T"HH24:MI:SS"+07:00"'),
  'schemas', (select jsonb_agg(n order by n) from sch where exists (select 1 from pg_namespace where nspname = sch.n)),
  'tables', (select coalesce(jsonb_object_agg(k, jsonb_build_object('rows', n, 'md5', h)), '{}') from tbl),
  'auth', (select coalesce(jsonb_object_agg(k, jsonb_build_object('rows', n, 'id_md5', h, 'readable', can_read)), '{}') from auth_t),
  'functions', (select coalesce(jsonb_object_agg(k, jsonb_build_object('md5', md5, 'sec', sec)), '{}') from fn),
  'policies', (select coalesce(jsonb_object_agg(format('%I.%I.%s', schemaname, tablename, policyname),
      md5(concat_ws('|', permissive, roles::text, cmd, qual, with_check))), '{}') from pg_policies where schemaname in (select n from sch)),
  'rls', (select coalesce(jsonb_object_agg(k, relrowsecurity::text || '/' || relforcerowsecurity::text), '{}') from rel where relkind in ('r', 'p')),
  'triggers', (select coalesce(jsonb_object_agg(format('%s.%I', r.k, t.tgname), md5(pg_get_triggerdef(t.oid))), '{}')
      from pg_trigger t join rel r on r.oid = t.tgrelid where not t.tgisinternal),
  'constraints', (select coalesce(jsonb_object_agg(format('%I.%s', n.nspname, coalesce(c.conrelid::regclass::text, '') || ':' || c.conname),
      md5(c.contype::text || pg_get_constraintdef(c.oid))), '{}')
      from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname in (select n from sch)),
  'indexes', (select coalesce(jsonb_object_agg(format('%I.%I', n.nspname, c.relname), md5(pg_get_indexdef(c.oid))), '{}')
      from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('i', 'I') and n.nspname in (select n from sch)),
  'views', (select coalesce(jsonb_object_agg(k, md5(pg_get_viewdef(oid))), '{}') from rel where relkind in ('v', 'm')),
  'types', (select coalesce(jsonb_object_agg(format('%I.%I', n.nspname, t.typname),
      t.typtype::text || ':' || coalesce((select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = t.oid), '')), '{}')
      from pg_type t join pg_namespace n on n.oid = t.typnamespace
      where n.nspname in (select n from sch) and t.typtype in ('e', 'd', 'c') and (t.typtype <> 'c' or exists (select 1 from pg_class c where c.oid = t.typrelid and c.relkind = 'c'))),
  'sequences', (select coalesce(jsonb_object_agg(format('%I.%I', schemaname, sequencename), coalesce(last_value::text, 'null')), '{}')
      from pg_sequences where schemaname in (select n from sch)),
  'extensions', (select coalesce(jsonb_object_agg(e.extname, e.extversion || '@' || n.nspname), '{}') from pg_extension e join pg_namespace n on n.oid = e.extnamespace),
  'acl', (select coalesce(jsonb_agg(jsonb_build_object('t', t, 'o', o, 'e', e) order by t, o), '[]') from acl)
));
'@
$SqlAclSync = @'
-- ปรับสิทธิ์ (GRANT/REVOKE) ของฐานข้อมูลที่กู้คืน ให้ตรงกับสำเนาทุกวัตถุ — ใช้เฉพาะฐานปลายทางของการกู้คืน
-- เหตุผล: Supabase ให้สิทธิ์อัตโนมัติ (default privileges) แก่ anon/authenticated/service_role กับวัตถุที่สร้างใหม่
--         ถ้าไม่ปรับ ฟังก์ชันที่ v1.0.1 ปิดสิทธิ์ไว้จะถูกเปิดให้ anon โดยไม่ตั้งใจ
-- ต้องตั้งค่า pksa.acl (JSON จาก manifest.acl) ก่อนรัน
do $pksa$
declare
  r record; g text; e jsonb; n_rev int := 0; n_grant int := 0;
begin
  -- 1) ถอนสิทธิ์ทุกผู้รับที่ไม่ใช่เจ้าของ ในสาม schema ของระบบ
  create temp table pksa_obj on commit drop as
    with sch(n) as (values ('public'), ('app'), ('backup_v100'))
    select case when c.relkind = 'S' then 'SEQUENCE' else 'TABLE' end as t, format('%I.%I', n.nspname, c.relname) as o,
           c.relacl as acl, c.relowner as own, case when c.relkind = 'S' then 's' else 'r' end::"char" as d
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in (select n from sch) and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
      and not exists (select 1 from pg_depend x where x.classid = 'pg_class'::regclass and x.objid = c.oid and x.deptype = 'e')
    union all
    select case when p.prokind = 'p' then 'PROCEDURE' else 'FUNCTION' end, format('%I.%I(%s)', n.nspname, p.proname, pg_get_function_identity_arguments(p.oid)),
           p.proacl, p.proowner, 'f'::"char"
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in (select n from sch) and p.prokind in ('f', 'p', 'w')
      and not exists (select 1 from pg_depend x where x.classid = 'pg_proc'::regclass and x.objid = p.oid and x.deptype = 'e')
    union all
    select 'SCHEMA', format('%I', n.nspname), n.nspacl, n.nspowner, 'n'::"char" from pg_namespace n where n.nspname in (select n from sch);
  for r in select * from pksa_obj
  loop
    execute format('revoke all on %s %s from public', r.t, r.o);
    for g in select distinct quote_ident(pg_get_userbyid(a.grantee)) from aclexplode(coalesce(r.acl, acldefault(r.d, r.own))) a
             where a.grantee <> 0 and a.grantee <> r.own loop
      execute format('revoke all on %s %s from %s', r.t, r.o, g);
      n_rev := n_rev + 1;
    end loop;
  end loop;

  -- 2) ให้สิทธิ์ตามสำเนาทุกรายการ (ยกเว้นสิทธิ์ของเจ้าของวัตถุเอง ซึ่งมีอยู่แล้ว)
  for r in select x->>'t' as t, x->>'o' as o, x->'e' as e from jsonb_array_elements(current_setting('pksa.acl')::jsonb) x loop
    for e in select * from jsonb_array_elements(r.e) loop
      g := e->>'g';
      if g <> 'PUBLIC' and not exists (select 1 from pg_roles where rolname = g) then
        raise exception 'STOP: ฐานปลายทางไม่มี role "%" (ต้องเป็น Supabase Project)', g;
      end if;
      if not exists (select 1 from pksa_obj o where o.t = r.t and o.o = r.o) then
        raise exception 'STOP: ฐานปลายทางไม่มีวัตถุ % %', r.t, r.o;
      end if;
      continue when g = (select pg_get_userbyid(o.own) from pksa_obj o where o.t = r.t and o.o = r.o);
      execute format('grant %s on %s %s to %s%s', e->>'p', r.t, r.o,
                     case when g = 'PUBLIC' then 'public' else quote_ident(g) end,
                     case when (e->>'o')::boolean then ' with grant option' else '' end);
      n_grant := n_grant + 1;
    end loop;
  end loop;
  raise notice 'ACL: ถอน % รายการ · ให้สิทธิ์ตามสำเนา % รายการ', n_rev, n_grant;
end
$pksa$;
'@

# ───────────────────────── ข้อความ / บันทึก ─────────────────────────
function Write-Log([string]$Level, [string]$Msg) {
  $Msg = Protect-PgText $Msg
  $line = '{0} [{1}] {2}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $Level, $Msg
  if ($script:LogFile) { [IO.File]::AppendAllText($script:LogFile, $line + "`r`n", $Utf8NoBom) }
  if (-not $Quiet) {
    $c = @{ OK = 'Green'; WARN = 'Yellow'; FAIL = 'Red'; STEP = 'Cyan'; INFO = 'Gray' }[$Level]
    if (-not $c) { $c = 'Gray' }
    $p = @{ OK = '  ✔ '; WARN = '  ⚠ '; FAIL = '  ✘ '; STEP = '▶ '; INFO = '    ' }[$Level]
    Write-Host ($p + $Msg) -ForegroundColor $c
  }
}
function Step([string]$m) { Write-Log 'STEP' $m }
function Ok([string]$m) { Write-Log 'OK' $m }
function Warn([string]$m) { Write-Log 'WARN' $m }
function Info([string]$m) { Write-Log 'INFO' $m }
function Stop-Pksa([string]$m) { throw [System.Exception]::new("STOP: $m") }

function Start-Log([string]$name) {
  New-Item -ItemType Directory -Force -Path $D.Logs | Out-Null
  $script:LogFile = Join-Path $D.Logs ('{0}-{1}.log' -f (Get-Date -Format 'yyyyMMdd-HHmmss'), $name)
  Info ("PKSA Backup Tool {0} · โหมด {1} · {2}" -f $ToolVersion, $name, $Root)
  Get-ChildItem -Path $D.Logs -Filter '*.log' | Sort-Object Name -Descending | Select-Object -Skip 200 | Remove-Item -Force -ErrorAction SilentlyContinue
}

# ───────────────────────── เรียกโปรแกรม PostgreSQL ─────────────────────────
function ConvertTo-Arg([string]$a) {
  if ($a -eq '') { return '""' }
  if ($a -notmatch '[\s"]') { return $a }
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.Append('"'); $bs = 0
  foreach ($ch in $a.ToCharArray()) {
    if ($ch -eq '\') { $bs++; continue }
    if ($ch -eq '"') { [void]$sb.Append('\' * (2 * $bs + 1)).Append('"'); $bs = 0; continue }
    if ($bs -gt 0) { [void]$sb.Append('\' * $bs); $bs = 0 }
    [void]$sb.Append($ch)
  }
  [void]$sb.Append('\' * (2 * $bs)).Append('"')
  return $sb.ToString()
}

# ตัดข้อมูลแถว/อีเมลออกจากข้อความผิดพลาดของ PostgreSQL ก่อนเขียน log (log อาจถูกส่งให้ผู้ตรวจ)
function Protect-PgText([string]$t) {
  if (-not $t) { return $t }
  $t = $t -replace '(?i)postgres(?:ql)?://[^\s"''<>]+', 'postgresql://<ซ่อน>'
  $t = $t -replace '(Key \([^)]*\))=\((?:[^()]|\([^()]*\))*\)', '$1=(…)'
  $t = $t -replace 'Failing row contains \(.*\)', 'Failing row contains (…)'
  $t = $t -replace '(COPY [^,\r\n]+, line \d+(?:, column [^:\r\n]+)?): .*', '$1: …'
  $t = $t -replace '(invalid input (?:syntax|value) for [^:\r\n]+): .*', '$1: …'
  $t = $t -replace '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '<email>'
  $t = $t -replace '(?i)\b(password|passwd|pwd|token|apikey|api_key|secret)(\s*[=:]\s*)[^\s&,;]+', '$1$2***'
  $t = $t -replace '\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}', '<jwt>'
  $t = $t -replace '\b(sbp|sb_secret|sb_publishable)_[A-Za-z0-9_-]{10,}', '<token>'
  $t = $t -replace '(?<!\d)\d{13}(?!\d)', '<เลข 13 หลัก>'
  return $t
}

function New-PgProcessInfo([string]$Exe, [string[]]$ArgList, [string]$Password) {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = Join-Path $script:PgBin ($Exe + $ExeExt)
  $psi.Arguments = (($ArgList | ForEach-Object { ConvertTo-Arg $_ }) -join ' ')
  $psi.UseShellExecute = $false
  $psi.CreateNoWindow = $true
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.StandardOutputEncoding = $Utf8NoBom
  $psi.StandardErrorEncoding = $Utf8NoBom
  $psi.EnvironmentVariables['PGPASSWORD'] = $Password
  $psi.EnvironmentVariables['PGCLIENTENCODING'] = 'UTF8'
  $psi.EnvironmentVariables['PGCONNECT_TIMEOUT'] = '30'
  $psi.EnvironmentVariables['PGAPPNAME'] = 'pksa-backup'
  $psi.EnvironmentVariables['PGOPTIONS'] = '-c client_min_messages=warning'
  return $psi
}

function Invoke-Pg([string]$Exe, [string[]]$ArgList, [string]$Password, [switch]$AllowFail) {
  $psi = New-PgProcessInfo $Exe $ArgList $Password
  $p = [System.Diagnostics.Process]::Start($psi)
  $o = $p.StandardOutput.ReadToEndAsync(); $e = $p.StandardError.ReadToEndAsync()
  $p.WaitForExit()
  $r = [pscustomobject]@{ Code = $p.ExitCode; Out = $o.Result; Err = (Protect-PgText $e.Result) }
  if ($r.Err) { $r.Err.Trim().Split("`n") | Where-Object { $_.Trim() } | Select-Object -First 30 | ForEach-Object { Write-Log 'INFO' ("[$Exe] " + $_.TrimEnd()) } }
  if ($r.Code -ne 0 -and -not $AllowFail) {
    $msg = ($r.Err.Trim().Split("`n") | Where-Object { $_ -match 'error|FATAL|ERROR|could not|failed' } | Select-Object -First 3) -join ' | '
    if (-not $msg) { $msg = $r.Err.Trim() }
    Stop-Pksa ("$Exe ทำงานไม่สำเร็จ (รหัส {0}): {1}" -f $r.Code, $msg)
  }
  return $r
}

function Get-PgMajor([string]$exe) {
  $r = Invoke-Pg $exe @('--version') ''
  if ($r.Out -match '\(PostgreSQL\)\s+(\d+)\.(\d+)') { return [int]$Matches[1] }
  Stop-Pksa "อ่านรุ่นของ $exe ไม่ได้: $($r.Out)"
}

# ───────────────────────── ติดตั้งเครื่องมือ PostgreSQL (ฟรี · ครั้งแรกครั้งเดียว) ─────────────────────────
function Install-PgToolsWindows {
  $dest = Join-Path $D.Tools 'pgsql\bin'
  New-Item -ItemType Directory -Force -Path $dest | Out-Null
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch { }
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ('pksa-pg-' + [Guid]::NewGuid().ToString('N') + '.zip')
  $url = "https://get.enterprisedb.com/postgresql/postgresql-$PgVersion-1-windows-x64-binaries.zip"
  Step ("กำลังดาวน์โหลดเครื่องมือ PostgreSQL {0} (ฟรี จาก EnterpriseDB ~300 MB ครั้งแรกครั้งเดียว อาจใช้เวลา 2–10 นาที)" -f $PgVersion)
  try { Invoke-WebRequest -Uri $url -OutFile $tmp -UseBasicParsing -TimeoutSec 1800 }
  catch { $em = $_.Exception.Message; Remove-Item -Force $tmp -ErrorAction SilentlyContinue; Stop-Pksa "ดาวน์โหลดเครื่องมือ PostgreSQL ไม่ได้ ($em) — ตรวจอินเทอร์เน็ต แล้วลองใหม่ · ถ้ายังไม่ได้ ให้แจ้งผู้ดูแล" }
  $sha = (Get-FileHash -Path $tmp -Algorithm SHA256).Hash
  Info ("ไฟล์ {0} · SHA256 {1}" -f $url, $sha)
  if ($sha -ne $PgZipSha256) {
    Remove-Item -Force $tmp -ErrorAction SilentlyContinue
    Stop-Pksa "ไฟล์เครื่องมือ PostgreSQL ที่ดาวน์โหลดไม่ตรงกับค่าที่ตรวจรับไว้ (SHA-256) — ลบทิ้งแล้ว ห้ามใช้งาน ให้แจ้งผู้ดูแล"
  }
  Ok 'ไฟล์เครื่องมือ PostgreSQL ตรงกับค่าที่ตรวจรับไว้ (SHA-256 ทั้งไฟล์ ครอบคลุมทุก .exe และ .dll)'
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $zip = [System.IO.Compression.ZipFile]::OpenRead($tmp)
  $n = 0
  try {
    foreach ($e in $zip.Entries) {
      if ($e.FullName -match '^pgsql/bin/([^/]+)$' -and ($Matches[1] -like '*.dll' -or @('pg_dump.exe', 'pg_restore.exe', 'psql.exe') -contains $Matches[1])) {
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($e, (Join-Path $dest $Matches[1]), $true); $n++
      }
    }
  } finally { $zip.Dispose(); Remove-Item -Force $tmp -ErrorAction SilentlyContinue }
  foreach ($exe in @('pg_dump.exe', 'pg_restore.exe', 'psql.exe')) {
    $sig = Get-AuthenticodeSignature -FilePath (Join-Path $dest $exe)
    Info ("ลายเซ็นดิจิทัล {0}: {1} {2}" -f $exe, $sig.Status, $(if ($sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { '' }))
    if ($sig.Status -ne 'Valid' -or -not $sig.SignerCertificate -or $sig.SignerCertificate.Subject -notmatch '(^|,\s*)CN=EnterpriseDB Corporation(,|$)') {
      Remove-Item -Recurse -Force $D.Tools -ErrorAction SilentlyContinue
      Stop-Pksa "ไฟล์ $exe ไม่มีลายเซ็นดิจิทัลที่ถูกต้องของ EnterpriseDB ($($sig.Status)) — ลบเครื่องมือที่ดาวน์โหลดแล้ว ห้ามใช้งาน ให้แจ้งผู้ดูแล"
    }
  }
  [IO.File]::WriteAllText((Join-Path $D.Tools 'VERSION.txt'), ("PostgreSQL {0}`r`n{1}`r`nSHA256 {2}`r`n" -f $PgVersion, $url, $sha), $Utf8NoBom)
  Ok ("ติดตั้งเครื่องมือ PostgreSQL {0} แล้ว ({1} ไฟล์) ที่ {2}" -f $PgVersion, $n, $dest)
}

function Initialize-PgTools {
  if ($script:PgBin) { return }
  $bin = $null
  if ($env:PKSA_PG_BIN) { $bin = $env:PKSA_PG_BIN }
  elseif (Test-Path (Join-Path $D.Tools ('pgsql/bin/pg_dump' + $ExeExt))) { $bin = Join-Path $D.Tools 'pgsql/bin' }
  elseif (-not $OnWindows) {
    $c = Get-ChildItem -Path '/usr/lib/postgresql/*/bin/pg_dump' -ErrorAction SilentlyContinue | Sort-Object { [int]($_.FullName -replace '^.*/postgresql/(\d+)/.*$', '$1') } -Descending | Select-Object -First 1
    if ($c) { $bin = Split-Path $c.FullName }
  }
  if (-not $bin) {
    if (-not $OnWindows) { Stop-Pksa 'ไม่พบ pg_dump — ตั้งค่า PKSA_PG_BIN' }
    Install-PgToolsWindows
    $bin = Join-Path $D.Tools 'pgsql\bin'
  }
  $script:PgBin = $bin
  $major = Get-PgMajor 'pg_dump'
  if ($major -lt 17) { Stop-Pksa "pg_dump รุ่น $major เก่ากว่าฐานข้อมูล (ต้อง 17 ขึ้นไป)" }
  Info ("เครื่องมือ PostgreSQL: {0} (pg_dump {1})" -f $bin, $major)
}

# ───────────────────────── การเชื่อมต่อ (เก็บรหัสผ่านแบบ DPAPI) ─────────────────────────
function ConvertFrom-ConnUri([string]$uri) {
  $uri = $uri.Trim().Trim('"').Trim("'")
  if ($uri -notmatch '^postgres(?:ql)?://([^:@/\s]+)(?::([^@\s]*))?@([^:/?\s]+)(?::(\d+))?/([^?\s]*)(\?.*)?$') {
    Stop-Pksa 'รูปแบบ Connection string ไม่ถูกต้อง (ต้องขึ้นต้นด้วย postgresql://)'
  }
  $u = [uri]::UnescapeDataString($Matches[1]); $pw = $Matches[2]; $h = $Matches[3]; $port = $Matches[4]; $db = $Matches[5]; $q = $Matches[6]
  if (-not $port) { $port = '5432' }
  if (-not $db) { $db = 'postgres' }
  if ($pw -and $pw -match '^\[.*\]$') { $pw = '' }
  if ($pw) { $pw = [uri]::UnescapeDataString($pw) }
  $ref = ''
  if ($u -match '^postgres\.([a-z0-9]{20})$') { $ref = $Matches[1] } elseif ($h -match '^db\.([a-z0-9]{20})\.supabase\.co$') { $ref = $Matches[1] }
  $params = @()
  if ($q) { $params = $q.TrimStart('?').Split('&') | Where-Object { $_ -and $_ -notmatch '^(password|sslmode)=' } }
  $ssl = 'require'
  if ($q -and $q -match 'sslmode=([a-z-]+)') { $ssl = $Matches[1] }
  $params = @($params) + @("sslmode=$ssl")
  $clean = 'postgresql://{0}@{1}:{2}/{3}?{4}' -f [uri]::EscapeDataString($u), $h, $port, $db, ($params -join '&')
  return [pscustomobject]@{ Url = $clean; User = $u; Host = $h; Port = $port; Db = $db; Password = $pw; Ref = $ref }
}

function Test-SupabaseUri($c) {
  if ($c.Port -eq '6543') { Stop-Pksa 'นี่คือ Transaction pooler (พอร์ต 6543) — ให้ใช้ "Session pooler" (พอร์ต 5432) แทน' }
  if ($c.Host -notmatch '(\.pooler\.supabase\.com|\.supabase\.co)$') { Warn ("โฮสต์ {0} ไม่ใช่ของ Supabase — ตรวจว่าคัดลอกถูกต้อง" -f $c.Host) }
}

function ConvertTo-Plain([securestring]$s) {
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}

function Save-Connection($c) {
  if (-not $OnWindows) { Stop-Pksa 'การเก็บรหัสผ่านถาวรรองรับเฉพาะ Windows (DPAPI)' }
  New-Item -ItemType Directory -Force -Path $D.Config | Out-Null
  $sec = ConvertTo-SecureString -String $c.Password -AsPlainText -Force
  [IO.File]::WriteAllText((Join-Path $D.Config 'secret.dpapi'), (ConvertFrom-SecureString -SecureString $sec), $Utf8NoBom)
  $cfg = [ordered]@{ url = $c.Url; project_ref = $c.Ref; saved_at = (Get-Date -Format 's'); windows_user = [Environment]::UserName; tool_version = $ToolVersion }
  [IO.File]::WriteAllText((Join-Path $D.Config 'connection.json'), ($cfg | ConvertTo-Json), $Utf8NoBom)
  Ok 'บันทึกการเชื่อมต่อแล้ว (รหัสผ่านเข้ารหัส DPAPI — เปิดได้เฉพาะบัญชี Windows นี้)'
}

function Get-Connection {
  if ($env:PKSA_DB_URL) {
    $c = ConvertFrom-ConnUri $env:PKSA_DB_URL
    if ($env:PKSA_DB_PASSWORD) { $c.Password = $env:PKSA_DB_PASSWORD }
    return $c
  }
  $f = Join-Path $D.Config 'connection.json'; $s = Join-Path $D.Config 'secret.dpapi'
  if (-not (Test-Path $f) -or -not (Test-Path $s)) { Stop-Pksa 'ยังไม่ได้ตั้งค่า — ดับเบิลคลิก PKSA-Backup.cmd แล้วเลือก "ตั้งค่าครั้งแรก"' }
  $cfg = [IO.File]::ReadAllText($f) | ConvertFrom-Json
  $c = ConvertFrom-ConnUri $cfg.url
  try { $c.Password = ConvertTo-Plain (ConvertTo-SecureString -String ([IO.File]::ReadAllText($s).Trim())) }
  catch { Stop-Pksa 'ถอดรหัสผ่านที่เก็บไว้ไม่ได้ (ต้องใช้บัญชี Windows เดียวกับตอนตั้งค่า) — เลือก "ตั้งค่าครั้งแรก" ใหม่' }
  return $c
}

function Read-ConnectionInteractive([string]$purpose) {
  Write-Host ''
  Write-Host "วาง Connection string ของ $purpose (คลิกขวาในหน้าต่างนี้ = วาง) แล้วกด Enter:" -ForegroundColor White
  $raw = Read-Host 'Connection string'
  $c = ConvertFrom-ConnUri $raw
  if (-not $c.Password) {
    $c.Password = ConvertTo-Plain (Read-Host 'รหัสผ่านฐานข้อมูล (Database password — ตัวอักษรจะไม่แสดง)' -AsSecureString)
  }
  if (-not $c.Password) { Stop-Pksa 'ไม่ได้ใส่รหัสผ่าน' }
  return $c
}

function Invoke-Sql($c, [string]$sql) {
  $r = Invoke-Pg 'psql' @('-X', '-q', '-A', '-t', '-w', '-v', 'ON_ERROR_STOP=1', '-d', $c.Url, '-c', $sql) $c.Password
  return $r.Out.Trim()
}

# ───────────────────────── สำนักงาน snapshot (ให้ทุกไฟล์เป็นจุดเวลาเดียวกัน) ─────────────────────────
function Start-SnapshotHolder($c) {
  $psi = New-PgProcessInfo 'psql' @('-X', '-q', '-A', '-t', '-w', '-v', 'ON_ERROR_STOP=1', '-d', $c.Url) $c.Password
  $psi.RedirectStandardInput = $true
  $p = [System.Diagnostics.Process]::Start($psi)
  $err = $p.StandardError.ReadToEndAsync()
  $bytes = [Text.Encoding]::ASCII.GetBytes("begin transaction isolation level repeatable read, read only;`nselect 'SNAP:' || pg_export_snapshot();`n")
  $p.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length); $p.StandardInput.BaseStream.Flush()
  $t = $p.StandardOutput.ReadLineAsync()
  if (-not $t.Wait(60000) -or -not $t.Result -or -not $t.Result.StartsWith('SNAP:')) {
    try { $p.Kill() } catch { }
    Warn ('สร้าง snapshot ไม่ได้ จะสำรองแบบไม่ล็อกจุดเวลา (ข้อมูลอาจต่างกันเล็กน้อยระหว่างไฟล์): ' + $(if ($p.HasExited) { $err.Result } else { 'หมดเวลา' }))
    return $null
  }
  return [pscustomobject]@{ Process = $p; Snapshot = $t.Result.Substring(5).Trim() }
}
function Stop-SnapshotHolder($h) {
  if (-not $h) { return }
  try {
    $bytes = [Text.Encoding]::ASCII.GetBytes("commit;`n\q`n")
    $h.Process.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length); $h.Process.StandardInput.BaseStream.Flush(); $h.Process.StandardInput.Close()
    if (-not $h.Process.WaitForExit(30000)) { $h.Process.Kill() }
  } catch { }
}

# ───────────────────────── ตรวจไฟล์สำรอง (ไม่ต้องต่อฐานข้อมูล) ─────────────────────────
function Get-CopyCounts([string]$dumpFile, [string]$tmpSql) {
  Invoke-Pg 'pg_restore' @('--data-only', '-f', $tmpSql, $dumpFile) '' | Out-Null
  $counts = @{}; $cur = $null
  $rd = New-Object System.IO.StreamReader($tmpSql, $Utf8NoBom)
  try {
    while ($null -ne ($line = $rd.ReadLine())) {
      if ($null -eq $cur) {
        if ($line -match '^COPY (\S+) \(.*\) FROM stdin;$') { $cur = $Matches[1]; $counts[$cur] = [int64]0 }
      } elseif ($line -eq '\.') { $cur = $null } else { $counts[$cur]++ }
    }
  } finally { $rd.Dispose(); Remove-Item -Force $tmpSql -ErrorAction SilentlyContinue }
  return $counts
}

function Test-BackupFolder([string]$dir, [switch]$CheckHashes) {
  $fail = New-Object System.Collections.ArrayList
  $files = @('01_schema.sql', '02_database.dump', 'manifest.json')
  foreach ($f in $files) { if (-not (Test-Path (Join-Path $dir $f)) -or (Get-Item (Join-Path $dir $f)).Length -eq 0) { [void]$fail.Add("ไม่พบไฟล์ $f") } }
  if ($fail.Count) { return ,$fail }
  if ($CheckHashes) {
    $sumFile = Join-Path $dir 'SHA256SUMS.txt'
    if (-not (Test-Path $sumFile)) { [void]$fail.Add('ไม่พบ SHA256SUMS.txt') }
    else {
      foreach ($l in [IO.File]::ReadAllLines($sumFile)) {
        if ($l -match '^([0-9a-f]{64})  (.+)$') {
          $p = Join-Path $dir $Matches[2]
          if (-not (Test-Path $p)) { [void]$fail.Add("ไม่พบไฟล์ $($Matches[2])") }
          elseif ((Get-FileHash -Algorithm SHA256 -Path $p).Hash.ToLower() -ne $Matches[1]) { [void]$fail.Add("ไฟล์ $($Matches[2]) ถูกแก้ไขหรือเสีย (SHA256 ไม่ตรง)") }
        }
      }
      if ($fail.Count) { return ,$fail }
      Ok 'SHA256 ทุกไฟล์ตรงกับตอนสำรอง'
    }
  }
  $m = [IO.File]::ReadAllText((Join-Path $dir 'manifest.json')) | ConvertFrom-Json
  $info = $null
  if (Test-Path (Join-Path $dir 'info.json')) { $info = [IO.File]::ReadAllText((Join-Path $dir 'info.json')) | ConvertFrom-Json }
  $consistent = (-not $info) -or [bool]$info.snapshot_consistent
  # 1) โครงสร้างไฟล์ dump อ่านได้
  foreach ($f in @('02_database.dump', '03_auth_data.dump')) {
    if (Test-Path (Join-Path $dir $f)) {
      $r = Invoke-Pg 'pg_restore' @('-l', (Join-Path $dir $f)) '' -AllowFail
      if ($r.Code -ne 0) { [void]$fail.Add("$f อ่านไม่ได้: $($r.Err.Trim())") }
    }
  }
  if ($fail.Count) { return ,$fail }
  # 2) จำนวนแถวในไฟล์ dump ตรงกับบัญชีรายการทุกตาราง
  $c = Get-CopyCounts (Join-Path $dir '02_database.dump') (Join-Path $dir '_check_db.tmp')
  $n = 0
  foreach ($p in $m.tables.PSObject.Properties) {
    $exp = [int64]$p.Value.rows; $got = [int64]0
    if ($c.ContainsKey($p.Name)) { $got = $c[$p.Name] } elseif ($exp -gt 0) { [void]$fail.Add("ไม่มีข้อมูลตาราง $($p.Name) ในไฟล์"); continue }
    if ($got -ne $exp) {
      if ($consistent) { [void]$fail.Add("ตาราง $($p.Name): ในไฟล์ $got แถว · ในฐานข้อมูล $exp แถว") } else { Warn "ตาราง $($p.Name): ในไฟล์ $got · บัญชีรายการ $exp (สำรองแบบไม่ล็อกจุดเวลา)" }
    }
    $n++
  }
  Ok ("ข้อมูลครบ {0} ตาราง (schema {1}) · จำนวนแถวในไฟล์ตรงกับฐานข้อมูล" -f $n, ($m.schemas -join ', '))
  $af = Join-Path $dir '03_auth_data.dump'
  if (Test-Path $af) {
    $ca = Get-CopyCounts $af (Join-Path $dir '_check_auth.tmp')
    foreach ($t in $AuthInclude) {
      $mp = $m.auth.PSObject.Properties[$t]
      if (-not $mp) { continue }
      $key = "auth.$t"; $got = [int64]0; if ($ca.ContainsKey($key)) { $got = $ca[$key] }
      if ($got -ne [int64]$mp.Value.rows) {
        if ($consistent) { [void]$fail.Add("Auth $t`: ในไฟล์ $got · ในฐานข้อมูล $($mp.Value.rows)") } else { Warn "Auth $t`: ในไฟล์ $got · บัญชีรายการ $($mp.Value.rows)" }
      }
    }
    if (-not $fail.Count) { Ok ("ข้อมูล Authentication: ผู้ใช้ {0} · identities {1} · MFA {2} · audit log {3}" -f (Get-AuthRows $m 'users'), (Get-AuthRows $m 'identities'), (Get-AuthRows $m 'mfa_factors'), (Get-AuthRows $m 'audit_log_entries')) }
  } else { Warn 'ไม่มีไฟล์ข้อมูล Authentication ในชุดนี้' }
  $fn = @($m.functions.PSObject.Properties).Count; $po = @($m.policies.PSObject.Properties).Count; $tg = @($m.triggers.PSObject.Properties).Count
  Ok ("โครงสร้าง: ฟังก์ชัน {0} · RLS Policy {1} · Trigger {2} · Constraint {3} · Index {4}" -f $fn, $po, $tg, @($m.constraints.PSObject.Properties).Count, @($m.indexes.PSObject.Properties).Count)
  $bk = @($m.tables.PSObject.Properties | Where-Object { $_.Name -like 'backup_v100.*' }).Count
  if ($bk -gt 0) { Ok "สำเนา backup_v100: $bk ตาราง" } else { Warn 'ไม่พบ schema backup_v100 ในฐานข้อมูล' }
  return ,$fail
}
function Get-AuthRows($m, [string]$t) { $p = $m.auth.PSObject.Properties[$t]; if ($p) { return $p.Value.rows } else { return '-' } }

# ───────────────────────── สำรองข้อมูล ─────────────────────────
function Get-BackupFolders {
  if (-not (Test-Path $D.Backups)) { return @() }
  return @(Get-ChildItem -Path $D.Backups -Directory | Where-Object { $_.Name -match '^\d{8}-\d{6}$' } | Sort-Object Name -Descending)
}

function Set-PrivateAcl([string]$path) {
  if (-not $OnWindows) { return }
  $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
  $out = & icacls $path /inheritance:r /grant:r "*${sid}:(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' /Q 2>&1
  if ($LASTEXITCODE -ne 0) { Warn "ตั้งสิทธิ์โฟลเดอร์ไม่สำเร็จ: $out" } else { Info "ตั้งสิทธิ์โฟลเดอร์ $path ให้เฉพาะผู้ใช้นี้ + SYSTEM + Administrators" }
}

function Initialize-Root {
  foreach ($k in @('Backups', 'Tools', 'Config', 'Logs', 'Tool', 'Reports')) { New-Item -ItemType Directory -Force -Path $D[$k] | Out-Null }
  Set-PrivateAcl $Root
}

function Set-FailFlag([string]$msg) {
  $msg = Protect-PgText $msg
  $st = [ordered]@{ last_failure = (Get-Date -Format 's'); last_failure_message = $msg; log = $script:LogFile }
  try { [IO.File]::WriteAllText((Join-Path $Root 'LAST_FAILURE.txt'), ($st | ConvertTo-Json), $Utf8NoBom) } catch { }
  if ($OnWindows) {
    try {
      $desk = [Environment]::GetFolderPath('Desktop')
      $txt = "การสำรองข้อมูล PK Smart Attendance ไม่สำเร็จ`r`nเวลา: $(Get-Date)`r`nสาเหตุ: $msg`r`nบันทึก: $($script:LogFile)`r`n`r`nวิธีแก้: ดับเบิลคลิก PKSA-Backup.cmd → เลือก 2 (สำรองข้อมูลตอนนี้) · ถ้ายังไม่สำเร็จ ส่งไฟล์บันทึกนี้ให้ผู้ดูแล (ไม่มีรหัสผ่านในไฟล์)`r`n"
      [IO.File]::WriteAllText((Join-Path $desk 'PKSA-สำรองข้อมูลไม่สำเร็จ.txt'), $txt, (New-Object System.Text.UTF8Encoding $true))
    } catch { }
  }
}
function Clear-FailFlag {
  Remove-Item -Force (Join-Path $Root 'LAST_FAILURE.txt') -ErrorAction SilentlyContinue
  if ($OnWindows) { try { Remove-Item -Force (Join-Path ([Environment]::GetFolderPath('Desktop')) 'PKSA-สำรองข้อมูลไม่สำเร็จ.txt') -ErrorAction SilentlyContinue } catch { } }
}

function Invoke-Backup {
  if ($IfDue) {
    $last = Get-BackupFolders | Select-Object -First 1
    if ($last -and ([datetime]::ParseExact($last.Name, 'yyyyMMdd-HHmmss', $null) -gt (Get-Date).AddHours(-20))) { Info "มีสำรองล่าสุด $($last.Name) แล้ว (ภายใน 20 ชั่วโมง) — ข้าม"; return }
  }
  Initialize-Root
  Step 'ตรวจการเข้ารหัสดิสก์ก่อนเขียนไฟล์สำรอง'
  Assert-EncryptionPolicy
  $c = Get-Connection
  Initialize-PgTools
  Step 'ตรวจการเชื่อมต่อฐานข้อมูล'
  $row = Invoke-Sql $c "select current_setting('server_version_num')::int / 10000 || '|' || current_setting('server_version') || '|' || coalesce(to_regclass('public.profiles')::text, '-')"
  $parts = $row.Split('|')
  if ($parts[2] -eq '-') { Stop-Pksa 'ฐานข้อมูลนี้ไม่มีตาราง public.profiles — ไม่ใช่ฐานข้อมูล PK Smart Attendance' }
  if ((Get-PgMajor 'pg_dump') -lt [int]$parts[0]) { Stop-Pksa "pg_dump เก่ากว่าเซิร์ฟเวอร์ ($($parts[1]))" }
  Ok ("เชื่อมต่อแล้ว · PostgreSQL {0} · {1}" -f $parts[1], $c.Host)

  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $work = Join-Path $D.Backups "$stamp.partial"
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  $h = $null
  try {
    $h = Start-SnapshotHolder $c
    $snapArgs = @()
    if ($h) { $snapArgs = @("--snapshot=$($h.Snapshot)"); Ok 'ล็อกจุดเวลาเดียวกันทุกไฟล์ (snapshot) แล้ว — ไม่กระทบการใช้งาน' }
    Step 'บันทึกบัญชีรายการ (จำนวนแถว/ลายนิ้วมือ ของทุกตาราง ฟังก์ชัน Policy Trigger สิทธิ์)'
    $mf = Join-Path $work '_manifest.sql'
    $pre = "begin transaction isolation level repeatable read, read only;`n"
    if ($h) { $pre += "set transaction snapshot '$($h.Snapshot)';`n" }
    [IO.File]::WriteAllText($mf, $pre + $SqlManifest + "`ncommit;`n", $Utf8NoBom)
    Invoke-Pg 'psql' @('-X', '-q', '-A', '-t', '-w', '-v', 'ON_ERROR_STOP=1', '-d', $c.Url, '-f', $mf, '-o', (Join-Path $work 'manifest.json')) $c.Password | Out-Null
    Remove-Item -Force $mf
    $m = [IO.File]::ReadAllText((Join-Path $work 'manifest.json')) | ConvertFrom-Json
    Ok ("ตาราง {0} · ฟังก์ชัน {1} · Policy {2} · ผู้ใช้ Auth {3}" -f @($m.tables.PSObject.Properties).Count, @($m.functions.PSObject.Properties).Count, @($m.policies.PSObject.Properties).Count, (Get-AuthRows $m 'users'))

    $schemaArgs = @(); foreach ($s in $m.schemas) { $schemaArgs += @('-n', $s) }
    Step 'สำรองโครงสร้าง + ข้อมูล (public, app, backup_v100) → 02_database.dump'
    Invoke-Pg 'pg_dump' (@('-w', '-d', $c.Url, '-Fc', '-Z', '6', '--no-publications', '--no-subscriptions', '-f', (Join-Path $work '02_database.dump')) + $snapArgs + $schemaArgs) $c.Password | Out-Null
    Step 'สำรองโครงสร้างแบบอ่านได้ → 01_schema.sql'
    Invoke-Pg 'pg_dump' (@('-w', '-d', $c.Url, '--schema-only', '--no-publications', '--no-subscriptions', '-f', (Join-Path $work '01_schema.sql')) + $snapArgs + $schemaArgs) $c.Password | Out-Null
    $authArgs = @()
    foreach ($t in $AuthInclude) {
      $p = $m.auth.PSObject.Properties[$t]
      if ($p -and $p.Value.readable) { $authArgs += @('-t', "auth.$t") } elseif ($p) { Warn "ไม่มีสิทธิ์อ่าน auth.$t" }
    }
    if ($authArgs.Count) {
      Step 'สำรองข้อมูลบัญชีผู้ใช้ (Authentication) → 03_auth_data.dump'
      Invoke-Pg 'pg_dump' (@('-w', '-d', $c.Url, '-Fc', '-Z', '6', '--data-only', '-f', (Join-Path $work '03_auth_data.dump')) + $snapArgs + $authArgs) $c.Password | Out-Null
    } else { Warn 'อ่านตาราง Authentication ไม่ได้ — ข้ามส่วนนี้' }
  } finally { Stop-SnapshotHolder $h }

  $sid = $null
  try { $sid = Get-ServerIdentity $c } catch { Warn 'อ่านรหัสประจำเซิร์ฟเวอร์ไม่ได้ (ใช้ตรวจปลายทางตอนทดสอบกู้คืน)' }
  $dumpVer = (Invoke-Pg 'pg_dump' @('--version') '').Out.Trim()
  $info = [ordered]@{
    tool_version = $ToolVersion; created_at = (Get-Date -Format 's'); host = $c.Host; project_ref = $c.Ref; server_version = $m.server_version; server_id = $sid
    pg_dump = $dumpVer; snapshot_consistent = [bool]$h; schemas = $m.schemas; auth_tables = $AuthInclude
    auth_not_included = @($m.auth.PSObject.Properties | Where-Object { $AuthInclude -notcontains $_.Name } | ForEach-Object { $_.Name })
    computer = [Environment]::MachineName
  }
  [IO.File]::WriteAllText((Join-Path $work 'info.json'), ($info | ConvertTo-Json), $Utf8NoBom)

  Step 'ตรวจความถูกต้องของไฟล์สำรอง'
  $fail = Test-BackupFolder $work
  if ($fail.Count) { $fail | ForEach-Object { Write-Log 'FAIL' $_ }; Stop-Pksa 'ไฟล์สำรองไม่สมบูรณ์ (ดูรายการด้านบน)' }
  $sums = Get-ChildItem -Path $work -File | Where-Object { $_.Name -ne 'SHA256SUMS.txt' } | Sort-Object Name | ForEach-Object { '{0}  {1}' -f (Get-FileHash -Algorithm SHA256 -Path $_.FullName).Hash.ToLower(), $_.Name }
  [IO.File]::WriteAllText((Join-Path $work 'SHA256SUMS.txt'), (($sums -join "`n") + "`n"), $Utf8NoBom)
  $final = Join-Path $D.Backups $stamp
  Rename-Item -Path $work -NewName $stamp
  $size = (Get-ChildItem -Path $final -File | Measure-Object -Property Length -Sum).Sum
  Ok ("สำรองข้อมูลสำเร็จ: {0} ({1:N1} MB)" -f $final, ($size / 1MB))

  # เก็บ 30 ชุดล่าสุด · ลบชุดที่ค้างไม่สมบูรณ์
  Get-BackupFolders | Select-Object -Skip $KeepBackups | ForEach-Object { Info "ลบชุดเก่า $($_.Name)"; Remove-Item -Recurse -Force $_.FullName }
  Get-ChildItem -Path $D.Backups -Directory -Filter '*.partial' | Where-Object { $_.FullName -ne $work -and $_.LastWriteTime -lt (Get-Date).AddHours(-6) } | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
  $st = [ordered]@{ last_success = (Get-Date -Format 's'); last_backup = $final; size_bytes = $size; tables = @($m.tables.PSObject.Properties).Count; auth_users = (Get-AuthRows $m 'users') }
  [IO.File]::WriteAllText((Join-Path $Root 'LAST_SUCCESS.json'), ($st | ConvertTo-Json), $Utf8NoBom)
  Clear-FailFlag
}

function Invoke-Verify {
  Initialize-PgTools
  $dir = $BackupDir
  if (-not $dir) { $l = Get-BackupFolders | Select-Object -First 1; if (-not $l) { Stop-Pksa 'ยังไม่มีไฟล์สำรอง' }; $dir = $l.FullName }
  Step "ตรวจไฟล์สำรอง $dir"
  $fail = Test-BackupFolder $dir -CheckHashes
  if ($fail.Count) { $fail | ForEach-Object { Write-Log 'FAIL' $_ }; Stop-Pksa 'ไฟล์สำรองไม่ผ่านการตรวจ' }
  Ok 'ไฟล์สำรองชุดนี้สมบูรณ์ ใช้กู้คืนได้'
}

# ───────────────────────── ทดสอบกู้คืน (ฐานข้อมูลแยก ห้าม Production) ─────────────────────────
function Compare-Manifest($a, $b) {
  $rows = New-Object System.Collections.ArrayList
  $skipAuth = @('sessions', 'refresh_tokens', 'mfa_challenges', 'mfa_amr_claims', 'one_time_tokens', 'flow_state', 'instances', 'schema_migrations')
  foreach ($cat in @('tables', 'functions', 'policies', 'rls', 'triggers', 'constraints', 'indexes', 'views', 'types', 'sequences')) {
    $pa = $a.$cat.PSObject.Properties; $pb = $b.$cat.PSObject.Properties
    $diff = @()
    foreach ($p in $pa) { $q = $pb[$p.Name]; if (-not $q -or (($q.Value | ConvertTo-Json -Compress) -ne ($p.Value | ConvertTo-Json -Compress))) { $diff += $p.Name } }
    foreach ($q in $pb) { if (-not $pa[$q.Name]) { $diff += "$($q.Name) (เกิน)" } }
    [void]$rows.Add([pscustomobject]@{ Item = $cat; Total = @($pa).Count; Diff = $diff })
  }
  $diff = @(); $n = 0
  foreach ($p in $a.auth.PSObject.Properties) {
    if ($AuthInclude -notcontains $p.Name) { continue }
    $n++; $q = $b.auth.PSObject.Properties[$p.Name]
    if (-not $q -or $q.Value.rows -ne $p.Value.rows -or $q.Value.id_md5 -ne $p.Value.id_md5) { $diff += $p.Name }
  }
  [void]$rows.Add([pscustomobject]@{ Item = 'auth'; Total = $n; Diff = $diff })
  $ka = @{}; foreach ($x in $a.acl) { $ka["$($x.t) $($x.o)"] = ($x.e | ConvertTo-Json -Compress) }
  $kb = @{}; foreach ($x in $b.acl) { $kb["$($x.t) $($x.o)"] = ($x.e | ConvertTo-Json -Compress) }
  $diff = @(); foreach ($k in $ka.Keys) { if ($ka[$k] -ne $kb[$k]) { $diff += $k } }; foreach ($k in $kb.Keys) { if (-not $ka.ContainsKey($k)) { $diff += "$k (เกิน)" } }
  [void]$rows.Add([pscustomobject]@{ Item = 'acl'; Total = $ka.Count; Diff = $diff })
  return $rows
}

# ───────────────────────── ตัวป้องกันปลายทางการกู้คืน (คำสั่งที่ 036/2569 ข้อ 4) ─────────────────────────
# ตรวจหลายชั้น ไม่ใช่เฉพาะชื่อฐานข้อมูล: (1) Project ID ใน URL/ชื่อผู้ใช้/โฮสต์ + Project ID ที่ผู้ใช้พิมพ์ยืนยัน
# (2) ที่อยู่ IP ของโฮสต์ (3) รหัสประจำเซิร์ฟเวอร์ (system identifier) เทียบกับต้นทาง/Production (4) ฐานปลายทางต้องว่าง
function Test-SupabaseHost([string]$h) { return ($h -match '(\.pooler\.supabase\.com|\.supabase\.co)$') }

function Get-TargetConnBlock($t, [string]$typedRef, $src) {
  $prod = $ProductionRef; $typedRef = ($typedRef + '').Trim().ToLower()
  foreach ($v in @($t.Url, $t.Ref, $t.User, $t.Host, $typedRef)) { if ($v -and ($v.ToLower()).Contains($prod)) { return "ปลายทางคือ Production ($prod)" } }
  if ($src -and $src.Host -eq $t.Host -and $src.Port -eq $t.Port -and $src.Db -eq $t.Db -and $src.User -eq $t.User) { return 'ปลายทางเป็นฐานข้อมูลเดียวกับต้นทาง (โฮสต์ พอร์ต ฐาน และผู้ใช้ตรงกัน)' }
  if (Test-SupabaseHost $t.Host) {
    if (-not $t.Ref) { return 'อ่าน Project ID ของปลายทางจาก Connection string ไม่ได้ — คัดลอก "Session pooler" จาก Project ทดสอบใหม่' }
    if ($typedRef -notmatch '^[a-z0-9]{20}$') { return 'ต้องพิมพ์ Project ID ของ Project ทดสอบ (ตัวอักษร 20 ตัว) เพื่อยืนยันปลายทาง' }
    if ($typedRef -ne $t.Ref) { return ("Project ID ที่พิมพ์ ({0}) ไม่ตรงกับ Connection string ({1})" -f $typedRef, $t.Ref) }
  }
  return ''
}

function Get-HostAddrs([string]$h) {
  try { return @([System.Net.Dns]::GetHostAddresses($h) | ForEach-Object { $_.IPAddressToString }) } catch { return @() }
}
function Test-AddrOverlap([string[]]$a, [string[]]$b) { return @($a | Where-Object { $_ -and ($b -contains $_) }).Count -gt 0 }

# รหัสประจำเซิร์ฟเวอร์ — อ่านอย่างเดียว ไม่มีข้อมูลบุคลากร: sys = system identifier ของคลัสเตอร์ (ถ้ามีสิทธิ์อ่าน) · pm = เวลาเริ่มเซิร์ฟเวอร์ + OID ฐาน
function Get-ServerIdentity($c) {
  $canSys = Invoke-Sql $c "select has_function_privilege('pg_control_system()', 'execute')::text"
  $sys = ''
  if ($canSys -eq 'true') { $sys = Invoke-Sql $c "select system_identifier::text || ':' || current_database() from pg_control_system()" }
  $pm = Invoke-Sql $c "select to_char(pg_postmaster_start_time() at time zone 'UTC', 'YYYYMMDDHH24MISSUS') || ':' || d.oid::text || ':' || d.datname from pg_database d where d.datname = current_database()"
  return [pscustomobject]@{ sys = $sys; pm = $pm }
}
function Test-SameServer($a, $b) {
  if (-not $a -or -not $b) { return $false }
  if ($a.sys -and $b.sys -and $a.sys -eq $b.sys) { return $true }
  return [bool]($a.pm -and $b.pm -and $a.pm -eq $b.pm)
}

function Invoke-RestoreTest {
  Initialize-Root
  Initialize-PgTools
  $dir = $BackupDir
  if (-not $dir) { $l = Get-BackupFolders | Select-Object -First 1; if (-not $l) { Stop-Pksa 'ยังไม่มีไฟล์สำรอง' }; $dir = $l.FullName }
  Step "ทดสอบกู้คืนจาก $dir"
  $fail = Test-BackupFolder $dir -CheckHashes
  if ($fail.Count) { $fail | ForEach-Object { Write-Log 'FAIL' $_ }; Stop-Pksa 'ไฟล์สำรองไม่ผ่านการตรวจ' }
  $typedRef = $env:PKSA_TARGET_REF
  if ($env:PKSA_TARGET_URL) { $t = ConvertFrom-ConnUri $env:PKSA_TARGET_URL; if ($env:PKSA_TARGET_PASSWORD) { $t.Password = $env:PKSA_TARGET_PASSWORD } }
  else {
    Write-Host 'ปลายทางต้องเป็นฐานข้อมูลทดสอบที่ว่าง เช่น Supabase Project ใหม่ (ห้ามใช้ Production)' -ForegroundColor Yellow
    $t = Read-ConnectionInteractive 'ฐานข้อมูลทดสอบ (ปลายทาง)'
    if (Test-SupabaseHost $t.Host) {
      Write-Host 'Project ID ดูได้จากแถบที่อยู่ของ Project ทดสอบ: supabase.com/dashboard/project/<Project ID>' -ForegroundColor White
      $typedRef = Read-Host 'พิมพ์ Project ID ของ Project ทดสอบ'
    }
  }
  Step 'ตรวจปลายทาง (ห้ามกู้คืนทับ Production)'
  $src = $null
  try { $src = Get-Connection } catch { Warn 'ไม่พบการเชื่อมต่อต้นทางที่บันทึกไว้ — ข้ามการเทียบกับต้นทางสด' }
  # ชั้นที่ 1: ข้อมูลการเชื่อมต่อ + Project ID ที่พิมพ์ยืนยัน (ยังไม่เชื่อมต่อ)
  $why = Get-TargetConnBlock $t $typedRef $src
  if ($why) { Stop-Pksa "$why — เครื่องมือนี้ไม่อนุญาตให้กู้คืนทับ Production หรือฐานต้นทาง" }
  Ok ('1) Project ID / โฮสต์ / ผู้ใช้ ไม่ใช่ Production' + $(if ($t.Ref) { " (ปลายทาง $($t.Ref))" } else { '' }))
  # ชั้นที่ 2: ที่อยู่ IP ต้องไม่ตรงกับเครื่องฐานข้อมูล Production (โฮสต์ตรง db.<ref>.supabase.co)
  $ta = @(Get-HostAddrs $t.Host)
  $pa = @(Get-HostAddrs "db.$ProductionRef.supabase.co")
  if (Test-AddrOverlap $ta $pa) { Stop-Pksa 'ที่อยู่ IP ของปลายทางตรงกับเครื่องฐานข้อมูล Production — ไม่อนุญาตให้กู้คืนทับ Production' }
  Ok ('2) ที่อยู่ IP ปลายทางไม่ตรงกับ Production' + $(if (-not $pa.Count) { ' (ไม่พบ IP ของ Production ใน DNS — ใช้ชั้นอื่นตัดสิน)' } else { '' }))
  # ชั้นที่ 3: รหัสประจำเซิร์ฟเวอร์ (อ่านอย่างเดียว) ต้องต่างจากต้นทางที่สำรองไว้และต้นทางสด
  $tid = Get-ServerIdentity $t
  $info = $null
  if (Test-Path (Join-Path $dir 'info.json')) { $info = [IO.File]::ReadAllText((Join-Path $dir 'info.json')) | ConvertFrom-Json }
  if ($info -and $info.server_id -and (Test-SameServer $tid $info.server_id)) { Stop-Pksa 'ปลายทางคือเซิร์ฟเวอร์/ฐานเดียวกับที่สำรองมา — ไม่อนุญาตให้กู้คืนทับ Production หรือฐานต้นทาง' }
  $live = $null
  if ($src) { try { $live = Get-ServerIdentity $src } catch { Warn 'อ่านรหัสเซิร์ฟเวอร์ของต้นทางสดไม่ได้ — ใช้รหัสในไฟล์สำรองแทน' } }
  if ($live -and (Test-SameServer $tid $live)) { Stop-Pksa 'ปลายทางคือเซิร์ฟเวอร์/ฐานเดียวกับต้นทาง (Production) — ไม่อนุญาตให้กู้คืนทับ Production หรือฐานต้นทาง' }
  if (-not ($info -and $info.server_id) -and -not $live) { Stop-Pksa 'ยืนยันไม่ได้ว่าปลายทางต่างจากต้นทาง (ไม่มีรหัสเซิร์ฟเวอร์ในไฟล์สำรองและอ่านจากต้นทางไม่ได้) — สำรองใหม่ด้วยเครื่องมือรุ่นนี้ก่อน' }
  Ok '3) รหัสประจำเซิร์ฟเวอร์ปลายทางต่างจากต้นทาง/Production'
  # ชั้นที่ 4: ปลายทางต้องว่าง (ไม่มีตาราง/สคีมาของระบบ และไม่มีบัญชีผู้ใช้)
  $empty = Invoke-Sql $t "select (to_regclass('public.profiles') is null and not exists (select 1 from pg_namespace where nspname in ('app', 'backup_v100')))::text"
  if ($empty -ne 'true') { Stop-Pksa 'ฐานปลายทางไม่ว่าง (มีตาราง/สคีมาของระบบอยู่แล้ว) — ใช้ฐานข้อมูลใหม่ที่ว่างเท่านั้น' }
  $noUsers = Invoke-Sql $t "select case when to_regclass('auth.users') is null then 'true' else (xpath('/row/n/text()', query_to_xml('select (not exists (select 1 from auth.users))::text as n', false, true, '')))[1]::text end"
  if ($noUsers -ne 'true') { Stop-Pksa 'ฐานปลายทางไม่ว่าง (มีบัญชีผู้ใช้อยู่แล้ว) — ใช้ฐานข้อมูลใหม่ที่ว่างเท่านั้น' }
  Ok '4) ฐานปลายทางว่าง'
  if ($env:PKSA_ASSUME_YES -ne '1') {
    $ans = Read-Host ("พิมพ์ RESTORE-TEST เพื่อยืนยันกู้คืนไปยัง {0}" -f $(if ($t.Ref) { "Project $($t.Ref)" } else { $t.Host }))
    if ($ans -ne 'RESTORE-TEST') { Stop-Pksa 'ยกเลิกโดยผู้ใช้' }
  }
  $m = [IO.File]::ReadAllText((Join-Path $dir 'manifest.json')) | ConvertFrom-Json
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $tmp = Join-Path $D.Reports "_restore-$stamp"
  New-Item -ItemType Directory -Force -Path $tmp | Out-Null
  try {
    Step '1/5 ติดตั้ง extension ที่จำเป็นในฐานปลายทาง'
    $ext = @()
    foreach ($p in $m.extensions.PSObject.Properties) {
      if ($p.Name -eq 'plpgsql') { continue }
      $sch = $p.Value.Split('@')[1]
      $ext += "begin execute format('create extension if not exists %I with schema %I', '$($p.Name)', '$sch'); exception when others then raise warning 'extension %: %', '$($p.Name)', sqlerrm; end;"
    }
    Invoke-Sql $t ("do `$x`$ begin " + ($ext -join ' ') + " end `$x`$;") | Out-Null
    $af = Join-Path $dir '03_auth_data.dump'
    if (Test-Path $af) {
      Step '2/5 กู้ข้อมูลบัญชีผู้ใช้ (Authentication)'
      Invoke-Pg 'pg_restore' @('-w', '-d', $t.Url, '--data-only', '--single-transaction', '--exit-on-error', $af) $t.Password | Out-Null
    }
    Step '3/5 กู้โครงสร้าง + ข้อมูล (public, app, backup_v100)'
    $list = Join-Path $tmp 'toc.list'
    Invoke-Pg 'pg_restore' @('-l', '-f', $list, (Join-Path $dir '02_database.dump')) '' | Out-Null
    $keep = [IO.File]::ReadAllLines($list, $Utf8NoBom) | Where-Object { $_ -notmatch '^\d+; \d+ \d+ (SCHEMA - public |COMMENT - SCHEMA public )' }
    [IO.File]::WriteAllLines($list, [string[]]$keep, $Utf8NoBom)
    Invoke-Pg 'pg_restore' @('-w', '-d', $t.Url, '-L', $list, '--no-owner', '--no-privileges', '--single-transaction', '--exit-on-error', (Join-Path $dir '02_database.dump')) $t.Password | Out-Null
    Step '4/5 ปรับสิทธิ์ให้ตรงกับสำเนาทุกวัตถุ (ปิดสิทธิ์อัตโนมัติของ Supabase ที่เกินมา)'
    $aclJson = $m.acl | ConvertTo-Json -Depth 6 -Compress
    $aclFile = Join-Path $tmp 'acl.sql'
    [IO.File]::WriteAllText($aclFile, "select 1 from (select set_config('pksa.acl', `$pksa_acl`$" + $aclJson + "`$pksa_acl`$, false)) x;`n" + $SqlAclSync, $Utf8NoBom)
    Invoke-Pg 'psql' @('-X', '-q', '-A', '-t', '-w', '-v', 'ON_ERROR_STOP=1', '-d', $t.Url, '-f', $aclFile) $t.Password | Out-Null
    Step '5/5 เทียบฐานที่กู้คืนกับบัญชีรายการของสำเนา'
    $mf = Join-Path $tmp 'manifest.sql'
    [IO.File]::WriteAllText($mf, $SqlManifest, $Utf8NoBom)
    Invoke-Pg 'psql' @('-X', '-q', '-A', '-t', '-w', '-v', 'ON_ERROR_STOP=1', '-d', $t.Url, '-f', $mf, '-o', (Join-Path $tmp 'target.json')) $t.Password | Out-Null
    $b = [IO.File]::ReadAllText((Join-Path $tmp 'target.json')) | ConvertFrom-Json
  } finally { }
  $rows = Compare-Manifest $m $b
  $names = @{ tables = 'ข้อมูลตาราง (จำนวนแถว + md5 ทุกแถว)'; functions = 'ฟังก์ชัน (source + SECURITY DEFINER/search_path/owner)'; policies = 'RLS Policies'; rls = 'สถานะเปิด RLS'
    triggers = 'Triggers'; constraints = 'Constraints'; indexes = 'Indexes'; views = 'Views'; types = 'Types/Enums'; sequences = 'Sequences (ค่าล่าสุด)'; auth = 'ข้อมูล Authentication (จำนวน + ID)'; acl = 'สิทธิ์ GRANT/REVOKE' }
  $lines = @("รายงานทดสอบกู้คืน PK Smart Attendance — $(Get-Date -Format 's')", "สำเนา: $dir", "ปลายทาง: $($t.Host)$(if ($t.Ref) { " · Project $($t.Ref)" }) (PostgreSQL $($b.server_version))", 'PASS ด่านป้องกัน Production 4 ชั้น: Project ID · ที่อยู่ IP · รหัสประจำเซิร์ฟเวอร์ · ฐานปลายทางว่าง', '')
  $allOk = $true
  foreach ($r in $rows) {
    $ok = ($r.Diff.Count -eq 0); if (-not $ok) { $allOk = $false }
    $line = '{0} {1}: {2} รายการ{3}' -f $(if ($ok) { 'PASS' } else { 'FAIL' }), $names[$r.Item], $r.Total, $(if ($ok) { '' } else { ' · ต่าง: ' + (($r.Diff | Select-Object -First 10) -join ', ') })
    $lines += $line
    if ($ok) { Ok $line } else { Write-Log 'FAIL' $line }
  }
  $lines += ''; $lines += $(if ($allOk) { 'ผลรวม: PASS — กู้คืนได้ครบถ้วนตรงกับสำเนา' } else { 'ผลรวม: FAIL' })
  $rep = Join-Path $D.Reports "restore-test-$stamp.txt"
  [IO.File]::WriteAllLines($rep, [string[]]$lines, (New-Object System.Text.UTF8Encoding $true))
  Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
  Info "รายงาน: $rep"
  if (-not $allOk) { Stop-Pksa 'ผลทดสอบกู้คืนไม่ตรงกับสำเนา' }
  Ok 'ทดสอบกู้คืนผ่านทุกหมวด'
}

# ───────────────────────── ตั้งเวลาอัตโนมัติ ─────────────────────────
function Install-SelfCopy {
  New-Item -ItemType Directory -Force -Path $D.Tool | Out-Null
  $text = $null
  if ($env:PKSA_SELF -and (Test-Path $env:PKSA_SELF)) {
    $all = [IO.File]::ReadAllText($env:PKSA_SELF, $Utf8NoBom)
    $i = $all.IndexOf('#PKSA-SCRIPT-START'); if ($i -ge 0) { $text = $all.Substring($i) }
    $cmdCopy = Join-Path $Root 'PKSA-Backup.cmd'
    if ($env:PKSA_SELF -ne $cmdCopy) { Copy-Item -Force $env:PKSA_SELF $cmdCopy -ErrorAction SilentlyContinue }
    if ($OnWindows) {
      try { Unblock-File -Path $cmdCopy -ErrorAction SilentlyContinue } catch { }
      try {
        $lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'PKSA-Backup.lnk'
        $ws = New-Object -ComObject WScript.Shell
        $sc = $ws.CreateShortcut($lnk); $sc.TargetPath = $cmdCopy; $sc.WorkingDirectory = $Root
        $sc.Description = 'เครื่องมือสำรองข้อมูล PK Smart Attendance'; $sc.Save()
        Info "สร้างทางลัด $lnk"
      } catch { Info ('สร้างทางลัดบนเดสก์ท็อปไม่ได้: ' + $_.Exception.Message) }
    }
  } elseif ($PSCommandPath) { $text = [IO.File]::ReadAllText($PSCommandPath, $Utf8NoBom) }
  if (-not $text) { Stop-Pksa 'คัดลอกตัวโปรแกรมไม่ได้' }
  $dest = Join-Path $D.Tool 'pksa-backup.ps1'
  [IO.File]::WriteAllText($dest, $text, (New-Object System.Text.UTF8Encoding $true))
  return $dest
}

function Register-BackupTask([string]$name) {
  if (-not $OnWindows) { Stop-Pksa 'ตั้งเวลาอัตโนมัติรองรับเฉพาะ Windows' }
  $ps1 = Install-SelfCopy
  $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
  $arg = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File "{0}" -Mode backup -Quiet -IfDue' -f $ps1
  $action = New-ScheduledTaskAction -Execute $ps -Argument $arg
  $t1 = New-ScheduledTaskTrigger -Daily -At '12:17'
  $t2 = New-ScheduledTaskTrigger -AtLogOn -User ([Security.Principal.WindowsIdentity]::GetCurrent().Name)
  $t2.Delay = 'PT20M'
  $triggers = @($t1, $t2)
  $set = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 2) -MultipleInstances IgnoreNew
  $pr = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
  $desc = 'สำรองฐานข้อมูล PK Smart Attendance (Supabase) ไว้ในเครื่องนี้ วันละครั้ง — สร้างโดย PKSA-Backup.cmd'
  try {
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $triggers -Settings $set -Principal $pr -Description $desc -Force | Out-Null
    Ok "ตั้งเวลาสำรองอัตโนมัติแล้ว: ทุกวัน 12:17 และ 20 นาทีหลังเข้าสู่ระบบ (สูงสุดวันละ 1 ชุด · ถ้าปิดเครื่องอยู่จะทำเมื่อเปิดเครื่อง)"
  } catch {
    Info ('ตั้งเวลาแบบหลังเข้าสู่ระบบไม่ได้ (' + $_.Exception.Message.Trim() + ') — ใช้แบบรายวันอย่างเดียว')
    Register-ScheduledTask -TaskName $name -Action $action -Trigger @($t1) -Settings $set -Principal $pr -Description $desc -Force | Out-Null
    Ok "ตั้งเวลาสำรองอัตโนมัติแล้ว: ทุกวัน 12:17 (ถ้าปิดเครื่องอยู่จะทำเมื่อเปิดเครื่อง)"
  }
}

function Show-Status {
  $l = Get-BackupFolders
  Write-Host ''
  Write-Host '─── สถานะการสำรองข้อมูล ───' -ForegroundColor White
  Write-Host ("โฟลเดอร์: {0}" -f $Root)
  if (Test-Path (Join-Path $D.Config 'connection.json')) { $cfg = [IO.File]::ReadAllText((Join-Path $D.Config 'connection.json')) | ConvertFrom-Json; Write-Host ("เชื่อมต่อ: Project {0} · {1}" -f $cfg.project_ref, (ConvertFrom-ConnUri $cfg.url).Host) } else { Write-Host 'เชื่อมต่อ: ยังไม่ตั้งค่า' -ForegroundColor Yellow }
  if ($l.Count) {
    $size = (Get-ChildItem -Path $D.Backups -Recurse -File | Measure-Object -Property Length -Sum).Sum
    Write-Host ("ชุดสำรอง: {0} ชุด ({1:N1} MB) · ล่าสุด {2}" -f $l.Count, ($size / 1MB), $l[0].Name)
  } else { Write-Host 'ชุดสำรอง: ยังไม่มี' -ForegroundColor Yellow }
  $exc = Get-EncryptionException
  if ($exc) { Write-Host ("มาตรการทดแทนการเข้ารหัส: อนุมัติโดย {0} · หมดอายุ {1}" -f $exc.approved_by, $exc.expires_at) -ForegroundColor Yellow }
  if (Test-Path (Join-Path $Root 'LAST_FAILURE.txt')) { Write-Host ('ล้มเหลวครั้งล่าสุด: ' + [IO.File]::ReadAllText((Join-Path $Root 'LAST_FAILURE.txt'))) -ForegroundColor Red }
  if ($OnWindows) {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($task) { $ti = $task | Get-ScheduledTaskInfo; Write-Host ("ตั้งเวลาอัตโนมัติ: เปิดอยู่ · ครั้งถัดไป {0} · ผลครั้งก่อน {1}" -f $ti.NextRunTime, $ti.LastTaskResult) } else { Write-Host 'ตั้งเวลาอัตโนมัติ: ยังไม่ตั้ง' -ForegroundColor Yellow }
  }
}

# ───────────────────────── ตั้งค่าครั้งแรก ─────────────────────────
# ───────────────────────── นโยบายการเข้ารหัสดิสก์ (คำสั่งที่ 028/2569 ข้อ 3) ─────────────────────────
# ไฟล์สำรองมีข้อมูลส่วนบุคคล: สำรองจริงได้เฉพาะเมื่อไดรฟ์เข้ารหัส หรือเจ้าของโครงการบันทึกมาตรการทดแทนที่ยังไม่หมดอายุ
# สถานะ: on / off / unknown (ตรวจไม่ได้ = ถือว่าไม่ผ่าน)
function Get-DiskEncryptionState {
  if ($env:PKSA_TEST_DISK_STATE -and $Mode -eq 'selftest') { return $env:PKSA_TEST_DISK_STATE }
  try {
    $drive = [IO.Path]::GetPathRoot($Root)
    $v = (New-Object -ComObject Shell.Application).NameSpace($drive).Self.ExtendedProperty('System.Volume.BitLockerProtection')
    if ($v -eq 1 -or $v -eq 3) { return 'on' }
    if ($v -eq 2) { return 'off' }
  } catch { }
  return 'unknown'
}

function Get-EncryptionException {
  $f = Join-Path $D.Config 'encryption-exception.json'
  if (-not (Test-Path $f)) { return $null }
  try { return ([IO.File]::ReadAllText($f) | ConvertFrom-Json) } catch { return $null }
}

# ตัดสินแบบไม่มีผลข้างเคียง (ทดสอบได้): คืนค่า @{ Allow; Reason }
function Test-EncryptionPolicy([string]$State, $Exc, [datetime]$Now, [string]$Machine, [string]$User) {
  if ($State -eq 'on') { return @{ Allow = $true; Reason = 'ไดรฟ์เข้ารหัสแล้ว' } }
  $why = $(if ($State -eq 'off') { 'ไดรฟ์ยังไม่ได้เข้ารหัส' } else { 'ตรวจสถานะการเข้ารหัสไดรฟ์ไม่ได้' })
  if (-not $Exc) { return @{ Allow = $false; Reason = $why } }
  try {
  $exp = [datetime]::MinValue
  if (-not [datetime]::TryParse([string]$Exc.expires_at, [ref]$exp)) { return @{ Allow = $false; Reason = "$why · มาตรการทดแทนไม่สมบูรณ์" } }
  if ($Exc.machine -ne $Machine -or $Exc.windows_user -ne $User) { return @{ Allow = $false; Reason = "$why · มาตรการทดแทนเป็นของเครื่องหรือบัญชีอื่น" } }
  if ($Now -gt $exp) { return @{ Allow = $false; Reason = "$why · มาตรการทดแทนหมดอายุแล้ว ($($Exc.expires_at))" } }
  if (([datetime]$exp - [datetime]$Exc.approved_at).TotalDays -gt ($ExceptionMaxDays + 1)) { return @{ Allow = $false; Reason = "$why · มาตรการทดแทนมีอายุเกิน $ExceptionMaxDays วัน" } }
  if (-not $Exc.approved_by -or -not $Exc.measures) { return @{ Allow = $false; Reason = "$why · มาตรการทดแทนไม่สมบูรณ์" } }
  return @{ Allow = $true; Reason = "$why · ใช้มาตรการทดแทนที่ $($Exc.approved_by) อนุมัติ (หมดอายุ $($Exc.expires_at))" }
  } catch { return @{ Allow = $false; Reason = "$why · มาตรการทดแทนไม่สมบูรณ์" } }
}

function Assert-EncryptionPolicy {
  if ($Root -match '(?i)\\OneDrive|\\Dropbox|\\Google Drive') { Stop-Pksa "โฟลเดอร์ $Root อยู่ในโฟลเดอร์ซิงก์คลาวด์ — ไฟล์สำรองจะถูกส่งออกนอกเครื่อง ให้ใช้ C:\PKSA-Backup" }
  if (-not $OnWindows) { Info 'ไม่ใช่ Windows (ใช้ใน CI) — ข้ามการตรวจการเข้ารหัสดิสก์'; return }
  $d = Test-EncryptionPolicy (Get-DiskEncryptionState) (Get-EncryptionException) (Get-Date) ([Environment]::MachineName) ([Environment]::UserName)
  if ($d.Allow) { if ($d.Reason -match 'มาตรการทดแทน') { Warn $d.Reason } else { Ok $d.Reason }; return }
  Stop-Pksa ("หยุดสำรองข้อมูลเพื่อความปลอดภัย: {0} — ไฟล์สำรองมีข้อมูลส่วนบุคคล · วิธีแก้: เปิด Settings → Privacy & security → Device encryption (หรือ BitLocker) แล้วลองใหม่ · ถ้าเปิดไม่ได้ ให้เจ้าของโครงการบันทึกมาตรการทดแทนที่เมนู 7" -f $d.Reason)
}

function Invoke-EncryptionException {
  Initialize-Root
  $state = Get-DiskEncryptionState
  if ($state -eq 'on') { Ok 'ไดรฟ์เข้ารหัสแล้ว ไม่ต้องใช้มาตรการทดแทน'; return }
  Write-Host ''
  Write-Host '═══ บันทึกมาตรการทดแทน (ใช้เมื่อเปิดการเข้ารหัสดิสก์ไม่ได้เท่านั้น) ═══' -ForegroundColor Yellow
  Write-Host ("ใช้ได้ {0} วัน เฉพาะเครื่องนี้และบัญชี Windows นี้ · ต้องได้รับอนุมัติจากเจ้าของโครงการ" -f $ExceptionMaxDays)
  if ($env:PKSA_ASSUME_YES -eq '1' -and $env:PKSA_EXCEPTION_BY -and $env:PKSA_EXCEPTION_MEASURES) {
    $by = $env:PKSA_EXCEPTION_BY; $measures = $env:PKSA_EXCEPTION_MEASURES
  } else {
    $by = (Read-Host 'ชื่อ-ตำแหน่ง ผู้อนุมัติ (เจ้าของโครงการ)').Trim()
    $measures = (Read-Host 'มาตรการทดแทน เช่น เครื่องอยู่ในห้องล็อก ไม่นำออกนอกสำนักงาน มีรหัสผ่าน Windows').Trim()
    $ans = Read-Host 'พิมพ์ ยอมรับความเสี่ยง เพื่อยืนยัน'
    if ($ans -ne 'ยอมรับความเสี่ยง') { Stop-Pksa 'ยกเลิกโดยผู้ใช้' }
  }
  if ($by.Length -lt 3 -or $measures.Length -lt 10) { Stop-Pksa 'ข้อมูลไม่ครบ (ต้องระบุผู้อนุมัติ และมาตรการทดแทนอย่างน้อย 10 ตัวอักษร)' }
  $now = Get-Date
  $rec = [ordered]@{ approved_by = $by; measures = $measures; disk_state = $state; approved_at = $now.ToString('s'); expires_at = $now.AddDays($ExceptionMaxDays).ToString('s'); machine = [Environment]::MachineName; windows_user = [Environment]::UserName; tool_version = $ToolVersion }
  New-Item -ItemType Directory -Force -Path $D.Config | Out-Null
  [IO.File]::WriteAllText((Join-Path $D.Config 'encryption-exception.json'), ($rec | ConvertTo-Json), $Utf8NoBom)
  Warn ("บันทึกมาตรการทดแทนแล้ว · ผู้อนุมัติ {0} · หมดอายุ {1} · ควรเปิดการเข้ารหัสดิสก์ให้เร็วที่สุด" -f $by, $rec.expires_at)
}

function Invoke-RevokeException {
  Remove-Item -Force (Join-Path $D.Config 'encryption-exception.json') -ErrorAction SilentlyContinue
  Ok 'ยกเลิกมาตรการทดแทนแล้ว'
}

function Invoke-Setup {
  Write-Host ''
  Write-Host '═══ ตั้งค่าเครื่องมือสำรองข้อมูล PK Smart Attendance (ครั้งแรก) ═══' -ForegroundColor White
  Write-Host 'ต้องเตรียม: Connection string แบบ "Session pooler" และรหัสผ่านฐานข้อมูล (ดูคู่มือ BACKUP_GUIDE ขั้นที่ 2)'
  Step '1/5 สร้างโฟลเดอร์เก็บสำรองแบบส่วนตัว'
  Initialize-Root
  Ok "โฟลเดอร์ $Root (เข้าถึงได้เฉพาะบัญชี Windows นี้และผู้ดูแลเครื่อง)"
  Assert-EncryptionPolicy
  Step '2/5 เตรียมเครื่องมือ PostgreSQL'
  Initialize-PgTools
  Step '3/5 เชื่อมต่อฐานข้อมูล Supabase'
  for ($i = 1; $i -le 3; $i++) {
    try {
      $c = Read-ConnectionInteractive 'Supabase (Session pooler)'
      Test-SupabaseUri $c
      $r = Invoke-Sql $c "select coalesce(to_regclass('public.profiles')::text, '-') || '|' || current_setting('server_version')"
      if ($r.StartsWith('-|')) { Stop-Pksa 'เชื่อมต่อได้ แต่ไม่ใช่ฐานข้อมูล PK Smart Attendance' }
      Ok ("เชื่อมต่อสำเร็จ (PostgreSQL {0})" -f $r.Split('|')[1])
      break
    } catch {
      Write-Log 'FAIL' $_.Exception.Message
      if ($_.Exception.Message -match 'password authentication failed') { Warn 'รหัสผ่านไม่ถูกต้อง — ถ้าจำไม่ได้ ให้ตั้งใหม่ที่ Supabase → Project Settings → Database → Reset database password (คู่มือขั้นที่ 2)' }
      if ($i -eq 3) { throw }
      Warn 'ลองใหม่อีกครั้ง'
    }
  }
  Save-Connection $c
  if ($NoSchedule) { Info 'ข้ามการตั้งเวลา (-NoSchedule)' } else { Step '4/5 ตั้งเวลาสำรองอัตโนมัติ'; Register-BackupTask $TaskName }
  Step '5/5 สำรองข้อมูลครั้งแรก'
  Invoke-Backup
  Write-Host ''
  Ok 'ตั้งค่าเสร็จสมบูรณ์ — ต่อไปเครื่องจะสำรองให้อัตโนมัติวันละครั้ง'
  try { Start-Process explorer.exe $D.Backups } catch { }
}

function Invoke-Forget {
  if ($OnWindows) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue }
  Remove-Item -Force (Join-Path $D.Config 'secret.dpapi'), (Join-Path $D.Config 'connection.json') -ErrorAction SilentlyContinue
  Ok 'ยกเลิกตั้งเวลา และลบรหัสผ่านที่เก็บไว้แล้ว (ไฟล์สำรองเดิมยังอยู่ ลบเองได้ที่โฟลเดอร์ backups)'
}

# ───────────────────────── ทดสอบตัวเอง (ใช้ใน CI บน Windows) ─────────────────────────
function Invoke-SelfTest {
  $bad = 0
  $cases = @(@('abc', 'abc'), @('a b', '"a b"'), @('C:\x y\', '"C:\x y\\"'), @('say "hi"', '"say \"hi\""'), @('', '""'), @('ก ข', '"ก ข"'))
  foreach ($cs in $cases) { if ((ConvertTo-Arg $cs[0]) -ne $cs[1]) { Write-Log 'FAIL' "ConvertTo-Arg [$($cs[0])] → [$(ConvertTo-Arg $cs[0])]"; $bad++ } }
  Ok 'การส่งพารามิเตอร์ (มีช่องว่าง/อักษรไทย/เครื่องหมายคำพูด)'
  $u = ConvertFrom-ConnUri 'postgresql://postgres.ldtzsacbkaoolyyvfyhw:[YOUR-PASSWORD]@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres'
  if ($u.Ref -ne 'ldtzsacbkaoolyyvfyhw' -or $u.Password -ne '' -or $u.Url -notmatch 'sslmode=require' -or $u.Url -match 'YOUR-PASSWORD') { Write-Log 'FAIL' "แยก Connection string: $($u.Url)"; $bad++ } else { Ok 'แยก Connection string (Session pooler) และตัดรหัสผ่านออก' }
  $u2 = ConvertFrom-ConnUri 'postgresql://postgres.abcdefghijklmnopqrst:p%40ss%20w@aws-0-x.pooler.supabase.com:5432/postgres'
  if ($u2.Password -ne 'p@ss w' -or $u2.Url -match 'p%40ss') { Write-Log 'FAIL' 'ถอดรหัสผ่านใน URI'; $bad++ } else { Ok 'รหัสผ่านใน URI ถูกถอดและไม่อยู่ใน URL ที่บันทึก' }
  try { Test-SupabaseUri (ConvertFrom-ConnUri 'postgresql://postgres.abcdefghijklmnopqrst:x@aws-0-x.pooler.supabase.com:6543/postgres'); Write-Log 'FAIL' 'ไม่ปฏิเสธพอร์ต 6543'; $bad++ } catch { Ok 'ปฏิเสธ Transaction pooler (6543)' }
  # ตัวป้องกันปลายทางการกู้คืน (คำสั่งที่ 036/2569 ข้อ 4)
  $P = $ProductionRef; $T = 'abcdefghijklmnopqrst'
  $pool = 'aws-0-ap-southeast-1.pooler.supabase.com'
  $srcC = ConvertFrom-ConnUri "postgresql://postgres.$P@${pool}:5432/postgres"
  $guard = @(
    @("postgresql://postgres.$P@${pool}:5432/postgres", $T, $true, 'ชื่อผู้ใช้ pooler เป็นของ Production'),
    @("postgresql://postgres@db.$P.supabase.co:5432/postgres", '', $true, 'โฮสต์ตรงของ Production'),
    @("postgresql://postgres:x@db.$P.supabase.co:5432/app_restore", '', $true, 'Production แม้เปลี่ยนชื่อฐาน'),
    @("postgresql://postgres.$T@${pool}:5432/postgres", $P, $true, 'พิมพ์ Project ID ของ Production'),
    @("postgresql://postgres.$T@${pool}:5432/postgres", '', $true, 'ไม่พิมพ์ Project ID'),
    @("postgresql://postgres.$T@${pool}:5432/postgres", 'zzzzzzzzzzzzzzzzzzzz', $true, 'Project ID ที่พิมพ์ไม่ตรงกับ Connection string'),
    @("postgresql://postgres@${pool}:5432/postgres", $T, $true, 'pooler ที่ไม่มี Project ID ในชื่อผู้ใช้'),
    @("postgresql://postgres.$T@${pool}:5432/postgres", $T.ToUpper(), $false, 'Project ทดสอบ ภูมิภาคเดียวกับ Production (โฮสต์ pooler เดียวกัน)'),
    @('postgresql://postgres@127.0.0.1:5432/pksa_tgt', '', $false, 'ฐานทดสอบในเครื่อง')
  )
  foreach ($g in $guard) {
    $why = Get-TargetConnBlock (ConvertFrom-ConnUri $g[0]) $g[1] $srcC
    if ([bool]$why -ne $g[2]) { Write-Log 'FAIL' ("ด่านปลายทาง: {0} → {1}" -f $g[3], $(if ($why) { $why } else { 'ผ่าน' })); $bad++ } else { Ok ("ด่านปลายทาง: {0} → {1}" -f $g[3], $(if ($g[2]) { 'หยุด' } else { 'ผ่าน' })) }
  }
  $ipOk = (Test-AddrOverlap @('2406:da18::1', '10.0.0.1') @('2406:da18::1')) -and -not (Test-AddrOverlap @('10.0.0.2') @('2406:da18::1')) -and -not (Test-AddrOverlap @() @())
  if (-not $ipOk) { Write-Log 'FAIL' 'ด่าน IP'; $bad++ } else { Ok 'ด่าน IP: ตรวจพบ IP ซ้ำกับ Production / ไม่ตรง → ผ่าน' }
  $a1 = [pscustomobject]@{ sys = '7300000000000000001:postgres'; pm = '20261201000000000000:5:postgres' }
  $sameOk = (Test-SameServer $a1 ([pscustomobject]@{ sys = '7300000000000000001:postgres'; pm = 'x' })) -and (Test-SameServer $a1 ([pscustomobject]@{ sys = ''; pm = $a1.pm })) -and
    -not (Test-SameServer $a1 ([pscustomobject]@{ sys = '7300000000000000002:postgres'; pm = 'y' })) -and -not (Test-SameServer $a1 $null)
  if (-not $sameOk) { Write-Log 'FAIL' 'ด่านรหัสเซิร์ฟเวอร์'; $bad++ } else { Ok 'ด่านรหัสประจำเซิร์ฟเวอร์: เซิร์ฟเวอร์เดียวกัน → หยุด / ต่างกัน → ผ่าน' }
  $leak = @(
    @(('ERROR:  duplicate key value violates unique constraint "profiles_email_key"' + "`n" + 'DETAIL:  Key (email)=(somchai@example.go.th) already exists.'), 'somchai'),
    @('DETAIL:  Key (first_name, last_name)=(สมชาย, ใจดี) conflicts with existing key (x).', 'สมชาย'),
    @('CONTEXT:  COPY profiles, line 3: "x	สมชาย	ใจดี"', 'สมชาย'),
    @('DETAIL:  Failing row contains (1, สมชาย, 13.88, 100.41).', '13.88'),
    @('ERROR:  invalid input syntax for type uuid: "สมชาย ใจดี"', 'สมชาย'),
    @('connection string postgresql://postgres.abcdefghijklmnopqrst:Sup3r-Secret@aws-0-x.pooler.supabase.com:5432/postgres', 'Sup3r-Secret'),
    @('connection string postgresql://postgres.abcdefghijklmnopqrst@aws-0-x.pooler.supabase.com:5432/postgres?sslmode=require', 'postgresql://postgres.'),
    @('host=x password=Sup3r-Secret user=y', 'Sup3r-Secret'),
    @('token: sbp_0123456789abcdef0123456789abcdef', 'sbp_0123'),
    @('Authorization eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', 'eyJhbGci'),
    @('เลขประจำตัว 1103700123456', '1103700123456')
  )
  $miss = @(); $k = 0; foreach ($lc in $leak) { $k++; $o = Protect-PgText $lc[0]; if ($o.Contains($lc[1])) { $miss += "กรณีที่ $k" } }
  if ((Protect-PgText 'ERROR: duplicate key value violates unique constraint "profiles_email_key"') -notmatch 'profiles_email_key') { $miss += 'ชื่อ constraint หาย' }
  if ($miss.Count) { Write-Log 'FAIL' ("ตัดข้อมูลลับ/ข้อมูลส่วนบุคคลไม่ครบ: {0}" -f ($miss -join ', ')); $bad++ } else { Ok ("ข้อความใน log ไม่มีข้อมูลบุคลากร รหัสผ่าน Token หรือ Connection string ({0} กรณี)" -f $leak.Count) }
  $now = [datetime]'2026-12-08T10:00:00'; $mc = 'PC1'; $us = 'owner'
  $okExc = [pscustomobject]@{ approved_by = 'ผอ. ทดสอบ'; measures = 'เครื่องอยู่ในห้องล็อก ไม่นำออกนอกสำนักงาน'; approved_at = '2026-12-01T10:00:00'; expires_at = '2026-12-31T10:00:00'; machine = 'PC1'; windows_user = 'owner' }
  $policy = @(
    @('on', $null, $true, 'ไดรฟ์เข้ารหัส'),
    @('off', $null, $false, 'ไม่เข้ารหัส ไม่มีมาตรการทดแทน → หยุด'),
    @('unknown', $null, $false, 'ตรวจไม่ได้ → หยุด'),
    @('off', $okExc, $true, 'มีมาตรการทดแทนที่ยังไม่หมดอายุ'),
    @('off', ([pscustomobject]@{ approved_by = 'ผอ.'; measures = 'เครื่องอยู่ในห้องล็อก'; approved_at = '2026-10-01T10:00:00'; expires_at = '2026-10-31T10:00:00'; machine = 'PC1'; windows_user = 'owner' }), $false, 'มาตรการทดแทนหมดอายุ → หยุด'),
    @('off', ([pscustomobject]@{ approved_by = 'ผอ.'; measures = 'เครื่องอยู่ในห้องล็อก'; approved_at = '2026-12-01T10:00:00'; expires_at = '2026-12-31T10:00:00'; machine = 'PC2'; windows_user = 'owner' }), $false, 'มาตรการทดแทนของเครื่องอื่น → หยุด'),
    @('off', ([pscustomobject]@{ approved_by = 'ผอ.'; measures = 'เครื่องอยู่ในห้องล็อก'; approved_at = '2026-12-01T10:00:00'; expires_at = '2027-12-01T10:00:00'; machine = 'PC1'; windows_user = 'owner' }), $false, 'มาตรการทดแทนอายุเกินกำหนด → หยุด'),
    @('off', ([pscustomobject]@{ approved_by = 'ผอ.' }), $false, 'มาตรการทดแทนไม่ครบ → หยุด')
  )
  foreach ($pc in $policy) { $r = Test-EncryptionPolicy $pc[0] $pc[1] $now $mc $us; if ($r.Allow -ne $pc[2]) { Write-Log 'FAIL' ("นโยบายการเข้ารหัส: {0}" -f $pc[3]); $bad++ } else { Ok ("นโยบายการเข้ารหัส: {0}" -f $pc[3]) } }
  Initialize-PgTools
  foreach ($e in @('pg_dump', 'pg_restore', 'psql')) { Ok ("{0}: {1}" -f $e, (Invoke-Pg $e @('--version') '').Out.Trim()) }
  if ($OnWindows) {
    $sec = ConvertTo-SecureString -String 'ทดสอบ-Secret-123' -AsPlainText -Force
    $enc = ConvertFrom-SecureString -SecureString $sec
    if ((ConvertTo-Plain (ConvertTo-SecureString -String $enc)) -ne 'ทดสอบ-Secret-123' -or $enc -match 'Secret') { Write-Log 'FAIL' 'DPAPI'; $bad++ } else { Ok 'เข้ารหัส/ถอดรหัส DPAPI (ข้อความเข้ารหัสไม่มีรหัสผ่านเดิม)' }
    $real = Get-DiskEncryptionState
    Ok "อ่านสถานะการเข้ารหัสไดรฟ์ของเครื่องนี้ได้: $real" 
    Initialize-Root
    $acl = (Get-Acl $Root).Access | ForEach-Object { $_.IdentityReference.Value }
    if ($acl -match 'Users$|Everyone|Authenticated Users') { Write-Log 'FAIL' ("ACL ยังมีผู้อื่น: " + ($acl -join ', ')); $bad++ } else { Ok ('สิทธิ์โฟลเดอร์: ' + ($acl -join ', ')) }
    $name = 'PKSA Backup selftest'
    Register-BackupTask $name
    $task = Get-ScheduledTask -TaskName $name
    if (-not $task -or $task.Actions[0].Arguments -notmatch '-Mode backup -Quiet -IfDue') { Write-Log 'FAIL' 'ตั้งเวลา'; $bad++ } else { Ok ('Scheduled Task: ' + $task.Actions[0].Execute + ' ' + $task.Actions[0].Arguments) }
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    $copy = Join-Path $D.Tool 'pksa-backup.ps1'
    $tok = $null; $errs = $null
    [void][System.Management.Automation.Language.Parser]::ParseFile($copy, [ref]$tok, [ref]$errs)
    if ($errs.Count) { Write-Log 'FAIL' ('สำเนาตัวโปรแกรมแยกวิเคราะห์ไม่ผ่าน: ' + $errs[0].Message); $bad++ } else { Ok 'สำเนาตัวโปรแกรมสำหรับตั้งเวลา (UTF-8 BOM) แยกวิเคราะห์ผ่านบน PowerShell นี้' }
  }
  if ($BackupDir) { Invoke-Verify }
  if ($bad) { Stop-Pksa "selftest ไม่ผ่าน $bad รายการ" }
  Ok 'selftest ผ่านทั้งหมด'
}

# ───────────────────────── เมนู ─────────────────────────
function Show-Menu {
  while ($true) {
    Show-Status
    Write-Host ''
    Write-Host '  1  ตั้งค่าครั้งแรก / ตั้งค่าใหม่ (เชื่อมต่อ + ตั้งเวลาอัตโนมัติ + สำรองทันที)'
    Write-Host '  2  สำรองข้อมูลตอนนี้'
    Write-Host '  3  ตรวจไฟล์สำรองล่าสุด'
    Write-Host '  4  เปิดโฟลเดอร์ไฟล์สำรอง'
    Write-Host '  5  ทดสอบกู้คืนไปยังฐานข้อมูลทดสอบ (ไม่ใช่ Production)'
    Write-Host '  6  ยกเลิกตั้งเวลาและลบรหัสผ่านที่เก็บไว้'
    Write-Host '  7  บันทึกมาตรการทดแทน (เฉพาะเมื่อเปิดการเข้ารหัสดิสก์ไม่ได้ · ต้องได้รับอนุมัติ)'
    Write-Host '  0  ออก'
    $ch = Read-Host 'เลือก'
    $map = @{ '1' = 'setup'; '2' = 'backup'; '3' = 'verify'; '5' = 'restore-test'; '6' = 'forget'; '7' = 'encryption-exception' }
    if ($ch -eq '0' -or $ch -eq '') { return }
    if ($ch -eq '4') { if ($OnWindows) { New-Item -ItemType Directory -Force -Path $D.Backups | Out-Null; Start-Process explorer.exe $D.Backups }; continue }
    if ($map.ContainsKey($ch)) { Invoke-Mode $map[$ch] | Out-Null }
  }
}

function Invoke-Mode([string]$m) {
  Start-Log $m
  try {
    switch ($m) {
      'setup' { Invoke-Setup }
      'backup' { Invoke-Backup }
      'verify' { Invoke-Verify }
      'restore-test' { Invoke-RestoreTest }
      'status' { Show-Status }
      'schedule' { Register-BackupTask $TaskName }
      'unschedule' { if ($OnWindows) { Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false; Ok 'ยกเลิกตั้งเวลาแล้ว' } }
      'forget' { Invoke-Forget }
      'selftest' { Invoke-SelfTest }
      'encryption-exception' { Invoke-EncryptionException }
      'revoke-exception' { Invoke-RevokeException }
    }
    return $true
  } catch {
    $msg = $_.Exception.Message
    Write-Log 'FAIL' $msg
    Info ("บันทึก: {0}" -f $script:LogFile)
    if ($m -eq 'backup') { Set-FailFlag $msg }
    return $false
  }
}

if ($Mode -eq '' -or $Mode -eq 'menu') {
  if (-not (Test-Path (Join-Path $D.Config 'connection.json')) -and -not $env:PKSA_DB_URL -and $Mode -eq '') { [void](Invoke-Mode 'setup') }
  Show-Menu
  exit 0
}
if (Invoke-Mode $Mode) { exit 0 } else { exit 1 }
