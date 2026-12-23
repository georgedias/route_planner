"""Regenerate the committed bounded civil-time table using pinned IANA archives.
Maintenance only: Linux/POSIX, Python 3.12+, make and a C compiler.
Normal Windows application builds and tests do not require these tools.
"""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import tarfile
import tempfile
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
VERSION = '2026f'
DATA_SHA = '01b4a91cec5167ed48c11e8ab78f2048cead78ce94b0cafcad0ae8c5a3044d3d'
CODE_SHA = '5a18da01393679ef2559214dc687563f7f3d05691f6f58b7fbc0166f3e796cd6'
GEO_SHA = '2584551f8c9af23a19bc8b197bf46ad458d9fa8c78d4df056f0408c67fd315ff'
START, END = 946684800, 4102444800
FILES = ['africa','antarctica','asia','australasia','europe','northamerica','southamerica','etcetera','backward']

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def require(condition, message):
    if not condition: raise ValueError(message)

def checked(path, sha):
    require(digest(path)==sha, 'Pinned source checksum mismatch: '+str(path))

def block(b, h, width):
    require(b[h:h+4]==b'TZif' and b[h+4:h+5] in (b'2',b'3',b'4'),'Unsupported TZif')
    g,s,l,t,ty,c=struct.unpack_from('>6I',b,h+20)
    require(l==0,'Leap-second TZif is not supported')
    pos=h+44
    ts=struct.unpack_from('>'+('q' if width==8 else 'i')*t,b,pos)
    pos+=t*width
    indices=b[pos:pos+t];pos+=t
    offsets=[struct.unpack_from('>iBB',b,pos+6*i)[0] for i in range(ty)]
    end=pos+6*ty+c+(width+4)*l+s+g
    return end,ts,indices,offsets

def table(path):
    b=path.read_bytes()
    h,*_=block(b,0,4)
    end,ts,ids,offsets=block(b,h,8)
    require(b[end:]==b'\n\n' and ts[0]==START and ts[-1]==END,'Missing finite horizon sentinels or unexpected POSIX tail')
    out=[];previous=None
    for t,i in zip(ts,ids):
        if t==END: break
        off=offsets[i]
        require(START<=t<END and t%60==0 and off%60==0 and -720<=off//60<=840,'Non-minute-aligned transition or offset')
        if previous is None: out.append(off//60)
        elif off!=previous:out.extend((t,off//60))
        previous=off
    require(len(out)%2==1,'Invalid offset table')
    # Independent standard-library TZif reader checks every transition on both sides
    # (including same-offset metadata changes), and both finite horizon endpoints.
    with path.open('rb') as f: oracle=ZoneInfo.from_file(f)
    def actual(t):
        return int(dt.datetime.fromtimestamp(t,dt.timezone.utc).astimezone(oracle).utcoffset().total_seconds())
    for i,t in enumerate(ts[:-1]):
        require(actual(t)==offsets[ids[i]],'TZif oracle disagreement at transition')
        if i:require(actual(t-1)==offsets[ids[i-1]],'TZif oracle disagreement before transition')
    require(actual(END-1)==previous,'TZif oracle disagreement at upper horizon')
    return out

def generate(data,code,geo,output):
    for p,s in [(data,DATA_SHA),(code,CODE_SHA),(geo,GEO_SHA)]:checked(p,s)
    names=json.loads(geo.read_text(encoding='utf8'))
    require(len(names)==419 and len(set(names))==419,'Unexpected geographic name inventory')
    with tempfile.TemporaryDirectory() as folder:
        tmp=Path(folder);src=tmp/'src';src.mkdir();dest=tmp/'zones';dest.mkdir()
        for archive in (data,code):
            with tarfile.open(archive) as tar:tar.extractall(src,filter='data')
        require((src/'version').read_text().strip()==VERSION,'Compiler source version mismatch')
        env=dict(os.environ,LC_ALL='C')
        subprocess.run(['make','zic'],cwd=src,env=env,check=True)
        compiler=src/'zic'
        subprocess.run([str(compiler),'-b','fat','-r',f'@{START}/@{END}','-d',str(dest),*FILES],cwd=src,env=env,check=True)
        rules=[];dedup={};zones={}
        for p in sorted(dest.rglob('*')):
            if not p.is_file():continue
            name=p.relative_to(dest).as_posix()
            values=table(p);key=tuple(values)
            if key not in dedup:
                dedup[key]=len(rules);rules.append(values)
            zones[name]=dedup[key]
        require(len(zones)==597 and all(n in zones for n in names),'Geographic zone coverage mismatch')
        result=dict(schemaVersion=1,dataVersion=VERSION,dataSha256=DATA_SHA,codeSha256=CODE_SHA,geographicNamesSha256=GEO_SHA,startEpochSec=START,endEpochSec=END,zones=zones,rules=rules,geographicNames=names)
        payload=(json.dumps(result,ensure_ascii=True,separators=(',',':'),sort_keys=True)+'\n').encode()
        output.write_bytes(payload)
        print(f'{len(zones)} zone identifiers; {len(rules)} unique offset tables; {len(names)} geographic identifiers covered; {len(payload):,} bytes; SHA-256 {digest(output)}')

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('tzdata',type=Path);ap.add_argument('tzcode',type=Path);ap.add_argument('geographic_names',type=Path)
    ap.add_argument('--output',type=Path,default=ROOT/'apps/web/src/services/planning/ianaRules2026f.json')
    a=ap.parse_args()
    generate(a.tzdata,a.tzcode,a.geographic_names,a.output)
