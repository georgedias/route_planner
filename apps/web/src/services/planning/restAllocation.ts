/**
 * Allocates a candidate's total rest seconds across eligible, adjustable stops.
 * r_i = min_i + min(max_i - min_i, λ w_i); fixed rests are excluded from redistribution.
 * λ satisfies the remaining rest budget after fixed values and minima.
 * Sorted saturation thresholds give O(n log n) bounded water-filling; waiting is not rest.
 */
import { nonnegative } from './constraintValidation.ts'
import { freezeSchedule, isNormalizedScheduleInput, SCHEDULE_HORIZON_SEC, type ScheduleInput } from './scheduleInput.ts'

export type RestAllocationOutcome=
  |Readonly<{status:'allocated';restDurationsSec:Readonly<Record<string,number>>;totalRestSec:number;requestedRestSec:number}>
  |Readonly<{status:'conflict'|'unresolved'|'cancelled';code:string;message:string}>

// Compensated sums keep the reconciliation error independent of stop count.
function sum(values:Iterable<number>):number {
  let total=0,correction=0
  for(const x of values){const y=x-correction,t=total+y;correction=(t-total)-y;total=t}
  return total
}
type Slot={index:number;min:number;max:number;weight:number;capacity:number;threshold:number}
export function allocateRestDurations(input:ScheduleInput,totalRestSec:number,
  options:Readonly<{signal?:AbortSignal}>={}):RestAllocationOutcome {
  const fail=(status:'conflict'|'unresolved'|'cancelled',code:string,message:string):RestAllocationOutcome=>freezeSchedule({status,code,message})
  const cancel=()=>fail('cancelled','cancelled','Rest allocation cancelled')
  if(options.signal?.aborted)return cancel()
  if(!isNormalizedScheduleInput(input)||!nonnegative(totalRestSec)||totalRestSec>SCHEDULE_HORIZON_SEC)
    return fail('unresolved','allocation-input','Expected normalized input and finite total rest within the schedule horizon')
  const {checkpoints,config}=input.snapshot
  const base:number[]=[],slots:Slot[]=[]
  let maxWeight=0
  for(let i=0;i<checkpoints.length;i++){
    if(options.signal?.aborted)return cancel()
    const c=checkpoints[i]
    if(c.fixedRestSec!==undefined){base.push(c.fixedRestSec);continue}
    const b=c.restBoundsSec
    if(!c.restEligible||!b)return fail('unresolved','allocation-eligibility','Adjustable rest is not eligible')
    base.push(b.min)
    const weight=config.restAllocation==='explicit-weights'?c.allocationWeight??b.preferred:b.preferred
    if(!nonnegative(weight))return fail('unresolved','allocation-weight','Invalid rest weight')
    if(weight>0&&b.max>b.min){
      slots.push({index:i,min:b.min,max:b.max,weight,capacity:b.max-b.min,threshold:0})
      maxWeight=Math.max(maxWeight,weight)
    }
  }
  const minimum=sum(base)
  if(!Number.isFinite(minimum))return fail('unresolved','allocation-range','Minimum rest total cannot be represented')
  if(totalRestSec<minimum)return fail('conflict','below-fixed-plus-minima','Requested total is below fixed rest plus adjustable minima')
  let residual=totalRestSec-minimum
  const result=()=>{
    const actual=sum(base)
    // Never change a fixed duration or exceed an individual bound to hide round-off.
    const tolerance=Math.max(1e-9,16*Number.EPSILON*Math.max(1,totalRestSec))
    return Math.abs(actual-totalRestSec)>tolerance
      ?fail('unresolved','allocation-reconciliation','Allocated total cannot be reconciled at canonical precision')
      :freezeSchedule({status:'allocated' as const,restDurationsSec:Object.fromEntries(checkpoints.map((c,i)=>[c.id,base[i]])),totalRestSec:actual,requestedRestSec:totalRestSec})
  }
  if(residual===0)return result()
  if(!slots.length)return fail('conflict','insufficient-positive-weight-capacity','No positive-weight adjustable capacity for residual rest')
  // Cap each capacity at residual: larger capacity cannot be reached in this allocation.
  // Scale weights to avoid overflow; unsupported underflow is explicit rather than silently zero.
  for(const slot of slots){
    slot.capacity=Math.min(slot.capacity,residual)
    slot.weight/=maxWeight
    if(slot.weight===0)return fail('unresolved','allocation-precision','Weight dynamic range exceeds supported precision')
    slot.threshold=slot.capacity/slot.weight
    if(!Number.isFinite(slot.threshold))return fail('unresolved','allocation-precision','Saturation threshold exceeds supported precision')
  }
  if(sum(slots.map(x=>x.capacity))<residual)
    return fail('conflict','insufficient-positive-weight-capacity','Residual exceeds positive-weight adjustable capacity')
  slots.sort((a,b)=>a.threshold-b.threshold||a.index-b.index)
  // Suffix sums avoid subtracting a dominant saturated weight from the active weight sum.
  const suffix=new Array<number>(slots.length+1).fill(0)
  for(let j=slots.length-1;j>=0;j--)suffix[j]=suffix[j+1]+slots[j].weight
  for(let j=0;j<slots.length;j++){
    if(options.signal?.aborted)return cancel()
    const slot=slots[j],share=residual*(slot.weight/suffix[j])
    if(share>=slot.capacity){
      base[slot.index]=Math.min(slot.max,slot.min+slot.capacity)
      residual=Math.max(0,residual-(base[slot.index]-slot.min))
      if(residual===0)break
    }else{
      for(let k=j;k<slots.length;k++){
        if(options.signal?.aborted)return cancel()
        const x=slots[k],amount=residual*(x.weight/suffix[j])
        base[x.index]=Math.min(x.max,x.min+Math.min(x.capacity,amount))
      }
      break
    }
  }
  return options.signal?.aborted?cancel():result()
}
