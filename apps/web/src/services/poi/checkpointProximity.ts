/** Filter already-discovered destinations by geographic proximity to a chosen
 * checkpoint. Use the same spherical distance convention as route modification;
 * distance from a checkpoint is not a riding detour or route occurrence. */
import type { Position, RoutePlan } from '../../types/route'
import type { ModificationPlace } from '../routeModificationDraft'
import { createGeometrySnapshot, occurrenceAt } from '../planning/routeSnapshot'
import { distanceKm } from '../routeUpdateService'

function validPosition(p:unknown):p is Position {
  return Array.isArray(p) && p.length===2 && p.every(Number.isFinite) && Math.abs(p[0])<=180 && Math.abs(p[1])<=90
}
export function checkpointProximityCenter(route:RoutePlan,checkpointId:string):Position|null {
  const matches=route.checkpoints.filter(cp=>cp.id===checkpointId&&cp.type!=='finish')
  if(matches.length!==1)return null
  const cp=matches[0]
  try{
    // Elevation coverage is irrelevant to geographic checkpoint resolution.
    const geometry=createGeometrySnapshot({coordinates:route.coordinates,elevations:route.coordinates.map(()=>null)})
    const occurrence=occurrenceAt(geometry,cp.distanceKm)
    return validPosition(cp.coordinates)?[...cp.coordinates]:[...occurrence.position]
  }catch{return null}
}
export function checkpointNearbyPlaces(places:readonly ModificationPlace[],center:Position|null,radiusKm:number):{place:ModificationPlace;distanceKm:number}[] {
  if(!validPosition(center)||!Number.isFinite(radiusKm)||radiusKm<=0)return []
  return places.flatMap(place=>{
    const position:Position=[place.longitude,place.latitude]
    if(!validPosition(position))return []
    const km=distanceKm(center,position)
    return km<=radiusKm+1e-9?[{place,distanceKm:km}]:[]
  }).sort((a,b)=>a.distanceKm-b.distanceKm||a.place.id.localeCompare(b.place.id))
}
