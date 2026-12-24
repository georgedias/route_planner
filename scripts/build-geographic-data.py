"""Build versioned ERP same-origin static assets from the approved upstream ZIP.
No external Python modules; no simplification or rounding of source coordinates.
"""
import argparse
import hashlib
import json
import math
import shutil
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = '2026f'
SHA = '2d160501c844d382233f30b0cd0db2533fe17f93a118a3d38959fe73e3ac20c3'
SOURCE = 'https://github.com/evansiroky/timezone-boundary-builder/releases/download/2026f/timezones.geojson.zip'
LICENSE_SHA = '064dbcd9fdd0ffdf36742c40718a23596be8a51838cb43b397f45d383ba42440'
MANIFEST_SHA = 'fb980fb10dbf9f19f406328b16abe8e0ff50a8d11a9fd0949b6ae81f8176c772'
NOTICE = ('Timezone Boundary Builder 2026f, Evan Siroky and OpenStreetMap contributors.\n'
          'Source: ' + SOURCE + '\n'
          'Data licensed under ODbL 1.0: https://opendatacommons.org/licenses/odbl/1-0/\n'
          'ERP reorganizes the original polygons by IANA zone and adds a spatial index; coordinates are not simplified.\n'
          'OpenStreetMap attribution: https://www.openstreetmap.org/copyright\n'
          'Original source SHA-256: ' + SHA + '\n')

def digest(p):
    with p.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def cell(x, limit, count):
    return min(count-1, max(0, math.floor((x+limit)/5)))

def cells(b):
    # Include the cell on either side of an exact tile boundary. The tiny halo
    # is conservative; it does not alter the source geometry.
    return [f'{x}:{y}' for x in range(cell(b[0]-1e-8,180,72),cell(b[2]+1e-8,180,72)+1)
            for y in range(cell(b[1]-1e-8,90,36),cell(b[3]+1e-8,90,36)+1)]

def json_bytes(x):
    return json.dumps(x, separators=(',', ':'), ensure_ascii=True, allow_nan=False).encode()

def build(archive, out):
    if digest(archive) != SHA:
        raise ValueError('Archive checksum mismatch; use approved 2026f comprehensive land ZIP')
    license_path = ROOT/'data/planning-geography/ODbL-1.0'
    if digest(license_path) != LICENSE_SHA:
        raise ValueError('Upstream data license checksum mismatch')
    if out.exists():
        raise ValueError('Output already exists; remove or rename generated directory before rebuilding')
    with zipfile.ZipFile(archive) as z:
        assert z.namelist() == ['combined.json']
        data = json.load(z.open('combined.json'))
    assert data['type'] == 'FeatureCollection' and len(data['features']) == 419
    out.parent.mkdir(parents=True, exist_ok=True)
    temp = Path(tempfile.mkdtemp(prefix='.geography-', dir=out.parent))
    try:
        manifest = dict(schemaVersion=1,dataVersion=VERSION,license='ODbL-1.0',sourceSha256=SHA,cellDegrees=5,zones={},cells={})
        polygons = 0
        for i,f in enumerate(sorted(data['features'],key=lambda f:f['properties']['tzid'])):
            tz = f['properties']['tzid']; g=f['geometry']; kind=g['type']
            assert kind in ('Polygon','MultiPolygon')
            ps = [g['coordinates']] if kind=='Polygon' else g['coordinates']
            assert tz not in manifest['zones']
            zone_id=f'z{i:03d}'
            bboxes=[]
            for p in ps:
                assert p and all(len(r)>=4 and r[0]==r[-1] for r in p)
                b=[180,90,-180,-90]
                for r in p:
                    for x,y in r:
                        assert math.isfinite(x) and math.isfinite(y) and -180<=x<=180 and -90<=y<=90
                        b=[min(b[0],x),min(b[1],y),max(b[2],x),max(b[3],y)]
                bboxes.append(b); polygons+=1
                for c in cells(b):
                    manifest['cells'].setdefault(c,set()).add(zone_id)
            content=json_bytes(dict(zoneId=tz,polygons=ps,bboxes=bboxes))
            (temp/f'{zone_id}.json').write_bytes(content)
            manifest['zones'][zone_id]=dict(zoneId=tz,bytes=len(content),sha256=hashlib.sha256(content).hexdigest())
        assert polygons == 1217
        manifest['cells']={k:sorted(v) for k,v in sorted(manifest['cells'].items())}
        (temp/'manifest.json').write_bytes(json_bytes(manifest))
        if digest(temp/'manifest.json') != MANIFEST_SHA:
            raise ValueError('Generated manifest checksum mismatch; check generator/runtime reproducibility')
        shutil.copyfile(license_path,temp/'ODbL-1.0')
        (temp/'NOTICE.txt').write_text(NOTICE,encoding='utf8')
        temp.rename(out)
        print(f'Generated {len(manifest["zones"])} zones, {polygons} polygons, {len(manifest["cells"])} nonempty cells; {sum(p.stat().st_size for p in out.iterdir()):,} bytes')
    finally:
        if temp.exists(): shutil.rmtree(temp)

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('archive',type=Path)
    p.add_argument('--output',type=Path,default=ROOT/'apps/web/public/planning-geography')
    a=p.parse_args()
    build(a.archive,a.output)
