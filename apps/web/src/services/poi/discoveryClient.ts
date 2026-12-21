/** Read-only, generation-bound HTTP discovery. Only the selected scope crosses
 * the API boundary; stale, cancelled, malformed or superseded responses cannot publish.
 */
import { isPoiEntityId, type PoiFacility, type PoiSearchResponseV1 } from '@endurance-route-planner/shared'
import type { DiscoveryIntent } from './discoveryScope'
import { facilityKey, prepareDiscoveryProjection, type DiscoveredFacility } from './discoveryProjection'
const obj=(v:unknown):Record<string,unknown>=>{if(!v||typeof v!=='object'||Array.isArray(v))throw Error('Invalid POI server response.');return v as Record<string,unknown>}
const text=(v:unknown,max=500)=>typeof v==='string'&&v.length<=max?v:undefined
const integer=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0
function website(v:unknown){try{const u=new URL(String(v));return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:undefined}catch{return undefined}}
export function decodeDiscovery(value:unknown,intent:DiscoveryIntent):PoiSearchResponseV1{
  const x=obj(value),coverage=obj(x.coverage)
  if(x.contractVersion!==1||x.catalogVersion!==1||(typeof x.status!=='string'||!['complete','partial','unavailable','failed'].includes(x.status))||
    !Array.isArray(x.candidates)||x.candidates.length>500||!integer(coverage.plannedPartitions)||!integer(coverage.completedPartitions)||coverage.completedPartitions>coverage.plannedPartitions||typeof coverage.truncated!=='boolean'||!Array.isArray(coverage.gaps)||coverage.gaps.some(v=>typeof v!=='string'||v.length>100)||
    !integer(x.fetchedAtMs)||typeof x.fromCache!=='boolean'||!Array.isArray(x.diagnostics)||x.diagnostics.some(v=>typeof v!=='string'||v.length>100)||
    (x.status==='complete'&&(coverage.plannedPartitions===0||coverage.completedPartitions!==coverage.plannedPartitions||coverage.truncated||coverage.gaps.length>0))||
    (x.status!=='complete'&&x.fromCache)||(x.status==='failed'||x.status==='unavailable')&&x.candidates.length)throw Error('Invalid POI server response.')
  const candidates=new Map<string,PoiFacility>()
  for(const value of x.candidates){
    const f=obj(value),key=obj(f.key),p=f.position
    if(key.provider!=='osm'||(typeof key.elementType!=='string'||!['node','way','relation'].includes(key.elementType))||typeof key.elementId!=='string'||!(/^[1-9]\d{0,19}$/).test(key.elementId)||
      !Array.isArray(p)||p.length!==2||!p.every(n=>typeof n==='number'&&Number.isFinite(n))||Math.abs(p[0])>180||Math.abs(p[1])>90||
      !Array.isArray(f.entityIds)||!f.entityIds.length||!f.entityIds.every(id=>isPoiEntityId(id)&&intent.request.entityIds.includes(id))||
      (typeof f.positionKind!=='string'||!['mapped-point','representative-center'].includes(f.positionKind))||(typeof f.mappingConfidence!=='string'||!['standard','candidate-limited'].includes(f.mappingConfidence)))throw Error('Invalid POI facility response.')
    const facility:PoiFacility={key:{provider:'osm',elementType:key.elementType as PoiFacility['key']['elementType'],elementId:key.elementId},entityIds:[...new Set(f.entityIds)].sort(),position:[p[0],p[1]],positionKind:f.positionKind as PoiFacility['positionKind'],mappingConfidence:f.mappingConfidence as PoiFacility['mappingConfidence'],
      name:text(f.name,200),address:text(f.address),openingHours:text(f.openingHours),phone:text(f.phone,200),website:website(f.website),access:text(f.access,200)}
    const id=facilityKey(facility),prior=candidates.get(id)
    candidates.set(id,prior?{...prior,entityIds:[...new Set([...prior.entityIds,...facility.entityIds])].sort(),mappingConfidence:prior.mappingConfidence==='candidate-limited'||facility.mappingConfidence==='candidate-limited'?'candidate-limited':'standard'}:facility)
  }
  return {contractVersion:1,catalogVersion:1,status:x.status as PoiSearchResponseV1['status'],candidates:[...candidates.values()],coverage:{plannedPartitions:coverage.plannedPartitions,completedPartitions:coverage.completedPartitions,truncated:coverage.truncated,gaps:coverage.gaps},fetchedAtMs:x.fetchedAtMs,fromCache:x.fromCache,osmTimestamp:text(x.osmTimestamp,100),attribution:'© OpenStreetMap contributors',diagnostics:x.diagnostics}
}
export type DiscoveryResult=Readonly<{response:PoiSearchResponseV1;places:readonly DiscoveredFacility[];excluded:number}>
export function createDiscoveryClient(apiBase:string,fetcher:typeof fetch=fetch){
  let generation=0,active:AbortController|null=null
  function cancel(){generation++;active?.abort();active=null}
  async function search(intent:DiscoveryIntent):Promise<DiscoveryResult|null>{
    cancel();const current=generation,controller=new AbortController();active=controller
    const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(75000)])
    try{
      const r=await fetcher(apiBase+'/pois/search',{method:'POST',headers:{accept:'application/json','content-type':'application/json'},body:JSON.stringify(intent.request),signal})
      if(current!==generation)return null
      if(!r.ok)throw Error('POI search request failed (HTTP '+r.status+').')
      const response=decodeDiscovery(await r.json(),intent)
      if(current!==generation)return null
      const project=prepareDiscoveryProjection(intent),places:DiscoveredFacility[]=[]
      for(let i=0;i<response.candidates.length;i++){
        if(i%8===0)await new Promise<void>(resolve=>setTimeout(resolve,0))
        if(current!==generation)return null
        if(signal.aborted)throw Error('POI search timed out.')
        const p=project(response.candidates[i]);if(p)places.push(p)
      }
      if(current!==generation)return null
      if(signal.aborted)throw Error('POI search timed out.')
      places.sort((a,b)=>a.scopeDistanceKm-b.scopeDistanceKm||facilityKey(a.facility).localeCompare(facilityKey(b.facility)))
      return {response,places,excluded:response.candidates.length-places.length}
    }catch(error){if(current!==generation)return null;throw error}
    finally{if(current===generation)active=null}
  }
  return {search,cancel}
}
