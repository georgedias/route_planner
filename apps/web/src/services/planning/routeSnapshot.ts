import type { RoutePlan, Bounds, GeometrySnapshot, NormalizedCheckpoint, NormalizedLeg, PlanningPosition, PlanningSnapshot, RouteOccurrence } from '../../types/route'
import { distanceKm } from '../routeUpdateService.ts'
import { assertFixed, assertPlanningConfig, effectiveBounds, finite, nonnegative, positive, validLocalDate, validLocalTime, validPosition } from './constraintValidation.ts'

const EPS = 1e-6 // Existing route reconciliation synchronization tolerance (km).
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o,k)
const requireId = (id: unknown): id is string => typeof id === 'string' && !!id.trim() && !['__proto__','prototype','constructor'].includes(id)
const canonical = (value: unknown): string => JSON.stringify(value,(_k,v) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])) : v)
function fingerprint(s: string): string {
  // Non-cryptographic revision token; compare exact canonical input before any future Apply.
  let h=0xcbf29ce484222325n
  for (let i=0;i<s.length;i++) h=BigInt.asUintN(64,(h^BigInt(s.charCodeAt(i)))*0x100000001b3n)
  return h.toString(16).padStart(16,'0')
}
function freeze<T>(x:T): T {
  if (x && typeof x==='object' && !Object.isFrozen(x)) { for (const child of Object.values(x)) freeze(child); Object.freeze(x) }
  return x
}
export function toKilometres(value:number, unit:'mi'|'km'): number {
  if (!nonnegative(value) || !['mi','km'].includes(unit)) throw new Error('Invalid distance/speed conversion')
  const n=unit==='mi'?value*1.609344:value
  if (!finite(n)) throw new Error('Conversion overflow')
  return n
}
export function minutesToSeconds(value:number): number {
  if (!nonnegative(value) || !finite(value*60)) throw new Error('Invalid duration')
  return value*60
}
export function legId(from:string|null,to:string):string { return JSON.stringify([from,to]) }
export function createGeometrySnapshot(route:Pick<RoutePlan,'coordinates'|'elevations'>):GeometrySnapshot {
  if (!Array.isArray(route.coordinates) || route.coordinates.length<2 || !Array.from(route.coordinates).every(validPosition) || !Array.isArray(route.elevations) || route.elevations.length!==route.coordinates.length || !Array.from(route.elevations).every(e=>e===null||finite(e))) throw new Error('Invalid route geometry or elevation')
  const points=route.coordinates.map(p=>[p[0],p[1]] as [number,number]), elevationsM=[...route.elevations], cumulativeKm=[0]
  for(let i=1;i<points.length;i++){
    const d=distanceKm(points[i-1],points[i])
    if (d>=Math.PI*6371.0088-0.001) throw new Error('Unsupported antipodal route segment')
    cumulativeKm.push(cumulativeKm[i-1]+d)
  }
  const lengthKm=cumulativeKm[cumulativeKm.length-1]
  if (!positive(lengthKm)) throw new Error('Route geometry has no distance')
  return freeze({points,elevationsM,cumulativeKm,lengthKm,revision:fingerprint(canonical(points))})
}
// Spherical interpolation, matching the distance convention used by the existing route modification service.
function interpolate(a:PlanningPosition,b:PlanningPosition,f:number,length:number):PlanningPosition {
  if (f<=0) return [a[0],a[1]]
  if (f>=1) return [b[0],b[1]]
  const rad=Math.PI/180, theta=length/6371.0088
  const v=([lon,lat]:PlanningPosition)=>[Math.cos(lat*rad)*Math.cos(lon*rad),Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad)]
  const A=v(a),B=v(b),sin=Math.sin(theta)
  const w=A.map((x,i)=>(x*Math.sin((1-f)*theta)+B[i]*Math.sin(f*theta))/sin)
  return [Math.atan2(w[1],w[0])/rad,Math.atan2(w[2],Math.hypot(w[0],w[1]))/rad]
}
export function occurrenceAt(g:GeometrySnapshot,km:number):RouteOccurrence {
  if (!nonnegative(km) || km>g.lengthKm+EPS) throw new Error('Checkpoint outside actual route geometry')
  const d=Math.min(km,g.lengthKm), last=g.points.length-1
  let i=0,f=0
  if (d===g.lengthKm) { i=last-1; f=1 }
  else if(d>0){
    let lo=1,hi=last
    while(lo<hi){const m=(lo+hi)>>1;if(g.cumulativeKm[m]<d)lo=m+1;else hi=m}
    i=lo-1
    const span=g.cumulativeKm[i+1]-g.cumulativeKm[i]
    f=span===0?0:(d-g.cumulativeKm[i])/span
  }
  return freeze({geometryRevision:g.revision,edgeIndex:i,fraction:f,distanceKm:d,position:interpolate(g.points[i],g.points[i+1],f,g.cumulativeKm[i+1]-g.cumulativeKm[i])})
}
export function occurrenceKey(o:RouteOccurrence):string { return canonical([o.geometryRevision,o.edgeIndex,o.fraction,o.distanceKm,o.position]) }
export function legOccurrenceKey(from:RouteOccurrence,to:RouteOccurrence):string { return canonical([occurrenceKey(from),occurrenceKey(to)]) }

