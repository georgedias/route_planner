/**
 * Simulates one immutable pacing/rest candidate along ordered route occurrences.
 * Moving time = distance / speed × 3600; elapsed = moving + rest + waiting.
 * UTC timestamps are rounded once from cumulative elapsed seconds; caps and
 * checkpoint windows are evaluated in traversal order. Never optimizes or Applies.
 */
import { evaluateCheckpointWindow } from './checkpointWindow.ts'
import { evaluateMovingLeg, movingPreference, MovingBudget, MOVING_ALGORITHM_VERSION, type MovingOptions, type MovingSubleg } from './movingTraversal.ts'
import { nonnegative, positive, record } from './constraintValidation.ts'
import { addElapsedSeconds } from './geographicTime.ts'
import { freezeSchedule, isNormalizedScheduleInput, SCHEDULE_FOUNDATION_VERSION, SCHEDULE_HORIZON_SEC, type ScheduleInput, type PendingConstraint, type ScheduleDiagnostic } from './scheduleInput.ts'

export const COMPLETE_SCHEDULE_VERSION='schedule-complete-v3'

export type ScheduleCandidate=Readonly<{
  nominalSpeedsKmh:Readonly<Record<string,number>>
  restDurationsSec:Readonly<Record<string,number>>
}>
export type FoundationLeg=Readonly<{
  legId:string;occurrenceKey:string;fromCheckpointId:string|null;toCheckpointId:string
  lengthKm:number;nominalKmh:number;effectiveKmh:number|null;movingSec:number
  beginsMs:number;endsMs:number;locked:boolean;sublegs?:readonly MovingSubleg[]
}>
export type FoundationCheckpoint=Readonly<{
  checkpointId:string;occurrenceKey:string;arrivalMs:number;departureMs:number
  restSec:number;waitSec:number;restLocked:boolean
}>
export type FoundationSchedule=Readonly<{
  algorithmVersion:string;inputRevision:string;actualDistanceKm:number;targetDistanceKm:number
  startMs:number;finishArrivalMs:number;completionMs:number;movingSec:number;restSec:number;waitSec:number
  stoppedSec:number;elapsedSec:number;absoluteTargetMs:number;desiredFinishMs:number
  remainingSec:number;bufferShortfallSec:number;targetOverrunSec:number;targetMet:boolean;desiredBufferMet:boolean
  // Unknown is explicit, not day.
  daylight:Readonly<{dayKm:number;nightKm:number;unknownKm:number;dayMovingSec:number;nightMovingSec:number;unknownMovingSec:number}>
  legs:readonly FoundationLeg[];checkpoints:readonly FoundationCheckpoint[]
}>
export type FoundationOutcome=
  |Readonly<{status:'evaluated';applicable:false;pendingConstraints:readonly PendingConstraint[];schedule:FoundationSchedule;diagnostics:readonly ScheduleDiagnostic[]}>
  |Readonly<{status:'violated'|'unresolved'|'cancelled';applicable:false;diagnostics:readonly ScheduleDiagnostic[]}>

/** The evaluator never optimizes, relaxes fixed values or applies changes. */
export function createPreferredCandidate(input:ScheduleInput):ScheduleCandidate {
  if(!isNormalizedScheduleInput(input))throw Error('Normalize schedule input first')
  const {legs,checkpoints}=input.snapshot
  return freezeSchedule({
    nominalSpeedsKmh:Object.fromEntries(legs.map(l=>[l.id,l.fixedKmh??l.speedBoundsKmh!.preferred])),
    restDurationsSec:Object.fromEntries(checkpoints.map(c=>[c.id,c.fixedRestSec??c.restBoundsSec!.preferred]))
  })
}
const owns=(o:object,k:string)=>Object.prototype.hasOwnProperty.call(o,k)
function exactKeys(map:unknown,ids:readonly string[]):map is Record<string,unknown> {
  return record(map)&&Object.keys(map).length===ids.length&&ids.every(id=>owns(map,id))
}
/** Compensated accumulation: timestamp rounding is from cumulative elapsed
 * time, never a succession of separately rounded moving/rest events. */
