/** Execute versioned POI plans with a shared Overpass budget and explicit coverage.
 * Only complete, non-truncated results are cached. No public provider is enabled
 * implicitly: an operator qualifies each endpoint once; each buffered section selects eligible providers.
 */
import type { PoiFacility, PoiSearchResponseV1 } from '@endurance-route-planner/shared'
import { createHash } from 'node:crypto'
import { compilePoiQueries } from './poiOsmQuery'
import { createPoiRadiusFilter, poiPartShape, SEARCH_RADIUS_METERS, POI_SEARCH_LIMITS } from './poiSearchGeometry'
import { facilityIdentity, mergePoi, normalizePoi } from './poiNormalization'
import { BoundedResponseError, readBoundedResponse } from './bounded-response'
import { configuredProviderRegistry, eligiblePoiPartProviders, validateProviderRegistry, type RegisteredPoiProvider, type PoiProvider } from './poiProviderCoverage'
import { sharedOverpassBudget, type OverpassBudget } from './overpass-budget'
export { configuredPoiEndpoint } from './poiProviderCoverage'

const ATTRIBUTION='© OpenStreetMap contributors (https://www.openstreetmap.org/copyright)'
const TRANSIENT=new Set([408,500,502,503,504])
const CACHE_TTL=300000
const pause=(ms:number,signal:AbortSignal)=>new Promise<void>(resolve=>{
  let t:ReturnType<typeof setTimeout>
  const abort=()=>{clearTimeout(t);signal.removeEventListener('abort',abort);resolve()}
  t=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve()},ms)
  signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
})
const object=(v:unknown):Record<string,unknown>|undefined=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:undefined
type Fetcher=typeof fetch
// Diagnostics deliberately exclude URLs, query text, coordinates, response bodies and raw exceptions.
type AttemptTrace={provider:string;partition:number;plannedPartitions:number;attempt:number;queryBytes:number;elapsedMs:number;outcome:string;httpStatus?:number;mediaKind?:string;responseBytes?:number;osmTimestamp?:string;elements?:number}
type Dependencies={providers?:readonly RegisteredPoiProvider[];maxDataAgeHours?:number;trace?:(record:AttemptTrace)=>void;endpoint?:string;fallback?:PoiProvider;budget?:OverpassBudget;fetcher?:Fetcher;now?:()=>number;deadlineMs?:number;attemptMs?:number;retryDelayMs?:number}
type Payload={elements:unknown[];remark:boolean;timestamp?:string}
export class PoiSearchService {
  private readonly cache=new Map<string,{expires:number;value:PoiSearchResponseV1}>()
  private readonly budget:OverpassBudget
  private readonly now:()=>number
  private readonly providers:readonly RegisteredPoiProvider[]
  private readonly retryAfter=new Map<string,number>()
  private readonly maxDataAgeHours:number|undefined
  private readonly fetcher:Fetcher
  private readonly deadlineMs:number
  private readonly attemptMs:number
  private readonly retryDelayMs:number
  private readonly trace:(record:AttemptTrace)=>void
  constructor(deps:Dependencies={}){
    if(deps.providers!==undefined){
      if(Object.hasOwn(deps,'endpoint')||Object.hasOwn(deps,'fallback'))throw Error('Use either the registry or legacy POI dependencies')
      this.providers=validateProviderRegistry(deps.providers)
    }else if(Object.hasOwn(deps,'endpoint')||Object.hasOwn(deps,'fallback')){
      this.providers=validateProviderRegistry(deps.endpoint?[{id:'primary',endpoint:deps.endpoint,coverage:'global'},...(deps.fallback?[{id:'fallback',...deps.fallback}]:[])]:[])
    }else this.providers=configuredProviderRegistry()
    const rawAge=process.env.ERP_POI_OVERPASS_MAX_DATA_AGE_HOURS?.trim()
    this.maxDataAgeHours=Object.hasOwn(deps,'maxDataAgeHours')?deps.maxDataAgeHours:!Object.hasOwn(deps,'endpoint')&&deps.providers===undefined&&rawAge?Number(rawAge):undefined
    if(this.maxDataAgeHours!==undefined&&(!Number.isSafeInteger(this.maxDataAgeHours)||this.maxDataAgeHours<1||this.maxDataAgeHours>8760))throw Error('Invalid POI maximum data age')
    this.budget=deps.budget??sharedOverpassBudget
    this.now=deps.now??Date.now
    this.fetcher=deps.fetcher??((input,init)=>fetch(input,init))
    this.deadlineMs=deps.deadlineMs??65000
    this.attemptMs=deps.attemptMs??30000
    this.retryDelayMs=deps.retryDelayMs??750
    this.trace=deps.trace??(record=>{if(process.env.ERP_POI_DIAGNOSTICS==='true')console.info('[ERP POI]',JSON.stringify(record))})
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
    if(!this.providers.length)return unavailable('provider-not-qualified')
    const eligibleByPart=plan.queries.map(({part})=>eligiblePoiPartProviders(this.providers,plan,part))
    if(!eligibleByPart.some(providers=>providers.length)){
      const gaps=plan.queries.map((_,i)=>'partition-'+(i+1))
      if(plan.omittedPartitions)gaps.push('partitions-omitted:'+plan.omittedPartitions)
      return result('unavailable',[],0,gaps,plan.omittedPartitions>0,
        ['provider-coverage-unavailable',...(plan.omittedPartitions?['partition-limit']:[])])
    }
    const key=createHash('sha256').update(JSON.stringify([eligibleByPart,this.maxDataAgeHours,plan.request])).digest('hex')
    const cached=()=>{
      const entry=this.cache.get(key)
      if(!entry)return undefined
      if(entry.expires<=this.now()||(this.maxDataAgeHours!==undefined&&(!entry.value.osmTimestamp||this.now()-Date.parse(entry.value.osmTimestamp)>this.maxDataAgeHours*3600000))){this.cache.delete(key);return undefined}
      return Object.freeze({...entry.value,fromCache:true})
    }
    const early=cached()
    if(early)return early
    try{
      return await this.budget.run(signal,async()=>{
        if(signal.aborted)return unavailable('cancelled-or-deadline')
        const again=cached();if(again)return again
        const candidates=new Map<string,PoiFacility>(),gaps:string[]=[],diagnostics=new Set<string>()
        let attempts=0,completed=0,truncated=plan.omittedPartitions>0,received=0,timestamp:string|undefined,allTimestamps=true,unavailableOnly=true
        const available=(p:RegisteredPoiProvider)=>this.now()>=(this.retryAfter.get(p.id)??0)
        if(plan.omittedPartitions){gaps.push('partitions-omitted:'+plan.omittedPartitions);diagnostics.add('partition-limit')}
        for(let index=0;index<plan.queries.length;index++){
          const gap='partition-'+(index+1),eligible=eligibleByPart[index]
          if(!eligible.length){gaps.push(gap);diagnostics.add('provider-coverage-unavailable');continue}
          // Re-select for every section, never carry an endpoint into an area it
          // cannot cover. Cooldown stays advisory if no healthy alternate exists.
          let active=eligible.find(available)??eligible[0]
          if(active!==eligible[0])diagnostics.add('provider-failover')
          const attemptedProviders=new Set<string>()
          const markFailure=()=>this.retryAfter.set(active.id,this.now()+60000)
          const useFallback=()=>{
            if(signal.aborted)return false
            const next=eligible.find(p=>p!==active&&!attemptedProviders.has(p.id)&&available(p))
            if(!next)return false
            active=next;diagnostics.add('provider-failover')
            return true
          }
          let payload:Payload|undefined
          for(let retry=0;retry<2;retry++){
            if(signal.aborted){diagnostics.add('cancelled-or-deadline');break}
            if(attempts>=POI_SEARCH_LIMITS.maxAttempts){diagnostics.add('attempt-limit');break}
            if(!this.budget.take()){diagnostics.add('shared-rate-limit');break}
            attempts++;unavailableOnly=false
            const provider=active.id
            const endpoint=active.endpoint
            attemptedProviders.add(provider)
            const started=performance.now()
            const attemptDeadline=AbortSignal.timeout(this.attemptMs)
            const attemptSignal=AbortSignal.any([signal,attemptDeadline])
            let stage:'transport'|'body'|'json'|'schema'='transport'
            let httpStatus:number|undefined,mediaKind:string|undefined,responseBytes:number|undefined
            let outcome='provider-response-error',observedTimestamp:string|undefined
            try{
              const response=await this.fetcher(endpoint,{
                method:'POST',redirect:'error',headers:{accept:'application/json','content-type':'application/x-www-form-urlencoded;charset=UTF-8','user-agent':process.env.OVERPASS_USER_AGENT||'EnduranceRoutePlanner/1.3 (+https://github.com/georgedias/route_planner)'},
                body:new URLSearchParams({data:plan.queries[index].query}),
                signal:attemptSignal
              })
              httpStatus=response.status
              const media=response.headers.get('content-type')?.toLowerCase()??''
              mediaKind=media.includes('json')?'json':media.includes('html')?'html':media?'other':'unspecified'
              if(attemptSignal.aborted){void response.body?.cancel().catch(()=>undefined);throw Error('late-response')}
              if(!response.ok){
                void response.body?.cancel().catch(()=>undefined)
                outcome=response.status===429?'provider-rate-limit':'provider-http-error'
                if(response.status===429){this.budget.coolDown(response.headers.get('retry-after'));diagnostics.add('provider-rate-limit');break}
                diagnostics.add('provider-http-error')
                if(TRANSIENT.has(response.status)){markFailure();if(retry===0&&attempts<POI_SEARCH_LIMITS.maxAttempts){useFallback();await pause(this.retryDelayMs,signal);continue}}
                break
              }
              stage='body'
              const body=await readBoundedResponse(response)
              responseBytes=Buffer.byteLength(body)
              if(mediaKind==='html'&&/<title>\s*OSM3S Response\s*<\/title>/i.test(body)&&/runtime error:\s*open64:\s*2\s+No such file or directory/i.test(body)&&/osm3s_osm_base[^<]*Unix_Socket::/i.test(body)){
                outcome='provider-database-unavailable';diagnostics.add(outcome);markFailure()
                if(retry===0&&attempts<POI_SEARCH_LIMITS.maxAttempts&&useFallback()){await pause(this.retryDelayMs,signal);continue}
                break
              }
              stage='json'
              const data=object(JSON.parse(body))
              stage='schema'
              if(attemptSignal.aborted)throw Error('late-response')
              if(!data||!Array.isArray(data.elements))throw Error('invalid-response')
              const stamp=object(data.osm3s)?.timestamp_osm_base
              observedTimestamp=typeof stamp==='string'&&/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(stamp)&&Number.isFinite(Date.parse(stamp))?new Date(stamp).toISOString():undefined
              if(this.maxDataAgeHours!==undefined){
                const age=observedTimestamp?this.now()-Date.parse(observedTimestamp):NaN
                if(!Number.isFinite(age)||age< -300000||age>this.maxDataAgeHours*3600000){
                  outcome=!Number.isFinite(age)||age< -300000?'provider-timestamp-unverified':'provider-data-stale'
                  diagnostics.add(outcome);markFailure()
                  if(retry===0&&attempts<POI_SEARCH_LIMITS.maxAttempts&&useFallback()){await pause(this.retryDelayMs,signal);continue}
                  break
                }
              }
              payload={elements:data.elements,remark:data.remark!==undefined&&data.remark!==null&&data.remark!=='',timestamp:observedTimestamp}
              outcome=payload.remark?'provider-partial':'ok'
              if(!payload.remark)this.retryAfter.delete(provider)
              break
            }catch(error){
              if(signal.aborted)outcome='cancelled-or-deadline'
              else if(attemptDeadline.aborted)outcome='provider-timeout'
              else if(error instanceof BoundedResponseError)outcome=error.code==='too-large'?'provider-response-too-large':error.code==='invalid-encoding'?'provider-invalid-encoding':'provider-missing-body'
              else if(stage==='transport'){
                const code=object(object(error)?.cause)?.code
                outcome=code==='ENOTFOUND'||code==='EAI_AGAIN'?'provider-dns-error':
                  typeof code==='string'&&['CERT_HAS_EXPIRED','DEPTH_ZERO_SELF_SIGNED_CERT','UNABLE_TO_VERIFY_LEAF_SIGNATURE','UNABLE_TO_GET_ISSUER_CERT_LOCALLY','ERR_TLS_CERT_ALTNAME_INVALID','SELF_SIGNED_CERT_IN_CHAIN'].includes(code)?'provider-tls-error':
                  code==='UND_ERR_CONNECT_TIMEOUT'||code==='UND_ERR_HEADERS_TIMEOUT'||code==='UND_ERR_BODY_TIMEOUT'?'provider-timeout':'provider-transport-error'
              }else if(stage==='json')outcome=mediaKind==='html'?'provider-html-response':'provider-invalid-json'
              else if(stage==='schema')outcome='provider-invalid-schema'
              else outcome='provider-body-error'
              diagnostics.add(outcome)
              if(['provider-timeout','provider-transport-error','provider-dns-error','provider-tls-error'].includes(outcome)){
                markFailure()
                if(retry===0&&attempts<POI_SEARCH_LIMITS.maxAttempts&&useFallback()){if(!signal.aborted)await pause(this.retryDelayMs,signal);continue}
              }
              break
            }finally{
              try{this.trace({provider,partition:index+1,plannedPartitions:plan.totalPartitions,attempt:attempts,queryBytes:Buffer.byteLength(plan.queries[index].query),elapsedMs:Math.round(performance.now()-started),outcome,httpStatus,mediaKind,responseBytes,osmTimestamp:observedTimestamp,elements:payload?.elements.length})}catch{/* Logging must never affect search results. */}
            }
          }
          if(!payload){gaps.push(gap);continue}
          received++
          const inRadius=createPoiRadiusFilter(poiPartShape(plan,plan.queries[index].part),SEARCH_RADIUS_METERS[plan.request.radiusId])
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
