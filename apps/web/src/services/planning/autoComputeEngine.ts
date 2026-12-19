/**
 * Verifies and ranks a finite, externally supplied set of pacing/rest candidates.
 * A witness must pass the complete schedule evaluator AND meet target and buffer.
 * Lower preference rank wins; search exhaustion is unknown, never global infeasibility.
 * This foundation does not search the continuous domain, certify minima or Apply.
 */
import { finite, record } from './constraintValidation.ts'
import { allocateRestDurations } from './restAllocation.ts'
import { comparePreference, isPreferenceContext, rankCandidate, type PreferenceContext, type PreferenceRank } from './preferenceObjective.ts'
import { evaluateCompleteSchedule, type FoundationSchedule, type ScheduleCandidate } from './scheduleSimulator.ts'
import { freezeSchedule, type ScheduleDiagnostic } from './scheduleInput.ts'
import type { MovingOptions } from './movingTraversal.ts'

export const CANDIDATE_FOUNDATION_VERSION='auto-compute-candidate-v1'
export type EvaluatedCandidate=Readonly<{
  status:'verified'|'target-missed'|'buffer-missed'|'assessment'
  applicable:false;candidate:ScheduleCandidate;schedule:FoundationSchedule;rank:PreferenceRank;diagnostics:readonly ScheduleDiagnostic[]
}>
export type CandidateEvaluation=EvaluatedCandidate|Readonly<{
  status:'violated'|'unresolved'|'cancelled';applicable:false;diagnostics:readonly ScheduleDiagnostic[]
}>
/** Generate a rest-budget candidate with supplied nominal speeds (default: preferences).
 * Allocation conflict remains local to the requested total; it is not a global proof. */
export function createAllocatedCandidate(context:PreferenceContext,totalRestSec:number,
  options:Readonly<{nominalSpeedsKmh?:ScheduleCandidate['nominalSpeedsKmh'];signal?:AbortSignal}>={}):
  Readonly<{status:'ready';candidate:ScheduleCandidate}>|Readonly<{status:'conflict'|'unresolved'|'cancelled';code:string;message:string}> {
  if(options.signal?.aborted)return freezeSchedule({status:'cancelled',code:'cancelled',message:'Candidate creation cancelled'})
  if(!isPreferenceContext(context))return freezeSchedule({status:'unresolved',code:'context',message:'Prepare preference context first'})
  const allocation=allocateRestDurations(context.input,totalRestSec,options)
  if(allocation.status!=='allocated')return allocation
  const speeds=options.nominalSpeedsKmh??context.preferred.nominalSpeedsKmh
  if(!record(speeds)||Object.values(speeds).some(v=>!finite(v)))
    return freezeSchedule({status:'unresolved',code:'candidate-values',message:'Nominal speeds must be finite values keyed by leg'})
  const candidate={nominalSpeedsKmh:{...speeds},restDurationsSec:allocation.restDurationsSec}
  if(!rankCandidate(context,candidate))return freezeSchedule({status:'unresolved',code:'candidate-values',message:'Candidate identity, bounds or fixed values invalid'})
  return freezeSchedule({status:'ready',candidate})
}
export function evaluateOptimizationCandidate(context:PreferenceContext,candidate:ScheduleCandidate,options:MovingOptions={}):CandidateEvaluation {
  const fail=(status:'unresolved'|'cancelled',code:string,message:string):CandidateEvaluation=>freezeSchedule({status,applicable:false,diagnostics:[{code,message}]})
  if(options.signal?.aborted)return fail('cancelled','cancelled','Candidate evaluation cancelled')
  if(!isPreferenceContext(context))return fail('unresolved','context','Prepare preference context first')
  if(!record(candidate)||Object.keys(candidate).length!==2||!record(candidate.nominalSpeedsKmh)||!record(candidate.restDurationsSec))
    return fail('unresolved','candidate-identity','Invalid candidate shape')
  if(Object.values(candidate.nominalSpeedsKmh).some(v=>!finite(v))||Object.values(candidate.restDurationsSec).some(v=>!finite(v)))
    return fail('unresolved','candidate-value','Candidate values must be finite numbers')
  // Capture before invoking the simulator, including provider callbacks.
  const captured=freezeSchedule({nominalSpeedsKmh:{...candidate.nominalSpeedsKmh},restDurationsSec:{...candidate.restDurationsSec}})
  // Simulator is authoritative for candidate validity, including conflicts with caps and windows.
  const outcome=evaluateCompleteSchedule(context.input,captured,options)
  if(outcome.status!=='evaluated')return outcome
  const rank=rankCandidate(context,captured)
  if(!rank||outcome.pendingConstraints.length)return fail('unresolved','candidate-rank','Candidate ranking or constraint reconciliation failed')
  if(options.signal?.aborted)return fail('cancelled','cancelled','Candidate evaluation cancelled')
  const schedule=outcome.schedule
  const status=context.input.snapshot.config.strategy==='assess-only'?'assessment':!schedule.targetMet?'target-missed':!schedule.desiredBufferMet?'buffer-missed':'verified'
  return freezeSchedule({status,applicable:false,candidate:captured,schedule,rank,diagnostics:outcome.diagnostics})
}
export type CandidateSetOutcome=Readonly<{
  status:'best-verified'|'no-verified-candidate'|'assessment'|'unresolved'|'cancelled'
  algorithmVersion:string;applicable:false;attempted:number;verified:number;exhausted:boolean
  best:EvaluatedCandidate|null;diagnostics:readonly ScheduleDiagnostic[]
}>
/** Bounded scan, deterministic for identical ordered inputs and limits.
 * Per-candidate moving work is bounded by the existing simulator options.
 * No partially evaluated candidate, objective miss, or assessment enters the incumbent. */
