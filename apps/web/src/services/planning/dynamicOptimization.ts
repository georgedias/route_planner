/**
 * Bounded, deterministic search for time-dependent pacing and rest schedules.
 * Nonmonotonic exposure forbids whole-schedule bisection. Search samples both
 * sides of preferences, then refines verified/diagnostic anchors; all trials
 * use the complete simulator. J and tie-breaks are supplied by preferenceObjective.
 * Duration certificates require an independently evaluated hard-valid witness.
 * Search limits are candidate count, generation work and reserved simulator work.
 */
import { createAllocatedCandidate, evaluateOptimizationCandidate, type CandidateEvaluation, type EvaluatedCandidate } from './autoComputeEngine.ts'
import { minimumCandidate, reconcileDurationBounds, type DurationBounds } from './durationBounds.ts'
import { dynamicDurationLowerBound } from './dynamicDurationBounds.ts'
import { comparePreference, isPreferenceContext, type PreferenceContext } from './preferenceObjective.ts'
import { freezeSchedule, SCHEDULE_HORIZON_SEC, type ScheduleDiagnostic } from './scheduleInput.ts'
import type { ScheduleCandidate } from './scheduleSimulator.ts'
import type { MovingOptions } from './movingTraversal.ts'
import { redistributeWindowRest } from './windowRestRedistribution.ts'

export const DYNAMIC_OPTIMIZATION_VERSION='auto-compute-dynamic-v1'
export type CandidateOrigin=Readonly<{kind:'preferred'|'extremal'|'proportional'|'speed-refinement'|'window-redistribution';checkpointId?:string;transferredSec?:number}>
export type DynamicOptimizationOptions=MovingOptions&Readonly<{maxCandidates?:number;maxSearchWork?:number;maxTotalMovingWork?:number}>
export type DynamicOptimizationResult=Readonly<{
  status:'best-verified'|'infeasible'|'unknown'|'assessment'|'unresolved'|'cancelled'
  algorithmVersion:string;applicable:false;attempted:number;verified:number;violated:number;unresolved:number
  exhausted:boolean;best:EvaluatedCandidate|null;fastest:EvaluatedCandidate|null
  bestOrigin:CandidateOrigin|null;fastestOrigin:CandidateOrigin|null
  bounds:DurationBounds|null;proof:'absolute-target'|'desired-buffer'|null
  preferenceStatus:'zero-deviation'|'best-verified'|'not-established'
  searchWorkUsed:number;movingWorkReserved:number;diagnostics:readonly ScheduleDiagnostic[]
}>
type Witness={result:EvaluatedCandidate;origin:CandidateOrigin}
type Trial={candidate:ScheduleCandidate;origin:CandidateOrigin;failure:ScheduleDiagnostic}
const sum=(xs:readonly number[])=>{let total=0,c=0;for(const x of xs){const y=x-c,t=total+y;c=(t-total)-y;total=t}return total}
const validLimit=(x:number,max:number)=>Number.isSafeInteger(x)&&x>=1&&x<=max
const blend=(a:number,b:number,t:number)=>t===0?a:t===1?b:Math.max(Math.min(a,b),Math.min(Math.max(a,b),a+(b-a)*t))

