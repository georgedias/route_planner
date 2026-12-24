/**
 * Scores a normalized candidate without changing its values or determining feasibility.
 * E_speed = Σ(d_i · ((v_i - p_i)/max(1 km/h, width_i))²) / Σd_i.
 * E_rest = mean(((r_i - p_i)/max(60 s, width_i))²); J = mean of active groups.
 * Locked and strategy-frozen values are excluded. Rank by J, total absolute deviation,
 * then interleaved speed/rest vector in original traversal order.
 */
import { nonnegative, positive, record } from './constraintValidation.ts'
import { MovingBudget, movingPreference, type MovingOptions } from './movingTraversal.ts'
import { freezeSchedule, isNormalizedScheduleInput, type ScheduleInput } from './scheduleInput.ts'
import type { ScheduleCandidate } from './scheduleSimulator.ts'

export type PreferenceContext=Readonly<{input:ScheduleInput;preferred:ScheduleCandidate}>
export type PreferenceRank=Readonly<{score:number;speedError:number|null;restError:number|null;absoluteDeviation:number;vector:readonly number[]}>
export type PreferenceContextOutcome=Readonly<{status:'ready';context:PreferenceContext}>|Readonly<{status:'unresolved'|'cancelled';message:string}>
const issued=new WeakSet<PreferenceContext>()
export const isPreferenceContext=(context:PreferenceContext)=>issued.has(context)
export function createPreferenceContext(input:ScheduleInput,options:MovingOptions={}):PreferenceContextOutcome {
  const fail=(message:string):PreferenceContextOutcome=>freezeSchedule({status:options.signal?.aborted?'cancelled':'unresolved',message})
  if(options.signal?.aborted)return fail('Preference computation cancelled')
  if(!isNormalizedScheduleInput(input))return fail('Normalize schedule input first')
  try{
    const budget=new MovingBudget(options),s=input.snapshot
    const speeds=s.legs.map(l=>{budget.spend();return [l.id,movingPreference(input,l,budget)] as const})
    const rests=s.checkpoints.map(c=>{budget.spend();return [c.id,c.fixedRestSec??c.restBoundsSec!.preferred] as const})
    const context=freezeSchedule({input,preferred:{nominalSpeedsKmh:Object.fromEntries(speeds),restDurationsSec:Object.fromEntries(rests)}})
    issued.add(context)
    return freezeSchedule({status:'ready',context})
  }catch(e){return fail(e instanceof Error?e.message:'Preference computation failed')}
}
const exactKeys=(map:unknown,ids:readonly string[]):map is Record<string,number>=>
  record(map)&&Object.keys(map).length===ids.length&&ids.every(id=>Object.prototype.hasOwnProperty.call(map,id))
/** Null indicates invalid identity, bounds, fixed value or unsupported numeric rank.
 * This scoring function alone cannot qualify a candidate for use. */
export function rankCandidate(context:PreferenceContext,candidate:ScheduleCandidate):PreferenceRank|null {
  if(!isPreferenceContext(context)||!record(candidate)||Object.keys(candidate).length!==2)return null
  const s=context.input.snapshot
  if(!exactKeys(candidate.nominalSpeedsKmh,s.legs.map(x=>x.id))||!exactKeys(candidate.restDurationsSec,s.checkpoints.map(x=>x.id)))return null
  let speedTerm=0,distance=0,restTerm=0,count=0,absoluteDeviation=0
  const vector:number[]=[]
  for(let i=0;i<s.legs.length;i++){
    const l=s.legs[i],c=s.checkpoints[i],v=candidate.nominalSpeedsKmh[l.id],r=candidate.restDurationsSec[c.id]
    if(!positive(v)||!nonnegative(r))return null
    const sb=l.speedBoundsKmh,rb=c.restBoundsSec
    if(l.fixedKmh!==undefined&&v!==l.fixedKmh||c.fixedRestSec!==undefined&&r!==c.fixedRestSec||
      l.lengthKm>0&&sb&&(v<sb.min||v>sb.max)||rb&&(r<rb.min||r>rb.max))return null
    vector.push(v,r)
    if(l.lengthKm>0&&l.fixedKmh===undefined&&sb){
      const delta=v-context.preferred.nominalSpeedsKmh[l.id],d=delta/Math.max(1,sb.max-sb.min)
      speedTerm+=l.lengthKm*d*d;distance+=l.lengthKm;absoluteDeviation+=Math.abs(delta)
    }
    if(c.restEligible&&c.fixedRestSec===undefined&&rb){
      const delta=r-context.preferred.restDurationsSec[c.id],d=delta/Math.max(60,rb.max-rb.min)
      restTerm+=d*d;count++;absoluteDeviation+=Math.abs(delta)
    }
  }
  const speedError=distance>0?speedTerm/distance:null,restError=count>0?restTerm/count:null
  const groups=Number(speedError!==null)+Number(restError!==null)
  const score=groups?((speedError??0)+(restError??0))/groups:0
  if(!Number.isFinite(score)||!Number.isFinite(absoluteDeviation))return null
  return freezeSchedule({score,speedError,restError,absoluteDeviation,vector})
}
export function comparePreference(a:PreferenceRank,b:PreferenceRank):number {
  const cmp=(x:number,y:number)=>x<y?-1:x>y?1:0
  const order=cmp(a.score,b.score)||cmp(a.absoluteDeviation,b.absoluteDeviation)
  if(order)return order
  for(let i=0;i<Math.min(a.vector.length,b.vector.length);i++){
    const d=cmp(a.vector[i],b.vector[i]);if(d)return d
  }
  return cmp(a.vector.length,b.vector.length)
}
