/**
 * Validate and partition provider-independent POI scopes. Spherical minor-arc distances use
 * R = 6,371,008.8 m; simplification error <= max(endpoint offsets) + edge length / 2.
 * The query halo covers this conservative bound plus coordinate rounding, but final
 * proximity is measured on original geometry. No provider I/O or route mutation.
 */
import type { EntityId, RadiusId, PoiSearchCoordinate, PoiSearchRequestV1, PoiSearchShape } from '@endurance-route-planner/shared'
import { OSM_POI_MAPPINGS } from './poiOsmCatalog'

export const POI_SEARCH_LIMITS = Object.freeze({maxCoordinates:20000,maxRouteMeters:5000000,maxPartCoordinates:250,maxAttempts:4,maxQueryBytes:512*1024,maxResults:500})
// The API's CommonJS runtime cannot import the browser-oriented shared TS package.
// Checked for exact parity with shared POI_RADIUS_METERS by the regression suite.
export const SEARCH_RADIUS_METERS:Readonly<Record<RadiusId,number>>=Object.freeze({
  'mi-025':402.336,'mi-050':804.672,'mi-100':1609.344,'mi-200':3218.688,'mi-500':8046.720,'legacy-1000m':1000,
})
const R=6371008.8, rad=Math.PI/180
type Vec=readonly [number,number,number]
const vector=([lon,lat]:PoiSearchCoordinate):Vec=>[Math.cos(lat*rad)*Math.cos(lon*rad),Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad)]
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const norm=(v:Vec)=>Math.hypot(...v)
const angle=(a:Vec,b:Vec)=>Math.atan2(norm(cross(a,b)),dot(a,b))
const distance=(a:PoiSearchCoordinate,b:PoiSearchCoordinate)=>R*angle(vector(a),vector(b))
function projection(p:Vec,a:Vec,b:Vec){
  const ab=angle(a,b)
  let meters=angle(p,a)*R,fraction=0
  const end=angle(p,b)*R
  if(end<meters){meters=end;fraction=1}
  if(ab<1e-12||ab>Math.PI-1e-6)return {meters,fraction}
  const n=cross(a,b),m=norm(n),u:Vec=[n[0]/m,n[1]/m,n[2]/m],d=dot(p,u)
  const q:Vec=[p[0]-d*u[0],p[1]-d*u[1],p[2]-d*u[2]],length=norm(q)
  if(length<1e-12)return {meters,fraction}
  for(const sign of [1,-1]){
    const f:Vec=[sign*q[0]/length,sign*q[1]/length,sign*q[2]/length]
    const af=angle(a,f),fb=angle(f,b),candidate=angle(p,f)*R
    if(Math.abs(af+fb-ab)<1e-10&&candidate<meters){meters=candidate;fraction=Math.min(1,af/ab)}
  }
  return {meters,fraction}
}
function record(value:unknown,keys:readonly string[]):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid discovery request object')
  const obj=value as Record<string,unknown>
  if(Object.keys(obj).length!==keys.length||!keys.every(k=>Object.hasOwn(obj,k)))throw Error('Unexpected discovery request fields')
  return obj
}
function coordinate(value:unknown):PoiSearchCoordinate{
  if(!Array.isArray(value)||value.length!==2||typeof value[0]!=='number'||typeof value[1]!=='number'||!Number.isFinite(value[0])||!Number.isFinite(value[1])||Math.abs(value[0])>180||Math.abs(value[1])>90)throw Error('Invalid discovery coordinate')
  return Object.freeze([value[0]===0?0:value[0],value[1]===0?0:value[1]] as const)
}
export function validatePoiSearch(value:unknown):PoiSearchRequestV1{
  const p=record(value,['contractVersion','catalogVersion','entityIds','radiusId','shape'])
  if(p.contractVersion!==1||p.catalogVersion!==1)throw Error('Unsupported discovery version')
  if(!Array.isArray(p.entityIds)||!p.entityIds.length||p.entityIds.length>Object.keys(OSM_POI_MAPPINGS).length)throw Error('Invalid POI selection')
  const ids:EntityId[]=[]
  for(const id of p.entityIds){
    if(typeof id!=='string'||!Object.hasOwn(OSM_POI_MAPPINGS,id))throw Error('Unsupported POI entity')
    ids.push(id as EntityId)
  }
  if(typeof p.radiusId!=='string'||!Object.hasOwn(SEARCH_RADIUS_METERS,p.radiusId))throw Error('Unsupported POI radius')
  const kind=(p.shape as {kind?:unknown}|null)?.kind
  if(kind!=='corridor'&&kind!=='points')throw Error('Invalid discovery scope')
  const shape=record(p.shape,kind==='corridor'?['kind','coordinates']:['kind','centers'])
  const positions=shape[kind==='corridor'?'coordinates':'centers']
  if(!Array.isArray(positions)||positions.length<(kind==='corridor'?2:1)||positions.length>POI_SEARCH_LIMITS.maxCoordinates)throw Error('Invalid discovery coordinate count')
  const coords=Array.from(positions,coordinate)
  if(kind==='corridor'){
    let length=0
    for(let i=1;i<coords.length;i++)length+=distance(coords[i-1],coords[i])
    if(length<=0||length>POI_SEARCH_LIMITS.maxRouteMeters)throw Error('Unsupported route length')
  }
  return Object.freeze({contractVersion:1,catalogVersion:1,entityIds:Object.freeze([...new Set(ids)].sort()),radiusId:p.radiusId as RadiusId,shape:Object.freeze(kind==='corridor'?{kind,coordinates:Object.freeze(coords)}:{kind,centers:Object.freeze(coords)})})
}
export interface PoiSearchPart {
  readonly coords:readonly PoiSearchCoordinate[]
  readonly from:number
  readonly to:number
  readonly haloMeters:number
}
export interface PoiQueryPlan {
  readonly request:PoiSearchRequestV1
  readonly status:'ready'|'unsupported'
  readonly reason?:string
  readonly parts:readonly PoiSearchPart[]
  readonly totalPartitions:number
  readonly omittedPartitions:number
}
/** Original (unsimplified) geometry represented by this query section. Adjacent
 * corridor sections share their boundary vertex; point sections are independent.
 */
