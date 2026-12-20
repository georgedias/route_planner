/** Execute versioned POI plans with a shared Overpass budget and explicit coverage.
 * Only complete, non-truncated results are cached. No public provider is enabled
 * implicitly: an operator must approve a global-coverage HTTPS endpoint.
 */
import type { PoiFacility, PoiSearchResponseV1 } from '@endurance-route-planner/shared'
import { createHash } from 'node:crypto'
import { compilePoiQueries } from './poiOsmQuery'
import { createPoiRadiusFilter, SEARCH_RADIUS_METERS, POI_SEARCH_LIMITS } from './poiSearchGeometry'
import { facilityIdentity, mergePoi, normalizePoi } from './poiNormalization'
import { readBoundedResponse } from './bounded-response'
import { sharedOverpassBudget, type OverpassBudget } from './overpass-budget'

export function configuredPoiEndpoint(env:NodeJS.ProcessEnv=process.env):string|undefined{
  const raw=env.ERP_POI_OVERPASS_URL?.trim()
  if(!raw||env.ERP_POI_OVERPASS_COVERAGE!=='global')return undefined
  const url=new URL(raw)
  if(url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error('Invalid approved POI endpoint configuration')
  return url.href
}
const ATTRIBUTION='© OpenStreetMap contributors (https://www.openstreetmap.org/copyright)'
const TRANSIENT=new Set([408,500,502,503,504])
const CACHE_TTL=300000
const pause=(ms:number,signal:AbortSignal)=>new Promise<void>((resolve,reject)=>{
  let t:ReturnType<typeof setTimeout>
  const abort=()=>{clearTimeout(t);signal.removeEventListener('abort',abort);reject(Error('cancelled-or-deadline'))}
  t=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms)
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
})
const object=(v:unknown):Record<string,unknown>|undefined=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:undefined
type Fetcher=typeof fetch
type Dependencies={endpoint?:string;budget?:OverpassBudget;fetcher?:Fetcher;now?:()=>number;deadlineMs?:number;attemptMs?:number;retryDelayMs?:number}
type Payload={elements:unknown[];remark:boolean;timestamp?:string}
export class PoiSearchService {
  private readonly cache=new Map<string,{expires:number;value:PoiSearchResponseV1}>()
  private readonly budget:OverpassBudget
  private readonly now:()=>number
  private readonly endpoint:string|undefined
  private readonly fetcher:Fetcher
  private readonly deadlineMs:number
  private readonly attemptMs:number
  private readonly retryDelayMs:number
  constructor(deps:Dependencies={}){
    this.endpoint=Object.hasOwn(deps,'endpoint')?deps.endpoint:configuredPoiEndpoint()
    this.budget=deps.budget??sharedOverpassBudget
    this.now=deps.now??Date.now
    this.fetcher=deps.fetcher??((input,init)=>fetch(input,init))
    this.deadlineMs=deps.deadlineMs??65000
    this.attemptMs=deps.attemptMs??30000
    this.retryDelayMs=deps.retryDelayMs??750
  }
  async search(input:unknown,external?:AbortSignal):Promise<PoiSearchResponseV1>{
    const deadline=AbortSignal.timeout(this.deadlineMs)
    const signal=external?AbortSignal.any([external,deadline]):deadline
    const plan=compilePoiQueries(input)
    const result=(status:PoiSearchResponseV1['status'],candidates:readonly PoiFacility[],completed:number,gaps:readonly string[],truncated:boolean,diagnostics:readonly string[],timestamp?:string):PoiSearchResponseV1=>Object.freeze({
      contractVersion:1,catalogVersion:1,status,candidates:Object.freeze([...candidates]),
      coverage:Object.freeze({plannedPartitions:plan.totalPartitions,completedPartitions:completed,truncated,gaps:Object.freeze([...gaps])}),
      fetchedAtMs:this.now(),osmTimestamp:timestamp,fromCache:false,attribution:ATTRIBUTION,diagnostics:Object.freeze([...diagnostics])
    })
    const unavailable=(reason:string)=>result('unavailable',[],0,[],false,[reason])
    if(signal.aborted)return unavailable('cancelled-or-deadline')
    if(plan.status==='unsupported')return unavailable('unsupported-geography')
    if(!this.endpoint)return unavailable('provider-not-qualified')
    const key=createHash('sha256').update(JSON.stringify([this.endpoint,plan.request])).digest('hex')
    const cached=()=>{
      const entry=this.cache.get(key)
      if(!entry)return undefined
      if(entry.expires<=this.now()){this.cache.delete(key);return undefined}
      return Object.freeze({...entry.value,fromCache:true})
    }
    const early=cached()
    if(early)return early
    try{
      return await this.budget.run(signal,async()=>{
        if(signal.aborted)return unavailable('cancelled-or-deadline')
        const again=cached();if(again)return again
        const candidates=new Map<string,PoiFacility>(),gaps:string[]=[],diagnostics=new Set<string>()
        const inRadius=createPoiRadiusFilter(plan.request.shape,SEARCH_RADIUS_METERS[plan.request.radiusId])
        let attempts=0,completed=0,truncated=plan.omittedPartitions>0,received=0,timestamp:string|undefined,allTimestamps=true,unavailableOnly=true
        if(plan.omittedPartitions){gaps.push('partitions-omitted:'+plan.omittedPartitions);diagnostics.add('partition-limit')}
        for(let index=0;index<plan.queries.length;index++){
          const gap='partition-'+(index+1)
          let payload:Payload|undefined
          for(let retry=0;retry<2;retry++){
            if(signal.aborted){diagnostics.add('cancelled-or-deadline');break}
            if(attempts>=POI_SEARCH_LIMITS.maxAttempts){diagnostics.add('attempt-limit');break}
            if(!this.budget.take()){diagnostics.add('shared-rate-limit');break}
            attempts++;unavailableOnly=false
            try{
              const attemptSignal=AbortSignal.any([signal,AbortSignal.timeout(this.attemptMs)])
              const response=await this.fetcher(this.endpoint!,{
                method:'POST',redirect:'error',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded;charset=UTF-8','user-agent':process.env.OVERPASS_USER_AGENT||'EnduranceRoutePlanner/1.3 (+https://github.com/georgedias/route_planner)'},
                body:new URLSearchParams({data:plan.queries[index].query}),
                signal:attemptSignal
              })
              if(attemptSignal.aborted){void response.body?.cancel().catch(()=>undefined);throw Error('late-response')}
              if(!response.ok){
                void response.body?.cancel().catch(()=>undefined)
                if(response.status===429){this.budget.coolDown(response.headers.get('retry-after'));diagnostics.add('provider-rate-limit');break}
                diagnostics.add('provider-http-error')
                if(retry===0&&TRANSIENT.has(response.status)&&attempts<POI_SEARCH_LIMITS.maxAttempts){await pause(this.retryDelayMs,signal);continue}
                break
              }
              const data=object(JSON.parse(await readBoundedResponse(response)))
              if(attemptSignal.aborted)throw Error('late-response')
              if(!data||!Array.isArray(data.elements))throw Error('invalid-response')
              const stamp=object(data.osm3s)?.timestamp_osm_base
              payload={elements:data.elements,remark: data.remark!==undefined&&data.remark!==null&&data.remark!=='',timestamp:typeof stamp==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(stamp)&&Number.isFinite(Date.parse(stamp))?new Date(stamp).toISOString():undefined}
              break
            }catch{
              diagnostics.add(signal.aborted?'cancelled-or-deadline':'provider-response-error')
              break
            }
          }
          if(!payload){gaps.push(gap);continue}
          received++
          let complete=!payload.remark&&payload.elements.length<=POI_SEARCH_LIMITS.maxResults
          if(payload.remark)diagnostics.add('provider-partial')
          if(payload.elements.length>POI_SEARCH_LIMITS.maxResults){truncated=true;diagnostics.add('result-limit')}
          if(!payload.timestamp)allTimestamps=false
          else if(!timestamp||payload.timestamp<timestamp)timestamp=payload.timestamp
          for(let i=0;i<Math.min(payload.elements.length,POI_SEARCH_LIMITS.maxResults);i++){
            if(i%8===0)await new Promise<void>(resolve=>setImmediate(resolve))
            if(signal.aborted){complete=false;diagnostics.add('cancelled-or-deadline');break}
            const normalized=normalizePoi(payload.elements[i],plan.request.entityIds)
            if(normalized.invalid){complete=false;diagnostics.add('invalid-elements');continue}
            const f=normalized.facility
            if(!f||!inRadius(f.position))continue
            const id=facilityIdentity(f),prior=candidates.get(id)
            if(prior)candidates.set(id,mergePoi(prior,f))
            else if(candidates.size<POI_SEARCH_LIMITS.maxResults)candidates.set(id,f)
            else {complete=false;truncated=true;diagnostics.add('result-limit')}
          }
          if(complete)completed++;else gaps.push(gap)
        }
        if(external?.aborted)return unavailable('cancelled-or-deadline')
        if(signal.aborted)diagnostics.add('cancelled-or-deadline')
        const status:PoiSearchResponseV1['status']=completed===plan.totalPartitions&&!truncated&&!signal.aborted?'complete':received?'partial':unavailableOnly||diagnostics.has('provider-rate-limit')?'unavailable':'failed'
        const value=result(status,[...candidates.values()].sort((a,b)=>facilityIdentity(a).localeCompare(facilityIdentity(b),'en')),completed,gaps,truncated,[...diagnostics],allTimestamps?timestamp:undefined)
        if(status==='complete'){
          this.cache.set(key,{expires:this.now()+CACHE_TTL,value})
          while(this.cache.size>100)this.cache.delete(this.cache.keys().next().value!)
        }
        return value
      })
    }catch(error){
      if(signal.aborted)return unavailable('cancelled-or-deadline')
      if(error instanceof Error&&error.message==='queue-capacity')return unavailable('queue-capacity')
      return result('failed',[],0,[],false,['internal-discovery-error'])
    }
  }
}
