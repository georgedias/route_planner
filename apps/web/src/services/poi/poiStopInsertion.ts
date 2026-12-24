/**
 * Insert a new POI checkpoint, with an optional cycling out-and-back.
 * Chainage identifies a traversal occurrence; the original minor arc is split
 * at that chainage. New distance = old distance + outbound + return distance.
 * Reuse the existing routing/reconciliation engine on a private working route;
 * the active route is never given a temporary checkpoint or mutated here.
 */
import type { Position, RoutePlan, RouteCheckpoint, RouteOccurrence } from '../../types/route'
import { createGeometrySnapshot, occurrenceAt, occurrenceKey } from '../planning/routeSnapshot'
import { prepareRoutePositionProjection } from './discoveryProjection'
import { distanceKm } from '../routeUpdateService'
import { calculateRouteModification, type CalculationResult, type RoutingProvider } from '../routeCalculation'
import { reconcileRouteModification } from '../routeReconciliation'
import { isActiveRoute } from '../persistence/activeRoutePersistence'
import type { RouteUndo } from '../routeTransaction'

const EPS = 1e-6 // km; existing reconciliation tolerance
export const ON_ROUTE_KM = .001 // Explicitly snap only within one metre.
type Stop = Pick<RouteCheckpoint, 'id' | 'name' | 'restDurationMinutes'> & {type: 'split' | 'rest' | 'aid_station'}
export interface PoiInsertionDraft {
  destination: Position
  occurrence: RouteOccurrence
  mode: 'direct' | 'out-and-back'
  stop: Stop
}
export interface PoiInsertionResult {
  routeSnapshot: string
  draftSnapshot: string
  calculation: CalculationResult | null
}
const copy = <T>(value:T):T => JSON.parse(JSON.stringify(value))
const validPosition = (p: Position) => Array.isArray(p) && p.length===2 && p.every(Number.isFinite) && Math.abs(p[0])<=180 && Math.abs(p[1])<=90
export function poiInsertionOccurrences(route:RoutePlan,destination:Position) {
  if(!validPosition(destination)) throw Error('Invalid POI coordinates.')
  return prepareRoutePositionProjection(createGeometrySnapshot(route))(destination).matches
}

