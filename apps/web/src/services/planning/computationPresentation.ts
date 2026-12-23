/**
 * Read-only presentation of validated worker outcomes. A verified candidate
 * meets both time objectives; a diagnostic witness need not. Duration bounds
 * describe a minimum, not the preferred candidate or a proven global optimum.
 */
import type { ComputationOutcome } from './autoComputeClient.ts'
import type { ComputationStage } from './computationProtocol.ts'
import type { ScheduleDiagnostic } from './scheduleInput.ts'
import type { ComputedReport } from './computationProtocol.ts'
import type { EvaluatedCandidate } from './autoComputeEngine.ts'

export const computationPhaseLabels:Readonly<Record<ComputationStage,string>>={
  validating:'Validating route and configuration',
  geography:'Preparing geographic time-zone data',
  normalizing:'Resolving ride start and checkpoint constraints',
  preferences:'Preparing pacing and rest preferences',
  optimizing:'Evaluating candidate schedules'
}

export function formatComputationDuration(seconds:number):string {
  if(!Number.isFinite(seconds)||seconds<0)return 'Unavailable'
  if(seconds>0&&seconds<1)return '<1s'
  const whole=Math.round(seconds)
  return `${Math.floor(whole/3600)}h ${Math.floor(whole%3600/60)}m ${whole%60}s`
}

const transportLabels:Readonly<Record<Exclude<ComputationOutcome['status'],'result'>,string>>={
  'invalid-input':'Invalid computation input',cancelled:'Computation cancelled',timeout:'Computation timed out',
  superseded:'Computation superseded',invalidated:'Computation invalidated','worker-error':'Computation worker failed',
  'protocol-error':'Computation response rejected',disposed:'Computation closed','client-error':'Computation could not complete'
}

export type ComputationPresentation=Readonly<{
  title:string;detail:string;severity:'success'|'warning'|'neutral';computed:ComputedReport|null;
  witness:EvaluatedCandidate|null;witnessLabel:string;diagnostics:readonly ScheduleDiagnostic[]
}>
export function describeComputation(outcome:ComputationOutcome):ComputationPresentation {
  const report=outcome.report
  if(outcome.status!=='result'||!report){
    return {
      title:outcome.status==='result'?'Computation unresolved':transportLabels[outcome.status],
      detail:outcome.status==='timeout'?'The execution time limit was reached. No result was accepted. Review constraints or try again.':
        outcome.status==='cancelled'?'No calculation result was accepted. You can calculate again.':'No calculation result was accepted.',
      severity:outcome.status==='cancelled'?'neutral' as const:'warning' as const,
      computed:null,witness:null,witnessLabel:'',diagnostics:outcome.message?[{code:outcome.status,message:outcome.message}]:[]
    }
  }
  if(report.status!=='computed'){
    return {title:report.status==='cancelled'?'Computation cancelled':'Computation unresolved',
      detail:'The calculation could not establish a complete schedule. Review the diagnostics and try again.',
      severity:'warning' as const,computed:null,witness:null,witnessLabel:'',diagnostics:report.diagnostics}
  }
  const o=report.optimization
  let title:string,detail:string,severity:'success'|'warning'|'neutral',witness:EvaluatedCandidate|null=null,witnessLabel=''
  switch(o.status){
    case 'best-verified':
      title='Feasible pacing plan found';severity='success';witness=o.best;witnessLabel='Proposed pacing plan'
      detail=o.preferenceStatus==='zero-deviation'?'The plan meets the time limit and desired buffer with zero preference deviation.':
        'Best preference-ranked verified candidate among those examined. Global preference optimality is not established.'
      break
    case 'assessment':
      title='Existing plan assessed';severity='neutral';witness=o.best;witnessLabel='Existing pacing assessment'
      detail='Assessment only. Speed and rest settings have not been changed.';break
    case 'infeasible':
      title=o.proof==='absolute-target'?'Time limit proven infeasible':'Desired buffer proven infeasible';severity='warning'
      detail=o.proof==='absolute-target'?'The proven duration lower bound exceeds the ride time limit under these constraints.':
        'The proven duration lower bound exceeds the allowed duration with the desired buffer. The absolute time limit may still be achievable.'
      break
    case 'unknown':
      title='Feasibility not established';severity='warning'
      detail='No candidate meeting both time objectives was verified. This is not proof of infeasibility.';break
    case 'cancelled':
      title='Computation cancelled';severity='neutral';detail='No calculation result was accepted.';break
    default:
      title='Computation unresolved';severity='warning';detail='A complete result could not be established. Review the diagnostics.';break
  }
  if(!witness&&o.fastest&&o.status!=='cancelled'){witness=o.fastest;witnessLabel='Fastest verified diagnostic schedule (not a proposed plan)'}
  const diagnostics=[...o.diagnostics,...(witness?.diagnostics??[])]
  const seen=new Set<string>()
  const unique=diagnostics.filter(d=>{
    const key=JSON.stringify([d.code,d.message,d.checkpointId,d.legId])
    if(seen.has(key))return false
    seen.add(key);return true
  })
  return {title,detail,severity,computed:report,witness,witnessLabel,diagnostics:unique}
}
