/**
 * Versioned, plain-data Auto Compute message boundary. Canonical JSON captures
 * route, draft configuration, workspace and limits without cloning Vue proxies.
 * Revision tokens correlate messages; exact canonical input (not the hash) is
 * required for preview freshness. No worker message authorizes Apply.
 */
import type { RoutePlan, Strategy } from '../../types/route'
import { finite, nonnegative, record } from './constraintValidation.ts'
import type { StaticOptimizationResult } from './staticOptimization.ts'
import type { DynamicOptimizationResult } from './dynamicOptimization.ts'
import type { ScheduleDiagnostic } from './scheduleInput.ts'

export const COMPUTATION_PROTOCOL=1
export const MAX_WATCHDOG_MS=15000
const MAX_PAYLOAD=32*1024*1024,MAX_ITEMS=2000000
export const COMPUTATION_STAGES=['validating','geography','normalizing','preferences','optimizing'] as const
export type ComputationStage=typeof COMPUTATION_STAGES[number]
export type ComputationLimits=Readonly<{maxCandidates?:number;maxSearchWork?:number;maxWork?:number;maxTotalMovingWork?:number}>
export type ComputationInput=Readonly<{route:RoutePlan;workspaceKey:string;acknowledgeMismatch:boolean;limits?:ComputationLimits}>
export type ComputeRequest=Readonly<{protocol:1;type:'compute';id:number;revision:string;payload:string}>
export type ComputedReport=Readonly<{
  status:'computed';applicable:false;inputRevision:string;strategy:Strategy;startMs:number;startZoneId:string
  zoneSource:'explicit'|'geographic';clockRulesVersion:string;zoneDataVersion:string
}>& (Readonly<{engine:'static';optimization:StaticOptimizationResult}>|Readonly<{engine:'dynamic';optimization:DynamicOptimizationResult}>)
export type ComputationReport=ComputedReport|Readonly<{status:'unresolved'|'cancelled';applicable:false;diagnostics:readonly ScheduleDiagnostic[]}>
type Envelope=Readonly<{protocol:1;id:number;revision:string}>
export type ComputeResponse=Envelope&(Readonly<{type:'progress';stage:ComputationStage}>|Readonly<{type:'result';report:ComputationReport}>|Readonly<{type:'failure';message:string}>)

const validInt=(v:unknown,max:number)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=1&&v<=max
const keys=(o:Record<string,unknown>,allowed:readonly string[])=>Object.keys(o).every(k=>allowed.includes(k))
export function assertComputationInput(value:unknown):asserts value is ComputationInput {
  if(!record(value)||!keys(value,['route','workspaceKey','acknowledgeMismatch','limits'])||
    typeof value.workspaceKey!=='string'||!value.workspaceKey.trim()||value.workspaceKey.length>1024||
    typeof value.acknowledgeMismatch!=='boolean'||!record(value.route))throw Error('Invalid computation input')
  const r=value.route
  if(!Array.isArray(r.coordinates)||r.coordinates.length<2||r.coordinates.length>100001||
    !Array.isArray(r.elevations)||r.elevations.length!==r.coordinates.length||
    !Array.isArray(r.checkpoints)||r.checkpoints.length<1||r.checkpoints.length>100001)throw Error('Invalid computation route size')
  if(value.limits!==undefined){
    const l=value.limits
    if(!record(l)||!keys(l,['maxCandidates','maxSearchWork','maxWork','maxTotalMovingWork'])||
      Object.entries(l).some(([k,v])=>v!==undefined&&!validInt(v,k==='maxCandidates'?64:k==='maxTotalMovingWork'?64000000:2000000)))throw Error('Invalid computation limits')
  }
}
function canonical(value:unknown):string {
  let items=0,chars=0
  const seen=new Set<object>()
  const copy=(v:unknown,depth:number):unknown=>{
    if(++items>MAX_ITEMS||depth>32)throw Error('Computation input structure exceeds limit')
    if(v===null||typeof v==='boolean')return v
    if(typeof v==='string'){chars+=v.length;if(chars>MAX_PAYLOAD)throw Error('Computation input exceeds size limit');return v}
    if(typeof v==='number'){if(!finite(v))throw Error('Nonfinite computation input');return v}
    if(!Array.isArray(v)&&!record(v))throw Error('Computation input must contain plain data')
    if(seen.has(v))throw Error('Cyclic computation input')
    seen.add(v)
    let result:unknown
    if(Array.isArray(v)){
      if(v.length>MAX_ITEMS-items)throw Error('Computation input array exceeds limit')
      result=Array.from(v,x=>copy(x,depth+1))
    }else{
      const entries:[string,unknown][]=[]
      for(const k of Object.keys(v).sort()){
        chars+=k.length;if(chars>MAX_PAYLOAD)throw Error('Computation input exceeds size limit')
        if(v[k]!==undefined)entries.push([k,copy(v[k],depth+1)])
      }
      result=Object.fromEntries(entries)
    }
    seen.delete(v);return result
  }
  const payload=JSON.stringify(copy(value,0))
  if(payload.length>MAX_PAYLOAD)throw Error('Computation input exceeds size limit')
  return payload
}
export function captureComputationInput(input:ComputationInput):string {
  assertComputationInput(input)
  return canonical(input)
}
/** Noncryptographic correlation token. Exact input string remains authoritative. */
export function computationRevision(payload:string):string {
  let h=2166136261
  for(let i=0;i<payload.length;i++)h=Math.imul(h^payload.charCodeAt(i),16777619)
  return (h>>>0).toString(16).padStart(8,'0')
}
export function decodeComputationRequest(message:unknown):{request:ComputeRequest;input:ComputationInput} {
  if(!record(message)||message.protocol!==COMPUTATION_PROTOCOL||message.type!=='compute'||!validInt(message.id,Number.MAX_SAFE_INTEGER)||
    typeof message.payload!=='string'||message.payload.length>MAX_PAYLOAD||
    typeof message.revision!=='string'||message.revision!==computationRevision(message.payload))throw Error('Invalid computation request envelope')
  const input:unknown=JSON.parse(message.payload)
  assertComputationInput(input)
  if(canonical(input)!==message.payload)throw Error('Noncanonical computation input')
  return {request:message as ComputeRequest,input}
}
const ints=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
const diagnostics=(v:unknown)=>Array.isArray(v)&&v.length<=100001&&v.every(d=>record(d)&&typeof d.code==='string'&&typeof d.message==='string'&&
  (d.checkpointId===undefined||typeof d.checkpointId==='string')&&(d.legId===undefined||typeof d.legId==='string'))
