#!/usr/bin/env python3
"""สร้างเครื่องมือสำรองข้อมูลสำหรับ Windows จาก tools/backup/src

ผลลัพธ์ (ห้ามแก้ด้วยมือ — CI ตรวจว่าตรงกับ src):
  tools/backup/PKSA-Backup.cmd   ไฟล์เดียว ดับเบิลคลิกได้ (ส่วนหัว batch + สคริปต์ PowerShell) · UTF-8 ไม่มี BOM · CRLF
  tools/backup/pksa-backup.ps1   สคริปต์ PowerShell เดียวกัน (UTF-8 มี BOM · CRLF) สำหรับผู้ดูแล/CI
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'tools' / 'backup' / 'src'
OUT = ROOT / 'tools' / 'backup'
VERSION = '1.0.0'

HEADER = r'''<# : PKSA-Backup.cmd - PK Smart Attendance database backup tool (double-click to run)
@echo off
setlocal
chcp 65001 >nul
set "PKSA_SELF=%~f0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$t=[IO.File]::ReadAllText($env:PKSA_SELF,[Text.Encoding]::UTF8); $i=$t.IndexOf('#PKSA-'+'SCRIPT-START'); & ([ScriptBlock]::Create($t.Substring($i)))" %*
set "rc=%errorlevel%"
if "%~1"=="" pause
exit /b %rc%
#>
'''


def main():
    ps = (SRC / 'pksa-backup.ps1').read_text(encoding='utf-8')
    for marker, f in (('#@SQL_MANIFEST@', 'manifest.sql'), ('#@SQL_ACL_SYNC@', 'acl_sync.sql')):
        sql = (SRC / f).read_text(encoding='utf-8').rstrip('\n')
        assert not any(l.startswith("'@") for l in sql.splitlines()), f
        assert ps.count(marker) == 1, marker
        ps = ps.replace(marker, sql)
    assert ps.count('@TOOL_VERSION@') == 1
    ps = ps.replace('@TOOL_VERSION@', VERSION)
    assert ps.startswith('#PKSA-SCRIPT-START')
    crlf = lambda s: s.replace('\r\n', '\n').replace('\n', '\r\n')
    (OUT / 'pksa-backup.ps1').write_bytes(b'\xef\xbb\xbf' + crlf(ps).encode('utf-8'))
    (OUT / 'PKSA-Backup.cmd').write_bytes(crlf(HEADER + ps).encode('utf-8'))
    print(f'PKSA-Backup.cmd · pksa-backup.ps1 รุ่น {VERSION} ({len(ps.splitlines())} บรรทัด)')


if __name__ == '__main__':
    main()
