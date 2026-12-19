import { nonnegative, positive, record } from './constraintValidation.ts'
import { addElapsedSeconds } from './geographicTime.ts'
import { freezeSchedule, isNormalizedScheduleInput, SCHEDULE_FOUNDATION_VERSION, SCHEDULE_HORIZON_SEC, type ScheduleInput, type PendingConstraint, type ScheduleDiagnostic } from './scheduleInput.ts'

export type ScheduleCandidate=Readonly<{
  nominalSpeedsKmh:Readonly<Record<string,number>>
  restDurationsSec:Readonly<Record<string,number>>
}>
export type FoundationLeg=Readonly<{
  legId:string;occurrenceKey:string;fromCheckpointId:string|null;toCheckpointId:string
  lengthKm:number;nominalKmh:number;effectiveKmh:number|null;movingSec:number
  beginsMs:number;endsMs:number;locked:boolean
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
  // No solar classification in this increment. Unknown is explicit, not day.
  daylight:Readonly<{dayKm:0;nightKm:0;unknownKm:number;dayMovingSec:0;nightMovingSec:0;unknownMovingSec:number}>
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
  add(x:number){const y=x-this.correction,t=this.value+y;this.correction=(t-this.value)-y;this.value=t}
}
export function evaluateSchedule(input:ScheduleInput,candidate:ScheduleCandidate,
  options:Readonly<{signal?:AbortSignal}>={}):FoundationOutcome {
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
  const moving=new Sum(),rest=new Sum(),elapsed=new Sum()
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
    const beginsMs=stamp(),seconds=l.lengthKm===0?0:l.lengthKm/speed*3600
    if(!nonnegative(seconds))return fail('unresolved','duration-overflow','Moving duration cannot be represented',{legId:l.id})
    moving.add(seconds);elapsed.add(seconds)
    const arrivalMs=stamp()
    if(beginsMs===null||arrivalMs===null)return fail('unresolved','horizon','Schedule exceeds supported horizon or clock range',{legId:l.id})
    if(l.lengthKm>0&&arrivalMs<=beginsMs)return fail('unresolved','time-resolution','Positive-distance leg is below timestamp resolution',{legId:l.id})
    rest.add(dwell);elapsed.add(dwell)
    const departureMs=stamp()
    if(departureMs===null)return fail('unresolved','horizon','Schedule exceeds supported horizon or clock range',{checkpointId:c.id})
    legs.push({legId:l.id,occurrenceKey:l.occurrenceKey,fromCheckpointId:l.fromCheckpointId,toCheckpointId:c.id,lengthKm:l.lengthKm,nominalKmh:speed,effectiveKmh:l.lengthKm===0?null:speed,movingSec:seconds,beginsMs,endsMs:arrivalMs,locked:l.fixedKmh!==undefined})
    checkpoints.push({checkpointId:c.id,occurrenceKey:c.occurrenceKey,arrivalMs,departureMs,restSec:dwell,waitSec:0,restLocked:c.fixedRestSec!==undefined})
    if(c.type==='finish')finishArrivalMs=arrivalMs
  }
  if(options.signal?.aborted)return cancelled()
  const completionMs=checkpoints.at(-1)!.departureMs,remainingSec=s.targetDurationSec-elapsed.value
  const targetOverrunSec=Math.max(0,-remainingSec),bufferShortfallSec=Math.max(0,s.config.desiredBufferSec-remainingSec)
  const schedule:FoundationSchedule={
    algorithmVersion:SCHEDULE_FOUNDATION_VERSION,inputRevision:s.inputRevision,actualDistanceKm:s.geometry.lengthKm,
    targetDistanceKm:s.targetDistanceKm,startMs:input.startMs,finishArrivalMs,completionMs,
    movingSec:moving.value,restSec:rest.value,waitSec:0,stoppedSec:rest.value,elapsedSec:elapsed.value,
    absoluteTargetMs:input.absoluteTargetMs,desiredFinishMs:input.desiredFinishMs,remainingSec,bufferShortfallSec,targetOverrunSec,
    targetMet:remainingSec>=0,desiredBufferMet:remainingSec>=s.config.desiredBufferSec,
    daylight:{dayKm:0,nightKm:0,unknownKm:s.geometry.lengthKm,dayMovingSec:0,nightMovingSec:0,unknownMovingSec:moving.value},legs,checkpoints
  }
  const diagnostics:ScheduleDiagnostic[]=[]
  if(input.pendingConstraints.length)diagnostics.push({code:'pending-constraints',message:'Nominal schedule only; unevaluated constraints: '+input.pendingConstraints.join(', ')})
  if(!schedule.targetMet)diagnostics.push({code:'target-overrun',message:'Nominal completion exceeds the absolute ride time limit'})
  else if(!schedule.desiredBufferMet)diagnostics.push({code:'buffer-shortfall',message:'Nominal completion meets target but not desired buffer'})
  return freezeSchedule({status:'evaluated',applicable:false,pendingConstraints:input.pendingConstraints,schedule,diagnostics})
}