class Sum {
  value=0
  private correction=0
  preview(x:number){return this.value+(x-this.correction)}
  add(x:number){const y=x-this.correction,t=this.value+y;this.correction=(t-this.value)-y;this.value=t}
}
export function evaluateSchedule(input:ScheduleInput,candidate:ScheduleCandidate,
  options:Readonly<{signal?:AbortSignal}>={}):FoundationOutcome {
  return evaluate(input,candidate,options,'nominal')
}
/** Builds a candidate from terrain-adjusted soft preferences without modifying locks. */
export function createTerrainPreferredCandidate(input:ScheduleInput,options:MovingOptions={}):ScheduleCandidate {
  const original=createPreferredCandidate(input),budget=new MovingBudget(options)
  return freezeSchedule({...original,nominalSpeedsKmh:Object.fromEntries(input.snapshot.legs.map(l=>[l.id,movingPreference(input,l,budget)]))})
}
/** Moving-only diagnostic evaluator retained for comparison; windows remain pending. */
export function evaluateConstrainedSchedule(input:ScheduleInput,candidate:ScheduleCandidate,options:MovingOptions={}):FoundationOutcome {
  return evaluate(input,candidate,options,'moving')
}
/** Full candidate evaluation: moving constraints and all normalized intermediate
 * checkpoint windows. A valid candidate is not an optimization or Apply decision. */