export function capturePlanningSnapshot(route:RoutePlan,workspaceKey:string,acknowledgeMismatch=false): PlanningSnapshot {
  if (!route || !requireId(route.id) || !requireId(workspaceKey)) throw new Error('Invalid route/workspace identity')
  if (!positive(route.targetDistanceKm) || !positive(route.timeLimitMinutes) || !positive(route.averageSpeedKmh) || !['overall','split'].includes(route.speedMode) || !validLocalDate(route.startDate) || !validLocalTime(route.startTime) || typeof acknowledgeMismatch!=='boolean') throw new Error('Invalid route planning inputs')
  const geometry=createGeometrySnapshot(route), targetDurationSec=minutesToSeconds(route.timeLimitMinutes)
  if(route.planning!==undefined) assertPlanningConfig(route.planning,targetDurationSec)
  const config=route.planning===undefined?null:JSON.parse(canonical(route.planning)) as NonNullable<RoutePlan['planning']>
  if (!Array.isArray(route.checkpoints)) throw new Error('Invalid checkpoints')
  const ids=new Set<string>()
  for(const c of route.checkpoints){
    if (!c || !requireId(c.id) || ids.has(c.id) || typeof c.name!=='string' || !['split','rest','aid_station','finish'].includes(c.type) || !nonnegative(c.distanceKm) || !nonnegative(c.restDurationMinutes) || c.averageSpeedKmh!==undefined&&!nonnegative(c.averageSpeedKmh) || c.coordinates!==undefined&&!validPosition(c.coordinates)) throw new Error('Invalid or duplicate checkpoint')
    ids.add(c.id)
    if(c.type!=='finish' && c.distanceKm>geometry.lengthKm+EPS) throw new Error('Checkpoint outside actual route geometry')
  }
  const finish=route.checkpoints.filter(c=>c.type==='finish')
  if(finish.length!==1) throw new Error('Exactly one Finish checkpoint required')
  // Finish retains its identity and stored distance but is normalized to the actual geometry endpoint.
  const ordered=[...route.checkpoints.filter(c=>c.type!=='finish').sort((a,b)=>a.distanceKm-b.distanceKm),finish[0]]
  const checkpoints:NormalizedCheckpoint[]=[],legs:NormalizedLeg[]=[]
  let from=occurrenceAt(geometry,0), prior:string|null=null
  for(const c of ordered){
    const to=occurrenceAt(geometry,c.type==='finish'?geometry.lengthKm:c.distanceKm), ck=occurrenceKey(to), lk=legOccurrenceKey(from,to), id=legId(prior,c.id)
    const speed=route.speedMode==='split'&&positive(c.averageSpeedKmh)?c.averageSpeedKmh:route.averageSpeedKmh
    const rest=minutesToSeconds(c.restDurationMinutes), eligible=c.type==='rest'||c.type==='aid_station'
    const so=config&&own(config.speedOverridesByLegId,id)?config.speedOverridesByLegId[id]:undefined
    const ro=config&&own(config.restOverridesByCheckpointId,c.id)?config.restOverridesByCheckpointId[c.id]:undefined
    const poi=config&&own(config.poiLinksByCheckpointId,c.id)?config.poiLinksByCheckpointId[c.id]:undefined
    if(so&&so.occurrenceKey!==lk||ro&&ro.occurrenceKey!==ck) throw new Error('Stale override occurrence; review constraints')
    if(ro&&c.type==='finish') throw new Error('Finish stop duration and time constraints cannot be overridden')
    if(ro&&!eligible&&(ro.bounds!==undefined||ro.lockedValue!==undefined||ro.allocationWeight!==undefined)) throw new Error('Checkpoint rest is not adjustable')
    if(poi?.planned&&(!eligible||poi.reconciliation!=='valid'||occurrenceKey(poi.occurrence)!==ck)) throw new Error('Planned POI association needs review')
    const lengthKm=to.distanceKm-from.distanceKm
    let speedBounds:Bounds|null=null,restBounds:Bounds|null=null
    let fixedKmh:number|undefined,fixedRestSec:number|undefined
    if(config){
      speedBounds=effectiveBounds(config.speedBoundsKmh,so?.bounds,true)
      if(lengthKm===0||config.strategy==='rest-only'||config.strategy==='assess-only'){
        fixedKmh=speed
        if(so?.lockedValue!==undefined&&so.lockedValue!==speed) throw new Error('Speed lock conflicts with fixed strategy')
      }else fixedKmh=so?.lockedValue
      if(lengthKm>0&&fixedKmh!==undefined) assertFixed(fixedKmh,speedBounds,'Fixed speed')
      if(eligible){
        restBounds=effectiveBounds(config.restBoundsSec,ro?.bounds,false)
        if(config.strategy==='speed-only'||config.strategy==='assess-only'){
          fixedRestSec=rest
          if(ro?.lockedValue!==undefined&&ro.lockedValue!==rest) throw new Error('Rest lock conflicts with fixed strategy')
        }else fixedRestSec=ro?.lockedValue
        if(fixedRestSec!==undefined) assertFixed(fixedRestSec,restBounds,'Fixed rest')
      }else fixedRestSec=rest
    }else { fixedKmh=speed;fixedRestSec=rest }
    checkpoints.push({id:c.id,type:c.type,name:c.name,occurrence:to,occurrenceKey:ck,originalDistanceKm:c.distanceKm,originalRestSec:rest,...(c.coordinates===undefined?{}:{originalPosition:[c.coordinates[0],c.coordinates[1]] as PlanningPosition}),restEligible:eligible,restBoundsSec:restBounds,
      ...(fixedRestSec===undefined?{}:{fixedRestSec}),...(ro?.allocationWeight===undefined?{}:{allocationWeight:ro.allocationWeight}),...(ro?.window===undefined?{}:{window:ro.window}),...(poi===undefined?{}:{poiLink:poi})})
    legs.push({id,occurrenceKey:lk,from,to,fromCheckpointId:prior,toCheckpointId:c.id,lengthKm,originalKmh:speed,speedBoundsKmh:speedBounds,...(fixedKmh===undefined?{}:{fixedKmh})})
    from=to;prior=c.id
  }
  if(config){
    if(Object.keys(config.speedOverridesByLegId).some(id=>!legs.some(l=>l.id===id))||Object.keys(config.restOverridesByCheckpointId).some(id=>!ids.has(id))||Object.keys(config.poiLinksByCheckpointId).some(id=>!ids.has(id))) throw new Error('Orphaned planning reference')
  }
  const identity={workspaceKey,routeId:route.id,geometryRevision:geometry.revision}
  const distanceMismatch=Math.abs(route.targetDistanceKm-geometry.lengthKm)>EPS
  const snapshot={contractVersion:1 as const,identity,geometry,checkpoints,legs,config,
    start:{localDate:route.startDate,localTime:route.startTime,...(config?.startZoneId===undefined?{}:{zoneId:config.startZoneId}),...(config?.startFold===undefined?{}:{fold:config.startFold})},
    targetDistanceKm:route.targetDistanceKm,targetDurationSec,distanceMismatch,distanceMismatchAcknowledged:distanceMismatch&&acknowledgeMismatch,originalSpeedMode:route.speedMode}
  const inputKey=canonical(snapshot)
  return freeze({...snapshot,inputKey,inputRevision:fingerprint(inputKey)})
}
export function samePlanningSnapshot(a:PlanningSnapshot,b:PlanningSnapshot):boolean {
  return a.inputRevision===b.inputRevision&&a.inputKey===b.inputKey
}
