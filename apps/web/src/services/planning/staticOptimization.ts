/**
 * Searches time-independent Auto Compute schedules using deterministic candidates.
 * For fixed rest, v_i(t)=p_i+t(max_i-p_i), 0≤t≤1, so Σ3600d_i/v_i(t)
 * is nonincreasing. Bisection finds a feasible point on that path, not the
 * global preference optimum. Rest budgets use bounded proportional allocation.
 * Only complete simulator witnesses qualify; no Apply or dynamic monotonicity claim.
 */
import { createAllocatedCandidate, evaluateOptimizationCandidate, type EvaluatedCandidate } from './autoComputeEngine.ts'
import { minimumCandidate, nominalDurationSec, relaxedDurationLowerBound, reconcileDurationBounds, type DurationBounds } from './durationBounds.ts'
import { comparePreference, isPreferenceContext, type PreferenceContext } from './preferenceObjective.ts'
import { freezeSchedule, type ScheduleDiagnostic } from './scheduleInput.ts'
import type { ScheduleCandidate } from './scheduleSimulator.ts'
import type { MovingOptions } from './movingTraversal.ts'

export const STATIC_OPTIMIZATION_VERSION='auto-compute-static-v1'
export type StaticOptimizationResult=Readonly<{
  status:'best-verified'|'infeasible'|'unknown'|'assessment'|'unsupported'|'unresolved'|'cancelled'
  algorithmVersion:string;applicable:false;attempted:number;verified:number
  exhausted:boolean;best:EvaluatedCandidate|null;fastest:EvaluatedCandidate|null
  bounds:DurationBounds|null;proof:'absolute-target'|'desired-buffer'|null
  preferenceStatus:'zero-deviation'|'best-verified'|'not-established'
  diagnostics:readonly ScheduleDiagnostic[]
}>
export type StaticOptimizationOptions=MovingOptions&Readonly<{maxCandidates?:number;maxSearchWork?:number}>
const sum=(xs:readonly number[])=>{let total=0,c=0;for(const x of xs){const y=x-c,t=total+y;c=(t-total)-y;total=t}return total}

