/** Capture only the selected geometry for discovery; retain full chainage locally.
 * Spherical interpolation uses the planner's canonical 6371.0088 km Earth radius.
 * Route occurrence identity is by chainage, not equality of coordinates.
 */
import { poiSearchSelection, poiRadiusMeters, type PoiPreferencesV1, type PoiSearchRequestV1, type RoutePlan, type GeometrySnapshot, type PlanningPosition } from '@endurance-route-planner/shared'
import { createGeometrySnapshot, occurrenceAt } from '../planning/routeSnapshot'
export type DiscoveryScope =
  | {kind:'whole'}
  | {kind:'interval';from:string;to:string}
  | {kind:'checkpoints';ids:readonly string[]}
export const START='@start', FINISH='@finish'
export type ScopeAnchor={id:string;name:string;distanceKm:number}
export type DiscoveryIntent=Readonly<{
  routeId:string; geometry:GeometrySnapshot; request:PoiSearchRequestV1
  fromKm:number; toKm:number; centers:readonly {id:string;name:string;position:PlanningPosition}[]
}>
const valid=(p:unknown):p is PlanningPosition=>Array.isArray(p)&&p.length===2&&p.every(x=>typeof x==='number'&&Number.isFinite(x))&&Math.abs(p[0])<=180&&Math.abs(p[1])<=90
export function discoveryAnchors(route:RoutePlan,lengthKm:number):ScopeAnchor[]{
  return [{id:START,name:'Route start',distanceKm:0},...route.checkpoints.filter(c=>c.type!=='finish'&&c.id!==START&&c.id!==FINISH&&Number.isFinite(c.distanceKm)&&c.distanceKm>=0&&c.distanceKm<=lengthKm+1e-6).map(c=>({id:c.id,name:c.name,distanceKm:Math.min(lengthKm,c.distanceKm)})).sort((a,b)=>a.distanceKm-b.distanceKm),{id:FINISH,name:'Route finish',distanceKm:lengthKm}]
}
export function captureDiscovery(route:RoutePlan,prefs:PoiPreferencesV1,scope:DiscoveryScope):DiscoveryIntent{
  const selection=poiSearchSelection(prefs)
  if(!selection)throw Error('Select at least one POI type.')
  if(route.coordinates.length>20000)throw Error('Discovery supports at most 20,000 original route points.')
  const geometry=createGeometrySnapshot({coordinates:route.coordinates,elevations:route.coordinates.map(()=>null)})
  if(geometry.lengthKm>5000)throw Error('Discovery supports routes up to 5,000 km.')
  let fromKm=0,toKm=geometry.lengthKm
  const centers:{id:string;name:string;position:PlanningPosition}[]=[]
  const anchors=discoveryAnchors(route,geometry.lengthKm)
  let shape:PoiSearchRequestV1['shape']
  if(scope.kind==='checkpoints'){
    const ids=new Set(scope.ids)
    if(ids.size===0)throw Error('Select at least one checkpoint.')
    if(ids.size!==scope.ids.length)throw Error('Duplicate checkpoint selection.')
    for(const id of ids){
      const cp=route.checkpoints.find(c=>c.id===id)
      if(!cp)throw Error('A selected checkpoint is no longer available.')
      const d=cp.type==='finish'?geometry.lengthKm:cp.distanceKm
      if(!Number.isFinite(d)||d<0||d>geometry.lengthKm+1e-6)throw Error('Checkpoint is outside actual route geometry.')
      const point=cp.type!=='finish'&&cp.coordinates&&valid(cp.coordinates)?cp.coordinates:occurrenceAt(geometry,d).position
      centers.push(Object.freeze({id:cp.id,name:cp.name,position:Object.freeze([...point]) as PlanningPosition}))
    }
    shape=Object.freeze({kind:'points',centers:Object.freeze(centers.map(c=>c.position))})
  }else{
    if(scope.kind==='interval'){
      const from=anchors.find(a=>a.id===scope.from),to=anchors.find(a=>a.id===scope.to)
      if(!from||!to||to.distanceKm<=from.distanceKm)throw Error('Choose an end checkpoint after the start checkpoint.')
      fromKm=from.distanceKm;toKm=to.distanceKm
    }
    const coordinates=scope.kind==='whole'?geometry.points:[occurrenceAt(geometry,fromKm).position,...geometry.points.filter((_,i)=>geometry.cumulativeKm[i]>fromKm&&geometry.cumulativeKm[i]<toKm),occurrenceAt(geometry,toKm).position]
    shape=Object.freeze({kind:'corridor',coordinates:Object.freeze(coordinates.map(p=>Object.freeze([...p]) as PlanningPosition))})
  }
  return Object.freeze({routeId:route.id,geometry,fromKm,toKm,centers:Object.freeze(centers),
    request:Object.freeze({contractVersion:1,catalogVersion:selection.catalogVersion,entityIds:selection.entityIds,radiusId:selection.radiusId,shape})})
}
export const discoveryRadiusKm=(intent:DiscoveryIntent)=>poiRadiusMeters(intent.request.radiusId)/1000
