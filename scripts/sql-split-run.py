# ใช้: PGHOST=… python3 -I scripts/sql-split-run.py <db> <file.sql> — ใช้ทดสอบชุด ops ว่าไม่พึ่งสถานะข้ามคำสั่ง (ตารางชั่วคราว/ธุรกรรม)
# จำลอง SQL Editor แบบแย่ที่สุด: แยกทีละคำสั่ง และรันแต่ละคำสั่งในการเชื่อมต่อใหม่ (เช่น ผ่าน connection pooler)
import sys, subprocess, re
s = open(sys.argv[2]).read(); db = sys.argv[1]
out=[]; i=0; cur=''; n=len(s)
while i<n:
    c=s[i]
    if c=="'" :
        j=i+1
        while True:
            k=s.index("'",j)
            if k+1<n and s[k+1]=="'": j=k+2; continue
            break
        cur+=s[i:k+1]; i=k+1; continue
    m=re.match(r'\$[A-Za-z_]*\$', s[i:])
    if m:
        tag=m.group(0); k=s.index(tag,i+len(tag)); cur+=s[i:k+len(tag)]; i=k+len(tag); continue
    if c==';':
        if cur.strip(): out.append(cur.strip())
        cur=''; i+=1; continue
    cur+=c; i+=1
if cur.strip(): out.append(cur.strip())
for st in out:
    r=subprocess.run(['psql','-X','-At','-F',' | ','-d',db,'-c',st],capture_output=True,text=True)
    msg=(r.stdout+r.stderr).strip()
    msg='\n'.join(l for l in msg.splitlines() if not l.startswith(('NOTICE','WARNING','DETAIL','HINT')) and l not in ('DO','BEGIN','COMMIT','ALTER TYPE','CREATE SCHEMA','REVOKE','CREATE FUNCTION','DROP TRIGGER','CREATE TRIGGER','DROP SCHEMA','SELECT 1','SELECT 2','CREATE TABLE'))
    if msg: print(msg)
