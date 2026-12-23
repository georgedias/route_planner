/** Operator-qualified provider coverage. A rectangle must be fully covered by the
 * provider's data extract; it is not an automatic country or continent claim.
 * Conservative spherical arc/radius bounds prevent submitting an uncovered scope.
 */
import type { PoiQueryPlan, PoiSearchPart } from './poiSearchGeometry'
import { SEARCH_RADIUS_METERS, poiPartShape } from './poiSearchGeometry'
import type { PoiSearchCoordinate } from '@endurance-route-planner/shared'
export type CoverageRectangle=readonly [west:number,south:number,east:number,north:number]
export type Coverage='global'|CoverageRectangle|Readonly<{rectangles:readonly CoverageRectangle[]}>
export type PoiProvider=Readonly<{endpoint:string;coverage:Coverage}>
export type RegisteredPoiProvider=Readonly<PoiProvider & {id:string}>
const MAX_PROVIDERS=8,MAX_COVERAGE_RECTANGLES=32

function qualifiedRectangle(value:unknown):CoverageRectangle{
  if(!Array.isArray(value)||value.length!==4||Array.from(value).some(x=>typeof x!=='number'||!Number.isFinite(x)))throw Error('Invalid POI coverage rectangle')
  const [w,s,e,n]=value as number[]
  if(w< -180||e>180||s< -80||n>80||w>=e||s>=n)throw Error('Invalid POI coverage rectangle')
  return Object.freeze([w,s,e,n] as const)
}
/** Multiple independently qualified areas share one endpoint, health state and
 * registry priority. Never infer coverage of the gaps between rectangles. */
function qualifiedCoverage(value:unknown):Coverage{
  if(value==='global')return value
  if(Array.isArray(value))return qualifiedRectangle(value)
  if(!value||typeof value!=='object'||Object.keys(value).length!==1||!Object.hasOwn(value,'rectangles'))throw Error('Invalid POI coverage configuration')
  const rectangles=(value as {rectangles:unknown}).rectangles
  if(!Array.isArray(rectangles)||!rectangles.length||rectangles.length>MAX_COVERAGE_RECTANGLES)throw Error('Invalid POI coverage areas (maximum 32 rectangles)')
  const areas=Array.from(rectangles,qualifiedRectangle)
  if(new Set(areas.map(r=>JSON.stringify(r))).size!==areas.length)throw Error('Duplicate POI coverage rectangle')
  return Object.freeze({rectangles:Object.freeze(areas)})
}
export function qualifiedEndpoint(raw:string):string{
  const url=new URL(raw.trim())
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Invalid approved POI endpoint configuration')
  return url.href
}
export function configuredFallback(env:NodeJS.ProcessEnv=process.env):PoiProvider|undefined{
  const raw=env.ERP_POI_OVERPASS_FALLBACK_URL?.trim()
  if(!raw)return undefined
  const mode=env.ERP_POI_OVERPASS_FALLBACK_COVERAGE
  if(mode==='global')return Object.freeze({endpoint:qualifiedEndpoint(raw),coverage:'global'})
  if(mode!=='bbox')throw Error('Fallback POI endpoint requires explicitly qualified coverage')
  const fields=env.ERP_POI_OVERPASS_FALLBACK_BBOX?.split(',').map(x=>x.trim())??[]
  const values=fields.map(Number)
  if(fields.length!==4||fields.some(x=>!x)||values.some(x=>!Number.isFinite(x)))throw Error('Invalid fallback POI coverage rectangle')
  return Object.freeze({endpoint:qualifiedEndpoint(raw),coverage:qualifiedRectangle(values)})
}

// Ordered, server-owned registry. Explicit registry (including []) replaces the
// legacy environment configuration; malformed entries never enable a provider.
export function validateProviderRegistry(value:unknown):readonly RegisteredPoiProvider[]{
  if(!Array.isArray(value)||value.length>MAX_PROVIDERS)throw Error('Invalid POI provider registry (maximum eight providers)')
  const ids=new Set<string>(),endpoints=new Set<string>()
  return Object.freeze(value.map(entry=>{
    if(!entry||typeof entry!=='object'||Array.isArray(entry)||Object.keys(entry).some(k=>!['id','endpoint','coverage'].includes(k)))throw Error('Invalid POI provider registry entry')
    const {id,endpoint,coverage}=entry
    if(typeof id!=='string'||!/^[a-z][a-z0-9-]{0,31}$/.test(id)||typeof endpoint!=='string')throw Error('Invalid POI provider registry entry')
    const url=qualifiedEndpoint(endpoint)
    if(ids.has(id)||endpoints.has(url))throw Error('Duplicate POI provider ID or endpoint')
    ids.add(id);endpoints.add(url)
    return Object.freeze({id,endpoint:url,coverage:qualifiedCoverage(coverage)})
  }))
}

