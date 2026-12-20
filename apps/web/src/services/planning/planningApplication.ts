/**
 * Authorizes one plan-only transaction from a current, client-issued verified
 * witness. Nominal speeds and configured rests persist separately from effective
 * moving time and additional waiting; elapsed = moving + rest + waiting.
 * Exact captured route and workspace guard Apply; persisted revision guards display.
 */
import type { AppliedScheduleV1, RoutePlan } from '../../types/route'
import type { AutoComputeClient, ComputationOutcome } from './autoComputeClient.ts'
import type { ComputationInput } from './computationProtocol.ts'
import { validComputationReport } from './computationProtocol.ts'
import { capturePlanningSnapshot } from './routeSnapshot.ts'
import { PINNED_RULES_VERSION, validPinnedZone } from './pinnedZoneData.ts'
import { GEOGRAPHIC_VERSION } from './geographicProvider.ts'
import { COMPLETE_SCHEDULE_VERSION } from './scheduleSimulator.ts'
import { createPinnedClockRules } from './pinnedClockRules.ts'
import { nonnegative, positive } from './constraintValidation.ts'
import { freezeSchedule } from './scheduleInput.ts'

const clone=<T>(v:T):T=>JSON.parse(JSON.stringify(v))
const near=(a:number,b:number)=>Number.isFinite(a)&&Number.isFinite(b)&&Math.abs(a-b)<=.001
// Library copies receive new IDs. The display revision covers the plan, not its storage identity.
const displaySnapshot=(r:RoutePlan)=>capturePlanningSnapshot({...r,id:'applied-plan'},'applied-schedule',true)
const signature=(r:RoutePlan)=>displaySnapshot(r).inputRevision
const versions=(s:AppliedScheduleV1)=>s.schemaVersion===1&&s.algorithmVersion===COMPLETE_SCHEDULE_VERSION&&
  ['auto-compute-static-v1','auto-compute-dynamic-v1'].includes(s.engineVersion)&&s.clockRulesVersion===PINNED_RULES_VERSION&&
  (s.zoneDataVersion===GEOGRAPHIC_VERSION||s.zoneDataVersion==='unavailable')&&validPinnedZone(s.startZoneId)
