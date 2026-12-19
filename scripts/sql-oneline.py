# สร้างไฟล์ SQL บรรทัดเดียว (ไม่มีคอมเมนต์) สำหรับคัดลอกจากมือถือ — กันปัญหาขึ้นบรรทัดหายแล้วทั้งไฟล์กลายเป็นคอมเมนต์
# ใช้: python3 scripts/sql-oneline.py <in.sql> <out.sql>
import sys, re
def minify(s):
    out=[]; i=0; n=len(s); ws=False
    def emit(t):
        nonlocal ws
        if ws and out and not out[-1].endswith(' '): out.append(' ')
        ws=False; out.append(t)
    while i<n:
        c=s[i]
        if s.startswith('--',i):
            j=s.find('\n',i); i=n if j<0 else j; ws=True; continue
        if s.startswith('/*',i):
            j=s.find('*/',i); assert j>=0; i=j+2; ws=True; continue
        if c in ' \t\r\n': ws=True; i+=1; continue
        if c=="'" or c=='"':
            j=i+1
            while True:
                k=s.find(c,j); assert k>=0, 'unterminated'
                if k+1<n and s[k+1]==c: j=k+2; continue
                break
            emit(s[i:k+1]); i=k+1; continue
        emit(c); i+=1
    return ''.join(out).strip()+'\n'
src=open(sys.argv[1]).read(); m=minify(src)
assert '\n' not in m.strip()
open(sys.argv[2],'w').write(m)
