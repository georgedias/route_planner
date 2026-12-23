/**
 * Worker-side orchestration: decode a captured route, establish pinned geography
 * when required, normalize locally, construct preferences, choose the static or
 * dynamic engine, and return a non-applicable computation report. Progress is
 * phase-based; neither a serialized normalized object nor a UI clock is trusted.
 */
import { COMPUTATION_PROTOCOL, decodeComputationRequest, type ComputeResponse, type ComputationReport, type ComputationStage } from './computationProtocol.ts'
import { capturePlanningSnapshot } from './routeSnapshot.ts'
import { normalizeScheduleInput, freezeSchedule } from './scheduleInput.ts'
import { prepareRouteGeography, type GeographicAssetReader, type RouteGeographicProvider } from './geographicProvider.ts'
import { createPreferenceContext } from './preferenceObjective.ts'
import { optimizeStaticSchedule } from './staticOptimization.ts'
import { optimizeDynamicSchedule } from './dynamicOptimization.ts'

export type RunnerOptions=Readonly<{reader?:GeographicAssetReader;signal?:AbortSignal}>
export async function runComputationRequest(message:unknown,send:(response:ComputeResponse)=>void,options:RunnerOptions={}):Promise<void> {
  // Invalid envelopes are reported by the owning worker as a channel failure.
  const {request,input}=decodeComputationRequest(message)
  const envelope={protocol:COMPUTATION_PROTOCOL,id:request.id,revision:request.revision} as const
  const progress=(stage:ComputationStage)=>send({...envelope,type:'progress',stage})
  const finish=(report:ComputationReport)=>send({...envelope,type:'result',report:freezeSchedule(report)})
  const fail=(code:string,message:string)=>finish({status:options.signal?.aborted?'cancelled':'unresolved',applicable:false,diagnostics:[{code,message}]})
  const cancelled=()=>{if(options.signal?.aborted){fail('cancelled','Computation cancelled');return true}return false}
  try{
    progress('validating')
    if(cancelled())return
    const {route,workspaceKey,acknowledgeMismatch}=input,limits=input.limits??{}
    const config=route.planning
    if(!config){fail('configuration-required','Auto Compute configuration is required');return}
    let provider:RouteGeographicProvider|undefined
    if(config.startZoneId===undefined||config.night.mode==='fixed-local'){
      // Validate before geographic I/O; the actual normalized context is still
      // issued only after the worker resolves its own clock and geographic data.
      const snapshot=capturePlanningSnapshot(route,workspaceKey,acknowledgeMismatch)
      if(snapshot.distanceMismatch&&!snapshot.distanceMismatchAcknowledged){fail('distance-mismatch','Acknowledge the actual route and configured target distance difference');return}
      if(cancelled())return
      progress('geography')
      if(!options.reader){fail('geography-unavailable','Geographic assets are not available');return}
      try{
        provider=await prepareRouteGeography(config.night.mode==='fixed-local'?snapshot.geometry.points:[snapshot.geometry.points[0]],options.reader,options.signal)
      }catch(e){fail('geography-unavailable',e instanceof Error?e.message:'Geographic preparation failed');return}
      if(cancelled())return
    }
    progress('normalizing')
    const normalized=normalizeScheduleInput(route,workspaceKey,acknowledgeMismatch,{lookup:provider,signal:options.signal})
    if(normalized.status!=='ready'){finish({...normalized,applicable:false});return}
    if(cancelled())return
    progress('preferences')
    const context=createPreferenceContext(normalized.input,{provider,signal:options.signal,maxWork:limits.maxWork})
    if(context.status!=='ready'){fail('preference-context',context.message);return}
    if(cancelled())return
    progress('optimizing')
    const i=normalized.input
    const common={status:'computed',applicable:false,inputRevision:i.snapshot.inputRevision,strategy:i.snapshot.config.strategy,
      startMs:i.startMs,startZoneId:i.startZoneId,zoneSource:i.zoneSource,clockRulesVersion:i.clockRulesVersion,zoneDataVersion:i.zoneDataVersion} as const
    const moving={provider,signal:options.signal,maxWork:limits.maxWork,maxCandidates:limits.maxCandidates,maxSearchWork:limits.maxSearchWork}
    if(i.pendingConstraints.length){
      const optimization=optimizeDynamicSchedule(context.context,{...moving,maxTotalMovingWork:limits.maxTotalMovingWork})
      if(cancelled())return
      finish({...common,engine:'dynamic',optimization})
    }else{
      // Static solver has a per-candidate work ceiling, not an aggregate
      // counter. Conservatively reserve each candidate's full work allowance.
      const total=limits.maxTotalMovingWork??32000000,per=Math.min(limits.maxWork??1000000,total)
      const count=Math.min(limits.maxCandidates??32,Math.floor(total/per))
      const optimization=optimizeStaticSchedule(context.context,{...moving,maxWork:per,maxCandidates:count})
      if(cancelled())return
      finish({...common,engine:'static',optimization})
    }
  }catch(e){fail('computation-failure',e instanceof Error?e.message:'Computation failed')}
}