const approx=(a:number,b:number)=>Math.abs(a-b)<=Math.max(.001,Math.max(Math.abs(a),Math.abs(b))*1e-10)
/** Validate returned witness structure and reconciliation without re-running the
 * expensive solver on the main thread. The application-owned worker remains
 * the computation authority; transaction verification is a later boundary. */
function validWitness(v:unknown,r:Record<string,unknown>,input:ComputationInput):boolean {
  if(!record(v)||v.applicable!==false||!['verified','target-missed','buffer-missed','assessment'].includes(String(v.status))||
    !record(v.candidate)||!record(v.schedule)||!record(v.rank)||!diagnostics(v.diagnostics))return false
  const c=v.candidate,s=v.schedule,k=v.rank
  if(!record(c.nominalSpeedsKmh)||!record(c.restDurationsSec)||!Array.isArray(s.legs)||!Array.isArray(s.checkpoints)||
    s.legs.length!==input.route.checkpoints.length||s.checkpoints.length!==s.legs.length||
    s.inputRevision!==r.inputRevision||s.startMs!==r.startMs||s.algorithmVersion!=='schedule-complete-v3')return false
  const expected=[...input.route.checkpoints.filter(x=>x.type!=='finish').sort((a,b)=>a.distanceKm-b.distanceKm),...input.route.checkpoints.filter(x=>x.type==='finish')]
  if(Object.keys(c.nominalSpeedsKmh).length!==expected.length||Object.keys(c.restDurationsSec).length!==expected.length)return false
  if(!nonnegative(k.score)||!nonnegative(k.absoluteDeviation)||!(k.speedError===null||nonnegative(k.speedError))||
    !(k.restError===null||nonnegative(k.restError))||!Array.isArray(k.vector)||k.vector.length!==2*expected.length||!k.vector.every(nonnegative))return false
  if(!nonnegative(s.elapsedSec)||!nonnegative(s.movingSec)||!nonnegative(s.restSec)||!nonnegative(s.waitSec)||!nonnegative(s.stoppedSec)||
    !finite(s.remainingSec)||!nonnegative(s.bufferShortfallSec)||!nonnegative(s.targetOverrunSec)||!nonnegative(s.actualDistanceKm)||s.targetDistanceKm!==input.route.targetDistanceKm||
    !ints(s.startMs)||!ints(s.finishArrivalMs)||!ints(s.completionMs)||!ints(s.absoluteTargetMs)||!ints(s.desiredFinishMs)||
    typeof s.targetMet!=='boolean'||typeof s.desiredBufferMet!=='boolean'||!record(s.daylight))return false
  const target=input.route.timeLimitMinutes*60,buffer=input.route.planning?.desiredBufferSec??0
  if(!approx(s.elapsedSec,s.movingSec+s.restSec+s.waitSec)||!approx(s.stoppedSec,s.restSec+s.waitSec)||
    !approx(s.remainingSec,target-s.elapsedSec)||!approx(s.targetOverrunSec,Math.max(0,-s.remainingSec))||
    !approx(s.bufferShortfallSec,Math.max(0,buffer-s.remainingSec))||s.targetMet!==(s.remainingSec>=0)||s.desiredBufferMet!==(s.remainingSec>=buffer)||
    s.absoluteTargetMs!==s.startMs+Math.round(target*1000)||s.desiredFinishMs!==s.startMs+Math.round((target-buffer)*1000)||
    s.completionMs!==s.startMs+Math.round(s.elapsedSec*1000))return false
  if(v.status==='verified'&&(!s.targetMet||!s.desiredBufferMet)||v.status==='target-missed'&&s.targetMet||
    v.status==='buffer-missed'&&(!s.targetMet||s.desiredBufferMet)||v.status==='assessment'&&r.strategy!=='assess-only')return false
  let last=s.startMs,from:string|null=null,dist=0,moving=0,rest=0,wait=0,sublegCount=0
  const daylight={dayKm:0,nightKm:0,unknownKm:0,dayMovingSec:0,nightMovingSec:0,unknownMovingSec:0}
  for(let i=0;i<expected.length;i++){
    const l:unknown=s.legs[i],p:unknown=s.checkpoints[i],id=expected[i].id,legId=JSON.stringify([from,id])
    if(!record(l)||!record(p)||l.legId!==legId||l.toCheckpointId!==id||l.fromCheckpointId!==from||p.checkpointId!==id||
      !finite(l.nominalKmh)||l.nominalKmh<=0||l.nominalKmh!==c.nominalSpeedsKmh[legId]||!nonnegative(l.movingSec)||
      !nonnegative(l.lengthKm)||!nonnegative(p.restSec)||p.restSec!==c.restDurationsSec[id]||!nonnegative(p.waitSec)||
      l.beginsMs!==last||!ints(l.endsMs)||l.endsMs<last||p.arrivalMs!==l.endsMs||!ints(p.departureMs)||p.departureMs<p.arrivalMs||
      !approx((l.endsMs-last)/1000,l.movingSec)||!approx((p.departureMs-p.arrivalMs)/1000,p.restSec+p.waitSec)||
      typeof l.locked!=='boolean'||typeof p.restLocked!=='boolean'||typeof l.occurrenceKey!=='string'||typeof p.occurrenceKey!=='string'||
      (l.lengthKm===0?l.effectiveKmh!==null:!finite(l.effectiveKmh)||l.effectiveKmh<=0||!approx(l.effectiveKmh,l.lengthKm/l.movingSec*3600))||
      !Array.isArray(l.sublegs)||k.vector[2*i]!==l.nominalKmh||k.vector[2*i+1]!==p.restSec)return false
    sublegCount+=l.sublegs.length;if(sublegCount>2000000)return false
    let subLast=last,subTime=0,subDistance=0
    for(const part of l.sublegs){
      if(!record(part)||part.beginsMs!==subLast||!ints(part.endsMs)||part.endsMs<subLast||
        !nonnegative(part.movingSec)||!finite(part.speedKmh)||part.speedKmh<=0||!nonnegative(part.fromKm)||!nonnegative(part.toKm)||part.toKm<part.fromKm||
        !['day','night','uncertain'].includes(String(part.daylight)))return false
      const d=part.toKm-part.fromKm
      // A positive sub-millisecond fragment may share a rounded timestamp,
      // but must still account for its physical distance and exact duration.
      if(part.endsMs===subLast&&(d<=0||part.movingSec<=0||part.movingSec>.001||
        Math.abs(d/part.speedKmh*3600-part.movingSec)>1e-9))return false
      if(!approx(part.fromKm,dist+subDistance)||!approx((part.endsMs-part.beginsMs)/1000,part.movingSec))return false
      subDistance+=d;subLast=part.endsMs;subTime+=part.movingSec
      const kind=part.daylight==='day'?'day':part.daylight==='night'?'night':'unknown'
      daylight[`${kind}Km`]+=d;daylight[`${kind}MovingSec`]+=part.movingSec
    }
    if(subLast!==l.endsMs||!approx(subTime,l.movingSec)||!approx(subDistance,l.lengthKm))return false
    moving+=l.movingSec;dist+=l.lengthKm;rest+=p.restSec;wait+=p.waitSec;last=p.departureMs;from=id
    if(i===expected.length-1&&p.arrivalMs!==s.finishArrivalMs)return false
  }
  if(!Object.entries(daylight).every(([key,expected])=>{const actual=(s.daylight as Record<string,unknown>)[key];return nonnegative(actual)&&approx(actual,expected)}))return false
  return last===s.completionMs&&approx(dist,s.actualDistanceKm)&&approx(moving,s.movingSec)&&approx(rest,s.restSec)&&approx(wait,s.waitSec)
}
export function validComputationReport(value:unknown,input:ComputationInput):value is ComputationReport {
  if(!record(value)||value.applicable!==false)return false
  if(value.status==='unresolved'||value.status==='cancelled')return diagnostics(value.diagnostics)
  if(value.status!=='computed'||!['static','dynamic'].includes(String(value.engine))||typeof value.inputRevision!=='string'||
    !/^[a-f0-9]{16}$/.test(value.inputRevision)||value.strategy!==input.route.planning?.strategy||!ints(value.startMs)||
    typeof value.startZoneId!=='string'||!['explicit','geographic'].includes(String(value.zoneSource))||
    typeof value.clockRulesVersion!=='string'||typeof value.zoneDataVersion!=='string'||!record(value.optimization))return false
  const o=value.optimization,config=input.route.planning
  if(!config)return false
  const dynamic=config.night.mode!=='disabled'||config.terrain.enabled||Object.values(config.restOverridesByCheckpointId).some(c=>c.window&&Object.keys(c.window).length>0)
  if(value.engine!==(dynamic?'dynamic':'static')||o.algorithmVersion!==(dynamic?'auto-compute-dynamic-v1':'auto-compute-static-v1'))return false
  if(o.applicable!==false||!['best-verified','infeasible','unknown','assessment','unresolved','cancelled'].includes(String(o.status))||
    !ints(o.attempted)||o.attempted>(input.limits?.maxCandidates??(dynamic?48:32))||!ints(o.verified)||o.verified>o.attempted||
    typeof o.exhausted!=='boolean'||!diagnostics(o.diagnostics)||!['zero-deviation','best-verified','not-established'].includes(String(o.preferenceStatus)))return false
  if(dynamic&&(!ints(o.violated)||!ints(o.unresolved)||o.violated+o.unresolved+o.verified>o.attempted||
    !ints(o.searchWorkUsed)||o.searchWorkUsed>(input.limits?.maxSearchWork??2000000)||
    !ints(o.movingWorkReserved)||o.movingWorkReserved>(input.limits?.maxTotalMovingWork??32000000)))return false
  if(o.best!==null&&!validWitness(o.best,value,input)||o.fastest!==null&&!validWitness(o.fastest,value,input))return false
  if(o.status==='best-verified'&&(!record(o.best)||o.best.status!=='verified'||o.verified<1)||
    o.status==='assessment'&&(!record(o.best)||o.best.status!=='assessment'||value.strategy!=='assess-only')||
    !['best-verified','assessment'].includes(String(o.status))&&o.best!==null||
    value.strategy==='assess-only'&&o.status==='best-verified'||o.status==='cancelled'&&(o.fastest!==null||o.bounds!==null))return false
  if(o.bounds!==null){
    const b=o.bounds
    if(!record(b)||!nonnegative(b.lowerSec)||b.toleranceSec!==.001||!['lower-bound-only','bounded','certified-within-tolerance'].includes(String(b.minimumStatus)))return false
    if(b.upperSec===null){if(b.gapSec!==null||b.minimumStatus!=='lower-bound-only'||o.fastest!==null)return false}
    else if(!nonnegative(b.upperSec)||!nonnegative(b.gapSec)||!approx(b.upperSec-b.lowerSec,b.gapSec)||!record(o.fastest)||!record(o.fastest.schedule)||
      b.upperSec!==o.fastest.schedule.elapsedSec||b.minimumStatus==='lower-bound-only'||b.minimumStatus==='certified-within-tolerance'&&b.gapSec>b.toleranceSec)return false
  }
  if(o.status==='infeasible'){
    if(!record(o.bounds)||!finite(o.bounds.lowerSec)||!['absolute-target','desired-buffer'].includes(String(o.proof)))return false
    const absolute=input.route.timeLimitMinutes*60,desired=absolute-(config.desiredBufferSec??0)
    if(o.proof==='absolute-target'?o.bounds.lowerSec<=absolute:o.bounds.lowerSec<=desired||o.bounds.lowerSec>absolute)return false
  }else if(o.proof!==null)return false
  return true
}
