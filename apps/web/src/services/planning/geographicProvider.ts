import type { PlanningPosition } from '../../types/route'
import type { GeographicZoneLookup } from './geographicTime.ts'
import { validPosition, validZone } from './constraintValidation.ts'
import { sphericalArc } from './sphericalArc.ts'

export const GEOGRAPHIC_VERSION = '2026f'
const MANIFEST_SHA = 'fb980fb10dbf9f19f406328b16abe8e0ff50a8d11a9fd0949b6ae81f8176c772'
export const GEOGRAPHIC_SOURCE_SHA = '2d160501c844d382233f30b0cd0db2533fe17f93a118a3d38959fe73e3ac20c3'
type Box = readonly [number, number, number, number]
type Ring = readonly PlanningPosition[]
type Polygon = readonly Ring[]
type Entry = { zoneId: string; bytes: number; sha256: string }
type Manifest = { schemaVersion: 1; dataVersion: string; license: string; sourceSha256: string; cellDegrees: 5; zones: Record<string, Entry>; cells: Record<string, string[]> }
type IndexedRing = { points: Ring; rows: Map<number, number[]> }
type IndexedPolygon = { box: Box; rings: IndexedRing[] }
type IndexedZone = { id: string; polygons: IndexedPolygon[] }
export type GeographicAssetReader = (file: string, maxBytes: number, signal?: AbortSignal) => Promise<Uint8Array>
export type SegmentZone = { status: 'constant'; zoneId: string } | { status: 'boundary' | 'unresolved'; reason: string }
export interface RouteGeographicProvider extends GeographicZoneLookup {
  readonly loadedBytes: number
  readonly loadedZones: number
  /** Straight longitude/latitude segment only; not a certificate for a great-circle arc. */
  inspectLinearSegment(a: PlanningPosition, b: PlanningPosition): SegmentZone
  /** Conservative minor-arc envelope; boundary means possible contact, not a proven crossing. */
  inspectGeodesicSegment(a: PlanningPosition, b: PlanningPosition): SegmentZone
}
const EPS = 1e-8
const MAX_POINTS = 100001, MAX_CELLS = 1024, MAX_LOADED_ZONES = 128, MAX_BYTES = 96 * 1024 * 1024
const idPattern = /^z\d{3}$/
const hashPattern = /^[a-f0-9]{64}$/
const cell = (v: number, limit: number, count: number) => Math.min(count - 1, Math.max(0, Math.floor((v + limit) / 5)))
const pointBox = (p: PlanningPosition): Box => [p[0], p[1], p[0], p[1]]
const boxOf = (a: PlanningPosition, b: PlanningPosition): Box => [Math.min(a[0],b[0]), Math.min(a[1],b[1]), Math.max(a[0],b[0]), Math.max(a[1],b[1])]
function keys(b: Box): string[] {
  const result: string[] = []
  for(let x=cell(b[0]-EPS,180,72); x<=cell(b[2]+EPS,180,72); x++)
    for(let y=cell(b[1]-EPS,90,36); y<=cell(b[3]+EPS,90,36); y++) result.push(x+':'+y)
  return result
}
const overlaps = (a: Box, b: Box) => a[0]<=b[2]+EPS && a[2]>=b[0]-EPS && a[1]<=b[3]+EPS && a[3]>=b[1]-EPS
const seam = (p: PlanningPosition) => Math.abs(p[0])>=180-EPS || Math.abs(p[1])>=90-EPS
const checkAbort = (s?: AbortSignal) => { if(s?.aborted) throw new Error('Geographic preparation cancelled') }
const object = (v: unknown): v is Record<string, unknown> => v!==null && typeof v==='object' && !Array.isArray(v)
function parse(bytes: Uint8Array): unknown { return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes)) }
function validateManifest(raw: unknown): Manifest {
  if(!object(raw)||raw.schemaVersion!==1||raw.dataVersion!==GEOGRAPHIC_VERSION||raw.sourceSha256!==GEOGRAPHIC_SOURCE_SHA||raw.license!=='ODbL-1.0'||raw.cellDegrees!==5||!object(raw.zones)||!object(raw.cells)) throw new Error('Invalid geographic manifest')
  const zones=Object.entries(raw.zones)
  if(zones.length!==419) throw new Error('Unexpected geographic zone inventory')
  const names=new Set<string>()
  for(const [id,e] of zones){
    if(!idPattern.test(id)||!object(e)||typeof e.zoneId!=='string'||!/^[A-Za-z][A-Za-z0-9_+\/-]{0,90}$/.test(e.zoneId)||names.has(e.zoneId)||typeof e.bytes!=='number'||!Number.isSafeInteger(e.bytes)||e.bytes<=0||e.bytes>MAX_BYTES||typeof e.sha256!=='string'||!hashPattern.test(e.sha256)) throw new Error('Invalid geographic zone entry')
    names.add(e.zoneId)
  }
  for(const [key,ids] of Object.entries(raw.cells)){
    if(!/^(0|[1-9]\d?):(0|[1-9]\d?)$/.test(key)||Number(key.split(':')[0])>=72||Number(key.split(':')[1])>=36||!Array.isArray(ids)||!ids.length||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||!Object.hasOwn(raw.zones as object,id)))throw new Error('Invalid geographic cell entry')
  }
  return raw as unknown as Manifest
}
const row = (lat: number) => Math.floor((lat+90)*4)
function indexRing(points: Ring): IndexedRing {
  const rows=new Map<number,number[]>()
  for(let i=1;i<points.length;i++){
    const a=points[i-1],b=points[i]
    for(let y=row(Math.min(a[1],b[1])-EPS);y<=row(Math.max(a[1],b[1])+EPS);y++){
      let list=rows.get(y); if(!list){list=[];rows.set(y,list)} list.push(i)
    }
  }
  return {points,rows}
}
function zoneFrom(raw: unknown, expected: Entry): IndexedZone {
  if(!object(raw)||raw.zoneId!==expected.zoneId||!Array.isArray(raw.polygons)||!Array.isArray(raw.bboxes)||raw.polygons.length!==raw.bboxes.length||!raw.polygons.length) throw new Error('Invalid geographic polygon asset')
  const polygons=raw.polygons.map((p: unknown,i: number): IndexedPolygon=>{
    const b=(raw.bboxes as unknown[])[i]
    if(!Array.isArray(b)||b.length!==4||!b.every(Number.isFinite)||!Array.isArray(p)||!p.length)throw new Error('Invalid geographic polygon')
    const actual=[180,90,-180,-90]
    const rings=p.map((r: unknown): IndexedRing=>{
      if(!Array.isArray(r)||r.length<4||!r.every(validPosition)||r[0][0]!==r[r.length-1][0]||r[0][1]!==r[r.length-1][1])throw new Error('Invalid geographic ring')
      for(const point of r){actual[0]=Math.min(actual[0],point[0]);actual[1]=Math.min(actual[1],point[1]);actual[2]=Math.max(actual[2],point[0]);actual[3]=Math.max(actual[3],point[1])}
      return indexRing(r as Ring)
    })
    if(b.some((x,j)=>x!==actual[j]))throw new Error('Incorrect polygon bounds')
    return {box:b as unknown as Box,rings}
  })
  return {id:expected.zoneId,polygons}
}
function orient(a: PlanningPosition,b: PlanningPosition,p: PlanningPosition): number { return (b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]) }
function onEdge(a: PlanningPosition,b: PlanningPosition,p: PlanningPosition): boolean {
  return overlaps(boxOf(a,b),pointBox(p)) && Math.abs(orient(a,b,p))<=EPS*Math.max(EPS,Math.hypot(b[0]-a[0],b[1]-a[1]))
}
function ringLocation(r: IndexedRing,p: PlanningPosition): 0|1|2 {
  let inside=false
  for(const i of r.rows.get(row(p[1]))??[]){
    const a=r.points[i-1],b=r.points[i]
    if(onEdge(a,b,p))return 2
    if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside
  }
  return inside?1:0
}
function polygonLocation(poly: IndexedPolygon,p: PlanningPosition): 0|1|2 {
  if(!overlaps(poly.box,pointBox(p)))return 0
  const outer=ringLocation(poly.rings[0],p)
  if(outer!==1)return outer
  for(const hole of poly.rings.slice(1)){const h=ringLocation(hole,p);if(h===2)return 2;if(h===1)return 0}
  return 1
}
function touches(a: PlanningPosition,b: PlanningPosition,c: PlanningPosition,d: PlanningPosition): boolean {
  if(!overlaps(boxOf(a,b),boxOf(c,d)))return false
  if(onEdge(a,b,c)||onEdge(a,b,d)||onEdge(c,d,a)||onEdge(c,d,b))return true
  return (orient(a,b,c)>0)!==(orient(a,b,d)>0)&&(orient(c,d,a)>0)!==(orient(c,d,b)>0)
}
function intersects(poly: IndexedPolygon,a: PlanningPosition,b: PlanningPosition): boolean {
  const box=boxOf(a,b)
  if(!overlaps(poly.box,box))return false
  for(const r of poly.rings){
    const seen=new Set<number>()
    for(let y=row(box[1]-EPS);y<=row(box[3]+EPS);y++)for(const i of r.rows.get(y)??[]){
      if(!seen.has(i)){seen.add(i);if(touches(a,b,r.points[i-1],r.points[i]))return true}
    }
  }
  return false
}
// An edge-box overlap is deliberately sufficient to withhold a constant-zone
// certificate. It includes holes and enclosed polygon boundaries, not just
// edges that intersect the chord. Subdivision tightens the envelope.
function boundaryInBox(poly:IndexedPolygon,box:Box):boolean {
  if(!overlaps(poly.box,box))return false
  for(const r of poly.rings){
    const seen=new Set<number>()
    for(let y=row(box[1]-EPS);y<=row(box[3]+EPS);y++)for(const i of r.rows.get(y)??[]){
      if(seen.has(i))continue
      seen.add(i)
      if(overlaps(boxOf(r.points[i-1],r.points[i]),box))return true
    }
  }
  return false
}
async function sha(data: Uint8Array): Promise<string> {
  // Copy to a guaranteed ArrayBuffer (also compatible with Node Buffer inputs).
  const bytes=new Uint8Array(data)
  const hash=await globalThis.crypto.subtle.digest('SHA-256',bytes.buffer)
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}
/** Load only zones touching the route's cells before worker computation.
 * No network I/O occurs in lookup or inspection; unknown/unloaded cells fail closed.
 */