export function evaluateCandidateSet(context:PreferenceContext,candidates:readonly ScheduleCandidate[],
  options:MovingOptions&Readonly<{maxCandidates?:number}>={}):CandidateSetOutcome {
  let best:EvaluatedCandidate|null=null,attempted=0,verified=0
  const diagnostics:ScheduleDiagnostic[]=[]
  const done=(status:CandidateSetOutcome['status'],exhausted=false):CandidateSetOutcome=>
    freezeSchedule({status,algorithmVersion:CANDIDATE_FOUNDATION_VERSION,applicable:false,attempted,verified,exhausted,best:status==='best-verified'||status==='assessment'?best:null,diagnostics})
  if(options.signal?.aborted)return done('cancelled')
  const limit=options.maxCandidates??32
  if(!isPreferenceContext(context)||!Array.isArray(candidates)||candidates.length>256||!Number.isSafeInteger(limit)||limit<1||limit>256){
    diagnostics.push({code:'candidate-budget',message:'Invalid context, candidate collection or candidate limit'});return done('unresolved')
  }
  if(context.input.snapshot.config.strategy==='assess-only'){
    attempted=1
    const a=evaluateOptimizationCandidate(context,context.preferred,options)
    diagnostics.push(...a.diagnostics)
    if(a.status!=='assessment')return done(a.status==='cancelled'?'cancelled':'unresolved')
    best=a
    return done('assessment')
  }
  for(let i=0;i<Math.min(candidates.length,limit);i++){
    if(options.signal?.aborted)return done('cancelled')
    attempted++
    const result=evaluateOptimizationCandidate(context,candidates[i],options)
    if(result.status==='cancelled'||options.signal?.aborted)return done('cancelled')
    if(result.status==='verified'){
      verified++
      if(!best||comparePreference(result.rank,best.rank)<0)best=result
    }else if(diagnostics.length<16){
      diagnostics.push(...result.diagnostics.slice(0,16-diagnostics.length))
    }
  }
  if(options.signal?.aborted)return done('cancelled')
  const truncated=attempted<candidates.length
  if(truncated)diagnostics.push({code:'candidate-limit',message:'Candidate limit reached; remaining candidates were not evaluated'})
  if(!best)diagnostics.push({code:'no-verified-candidate',message:'No verified candidate in the examined set; feasibility of the full domain is unknown'})
  return done(best?'best-verified':'no-verified-candidate',truncated)
}
