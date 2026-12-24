import type { PlanningSnapshot, RoutePlan, RoutePlanningConfigV1 } from '../../types/route'
import { capturePlanningSnapshot } from './routeSnapshot.ts'
import { addElapsedSeconds, resolvePlanningStart, resolveWindow, type GeographicZoneLookup, type ResolvedWindow } from './geographicTime.ts'
import { createPinnedClockRules } from './pinnedClockRules.ts'

/** Foundation boundary; later simulator versions will consume the pending constraints. */
export const SCHEDULE_HORIZON_SEC=14*86400
export const SCHEDULE_FOUNDATION_VERSION='schedule-foundation-v1'
export type PendingConstraint='nighttime'|'terrain'|'checkpoint-windows'
export type ScheduleDiagnostic=Readonly<{code:string;message:string;checkpointId?:string;legId?:string}>
export type ScheduleInput=Readonly<{
  snapshot:PlanningSnapshot & {readonly config:RoutePlanningConfigV1}
  startMs:number; startZoneId:string; zoneSource:'explicit'|'geographic'
  clockRulesVersion:string; zoneDataVersion:string
  absoluteTargetMs:number; desiredFinishMs:number
  windows:readonly (ResolvedWindow|null)[]
  pendingConstraints:readonly PendingConstraint[]
}>
export type ScheduleNormalization=
  |Readonly<{status:'ready';input:ScheduleInput}>
  |Readonly<{status:'unresolved'|'cancelled';diagnostics:readonly ScheduleDiagnostic[]}>

export function freezeSchedule<T>(value:T):T {
  if(value&&typeof value==='object'&&!Object.isFrozen(value)){
    for(const child of Object.values(value))freezeSchedule(child)
    Object.freeze(value)
  }
  return value
}
const issued=new WeakSet<ScheduleInput>()
/** Only consume a locally normalized input. A future worker normalizes its own
 * captured route inside the worker, rather than trusting arbitrary deserialized DTOs. */
export const isNormalizedScheduleInput=(value:ScheduleInput):boolean=>issued.has(value)

export function normalizeScheduleInput(route:RoutePlan,workspaceKey:string,acknowledgeMismatch=false,
  options:Readonly<{lookup?:GeographicZoneLookup;signal?:AbortSignal}>={}):ScheduleNormalization {
  const fail=(code:string,message:string,checkpointId?:string):ScheduleNormalization=>freezeSchedule({
    status:'unresolved',diagnostics:[{code,message,...(checkpointId===undefined?{}:{checkpointId})}]
  })
  const cancelled=():ScheduleNormalization=>freezeSchedule({status:'cancelled',diagnostics:[{code:'cancelled',message:'Schedule normalization cancelled'}]})
  if(options.signal?.aborted)return cancelled()
  try{
    if(!route||!Array.isArray(route.coordinates)||route.coordinates.length>100001||!Array.isArray(route.checkpoints)||route.checkpoints.length>100001)
      return fail('input-limit','Route or checkpoint count exceeds the supported input bound, or input is invalid')
    const snapshot=capturePlanningSnapshot(route,workspaceKey,acknowledgeMismatch)
    const config=snapshot.config
    if(!config)return fail('configuration-required','Auto Compute configuration is required')
    if(snapshot.distanceMismatch&&!snapshot.distanceMismatchAcknowledged)return fail('distance-mismatch','Acknowledge the actual route and configured target distance difference')
    if(snapshot.targetDurationSec>SCHEDULE_HORIZON_SEC)return fail('horizon','Target duration exceeds the supported 14-day horizon')
    if(options.signal?.aborted)return cancelled()
    const rules=createPinnedClockRules(),start=resolvePlanningStart(snapshot,rules,options.lookup)
    if(start.status==='zone-unresolved')return fail('start-zone',start.zone.status==='resolved'?'Start zone unresolved':start.zone.reason)
    if(start.clock.status!=='resolved')return fail('start-clock',start.clock.reason)
    const startMs=start.clock.instantMs
    const absoluteTargetMs=addElapsedSeconds(startMs,snapshot.targetDurationSec)
    const desiredFinishMs=addElapsedSeconds(startMs,snapshot.targetDurationSec-config.desiredBufferSec)
    if(absoluteTargetMs===null||desiredFinishMs===null)return fail('clock-range','Target or desired finish is outside supported clock rules')
    const windows:(ResolvedWindow|null)[]=[]
    for(const c of snapshot.checkpoints){
      if(options.signal?.aborted)return cancelled()
      if(!c.window){windows.push(null);continue}
      const result=resolveWindow(c.window,rules)
      if(result.status!=='resolved')return fail('checkpoint-clock',result.field+': '+result.reason,c.id)
      windows.push(result.window)
    }
    const pendingConstraints:PendingConstraint[]=[]
    if(config.night.mode!=='disabled')pendingConstraints.push('nighttime')
    if(config.terrain.enabled)pendingConstraints.push('terrain')
    if(windows.some(w=>w!==null&&Object.keys(w).length>0))pendingConstraints.push('checkpoint-windows')
    const input:ScheduleInput=freezeSchedule({
      snapshot:{...snapshot,config},startMs,startZoneId:start.clock.zoneId,zoneSource:start.zoneSource,
      clockRulesVersion:start.clock.rulesVersion,zoneDataVersion:start.zoneDataVersion,absoluteTargetMs,desiredFinishMs,windows,pendingConstraints
    })
    issued.add(input)
    return freezeSchedule({status:'ready',input})
  }catch(e){return options.signal?.aborted?cancelled():fail('invalid-input',e instanceof Error?e.message:'Invalid schedule input')}
}
