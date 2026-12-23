/**
 * Generates a window-directed rest-transfer trial without altering total rest.
 * A prefix/suffix transfer Δ is removed proportionally to available donor slack
 * and added by capped weighted water filling to eligible recipients.
 * Fixed durations and zero-weight recipient minima are protected. This is a
 * candidate generator, not a window-feasibility proof; the full simulator decides.
 */
import { isPreferenceContext, rankCandidate, type PreferenceContext } from './preferenceObjective.ts'
import { freezeSchedule } from './scheduleInput.ts'
import type { ScheduleCandidate } from './scheduleSimulator.ts'

export type RestTransfer=Readonly<{candidate:ScheduleCandidate;transferredSec:number;checkpointId:string;direction:'earlier'|'later'}>

export function redistributeWindowRest(context:PreferenceContext,candidate:ScheduleCandidate,
  checkpointId:string,code:'arrival-deadline'|'departure-latest'|'waiting-ineligible',
  fraction:number,signal?:AbortSignal):RestTransfer|null {
  if(signal?.aborted||!isPreferenceContext(context)||!rankCandidate(context,candidate)||!Number.isFinite(fraction)||fraction<=0||fraction>1)return null
  const s=context.input.snapshot,j=s.checkpoints.findIndex(c=>c.id===checkpointId)
  if(j<0)return null
  const window=context.input.windows[j]
  if(!window||(code==='arrival-deadline'?window.arrivalNotAfterMs===undefined:code==='departure-latest'?window.departureNotAfterMs===undefined:code==='waiting-ineligible'?window.departureNotBeforeMs===undefined:true))return null
  // Arrival cannot be affected by rest at the arrival checkpoint itself.
  // Departure-latest includes current dwell; ineligible waiting must be shifted upstream.
  const cut=code==='departure-latest'?j+1:j
  const earlier=code!=='waiting-ineligible'
  const donors:{id:string;slack:number;min:number}[]=[],recipients:{id:string;cap:number;weight:number;max:number}[]=[]
  let available=0,capacity=0,maxWeight=0
  for(let i=0;i<s.checkpoints.length;i++){
    if(signal?.aborted)return null
    const c=s.checkpoints[i],b=c.restBoundsSec
    if(c.fixedRestSec!==undefined||!c.restEligible||!b)continue
    const r=candidate.restDurationsSec[c.id],donate=earlier?i<cut:i>=cut
    if(donate&&r>b.min){const slack=r-b.min;donors.push({id:c.id,slack,min:b.min});available+=slack}
    if(!donate&&r<b.max){
      const weight=s.config.restAllocation==='explicit-weights'?c.allocationWeight??b.preferred:b.preferred
      if(weight>0){const cap=b.max-r;recipients.push({id:c.id,cap,weight,max:b.max});capacity+=cap;maxWeight=Math.max(maxWeight,weight)}
    }
  }
  const amount=Math.min(available,capacity)*fraction
  if(!Number.isFinite(amount)||amount<=0)return null
  const rests={...candidate.restDurationsSec}
  for(const d of donors){if(signal?.aborted)return null;rests[d.id]=Math.max(d.min,rests[d.id]-amount*(d.slack/available))}
  // Sort saturation thresholds rather than repeatedly scanning remaining recipients.
  const slots=recipients.map(r=>({...r,weight:r.weight/maxWeight,cap:Math.min(r.cap,amount)}))
  if(slots.some(r=>r.weight<=0||!Number.isFinite(r.cap/r.weight)))return null
  slots.sort((a,b)=>a.cap/a.weight-b.cap/b.weight)
  const suffix=new Array<number>(slots.length+1).fill(0)
  for(let i=slots.length-1;i>=0;i--)suffix[i]=suffix[i+1]+slots[i].weight
  let left=amount
  for(let i=0;i<slots.length;i++){
    if(signal?.aborted)return null
    const r=slots[i],share=left*r.weight/suffix[i]
    if(share>=r.cap){const prior=rests[r.id];rests[r.id]=Math.min(r.max,prior+r.cap);left=Math.max(0,left-(rests[r.id]-prior));continue}
    for(let k=i;k<slots.length;k++){
      if(signal?.aborted)return null
      const x=slots[k];rests[x.id]=Math.min(x.max,rests[x.id]+Math.min(x.cap,left*x.weight/suffix[i]))
    }
    break
  }
  let removed=0,added=0
  for(const d of donors)removed+=candidate.restDurationsSec[d.id]-rests[d.id]
  for(const r of recipients)added+=rests[r.id]-candidate.restDurationsSec[r.id]
  const tolerance=Math.max(1e-9,64*Number.EPSILON*s.checkpoints.length*Math.max(1,amount))
  if(signal?.aborted||removed<=0||added<=0||Math.abs(removed-amount)>tolerance||Math.abs(added-removed)>tolerance)return null
  const trial={nominalSpeedsKmh:{...candidate.nominalSpeedsKmh},restDurationsSec:rests}
  if(!rankCandidate(context,trial))return null
  return freezeSchedule({candidate:trial,transferredSec:removed,checkpointId,direction:earlier?'earlier':'later'})
}
