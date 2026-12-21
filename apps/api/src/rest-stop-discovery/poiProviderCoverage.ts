/** Operator-qualified provider coverage. A rectangle must be fully covered by the
 * provider's data extract; it is not an automatic country or continent claim.
 * Conservative spherical arc/radius bounds prevent submitting an uncovered scope.
 */
import type { PoiQueryPlan } from './poiSearchGeometry'
import { SEARCH_RADIUS_METERS } from './poiSearchGeometry'
import type { PoiSearchCoordinate } from '@endurance-route-planner/shared'
export type Coverage='global'|readonly [west:number,south:number,east:number,north:number]
export type PoiProvider=Readonly<{endpoint:string;coverage:Coverage}>
export type RegisteredPoiProvider=Readonly<PoiProvider & {id:string}>
const MAX_PROVIDERS=8

function qualifiedCoverage(value:unknown):Coverage{
  if(value==='global')return value
  if(!Array.isArray(value)||value.length!==4||value.some(x=>typeof x!=='number'||!Number.isFinite(x)))throw Error('Invalid POI coverage rectangle')
  const [w,s,e,n]=value as number[]
  if(w< -180||e>180||s< -80||n>80||w>=e||s>=n)throw Error('Invalid POI coverage rectangle')
  return Object.freeze([w,s,e,n] as const)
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
  return Object.freeze({endpoint:qualifiedEndpoint(raw),coverage:qualifiedCoverage(values)})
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
export function coversPoiPlan(provider:PoiProvider,plan:PoiQueryPlan):boolean{
  if(plan.status!=='ready')return false
  if(provider.coverage==='global')return true
  const [w,s,e,n]=provider.coverage
  const radius=SEARCH_RADIUS_METERS[plan.request.radiusId]
  const covered=(points:readonly PoiSearchCoordinate[],line:boolean,halo:number)=>{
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
      return Math.min(p[0],q[0])-lonMargin>=w&&Math.max(p[0],q[0])+lonMargin<=e&&
        Math.min(p[1],q[1])-latMargin>=s&&Math.max(p[1],q[1])+latMargin<=n
    })
  }
  const shape=plan.request.shape
  // Qualify the complete requested shape and the simplified transmitted arcs.
  if(!covered(shape.kind==='corridor'?shape.coordinates:shape.centers,shape.kind==='corridor',51))return false
  return plan.parts.every(p=>covered(p.coords,shape.kind==='corridor',p.haloMeters))
}
