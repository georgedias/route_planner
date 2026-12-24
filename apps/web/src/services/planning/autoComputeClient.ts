/**
 * Main-thread lifecycle for one isolated computation at a time. Captures plain
 * input before posting, correlates messages, uses a hard wall-clock watchdog,
 * and terminates workers on every terminal path. Preview freshness requires
 * exact current canonical input and result object identity; Apply is not exposed.
 */
import { captureComputationInput, computationRevision, COMPUTATION_PROTOCOL, COMPUTATION_STAGES, MAX_WATCHDOG_MS, validComputationReport,
  type ComputationInput, type ComputationReport, type ComputationStage, type ComputeRequest } from './computationProtocol.ts'
import { record } from './constraintValidation.ts'
import { freezeSchedule } from './scheduleInput.ts'

export interface ComputationWorkerPort {
  onmessage:((event:MessageEvent<unknown>)=>void)|null
  onerror:((event:ErrorEvent)=>void)|null
  onmessageerror:((event:MessageEvent<unknown>)=>void)|null
  postMessage(value:ComputeRequest):void
  terminate():void
}
export type WorkerFactory=()=>ComputationWorkerPort
export const createAutoComputeWorker:WorkerFactory=()=>new Worker(new URL('./autoCompute.worker.ts',import.meta.url),{type:'module'})
export type ComputationClientOptions=Readonly<{watchdogMs?:number;signal?:AbortSignal;onProgress?:(stage:ComputationStage)=>void}>
export type ComputationOutcome=Readonly<{
  status:'result'|'invalid-input'|'cancelled'|'timeout'|'superseded'|'invalidated'|'worker-error'|'protocol-error'|'disposed'|'client-error'
  id:number;revision:string|null;applicable:false;previewEligible:boolean;report:ComputationReport|null;message:string|null
}>
type Job={id:number;revision:string;payload:string;input:ComputationInput;worker:ComputationWorkerPort|null;deadline:number;
  timer:ReturnType<typeof setTimeout>|null;signal?:AbortSignal;abort?:()=>void;stage:number;resolve:(outcome:ComputationOutcome)=>void}
