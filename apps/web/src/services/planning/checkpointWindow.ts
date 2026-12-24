/**
 * Evaluates one checkpoint's UTC arrival/departure constraints for a fixed candidate.
 * Rest remains unchanged; eligible waiting = max(0, earliest departure - rest end).
 * Compare integer epoch milliseconds, but derive waiting from unrounded elapsed seconds
 * so that rounding does not accumulate into subsequent legs.
 */
import type { ResolvedWindow } from './geographicTime.ts'

export type CheckpointWindowOutcome=
  |Readonly<{status:'evaluated';waitSec:number;departureMs:number}>
  |Readonly<{status:'violated'|'unresolved';code:string;message:string}>

/** Consumes only normalized window values and simulator-generated timestamps.
 * Results describe this candidate, not global optimization feasibility. */
export function evaluateCheckpointWindow(window:ResolvedWindow|null,restEligible:boolean,
  startMs:number,arrivalMs:number,restEndMs:number,restEndElapsedSec:number):CheckpointWindowOutcome {
  const fail=(status:'violated'|'unresolved',code:string,message:string):CheckpointWindowOutcome=>({status,code,message})
  if(!Number.isSafeInteger(startMs)||!Number.isSafeInteger(arrivalMs)||!Number.isSafeInteger(restEndMs)||
    arrivalMs<startMs||restEndMs<arrivalMs||!Number.isFinite(restEndElapsedSec)||restEndElapsedSec<0||
    startMs+Math.round(restEndElapsedSec*1000)!==restEndMs)
    return fail('unresolved','checkpoint-time','Checkpoint time cannot be reconciled')
  const deadline=window?.arrivalNotAfterMs,earliest=window?.departureNotBeforeMs,latest=window?.departureNotAfterMs
  if([deadline,earliest,latest].some(value=>value!==undefined&&!Number.isSafeInteger(value))||
    earliest!==undefined&&latest!==undefined&&earliest>latest)
    return fail('unresolved','checkpoint-window','Checkpoint window is invalid')
  if(deadline!==undefined&&arrivalMs>deadline)
    return fail('violated','arrival-deadline','Candidate arrives after the checkpoint arrival deadline')
  const departureMs=earliest===undefined?restEndMs:Math.max(restEndMs,earliest)
  // Check both constraints before accepting any candidate waiting.
  if(latest!==undefined&&departureMs>latest)
    return fail('violated','departure-latest','Candidate departs after the latest allowed checkpoint departure')
  if(departureMs===restEndMs)return {status:'evaluated',waitSec:0,departureMs}
  if(!restEligible)
    return fail('violated','waiting-ineligible','Earliest departure requires waiting at a checkpoint not eligible for waiting')
  const waitSec=(departureMs-startMs)/1000-restEndElapsedSec
  if(!Number.isFinite(waitSec)||waitSec<=0)
    return fail('unresolved','waiting-resolution','Required waiting cannot be represented')
  return {status:'evaluated',waitSec,departureMs}
}