export function evaluateCompleteSchedule(input:ScheduleInput,candidate:ScheduleCandidate,options:MovingOptions={}):FoundationOutcome {
  return evaluate(input,candidate,options,'complete')
}
function evaluate(input:ScheduleInput,candidate:ScheduleCandidate,options:MovingOptions,mode:'nominal'|'moving'|'complete'):FoundationOutcome {
  const constrained=mode!=='nominal',complete=mode==='complete'
  const fail=(status:'violated'|'unresolved'|'cancelled',code:string,message:string,ids:Pick<ScheduleDiagnostic,'checkpointId'|'legId'>={}):FoundationOutcome=>
    freezeSchedule({status,applicable:false,diagnostics:[{code,message,...ids}]})
  const cancelled=()=>fail('cancelled','cancelled','Schedule evaluation cancelled')
  if(options.signal?.aborted)return cancelled()
  if(!isNormalizedScheduleInput(input))return fail('unresolved','invalid-input','Normalize schedule input first')
  const s=input.snapshot
  if(!record(candidate)||Object.keys(candidate).length!==2||
    !exactKeys(candidate.nominalSpeedsKmh,s.legs.map(l=>l.id))||
    !exactKeys(candidate.restDurationsSec,s.checkpoints.map(c=>c.id)))
    return fail('unresolved','candidate-identity','Candidate must contain exactly one value for every captured leg and checkpoint')
  let budget:MovingBudget|undefined
  try{if(constrained)budget=new MovingBudget(options)}catch(e){return fail('unresolved','moving-budget',String(e))}
  const dayKm=new Sum(),nightKm=new Sum(),unknownKm=new Sum(),daySec=new Sum(),nightSec=new Sum(),unknownSec=new Sum()
  const warnings:ScheduleDiagnostic[]=[]
  const moving=new Sum(),rest=new Sum(),waiting=new Sum(),elapsed=new Sum()
  const legs:FoundationLeg[]=[],checkpoints:FoundationCheckpoint[]=[]
  let finishArrivalMs=input.startMs
  const stamp=()=>elapsed.value>SCHEDULE_HORIZON_SEC?null:addElapsedSeconds(input.startMs,elapsed.value)
  for(let i=0;i<s.legs.length;i++){
    if(options.signal?.aborted)return cancelled()
    const l=s.legs[i],c=s.checkpoints[i],speed=candidate.nominalSpeedsKmh[l.id],dwell=candidate.restDurationsSec[c.id]
    if(!positive(speed)||!nonnegative(dwell))return fail('unresolved','candidate-value','Candidate speeds must be positive and rest durations nonnegative and finite',{legId:l.id,checkpointId:c.id})
    if(l.fixedKmh!==undefined&&speed!==l.fixedKmh)return fail('violated','fixed-speed','Candidate changes a fixed nominal speed',{legId:l.id})
    if(l.lengthKm>0&&l.speedBoundsKmh&&(speed<l.speedBoundsKmh.min||speed>l.speedBoundsKmh.max))return fail('violated','speed-bound','Candidate violates nominal speed bounds',{legId:l.id})
    if(c.fixedRestSec!==undefined&&dwell!==c.fixedRestSec)return fail('violated','fixed-rest','Candidate changes a fixed rest duration',{checkpointId:c.id})
    if(c.restBoundsSec&&(dwell<c.restBoundsSec.min||dwell>c.restBoundsSec.max))return fail('violated','rest-bound','Candidate violates rest bounds',{checkpointId:c.id})
    const beginsMs=stamp()
    let seconds=l.lengthKm===0?0:l.lengthKm/speed*3600
    let sublegs:readonly MovingSubleg[]|undefined
    if(budget){
      const result=evaluateMovingLeg(input,l,speed,seconds=>{const total=seconds===0?elapsed.value:elapsed.preview(seconds);return total>SCHEDULE_HORIZON_SEC?null:addElapsedSeconds(input.startMs,total)},options,budget)
      if(result.status!=='evaluated')return fail(result.status,result.code,result.message,{legId:l.id})
      seconds=result.movingSec;sublegs=result.sublegs
      for(const w of result.warnings)warnings.push({code:'terrain-warning',message:w,legId:l.id})
      for(const x of sublegs){
        const d=x.toKm-x.fromKm
        if(x.daylight==='day'){dayKm.add(d);daySec.add(x.movingSec)}
        else if(x.daylight==='night'){nightKm.add(d);nightSec.add(x.movingSec)}
        else{unknownKm.add(d);unknownSec.add(x.movingSec)}
      }
    }
    if(!nonnegative(seconds))return fail('unresolved','duration-overflow','Moving duration cannot be represented',{legId:l.id})
    moving.add(seconds);elapsed.add(seconds)
    const arrivalMs=stamp()
    if(beginsMs===null||arrivalMs===null)return fail('unresolved','horizon','Schedule exceeds supported horizon or clock range',{legId:l.id})
    if(sublegs?.length&&(sublegs[0].beginsMs!==beginsMs||sublegs.at(-1)!.endsMs!==arrivalMs))
      return fail('unresolved','moving-reconciliation','Moving timeline did not reconcile to leg timestamps',{legId:l.id})
    if(l.lengthKm>0&&arrivalMs<=beginsMs)return fail('unresolved','time-resolution','Positive-distance leg is below timestamp resolution',{legId:l.id})
    rest.add(dwell);elapsed.add(dwell)
    const restEndMs=stamp()
    if(restEndMs===null)return fail('unresolved','horizon','Schedule exceeds supported horizon or clock range',{checkpointId:c.id})
    let waitSec=0,departureMs=restEndMs
    if(complete){
      try{budget!.spend()}catch(e){return options.signal?.aborted?cancelled():fail('unresolved','checkpoint-budget',String(e),{checkpointId:c.id})}
      const result=evaluateCheckpointWindow(input.windows[i],c.restEligible,input.startMs,arrivalMs,restEndMs,elapsed.value)
      if(result.status!=='evaluated')return fail(result.status,result.code,result.message,{checkpointId:c.id})
      waitSec=result.waitSec
      if(waitSec>0){waiting.add(waitSec);elapsed.add(waitSec)}
      const actual=stamp()
      if(actual===null)return fail('unresolved','horizon','Checkpoint waiting exceeds supported horizon or clock range',{checkpointId:c.id})
      if(actual!==result.departureMs)return fail('unresolved','waiting-reconciliation','Checkpoint departure did not reconcile after waiting',{checkpointId:c.id})
      departureMs=actual
    }
    legs.push({legId:l.id,occurrenceKey:l.occurrenceKey,fromCheckpointId:l.fromCheckpointId,toCheckpointId:c.id,lengthKm:l.lengthKm,nominalKmh:speed,effectiveKmh:l.lengthKm===0?null:constrained?l.lengthKm/seconds*3600:speed,movingSec:seconds,beginsMs,endsMs:arrivalMs,locked:l.fixedKmh!==undefined,...(sublegs?{sublegs}:{})})
    checkpoints.push({checkpointId:c.id,occurrenceKey:c.occurrenceKey,arrivalMs,departureMs,restSec:dwell,waitSec,restLocked:c.fixedRestSec!==undefined})
    if(c.type==='finish')finishArrivalMs=arrivalMs
  }
  if(options.signal?.aborted)return cancelled()
  const completionMs=checkpoints.at(-1)!.departureMs,remainingSec=s.targetDurationSec-elapsed.value
  const targetOverrunSec=Math.max(0,-remainingSec),bufferShortfallSec=Math.max(0,s.config.desiredBufferSec-remainingSec)
  if(constrained&&(Math.abs(dayKm.value+nightKm.value+unknownKm.value-s.geometry.lengthKm)>Math.max(1e-8,s.geometry.lengthKm*1e-10)||
    Math.abs(daySec.value+nightSec.value+unknownSec.value-moving.value)>Math.max(1e-8,moving.value*1e-10)))
    return fail('unresolved','moving-reconciliation','Moving distance or duration does not reconcile')
  const stoppedSec=rest.value+waiting.value
  if(!Number.isFinite(stoppedSec)||Math.abs(moving.value+stoppedSec-elapsed.value)>.001)
    return fail('unresolved','elapsed-reconciliation','Moving, rest and waiting duration do not reconcile')
  const schedule:FoundationSchedule={
    algorithmVersion:complete?COMPLETE_SCHEDULE_VERSION:constrained?MOVING_ALGORITHM_VERSION:SCHEDULE_FOUNDATION_VERSION,inputRevision:s.inputRevision,actualDistanceKm:s.geometry.lengthKm,
    targetDistanceKm:s.targetDistanceKm,startMs:input.startMs,finishArrivalMs,completionMs,
    movingSec:moving.value,restSec:rest.value,waitSec:waiting.value,stoppedSec,elapsedSec:elapsed.value,
    absoluteTargetMs:input.absoluteTargetMs,desiredFinishMs:input.desiredFinishMs,remainingSec,bufferShortfallSec,targetOverrunSec,
    targetMet:remainingSec>=0,desiredBufferMet:remainingSec>=s.config.desiredBufferSec,
    daylight:constrained?{dayKm:dayKm.value,nightKm:nightKm.value,unknownKm:unknownKm.value,dayMovingSec:daySec.value,nightMovingSec:nightSec.value,unknownMovingSec:unknownSec.value}:{dayKm:0,nightKm:0,unknownKm:s.geometry.lengthKm,dayMovingSec:0,nightMovingSec:0,unknownMovingSec:moving.value},legs,checkpoints
  }
  const diagnostics:ScheduleDiagnostic[]=[...warnings]
  const pendingConstraints=complete?[]:constrained?input.pendingConstraints.filter(x=>x==='checkpoint-windows'):input.pendingConstraints
  const label=complete?'Complete candidate':constrained?'Moving-constrained':'Nominal'
  if(pendingConstraints.length)diagnostics.push({code:'pending-constraints',message:label+' schedule only; unevaluated constraints: '+pendingConstraints.join(', ')})
  if(!schedule.targetMet)diagnostics.push({code:'target-overrun',message:label+' completion exceeds the absolute ride time limit'})
  else if(!schedule.desiredBufferMet)diagnostics.push({code:'buffer-shortfall',message:label+' completion meets target but not desired buffer'})
  return freezeSchedule({status:'evaluated',applicable:false,pendingConstraints,schedule,diagnostics})
}