export async function prepareRouteGeography(route: readonly PlanningPosition[],read: GeographicAssetReader,signal?: AbortSignal): Promise<RouteGeographicProvider> {
  checkAbort(signal)
  if(!Array.isArray(route)||!route.length||route.length>MAX_POINTS||!route.every(validPosition))throw new Error('Invalid geographic route')
  const points=route.map(p=>[p[0],p[1]] as PlanningPosition)
  const required=new Set<string>()
  const add=(b:Box)=>{for(const k of keys(b)){required.add(k);if(required.size>MAX_CELLS)throw new Error('Geographic route cell budget exceeded')}}
  for(let i=0;i<points.length;i++){
    const p=points[i];add(pointBox(p))
    if(i&&Math.abs(p[0]-points[i-1][0])<=180)add(boxOf(points[i-1],p))
    if(i)for(const envelope of sphericalArc(points[i-1],p)?.boxes()??[])add(envelope)
    // The split date-line envelopes load candidates, but seam contact itself
    // stays unresolved with the land-only planar polygon dataset.
  }
  const manifestBytes=await read('manifest.json',1024*1024,signal);checkAbort(signal)
  if(manifestBytes.length>1024*1024)throw new Error('Geographic manifest too large')
  if(await sha(manifestBytes)!==MANIFEST_SHA)throw new Error('Geographic manifest integrity failure')
  checkAbort(signal)
  const manifest=validateManifest(parse(manifestBytes))
  const ids=new Set<string>()
  for(const k of required)for(const id of manifest.cells[k]??[])ids.add(id)
  const loadedBytes=[...ids].reduce((sum,id)=>sum+manifest.zones[id].bytes,manifestBytes.length)
  if(ids.size>MAX_LOADED_ZONES||loadedBytes>MAX_BYTES)throw new Error('Geographic asset budget exceeded')
  const zones=new Map<string,IndexedZone>()
  for(const id of [...ids].sort()){
    checkAbort(signal)
    const entry=manifest.zones[id],bytes=await read(id+'.json',entry.bytes,signal)
    checkAbort(signal)
    if(bytes.length!==entry.bytes||await sha(bytes)!==entry.sha256)throw new Error('Geographic asset integrity failure')
    checkAbort(signal)
    zones.set(id,zoneFrom(parse(bytes),entry))
  }
  const supportedNames=new Set([...zones.values()].map(z=>z.id).filter(validZone))
  function candidates(box: Box): IndexedZone[]|null {
    const ids=new Set<string>()
    for(const k of keys(box)){
      if(!required.has(k))return null
      for(const id of manifest.cells[k]??[])ids.add(id)
    }
    return [...ids].map(id=>zones.get(id)!)
  }
  function lookup(p: PlanningPosition): readonly string[]|null {
    if(!validPosition(p)||seam(p))return null
    const list=candidates(pointBox(p));if(!list)return null
    const names=new Set<string>();let edge=false
    for(const z of list)for(const poly of z.polygons){
      const state=polygonLocation(poly,p)
      if(state){names.add(z.id);if(state===2)edge=true}
    }
    if((edge&&names.size<2)||[...names].some(n=>!supportedNames.has(n)))return null
    return [...names].sort()
  }
  function inspectLinearSegment(a: PlanningPosition,b: PlanningPosition): SegmentZone {
    if(!validPosition(a)||!validPosition(b)||seam(a)||seam(b)||Math.abs(a[0]-b[0])>180)return {status:'unresolved',reason:'Unsupported or date-line segment'}
    const list=candidates(boxOf(a,b));if(!list)return {status:'unresolved',reason:'Geographic cells not loaded'}
    for(const z of list)for(const p of z.polygons)if(intersects(p,a,b))return {status:'boundary',reason:'Segment touches a geographic polygon boundary'}
    const start=lookup(a),end=lookup(b)
    return start?.length===1&&end?.length===1&&start[0]===end[0]?{status:'constant',zoneId:start[0]}:{status:'unresolved',reason:'Unique zone not established'}
  }
  function inspectGeodesicSegment(a:PlanningPosition,b:PlanningPosition):SegmentZone {
    const boxes=sphericalArc(a,b)?.boxes()
    if(!boxes||boxes.length!==1||seam(a)||seam(b))return {status:'unresolved',reason:'Unsupported polar, antipodal or date-line arc'}
    const box=boxes[0],list=candidates(box)
    if(!list)return {status:'unresolved',reason:'Geographic arc cells not loaded'}
    for(const z of list)for(const p of z.polygons)if(boundaryInBox(p,box))return {status:'boundary',reason:'Arc envelope may touch a geographic polygon boundary'}
    const start=lookup(a),end=lookup(b)
    return start?.length===1&&end?.length===1&&start[0]===end[0]?{status:'constant',zoneId:start[0]}:{status:'unresolved',reason:'Unique zone not established'}
  }
  return Object.freeze({dataVersion:GEOGRAPHIC_VERSION,license:'ODbL-1.0',loadedBytes,loadedZones:zones.size,lookup,inspectLinearSegment,inspectGeodesicSegment})
}
/** Same-origin app assets, never a coordinate-bearing external request. */
export function createGeographicAssetReader(base: URL, fetcher: typeof fetch=fetch): GeographicAssetReader {
  if(!base.pathname.endsWith('/')||base.search||base.hash||base.username||base.password||!['http:','https:'].includes(base.protocol)||typeof location!=='undefined'&&base.origin!==location.origin)throw new Error('Invalid geographic asset base')
  const root=new URL(base.href)
  return async (file,maxBytes,signal)=>{
    if(file!=='manifest.json'&&!/^z\d{3}\.json$/.test(file))throw new Error('Invalid geographic asset name')
    const response=await fetcher(new URL(file,root),{signal,credentials:'same-origin',redirect:'error',cache:'default'})
    if(!response.ok||!response.body)throw new Error('Geographic asset unavailable')
    const reader=response.body.getReader(),chunks:Uint8Array[]=[];let length=0
    try{
      while(true){checkAbort(signal);const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>maxBytes)throw new Error('Geographic asset byte limit exceeded');chunks.push(value)}
      const result=new Uint8Array(length);let position=0;for(const chunk of chunks){result.set(chunk,position);position+=chunk.length}return result
    }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
  }
}
