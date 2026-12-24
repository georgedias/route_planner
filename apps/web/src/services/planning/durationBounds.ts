/**
 * Computes a relaxed minimum elapsed-duration bound in canonical seconds.
 * L = Σ(3600 d_i / v_i,max) + Σ r_i,min; fixed values replace extrema.
 * Night/terrain caps can only reduce speeds and waiting is nonnegative.
 * A hard-valid witness supplies an upper bound, independently of the finish objective.
 */
import { freezeSchedule, isNormalizedScheduleInput, type ScheduleInput } from './scheduleInput.ts'
import type { ScheduleCandidate } from './scheduleSimulator.ts'
import type { EvaluatedCandidate } from './autoComputeEngine.ts'

export const MINIMUM_DURATION_TOLERANCE_SEC=.001
export type DurationBounds=Readonly<{
  lowerSec:number;upperSec:number|null;gapSec:number|null
  minimumStatus:'lower-bound-only'|'bounded'|'certified-within-tolerance'
  toleranceSec:number
}>
export function minimumCandidate(input:ScheduleInput):ScheduleCandidate {
  if(!isNormalizedScheduleInput(input))throw Error('Normalize schedule input first')
  return freezeSchedule({
    nominalSpeedsKmh:Object.fromEntries(input.snapshot.legs.map(l=>[l.id,l.fixedKmh??(l.lengthKm===0?l.speedBoundsKmh!.preferred:l.speedBoundsKmh!.max)])),
    restDurationsSec:Object.fromEntries(input.snapshot.checkpoints.map(c=>[c.id,c.fixedRestSec??c.restBoundsSec!.min]))
  })
}
/** Compensated positive sum for nominal estimates, never a verification result. */
export function nominalDurationSec(input:ScheduleInput,candidate:ScheduleCandidate):number {
  let total=0,correction=0
  for(let i=0;i<input.snapshot.legs.length;i++){
    const l=input.snapshot.legs[i],c=input.snapshot.checkpoints[i]
    for(const term of [l.lengthKm/candidate.nominalSpeedsKmh[l.id]*3600,candidate.restDurationsSec[c.id]]){
      const y=term-correction,t=total+y;correction=(t-total)-y;total=t
    }
  }
  return total
}
export function relaxedDurationLowerBound(input:ScheduleInput):number|null {
  if(!isNormalizedScheduleInput(input))return null
  const raw=nominalDurationSec(input,minimumCandidate(input))
  if(!Number.isFinite(raw)||raw<0)return null
  // Downward allowance for floating arithmetic on the captured model
  // (division, multiplication, accumulation); no display rounding.
  // Deliberately overestimates the standard positive-sum roundoff envelope.
  const margin=Math.max(1e-9,16*Number.EPSILON*(input.snapshot.legs.length+2)*Math.max(1,raw))
  return Math.max(0,raw-margin)
}
/** Caller passes only a complete evaluator witness from this search. */
export function reconcileDurationBounds(lowerSec:number,witness:EvaluatedCandidate|null):DurationBounds {
  const upperSec=witness?.schedule.elapsedSec??null
  const gapSec=upperSec===null?null:upperSec-lowerSec
  return freezeSchedule({lowerSec,upperSec,gapSec,
    minimumStatus:gapSec===null?'lower-bound-only':gapSec>=0&&gapSec<=MINIMUM_DURATION_TOLERANCE_SEC?'certified-within-tolerance':'bounded',
    toleranceSec:MINIMUM_DURATION_TOLERANCE_SEC})
}
