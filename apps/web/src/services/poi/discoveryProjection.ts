/** Spherical minor-arc projection onto captured traversal intervals.
 * Retain distinct local minima within 10 m of the closest match, coalescing
 * adjacent representations within 1 m of chainage. No riding-distance estimate.
 */
import type { PlanningPosition, PoiFacility, RouteOccurrence, GeometrySnapshot } from '@endurance-route-planner/shared'
import { occurrenceAt } from '../planning/routeSnapshot'
import { discoveryRadiusKm, type DiscoveryIntent } from './discoveryScope'
type Vec=readonly [number,number,number]
const R=6371.0088,rad=Math.PI/180
const v=([lon,lat]:PlanningPosition):Vec=>[Math.cos(lat*rad)*Math.cos(lon*rad),Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad)]
const dot=(a:Vec,b:Vec)=>a[0]*b[0]+a[1]*b[1]+a[2]*b[2]
const cross=(a:Vec,b:Vec):Vec=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
const norm=(a:Vec)=>Math.hypot(...a)
const angle=(a:Vec,b:Vec)=>Math.atan2(norm(cross(a,b)),dot(a,b))
function edge(p:Vec,a:Vec,b:Vec){
  const ab=angle(a,b),end=angle(p,b)*R
  let km=angle(p,a)*R,f=0
  if(end<km){km=end;f=1}
  const n=cross(a,b),len=norm(n)
  if(ab<1e-12||len<1e-12)return {km,f}
  const u:Vec=[n[0]/len,n[1]/len,n[2]/len],d=dot(p,u),q:Vec=[p[0]-d*u[0],p[1]-d*u[1],p[2]-d*u[2]],ql=norm(q)
  if(ql<1e-12)return {km,f}
  for(const s of [1,-1]){
    const x:Vec=[s*q[0]/ql,s*q[1]/ql,s*q[2]/ql],af=angle(a,x),fb=angle(x,b),candidate=angle(p,x)*R
    if(Math.abs(af+fb-ab)<1e-10&&candidate<km){km=candidate;f=Math.min(1,af/ab)}
  }
  return {km,f}
}
export type DiscoveredFacility=Readonly<{facility:PoiFacility;scopeDistanceKm:number;matches:readonly {occurrence:RouteOccurrence;geometricDistanceKm:number}[];nearCenters:readonly {id:string;name:string;distanceKm:number}[]}>
export const facilityKey=(f:PoiFacility)=>[f.key.provider,f.key.elementType,f.key.elementId].join(':')
/** Return distinct closest traversal occurrences; callers separately enforce scope/radius. */
export function prepareRoutePositionProjection(g:GeometrySnapshot,fromKm=0,toKm=g.lengthKm){
  const intervals:{a:Vec;b:Vec;start:number;end:number}[]=[]
  for(let i=1;i<g.points.length;i++){
    const start=Math.max(fromKm,g.cumulativeKm[i-1]),end=Math.min(toKm,g.cumulativeKm[i])
    if(end<=start)continue
    intervals.push({a:v(start===g.cumulativeKm[i-1]?g.points[i-1]:occurrenceAt(g,start).position),b:v(end===g.cumulativeKm[i]?g.points[i]:occurrenceAt(g,end).position),start,end})
  }
  return (position:PlanningPosition)=>{
    const p=v(position)
    let minimum=Infinity
    const projections=intervals.map(e=>{const h=edge(p,e.a,e.b);minimum=Math.min(minimum,h.km);return {km:h.km,chain:e.start+(e.end-e.start)*h.f}})
    const kept:{km:number;chain:number}[]=[]
    for(let i=0;i<projections.length;i++){
      const x=projections[i]
      if(x.km>minimum+.010||x.km>(projections[i-1]?.km??Infinity)+1e-9||x.km>(projections[i+1]?.km??Infinity)+1e-9)continue
      const prior=kept[kept.length-1]
      if(!prior||x.chain-prior.chain>.001)kept.push(x)
      else if(x.km<prior.km)kept[kept.length-1]=x
    }
    return {minimum,matches:kept.map(x=>({occurrence:occurrenceAt(g,x.chain),geometricDistanceKm:x.km}))}
  }
}
export function prepareDiscoveryProjection(intent:DiscoveryIntent){
  const project=prepareRoutePositionProjection(intent.geometry,intent.fromKm,intent.toKm)
  const radius=discoveryRadiusKm(intent),centers=intent.centers.map(c=>({...c,v:v(c.position)}))
  return (facility:PoiFacility):DiscoveredFacility|null=>{
    const p=v(facility.position)
    const nearCenters=centers.map(c=>({id:c.id,name:c.name,distanceKm:angle(p,c.v)*R})).filter(c=>c.distanceKm<=radius+1e-6).sort((a,b)=>a.distanceKm-b.distanceKm)
    if(centers.length&&!nearCenters.length)return null
    const {minimum,matches}=project(facility.position)
    const scopeDistanceKm=centers.length?nearCenters[0].distanceKm:minimum
    if(scopeDistanceKm>radius+1e-6)return null
    return {facility,scopeDistanceKm,matches,nearCenters}
  }
}