export type PlanningApplication=Readonly<{before:string;workspaceKey:string;route:RoutePlan}>
const issued=new WeakSet<PlanningApplication>()
export function preparePlanningApplication(client:AutoComputeClient,outcome:ComputationOutcome,input:ComputationInput,
  original:RoutePlan,confirmSplit:boolean):PlanningApplication {
  const before=JSON.stringify(original),report=outcome.report
  const {planning:_,...originalBase}=original
  const {planning:__,...inputBase}=input.route
  if(JSON.stringify(originalBase)!==JSON.stringify(inputBase)||!client.canPreview(outcome,input)||
    !report||report.status!=='computed'||!validComputationReport(report,input)||report.strategy==='assess-only'||
    report.optimization.status!=='best-verified'||!report.optimization.best||!input.route.planning)
    throw Error('No current verified pacing proposal. Calculate again.')
  if(original.speedMode==='overall'&&!confirmSplit)throw Error('Confirm switching to speed for each segment.')
  const snap=capturePlanningSnapshot(input.route,input.workspaceKey,input.acknowledgeMismatch)
  const witness=report.optimization.best,s=witness.schedule
  if(snap.inputRevision!==report.inputRevision||snap.distanceMismatch&&!snap.distanceMismatchAcknowledged||
    !s.targetMet||!s.desiredBufferMet||!near(s.actualDistanceKm,snap.geometry.lengthKm))
    throw Error('Verified schedule does not match the captured route.')
  const next=clone(original)
  next.planning=clone(input.route.planning)
  next.speedMode='split'
  const checkpoints=new Map(next.checkpoints.map(c=>[c.id,c]))
  const rows=snap.legs.map((l,i)=>{
    const c=snap.checkpoints[i],sl=s.legs[i],sc=s.checkpoints[i]
    const speed=witness.candidate.nominalSpeedsKmh[l.id],rest=witness.candidate.restDurationsSec[c.id]
    if(sl.occurrenceKey!==l.occurrenceKey||sc.occurrenceKey!==c.occurrenceKey||!near(sl.lengthKm,l.lengthKm)||
      !positive(speed)||!nonnegative(rest)||l.fixedKmh!==undefined&&speed!==l.fixedKmh||
      c.fixedRestSec!==undefined&&rest!==c.fixedRestSec||
      l.lengthKm>0&&(speed<l.speedBoundsKmh!.min||speed>l.speedBoundsKmh!.max)||
      c.restEligible&&(rest<c.restBoundsSec!.min||rest>c.restBoundsSec!.max))
      throw Error('Verified schedule violates a captured checkpoint constraint.')
    const cp=checkpoints.get(c.id)!
    cp.averageSpeedKmh=speed
    if(c.restEligible&&c.fixedRestSec===undefined)cp.restDurationMinutes=rest/60
    return {checkpointId:c.id,lengthKm:sl.lengthKm,nominalKmh:speed,effectiveKmh:sl.effectiveKmh,
      movingSec:sl.movingSec,restSec:sc.restSec,waitSec:sc.waitSec,arrivalMs:sc.arrivalMs,departureMs:sc.departureMs}
  })
  next.appliedSchedule={schemaVersion:1,algorithmVersion:s.algorithmVersion,engineVersion:report.optimization.algorithmVersion,
    routeRevision:signature(next),clockRulesVersion:report.clockRulesVersion,zoneDataVersion:report.zoneDataVersion,startZoneId:report.startZoneId,
    startMs:s.startMs,completionMs:s.completionMs,actualDistanceKm:s.actualDistanceKm,elapsedSec:s.elapsedSec,movingSec:s.movingSec,
    restSec:s.restSec,waitSec:s.waitSec,rows}
  if(!currentAppliedSchedule(next))throw Error('Applied schedule did not reconcile with the proposed route.')
  const application=freezeSchedule({before,workspaceKey:input.workspaceKey,route:next})
  issued.add(application)
  return application
}
export function consumePlanningApplication(value:PlanningApplication,route:RoutePlan,workspaceKey:string):RoutePlan {
  if(!issued.has(value)||value.workspaceKey!==workspaceKey||JSON.stringify(route)!==value.before)
    throw Error('Route or workspace changed; calculate again.')
  issued.delete(value)
  return clone(value.route)
}
/** Never use stale or unsupported timeline data for current estimates. */
export function currentAppliedSchedule(route:RoutePlan):AppliedScheduleV1|null {
  try{
    const s=route.appliedSchedule
    if(!s||!route.planning||((route.planning.night.mode==='fixed-local'||!route.planning.startZoneId)&&s.zoneDataVersion!==GEOGRAPHIC_VERSION)||route.speedMode!=='split'||!versions(s)||!Array.isArray(s.rows))return null
    const snap=displaySnapshot(route)
    if(s.routeRevision!==snap.inputRevision)return null
    if(s.rows.length!==snap.legs.length||!near(s.actualDistanceKm,snap.geometry.lengthKm)||
      ![s.elapsedSec,s.movingSec,s.restSec,s.waitSec].every(nonnegative)||!Number.isSafeInteger(s.startMs)||!Number.isSafeInteger(s.completionMs)||
      !near((s.completionMs-s.startMs)/1000,s.elapsedSec)||!near(s.elapsedSec,s.movingSec+s.restSec+s.waitSec)||
      s.elapsedSec>snap.targetDurationSec-route.planning.desiredBufferSec)return null
    const rules=createPinnedClockRules()
    const start=rules.resolve({...snap.start,zoneId:s.startZoneId})
    if(start.status!=='resolved'||start.instantMs!==s.startMs||snap.start.zoneId&&snap.start.zoneId!==s.startZoneId)return null
    let last=s.startMs,moving=0,rest=0,wait=0
    for(let i=0;i<s.rows.length;i++){
      const r=s.rows[i],l=snap.legs[i],c=snap.checkpoints[i]
      if(r.checkpointId!==c.id||!near(r.lengthKm,l.lengthKm)||r.nominalKmh!==l.originalKmh||
        !near(r.restSec,c.originalRestSec)||![r.movingSec,r.restSec,r.waitSec].every(nonnegative)||
        !Number.isSafeInteger(r.arrivalMs)||!Number.isSafeInteger(r.departureMs)||r.arrivalMs<last||r.departureMs<r.arrivalMs||
        !near((r.arrivalMs-last)/1000,r.movingSec)||!near((r.departureMs-r.arrivalMs)/1000,r.restSec+r.waitSec)||
        (r.lengthKm===0?r.effectiveKmh!==null:!positive(r.effectiveKmh)||!near(r.effectiveKmh,r.lengthKm/r.movingSec*3600)))return null
      last=r.departureMs;moving+=r.movingSec;rest+=r.restSec;wait+=r.waitSec
    }
    if(last!==s.completionMs||!near(moving,s.movingSec)||!near(rest,s.restSec)||!near(wait,s.waitSec))return null
    return s
  }catch{return null}
}