export function configuredPoiEndpoint(env:NodeJS.ProcessEnv=process.env):string|undefined{
  const raw=env.ERP_POI_OVERPASS_URL?.trim()
  if(!raw||env.ERP_POI_OVERPASS_COVERAGE!=='global')return undefined
  return qualifiedEndpoint(raw)
}

export function configuredProviderRegistry(env:NodeJS.ProcessEnv=process.env):readonly RegisteredPoiProvider[]{
  const raw=env.ERP_POI_OVERPASS_PROVIDERS
  if(raw!==undefined&&raw.trim()!==''){
    if(raw.length>16384)throw Error('POI provider registry configuration too large')
    let value:unknown
    try{value=JSON.parse(raw)}catch{throw Error('Invalid POI provider registry JSON')}
    return validateProviderRegistry(value)
  }
  const primary=configuredPoiEndpoint(env),fallback=configuredFallback(env)
  return validateProviderRegistry(primary?[{id:'primary',endpoint:primary,coverage:'global'},...(fallback?[{id:'fallback',...fallback}]:[])]:[])
}

export function eligiblePoiProviders(registry:readonly RegisteredPoiProvider[],plan:PoiQueryPlan):readonly RegisteredPoiProvider[]{
  return Object.freeze(registry.filter(provider=>coversPoiPlan(provider,plan)))
}

const R=6371008.8,rad=Math.PI/180

function coversBufferedGeometry(coverage:Exclude<Coverage,'global'>,points:readonly PoiSearchCoordinate[],line:boolean,radius:number,halo:number):boolean{
  const rectangles='rectangles' in coverage?coverage.rectangles:[coverage]
  // The coordinate-line path bounds the shortest geodesic distance.
  // Every point on a minor arc is within half its length of an endpoint.
  // Use latitude bound to conservatively bound the longitude excursion.
  return points.every((p,i)=>{
    const q=line&&i?points[i-1]:p
    const half=(Math.abs(p[0]-q[0])+Math.abs(p[1]-q[1]))/2
    const latMargin=half+(radius+halo)/R/rad
    const maxLat=Math.max(Math.abs(p[1]),Math.abs(q[1]))+latMargin
    if(maxLat>=89||Math.abs(p[0]-q[0])>180)return false
    const lonMargin=latMargin/Math.cos(maxLat*rad)
    // Each conservative buffered point/arc envelope must fit in at least
    // one approved rectangle. Overlapping areas can serve a connected section,
    // but the bounding box of disjoint areas is deliberately never used.
    return rectangles.some(([w,s,e,n])=>Math.min(p[0],q[0])-lonMargin>=w&&Math.max(p[0],q[0])+lonMargin<=e&&
      Math.min(p[1],q[1])-latMargin>=s&&Math.max(p[1],q[1])+latMargin<=n)
  })
}

/** Full-plan qualification retained for callers that require one provider. */
export function coversPoiPlan(provider:PoiProvider,plan:PoiQueryPlan):boolean{
  if(plan.status!=='ready')return false
  if(provider.coverage==='global')return true
  const shape=plan.request.shape
  const radius=SEARCH_RADIUS_METERS[plan.request.radiusId]
  if(!coversBufferedGeometry(provider.coverage,shape.kind==='corridor'?shape.coordinates:shape.centers,shape.kind==='corridor',radius,51))return false
  return plan.parts.every(part=>coversPoiPart(provider,plan,part))
}

/** A provider must cover both the section's original geometry and the actual
 * simplified query, including its conservative halo. Never assume that
 * coverage of a section's endpoints implies coverage of the whole section.
 */
export function coversPoiPart(provider:PoiProvider,plan:PoiQueryPlan,part:PoiSearchPart):boolean{
  if(plan.status!=='ready')return false
  if(provider.coverage==='global')return true
  const shape=poiPartShape(plan,part),radius=SEARCH_RADIUS_METERS[plan.request.radiusId]
  return coversBufferedGeometry(provider.coverage,shape.kind==='corridor'?shape.coordinates:shape.centers,shape.kind==='corridor',radius,51)&&
    coversBufferedGeometry(provider.coverage,part.coords,shape.kind==='corridor',radius,part.haloMeters)
}

export function eligiblePoiPartProviders(registry:readonly RegisteredPoiProvider[],plan:PoiQueryPlan,part:PoiSearchPart):readonly RegisteredPoiProvider[]{
  return Object.freeze(registry.filter(provider=>coversPoiPart(provider,plan,part)))
}