/** Reconstruct lineage from the current route, never trust submitted edge indices. */
function prepare(route:RoutePlan,draft:PoiInsertionDraft) {
  if(!isActiveRoute(route)) throw Error('Invalid active route.')
  const g=createGeometrySnapshot(route), {stop,destination,mode}=draft
  if(!validPosition(destination)||!['direct','out-and-back'].includes(mode)) throw Error('Invalid insertion destination or mode.')
  if(!stop||typeof stop.id!=='string'||!stop.id.trim()||['__proto__','prototype','constructor'].includes(stop.id)||typeof stop.name!=='string'||!stop.name.trim()||!['split','rest','aid_station'].includes(stop.type)||!Number.isFinite(stop.restDurationMinutes)||stop.restDurationMinutes<0) throw Error('Invalid new checkpoint.')
  if(new Set(route.checkpoints.map(c=>c.id)).size!==route.checkpoints.length||route.checkpoints.some(c=>c.id===stop.id)||route.checkpoints.filter(c=>c.type==='finish').length!==1||route.targetDistanceKm<=0||route.checkpoints.some(c=>c.type!=='finish'&&(c.distanceKm>g.lengthKm+EPS||c.distanceKm>=route.targetDistanceKm))) throw Error('Invalid or duplicate checkpoint identity or boundary.')
  const o=occurrenceAt(g,draft.occurrence.distanceKm)
  if(occurrenceKey(o)!==occurrenceKey(draft.occurrence)||!poiInsertionOccurrences(route,destination).some(m=>occurrenceKey(m.occurrence)===occurrenceKey(o))) throw Error('Select a current POI route occurrence.')
  const chain=o.distanceKm, gap=distanceKm([...o.position],destination)
  if(mode==='direct'){
    if(gap>ON_ROUTE_KM) throw Error('POI is off the route; calculate an out-and-back.')
    if(chain>=g.lengthKm-EPS||route.checkpoints.some(c=>c.type!=='finish'&&Math.abs(c.distanceKm-chain)<=EPS)) throw Error('A checkpoint already occupies this route position or it is the finish.')
  }else if(gap<=ON_ROUTE_KM) throw Error('POI is already on the route; add a checkpoint directly.')
  // Preserve the split-mode incoming speed of the route segment being divided.
  const next=route.checkpoints.filter(c=>c.type==='finish'||c.distanceKm>chain+EPS).sort((a,b)=>(a.type==='finish'?Infinity:a.distanceKm)-(b.type==='finish'?Infinity:b.distanceKm))[0]
  const checkpoint:RouteCheckpoint={id:stop.id,name:stop.name.trim(),type:stop.type,restDurationMinutes:stop.restDurationMinutes,distanceKm:chain,coordinates:[...o.position],...(next?.averageSpeedKmh!==undefined?{averageSpeedKmh:next.averageSpeedKmh}:{})}
  const working=copy(route)
  let index=o.edgeIndex
  if(o.fraction===1) index++
  else if(o.fraction>0){
    const a=working.elevations[index],b=working.elevations[index+1]
    // Never interpolate across missing elevation samples.
    working.coordinates.splice(index+1,0,[...o.position])
    working.elevations.splice(index+1,0,a===null||b===null?null:a+(b-a)*o.fraction)
    index++
  }
  // Existing engine validates routing endpoints, distances and stale snapshots.
  // Only the private working route has the synthetic checkpoint; original
  // checkpoints are reconciled separately, including one at the departure.
  working.checkpoints=[checkpoint,...working.checkpoints.filter(c=>c.type==='finish')]
  const modification={mode:'out-and-back' as const,checkpointId:stop.id,destination:{longitude:destination[0],latitude:destination[1]}}
  return {working,index,modification,checkpoint,chain,originalLength:g.lengthKm}
}
export async function calculatePoiInsertion(route:RoutePlan,draft:PoiInsertionDraft,provider:RoutingProvider,signal:AbortSignal):Promise<PoiInsertionResult>{
  const routeSnapshot=JSON.stringify(route),draftSnapshot=JSON.stringify(draft)
  if(signal.aborted) throw Error('Calculation cancelled.')
  const p=prepare(route,draft)
  const calculation=draft.mode==='direct'?null:await calculateRouteModification(p.working,p.modification,p.index,p.index,provider,signal)
  if(signal.aborted) throw Error('Calculation cancelled.')
  if(JSON.stringify(route)!==routeSnapshot||JSON.stringify(draft)!==draftSnapshot) throw Error('Route or draft changed; recalculate.')
  const result={routeSnapshot,draftSnapshot,calculation}
  // Check all original checkpoint and target boundaries before exposing preview.
  reconcilePoiInsertion(route,draft,result)
  return result
}
export function reconcilePoiInsertion(route:RoutePlan,draft:PoiInsertionDraft,result:PoiInsertionResult) {
  if(JSON.stringify(route)!==result.routeSnapshot||JSON.stringify(draft)!==result.draftSnapshot) throw Error('Route or draft changed; recalculate.')
  const p=prepare(route,draft)
  let candidate=copy(route),checkpoint=p.checkpoint,deltaKm=0
  if(draft.mode==='out-and-back'){
    const c=result.calculation
    if(!c||c.segment.startIndex!==p.index||c.segment.endIndex!==p.index) throw Error('Invalid insertion calculation or anchor.')
    const r=reconcileRouteModification(p.working,p.modification,c)
    candidate=r.candidate
    checkpoint=candidate.checkpoints.find(x=>x.id===draft.stop.id)!
    deltaKm=candidate.distanceKm-p.originalLength
    if(deltaKm<=0||Math.abs(deltaKm-c.deltaKm)>EPS) throw Error('Invalid detour distance.')
    // Keep the original synchronized target policy, independent targets unchanged.
    candidate.targetDistanceKm=Math.abs(route.targetDistanceKm-p.originalLength)<=EPS?candidate.distanceKm:route.targetDistanceKm
    candidate.checkpoints=copy(route.checkpoints).map(c=>{
      if(c.type==='finish'){
        const {coordinates,...finish}=c
        return {...finish,distanceKm:candidate.targetDistanceKm,...(coordinates&&Math.abs(route.targetDistanceKm-p.originalLength)<=EPS?{coordinates:[...candidate.coordinates.at(-1)!] as Position}:{})}
      }
      // A checkpoint exactly at departure remains BEFORE the new detour.
      return {...c,distanceKm:c.distanceKm>p.chain+EPS?c.distanceKm+deltaKm:c.distanceKm}
    })
  }else if(result.calculation!==null) throw Error('Unexpected direct-insertion routing calculation.')
  candidate.checkpoints=[...candidate.checkpoints,checkpoint].sort((a,b)=>a.distanceKm-b.distanceKm)
  if(!isActiveRoute(candidate)||candidate.checkpoints.some(c=>c.type!=='finish'&&(c.distanceKm>candidate.distanceKm+EPS||c.distanceKm>=candidate.targetDistanceKm))) throw Error('Checkpoint would exceed course or target boundary.')
  // Do not erase saved constraints or claim a current Auto Compute schedule.
  // The existing revision check detects changed checkpoint/geometry snapshots.
  return {candidate,checkpoint,deltaKm,working:p.working}
}
export function preparePoiInsertionApplication(route:RoutePlan,draft:PoiInsertionDraft,result:PoiInsertionResult):{route:RoutePlan;undo:RouteUndo}{
  if(draft.mode==='out-and-back'&&result.calculation?.providerKind!=='production') throw Error('Production routing is required to apply a detour.')
  const {candidate}=reconcilePoiInsertion(route,draft,result)
  return {route:candidate,undo:{before:result.routeSnapshot,after:JSON.stringify(candidate)}}
}