export function poiPartShape(plan:PoiQueryPlan,part:PoiSearchPart):PoiSearchShape{
  const shape=plan.request.shape
  return shape.kind==='corridor'
    ?{kind:'corridor',coordinates:shape.coordinates.slice(part.from,part.to+1)}
    :{kind:'points',centers:shape.centers.slice(part.from,part.to+1)}
}
function simplify(coords:readonly PoiSearchCoordinate[],budget:number):number[]{
  const vectors=coords.map(vector),lengths=vectors.map((v,i)=>i?R*angle(vectors[i-1],v):0)
  const keep=new Set([0,coords.length-1]),stack:[number,number][]=[[0,coords.length-1]]
  while(stack.length){
    const [a,b]=stack.pop()!
    if(b-a<=1)continue
    let ok=angle(vectors[a],vectors[b])<Math.PI-1e-6,prior=0
    for(let i=a+1;ok&&i<=b;i++){
      const d=i===b?0:projection(vectors[i],vectors[a],vectors[b]).meters
      if(Math.max(prior,d)+lengths[i]/2>budget)ok=false
      prior=d
    }
    if(!ok){const mid=Math.floor((a+b)/2);keep.add(mid);stack.push([a,mid],[mid,b])}
  }
  return [...keep].sort((a,b)=>a-b)
}
export function planPoiQuery(value:unknown):PoiQueryPlan{
  const request=validatePoiSearch(value),{kind}=request.shape,radius=SEARCH_RADIUS_METERS[request.radiusId]
  const coords=request.shape.kind==='corridor'?request.shape.coordinates:request.shape.centers
  const tolerance=Math.min(50,radius/10),halo=tolerance+1
  // Conservative exclusion of unsupported polar and dateline coverage, including query buffer.
  // An arc can rise no more than its length/2 above the larger endpoint latitude.
  const margin=(radius+halo)/R/rad
  const unsupported=(points:readonly PoiSearchCoordinate[],line:boolean)=>points.some((p,i)=>{
    const lat=Math.abs(p[1]),prior=i&&line?points[i-1]:undefined
    const latBound=prior?Math.max(lat,Math.abs(prior[1]))+distance(prior,p)/R/rad/2:lat
    const latWithBuffer=latBound+margin
    const lonMargin=margin/Math.cos(Math.min(89.99,latWithBuffer)*rad)
    return latWithBuffer>80||Math.abs(p[0])+lonMargin>=180||!!prior&&(Math.abs(p[0]-prior[0])>180||Math.abs(prior[0])+lonMargin>=180)
  })
  const result=(reason:string):PoiQueryPlan=>Object.freeze({request,status:'unsupported',reason,parts:Object.freeze([]),totalPartitions:0,omittedPartitions:0})
  if(unsupported(coords,kind==='corridor'))return result('Polar or antimeridian scope is not qualified')
  const indices=kind==='corridor'?simplify(coords,tolerance):[]
  if(kind==='corridor'&&unsupported(indices.map(i=>coords[i]),true))return result('Simplified scope crosses unsupported geography')
  const parts:PoiSearchPart[]=[]
  const add=(positions:number[],padding:number)=>parts.push(Object.freeze({coords:Object.freeze(positions.map(i=>coords[i])),from:positions[0],to:positions[positions.length-1],haloMeters:padding}))
  const totalPartitions=kind==='points'?coords.length:Math.ceil((indices.length-1)/(POI_SEARCH_LIMITS.maxPartCoordinates-1))
  for(let i=0;i<Math.min(totalPartitions,POI_SEARCH_LIMITS.maxAttempts);i++){
    if(kind==='points')add([i],1)
    else {const start=i*(POI_SEARCH_LIMITS.maxPartCoordinates-1);add(indices.slice(start,start+POI_SEARCH_LIMITS.maxPartCoordinates),halo)}
  }
  return Object.freeze({request,status:'ready',parts:Object.freeze(parts),totalPartitions,omittedPartitions:totalPartitions-parts.length})
}
/** Exact representative-point proximity on original spherical geometry, not road riding distance. */
export function poiProximity(value:unknown,shape:PoiSearchShape){
  const p=vector(coordinate(value)),vectors=(shape.kind==='corridor'?shape.coordinates:shape.centers).map(vector)
  if(shape.kind==='points'){
    let meters=Infinity
    for(const v of vectors)meters=Math.min(meters,R*angle(p,v))
    return {meters,occurrences:[] as {meters:number;chainageMeters:number}[]}
  }
  let chain=0,meters=Infinity
  const all:{meters:number;chainageMeters:number}[]=[]
  for(let i=1;i<vectors.length;i++){
    const length=R*angle(vectors[i-1],vectors[i]),hit=projection(p,vectors[i-1],vectors[i])
    all.push({meters:hit.meters,chainageMeters:chain+length*hit.fraction});chain+=length
    meters=Math.min(meters,hit.meters)
  }
  const occurrences:typeof all=[]
  for(let i=0;i<all.length;i++){
    const x=all[i]
    if(x.meters>meters+10||x.meters>(all[i-1]?.meters??Infinity)+1e-6||x.meters>(all[i+1]?.meters??Infinity)+1e-6)continue
    if(!occurrences.length||x.chainageMeters-occurrences[occurrences.length-1].chainageMeters>1)occurrences.push(x)
  }
  return {meters,occurrences}
}

/** Precompute original geometry once per search; early exit on an in-radius
 * representative point. Full occurrence projection is a separate client concern.
 */
export function createPoiRadiusFilter(shape:PoiSearchShape,radiusMeters:number){
  const vectors=(shape.kind==='corridor'?shape.coordinates:shape.centers).map(vector)
  return (value:unknown):boolean=>{
    const p=vector(coordinate(value)),limit=radiusMeters+0.001
    if(shape.kind==='points')return vectors.some(v=>R*angle(p,v)<=limit)
    for(let i=1;i<vectors.length;i++)if(projection(p,vectors[i-1],vectors[i]).meters<=limit)return true
    return false
  }
}