export function optimizeDynamicSchedule(context:PreferenceContext,options:DynamicOptimizationOptions={}):DynamicOptimizationResult {
  const limit=options.maxCandidates??48,searchLimit=options.maxSearchWork??2000000
  const perCandidate=options.maxWork??1000000,totalBudget=options.maxTotalMovingWork??32000000
  let attempted=0,verified=0,violated=0,unresolved=0,searchWorkUsed=0,movingWorkReserved=0,exhausted=false,cancelled=false
  let best:Witness|null=null,fastest:Witness|null=null,assessment:Witness|null=null,lower:number|null=null
  let proof:DynamicOptimizationResult['proof']=null
  const diagnostics:ScheduleDiagnostic[]=[],failures:Trial[]=[]
  const note=(code:string,message:string)=>{if(diagnostics.length<32&&!diagnostics.some(d=>d.code===code&&d.message===message))diagnostics.push({code,message})}
  const stopped=()=>cancelled||!!options.signal?.aborted
  const done=(status:DynamicOptimizationResult['status']):DynamicOptimizationResult=>{
    if(stopped())status='cancelled'
    const b=status==='assessment'?assessment:status==='best-verified'?best:null
    const f=status==='cancelled'?null:fastest
    let bounds=status==='cancelled'||lower===null?null:reconcileDurationBounds(lower,f?.result??null)
    if(bounds?.gapSec!==null&&bounds?.gapSec!==undefined&&bounds.gapSec<0){
      note('bound-reconciliation','Lower bound exceeded a hard-valid witness; duration certificate withheld');bounds=null
    }
    return freezeSchedule({status,algorithmVersion:DYNAMIC_OPTIMIZATION_VERSION,applicable:false,attempted,verified,violated,unresolved,exhausted,
      best:b?.result??null,fastest:f?.result??null,bestOrigin:b?.origin??null,fastestOrigin:f?.origin??null,bounds,
      proof:status==='infeasible'?proof:null,preferenceStatus:status==='best-verified'?(b?.result.rank.score===0&&b.result.rank.absoluteDeviation===0?'zero-deviation':'best-verified'):'not-established',
      searchWorkUsed,movingWorkReserved,diagnostics})
  }
  if(stopped())return done('cancelled')
  if(!isPreferenceContext(context)||!validLimit(limit,128)||!validLimit(searchLimit,2000000)||!validLimit(perCandidate,2000000)||!validLimit(totalBudget,64000000)){
    note('search-input','Invalid normalized preference context or dynamic search limits');return done('unresolved')
  }
  const {input,preferred}=context,s=input.snapshot,n=s.legs.length
  const spend=(units:number)=>{if(stopped())return false;if(units>searchLimit-searchWorkUsed){exhausted=true;return false}searchWorkUsed+=units;return true}
  const capacity=()=>{if(stopped()||exhausted)return false;if(attempted>=limit||movingWorkReserved>=totalBudget){exhausted=true;return false}return true}
  if(!spend(4*n+1))return done('unknown')
  lower=dynamicDurationLowerBound(input)
  if(lower===null){note('duration-bound','Relaxed duration lower bound is not representable');return done('unresolved')}
  const minimum=minimumCandidate(input),target=s.targetDurationSec-s.config.desiredBufferSec
  const seen=new Set<string>()
  const evaluate=(candidate:ScheduleCandidate,origin:CandidateOrigin):CandidateEvaluation|null=>{
    if(!capacity()||!spend(4*n+1))return null
    const key=JSON.stringify(s.legs.map((l,i)=>[candidate.nominalSpeedsKmh[l.id],candidate.restDurationsSec[s.checkpoints[i].id]]))
    if(seen.has(key))return null
    seen.add(key)
    const budget=Math.min(perCandidate,totalBudget-movingWorkReserved)
    movingWorkReserved+=budget;attempted++
    const result=evaluateOptimizationCandidate(context,candidate,{provider:options.provider,signal:options.signal,maxWork:budget})
    if(result.status==='cancelled'||stopped()){cancelled=true;return null}
    if(result.status==='verified'||result.status==='assessment'||result.status==='target-missed'||result.status==='buffer-missed'){
      const w={result,origin}
      if(!fastest||result.schedule.elapsedSec<fastest.result.schedule.elapsedSec||
        result.schedule.elapsedSec===fastest.result.schedule.elapsedSec&&comparePreference(result.rank,fastest.result.rank)<0)fastest=w
      if(result.status==='assessment')assessment=w
      if(result.status==='verified'){
        verified++
        if(!best||comparePreference(result.rank,best.result.rank)<0)best=w
      }
    }else{
      if(result.status==='unresolved')unresolved++
      else violated++
      const failure=result.diagnostics[0]
      if(failure&&failures.length<8&&result.status==='violated'&&['arrival-deadline','departure-latest','waiting-ineligible','night-cap'].includes(failure.code))
        failures.push({candidate,origin,failure})
    }
    for(const d of result.diagnostics)if(diagnostics.length<24&&!diagnostics.some(x=>x.code===d.code&&x.checkpointId===d.checkpointId&&x.legId===d.legId))diagnostics.push(d)
    return result
  }
  const speedMap=(base:ScheduleCandidate,direction:'min'|'max',fraction:number,through=n-1):ScheduleCandidate['nominalSpeedsKmh']=>{
    return Object.fromEntries(s.legs.map((l,i)=>{
      const v=base.nominalSpeedsKmh[l.id]
      return [l.id,i>through||l.fixedKmh!==undefined||l.lengthKm===0?v:blend(v,l.speedBoundsKmh![direction],fraction)]
    }))
  }
  // Terrain-adjusted soft preferred values are already in context.preferred.
  const directedSpeeds=(base:ScheduleCandidate,direction:'min'|'max',fraction:number,through=n-1)=>{
    if(!capacity()||!spend(2*n+1))return
    evaluate({...base,nominalSpeedsKmh:speedMap(base,direction,fraction,through)},{kind:'speed-refinement'})
  }
  const proportional=(total:number,speeds:ScheduleCandidate['nominalSpeedsKmh'])=>{
    if(!capacity()||!spend(4*n+1))return
    const a=createAllocatedCandidate(context,total,{nominalSpeedsKmh:speeds,signal:options.signal})
    if(a.status==='ready')evaluate(a.candidate,{kind:'proportional'})
    else if(a.status==='unresolved')note(a.code,a.message)
  }
  const zero=()=>{const b=best as Witness|null;return !!b&&b.result.rank.score===0&&b.result.rank.absoluteDeviation===0}
  evaluate(preferred,{kind:'preferred'})
  if(stopped())return done('cancelled')
  if(s.config.strategy==='assess-only')return done(assessment?'assessment':'unknown')
  evaluate(minimum,{kind:'extremal'})
  if(stopped())return done('cancelled')
  if(lower>target&&!best&&((fastest as Witness|null)===null||(fastest as Witness|null)!.result.schedule.elapsedSec>=lower)){
    proof=lower>s.targetDurationSec?'absolute-target':'desired-buffer'
    note('duration-proof',proof==='absolute-target'?'Relaxed lower bound exceeds the absolute time limit':'Relaxed lower bound exceeds the desired-buffer time limit')
    return done('infeasible')
  }
  // Zero deviation wins exactly, but a failed extremum is not a minimum proof.
  if(zero())return done('best-verified')
  if(!capacity())return done(best?'best-verified':'unknown')
  const adjustSpeed=s.legs.some(l=>l.fixedKmh===undefined&&l.lengthKm>0)
  const adjustRest=s.checkpoints.some(c=>c.fixedRestSec===undefined&&c.restEligible)
  const minRest=sum(Object.values(minimum.restDurationsSec)),prefRest=sum(Object.values(preferred.restDurationsSec))
  const maxRest=Math.min(SCHEDULE_HORIZON_SEC,sum(s.checkpoints.map(c=>c.fixedRestSec??(
    (s.config.restAllocation==='explicit-weights'?c.allocationWeight??c.restBoundsSec!.preferred:c.restBoundsSec!.preferred)>0?c.restBoundsSec!.max:c.restBoundsSec!.min))))
  // Prioritize complementary extremal seeds, including slower riding and longer
  // rests. Some locked-speed conflicts are only resolved by delaying departure.
  if(adjustSpeed&&capacity()&&spend(2*n+1))evaluate({...preferred,nominalSpeedsKmh:minimum.nominalSpeedsKmh},{kind:'extremal'})
  if(adjustRest&&capacity())proportional(minRest,preferred.nominalSpeedsKmh)
  if(adjustSpeed)directedSpeeds(preferred,'min',1)
  if(adjustRest&&maxRest>=minRest)proportional(maxRest,preferred.nominalSpeedsKmh)
  // Directed corrections are tried before further generic lattice sampling.
  // Only actual failed window trials may authorize nonproportional redistribution.
  let repaired=0
  const repair=()=>{
    while(repaired<failures.length&&capacity()&&!zero()){
      const {candidate,origin,failure}=failures[repaired++]
      const ck=failure.checkpointId,leg=failure.legId
      const index=ck!==undefined?s.checkpoints.findIndex(c=>c.id===ck):s.legs.findIndex(l=>l.id===leg)
      if(index<0)continue
      const windowCode=failure.code==='arrival-deadline'||failure.code==='departure-latest'||failure.code==='waiting-ineligible'?failure.code:null
      if(windowCode&&ck!==undefined&&adjustRest){
        for(const fraction of [1,.5]){
          if(!capacity()||!spend(6*n+1))break
          const t=redistributeWindowRest(context,candidate,ck,windowCode,fraction,options.signal)
          if(t)evaluate(t.candidate,{kind:'window-redistribution',checkpointId:ck,transferredSec:t.transferredSec})
        }
      }
      if(adjustSpeed&&capacity()){
        const through=windowCode?index:index-1
        // Keep provenance when refining an already redistributed rest vector.
        const direction=windowCode==='waiting-ineligible'?'min':'max'
        for(const d of windowCode?[direction] as const:['min','max'] as const){
          if(!capacity()||!spend(2*n+1))break
          evaluate({...candidate,nominalSpeedsKmh:speedMap(candidate,d,1,through)},origin.kind==='window-redistribution'?origin:{kind:'speed-refinement'})
        }
      }
    }
  }
  repair()
  // Independent coarse samples, not a monotone bracket. Interleave speed-only
  // and weighted-rest trials so each strategy has a useful bounded prefix.
  for(const f of [.5,.25,.75]){
    if(!capacity()||zero())break
    if(adjustSpeed){directedSpeeds(preferred,'max',f);directedSpeeds(preferred,'min',f)}
    if(adjustRest){
      if(prefRest>=minRest)proportional(blend(minRest,prefRest,f),preferred.nominalSpeedsKmh)
      if(maxRest>prefRest)proportional(blend(prefRest,maxRest,f),preferred.nominalSpeedsKmh)
      if(adjustSpeed&&capacity()&&spend(2*n+1))proportional(blend(minRest,prefRest,f),speedMap(preferred,'max',f))
    }
  }
  repair()
  // Progressively smaller local steps around the current verified incumbent
  // (or the fastest hard-valid witness). No assumption that a neighbor is feasible.
  for(const [speedStep,restStep] of [[.1,60],[.01,1]]){
    if(!capacity()||zero())break
    const anchor=(best??fastest) as Witness|null
    if(!anchor)break
    const base=anchor.result.candidate
    if(adjustSpeed){
      for(const sign of [-1,1]){
        if(!capacity()||!spend(2*n+1))break
        const speeds=Object.fromEntries(s.legs.map(l=>{
          const v=base.nominalSpeedsKmh[l.id],b=l.speedBoundsKmh!
          return [l.id,l.fixedKmh!==undefined||l.lengthKm===0?v:Math.max(b.min,Math.min(b.max,v+sign*speedStep))]
        }))
        evaluate({...base,nominalSpeedsKmh:speeds},anchor.origin.kind==='window-redistribution'?anchor.origin:{kind:'speed-refinement'})
      }
    }
    if(adjustRest){
      const total=sum(Object.values(base.restDurationsSec))
      for(const sign of [-1,1])if(total+sign*restStep>=minRest&&total+sign*restStep<=maxRest)proportional(total+sign*restStep,base.nominalSpeedsKmh)
    }
  }
  repair()
  if(stopped())return done('cancelled')
  if(best){if((best as Witness).origin.kind==='window-redistribution')note('window-rest-redistributed','Selected candidate adjusts proportional rest distribution around a checkpoint constraint; fixed rest is preserved and waiting is separately recomputed')
    note('bounded-search','Best verified dynamic candidate in examined set; global preference optimum not asserted');return done('best-verified')}
  note('search-unknown','No candidate met the objective; without a duration contradiction full-domain feasibility remains unknown')
  return done('unknown')
}