const now=()=>performance.now()
export class AutoComputeClient {
  private sequence=0
  private active:Job|null=null
  private last:{outcome:ComputationOutcome;payload:string}|null=null
  private disposed=false
  private readonly factory:WorkerFactory
  constructor(factory:WorkerFactory=createAutoComputeWorker){this.factory=factory}
  private outcome(status:ComputationOutcome['status'],id:number,revision:string|null,message:string|null=null,report:ComputationReport|null=null):ComputationOutcome{
    return freezeSchedule({status,id,revision,applicable:false,previewEligible:status==='result'&&report?.status==='computed'&&report.optimization.status==='best-verified',
      report,message})
  }
  private finish(job:Job,status:ComputationOutcome['status'],message:string|null=null,report:ComputationReport|null=null){
    if(this.active!==job)return
    this.active=null
    if(job.timer!==null)clearTimeout(job.timer)
    if(job.abort)job.signal?.removeEventListener('abort',job.abort)
    const result=this.outcome(status,job.id,job.revision,message,report)
    this.last=result.previewEligible?{outcome:result,payload:job.payload}:null
    if(job.worker){
      try{job.worker.onmessage=null;job.worker.onerror=null;job.worker.onmessageerror=null}catch{/* Adapter cleanup is best effort. */}
      try{job.worker.terminate()}catch{/* Terminal outcome cannot be restored by a failing termination. */}
    }
    job.resolve(result)
  }
  private stop(status:'cancelled'|'invalidated'|'superseded'|'disposed'){
    this.last=null
    if(this.active)this.finish(this.active,status)
  }
  cancel(){this.stop('cancelled')}
  invalidate(){this.stop('invalidated')}
  dispose(){this.disposed=true;this.stop('disposed')}
  canPreview(outcome:ComputationOutcome,current:ComputationInput):boolean{
    if(this.disposed||this.last?.outcome!==outcome||!outcome.previewEligible)return false
    try{return this.last.payload===captureComputationInput(current)}catch{return false}
  }
  run(input:ComputationInput,options:ComputationClientOptions={}):Promise<ComputationOutcome>{
    this.stop('superseded')
    const id=++this.sequence,start=now(),watchdog=options.watchdogMs??MAX_WATCHDOG_MS
    if(this.disposed)return Promise.resolve(this.outcome('disposed',id,null))
    if(options.signal?.aborted)return Promise.resolve(this.outcome('cancelled',id,null))
    let payload:string,revision:string,copy:ComputationInput
    try{
      if(!Number.isSafeInteger(watchdog)||watchdog<1||watchdog>MAX_WATCHDOG_MS)throw Error('Invalid computation watchdog')
      payload=captureComputationInput(input);revision=computationRevision(payload);copy=JSON.parse(payload)
    }catch(e){return Promise.resolve(this.outcome('invalid-input',id,null,e instanceof Error?e.message:'Invalid input'))}
    if(options.signal?.aborted)return Promise.resolve(this.outcome('cancelled',id,revision))
    if(now()-start>=watchdog)return Promise.resolve(this.outcome('timeout',id,revision))
    return new Promise(resolve=>{
      const job:Job={id,revision,payload,input:copy,worker:null,deadline:start+watchdog,timer:null,signal:options.signal,stage:-1,resolve}
      this.active=job
      const finish=(status:ComputationOutcome['status'],message:string|null=null,report:ComputationReport|null=null)=>this.finish(job,status,message,report)
      job.timer=setTimeout(()=>finish('timeout'),Math.max(0,job.deadline-now()))
      job.abort=()=>finish('cancelled')
      options.signal?.addEventListener('abort',job.abort,{once:true})
      if(options.signal?.aborted){finish('cancelled');return}
      const receive=(event:MessageEvent<unknown>)=>{
        if(this.active!==job)return
        if(now()>=job.deadline){finish('timeout');return}
        const m=event.data
        if(!record(m)){finish('protocol-error','Invalid worker message');return}
        if(m.id!==job.id||m.revision!==job.revision)return
        if(m.protocol!==COMPUTATION_PROTOCOL){finish('protocol-error','Worker protocol version mismatch');return}
        if(m.type==='progress'){
          const stage=COMPUTATION_STAGES.indexOf(m.stage as ComputationStage)
          if(stage!==job.stage+1&&!(job.stage===0&&stage===2)){finish('protocol-error','Invalid worker progress sequence');return}
          job.stage=stage
          try{options.onProgress?.(COMPUTATION_STAGES[stage])}catch{finish('client-error','Progress callback failed')}
          return
        }
        if(m.type==='failure'){finish('worker-error',typeof m.message==='string'?m.message:'Worker computation failed');return}
        if(m.type!=='result'){finish('protocol-error','Invalid worker response type');return}
        try{
          if(job.stage<0||!validComputationReport(m.report,job.input)||m.report.status==='computed'&&job.stage!==4){finish('protocol-error','Malformed computation report');return}
          if(now()>=job.deadline){finish('timeout');return}
          const report=freezeSchedule(m.report)
          if(now()>=job.deadline){finish('timeout');return}
          if(report.status==='cancelled'||report.status==='computed'&&report.optimization.status==='cancelled'){finish('cancelled');return}
          finish('result',null,report)
        }catch{finish('protocol-error','Computation report validation failed')}
      }
      try{
        const worker=this.factory()
        if(this.active!==job){try{worker.terminate()}catch{};return}
        job.worker=worker;worker.onmessage=receive
        worker.onerror=e=>{e.preventDefault?.();finish('worker-error',e.message||'Worker execution failed')}
        worker.onmessageerror=()=>finish('protocol-error','Worker message could not be decoded')
        worker.postMessage({protocol:COMPUTATION_PROTOCOL,type:'compute',id,revision,payload})
      }catch(e){finish('worker-error',e instanceof Error?e.message:'Worker startup failed')}
    })
  }
}