export function optimizeStaticSchedule(context:PreferenceContext,options:StaticOptimizationOptions={}):StaticOptimizationResult {
  let attempted=0,verified=0,exhausted=false,remaining=options.maxSearchWork??2000000
  let best:EvaluatedCandidate|null=null,fastest:EvaluatedCandidate|null=null,lower:number|null=null
  let proof:StaticOptimizationResult['proof']=null
  const diagnostics:ScheduleDiagnostic[]=[]
  const limit=options.maxCandidates??32
  const done=(status:StaticOptimizationResult['status']):StaticOptimizationResult=>{
    const cancelled=status==='cancelled',b=cancelled?null:best as EvaluatedCandidate|null
    const f=cancelled?null:fastest
    return freezeSchedule({status,algorithmVersion:STATIC_OPTIMIZATION_VERSION,applicable:false,attempted,verified,exhausted,
      best:status==='best-verified'||status==='assessment'?b:null,fastest:f,
      bounds:cancelled||lower===null?null:reconcileDurationBounds(lower,f),
      proof:status==='infeasible'?proof:null,preferenceStatus:status==='best-verified'?(b?.rank.score===0?'zero-deviation':'best-verified'):'not-established',diagnostics})
  }
  const note=(code:string,message:string)=>{if(diagnostics.length<24)diagnostics.push({code,message})}
  const spent=(n:number)=>{if(options.signal?.aborted)return false;if(n>remaining){exhausted=true;return false}remaining-=n;return true}
  if(options.signal?.aborted)return done('cancelled')
  if(!isPreferenceContext(context)||!Number.isSafeInteger(limit)||limit<1||limit>64||
    !Number.isSafeInteger(remaining)||remaining<1||remaining>2000000||
    (options.maxWork!==undefined&&(!Number.isSafeInteger(options.maxWork)||options.maxWork<1||options.maxWork>2000000))){
    note('search-input','Invalid normalized preference context or search limits');return done('unresolved')
  }
  const {input,preferred}=context,s=input.snapshot
  if(s.config.night.mode!=='disabled'||s.config.terrain.enabled||input.windows.some(w=>w!==null&&Object.keys(w).length)){
    note('static-domain','Nighttime, terrain or checkpoint windows require a different search; static refinement not attempted')
    return done('unsupported')
  }
  lower=relaxedDurationLowerBound(input)
  if(lower===null){note('duration-bound','Relaxed duration bound is not representable');return done('unresolved')}
  const target=s.targetDurationSec-s.config.desiredBufferSec
  const seen=new Set<string>()
  const evaluate=(candidate:ScheduleCandidate)=>{
    if(options.signal?.aborted)return
    // Include identity construction in the bounded generation budget.
    if(!spent(2*s.legs.length+1))return
    const key=JSON.stringify([Object.values(candidate.nominalSpeedsKmh),Object.values(candidate.restDurationsSec)])
    if(seen.has(key))return
    if(attempted>=limit){exhausted=true;return}
    seen.add(key);attempted++
    const result=evaluateOptimizationCandidate(context,candidate,options)
    if(result.status==='verified'||result.status==='assessment'||result.status==='target-missed'||result.status==='buffer-missed'){
      if(!fastest||result.schedule.elapsedSec<fastest.schedule.elapsedSec)fastest=result
      if(result.status==='assessment'){best=result;return}
      if(result.status==='verified'){
        verified++
        if(!best||comparePreference(result.rank,best.rank)<0)best=result
      }
    }else if(result.status==='unresolved')exhausted=true
    for(const d of result.diagnostics)if(diagnostics.length<20)diagnostics.push(d)
  }
  evaluate(preferred)
  if(options.signal?.aborted)return done('cancelled')
  if(s.config.strategy==='assess-only'){
    return done(best?'assessment':'unknown')
  }
  const minimum=minimumCandidate(input)
  evaluate(minimum)
  if(options.signal?.aborted)return done('cancelled')
  // Proof independent of any candidate being valid, and of evaluation budget.
  if(lower>target&&!best){
    proof=lower>s.targetDurationSec?'absolute-target':'desired-buffer'
    note('duration-proof',proof==='absolute-target'?'Relaxed minimum exceeds the absolute time limit':'Relaxed minimum exceeds the desired-buffer time limit')
    return done('infeasible')
  }
  if((best as EvaluatedCandidate|null)?.rank.score===0)return done('best-verified')
  // Candidate estimates deliberately keep a tiny slack near the strict finish boundary.
  // Exact endpoint candidates are evaluated separately, without slack.
  const slack=Math.min(.001,Math.max(0,target)*1e-8)
  const fitSpeeds=(rests:ScheduleCandidate['restDurationsSec']):ScheduleCandidate|null=>{
    const at=(t:number):ScheduleCandidate=>({restDurationsSec:rests,nominalSpeedsKmh:Object.fromEntries(s.legs.map(l=>{
      const p=preferred.nominalSpeedsKmh[l.id],m=minimum.nominalSpeedsKmh[l.id]
      return [l.id,t===0?p:t===1?m:Math.min(m,p+t*(m-p))]
    }))})
    const estimate=(t:number)=>{if(!spent(2*s.legs.length+1))return null;return nominalDurationSec(input,at(t))}
    const p=estimate(0);if(p===null)return null
    if(p<=target-slack)return at(0)
    const m=estimate(1);if(m===null||m>target)return null
    if(m>=target-slack)return at(1)
    let lo=0,hi=1
    for(let j=0;j<40;j++){
      const mid=(lo+hi)/2,v=estimate(mid);if(v===null)return null
      if(v>target-slack)lo=mid;else hi=mid
    }
    return at(hi)
  }
  // First try preserving all preferred rests, changing speed only.
  const fitted=fitSpeeds(preferred.restDurationsSec)
  if(fitted)evaluate(fitted)
  if(s.config.strategy!=='speed-only'&&!options.signal?.aborted){
    const minRest=sum(Object.values(minimum.restDurationsSec)),preferredRest=sum(Object.values(preferred.restDurationsSec))
    const fastestMoving=nominalDurationSec(input,{nominalSpeedsKmh:minimum.nominalSpeedsKmh,restDurationsSec:Object.fromEntries(s.checkpoints.map(c=>[c.id,0]))})
    const available=Math.min(preferredRest,target-fastestMoving-slack)
    // Explore the weighted allocation path between minimum and the largest
    // useful budget near preferred total. Include exact minimum and boundary.
    // Uniform sampling is intentionally not a global optimality certificate.
    if(available>=minRest){
      for(let j=0;j<=16;j++){
        if(options.signal?.aborted)break
        if(attempted>=limit){exhausted=true;break}
        if(!spent(2*s.legs.length+1))break
        const total=j===0?available:j===16?minRest:Math.max(minRest,available-(available-minRest)*j/16)
        const a=createAllocatedCandidate(context,total,{signal:options.signal})
        if(a.status!=='ready'){if(a.status==='unresolved')exhausted=true;continue}
        const candidate=fitSpeeds(a.candidate.restDurationsSec)
        if(candidate)evaluate(candidate)
      }
    }
  }
  if(options.signal?.aborted)return done('cancelled')
  if(best){note('bounded-search','Best verified candidate on the sampled static paths; global preference optimum not asserted');return done('best-verified')}
  note('search-unknown','No verified candidate and no duration contradiction; full-domain feasibility remains unknown')
  return done('unknown')
}
