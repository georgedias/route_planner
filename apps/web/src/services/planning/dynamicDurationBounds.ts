/**
 * Strengthens the relaxed elapsed-time lower bound using mandatory departures.
 * L_i = max(L_(i-1) + 3600 d_i / v_i,max + r_i,min, E_i - 0.0005 s).
 * E_i is the earliest departure relative to start; the half-millisecond allowance
 * respects round-to-millisecond timestamps. Night/terrain caps and optional waits
 * are relaxed, so this is a lower bound, not a feasible schedule.
 */
import { minimumCandidate, relaxedDurationLowerBound } from './durationBounds.ts'
import { isNormalizedScheduleInput, type ScheduleInput } from './scheduleInput.ts'

export function dynamicDurationLowerBound(input:ScheduleInput):number|null {
  if(!isNormalizedScheduleInput(input))return null
  const base=relaxedDurationLowerBound(input)
  if(base===null)return null
  const minimum=minimumCandidate(input)
  let t=0
  for(let i=0;i<input.snapshot.legs.length;i++){
    const l=input.snapshot.legs[i],c=input.snapshot.checkpoints[i]
    t+=l.lengthKm/minimum.nominalSpeedsKmh[l.id]*3600+minimum.restDurationsSec[c.id]
    const earliest=input.windows[i]?.departureNotBeforeMs
    if(earliest!==undefined)t=Math.max(t,(earliest-input.startMs)/1000-.0005)
  }
  if(!Number.isFinite(t))return null
  const margin=Math.max(1e-9,32*Number.EPSILON*(input.snapshot.legs.length+2)*Math.max(1,t))
  return Math.max(base,0,t-margin)
}
