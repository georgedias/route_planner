import type { Bounds, GeometrySnapshot, NormalizedLeg, TerrainConfig } from '../../types/route'
import { assertBounds, finite, nonnegative, positive, validPosition } from './constraintValidation.ts'

/** Grade is rise/run (0.02 = 2%); distances are horizontal spherical km. */
export const DEFAULT_TERRAIN_CONFIG: TerrainConfig = Object.freeze({
  enabled:true, uphillFactor:1, flatFactor:1, downhillFactor:1,
  uphillGrade:.02, downhillGrade:-.02, minimumCoverage:.9
})
const WINDOW_HALF_KM=.05
type Band='uphill'|'flat'|'downhill'|'unknown'
type Point=Readonly<{km:number;m:number}>
export type TerrainSpan=Readonly<{fromKm:number;toKm:number;band:Band;maximumKmh:number|null}>
export type TerrainMetrics=Readonly<{
  status:'ready'|'disabled'|'blocked'|'no-distance'
  geometryRevision:string;legId:string;occurrenceKey:string
  distanceKm:number;knownKm:number;unknownKm:number;coverage:number|null
  gainM:number;lossM:number;uphillShare:number|null;flatShare:number|null;downhillShare:number|null
  /** Soft preference only, never a multiplier for a locked value or hard bound. */
  preferenceFactor:number|null;spans:readonly TerrainSpan[];warnings:readonly string[]
}>
const EPS=1e-9
const freeze=<T extends object>(v:T):Readonly<T>=>Object.freeze(v)
function validConfig(c:TerrainConfig):void {
  if(!c||typeof c!=='object')throw Error('Invalid terrain config')
  if(c.enabled===false){if(Object.keys(c).some(k=>k!=='enabled'))throw Error('Invalid disabled terrain config');return}
  if(c.enabled!==true||![c.uphillFactor,c.flatFactor,c.downhillFactor,c.uphillGrade].every(positive)
    ||!finite(c.downhillGrade)||c.downhillGrade>=0||!nonnegative(c.minimumCoverage)||c.minimumCoverage>1
    ||[c.uphillMaxKmh,c.flatMaxKmh,c.downhillMaxKmh].some(x=>x!==undefined&&!positive(x))
    ||Object.keys(c).some(k=>!['enabled','uphillFactor','flatFactor','downhillFactor','uphillGrade','downhillGrade','minimumCoverage','uphillMaxKmh','flatMaxKmh','downhillMaxKmh'].includes(k)))throw Error('Invalid terrain config')
}
function elevationAt(run:readonly Point[],km:number):number {
  let lo=0,hi=run.length-1
  if(km<=run[lo].km)return run[lo].m
  if(km>=run[hi].km)return run[hi].m
  while(hi-lo>1){const mid=(lo+hi)>>1;if(run[mid].km<=km)lo=mid;else hi=mid}
  const a=run[lo],b=run[hi],f=(km-a.km)/(b.km-a.km)
  if(f===0)return a.m
  if(f===1)return b.m
  return a.m*(1-f)+b.m*f
}
/** 100 m centered window, clipped at leg boundaries and contiguous known-run
 * boundaries. The two sampled elevations are piecewise linear, so their
 * difference and the clipped window length are linear between shifted knots.
 * Split at every threshold root rather than classifying a long edge by just
 * its endpoint or midpoint. Band spans describe this mathematical estimate,
 * not validated physical terrain. No interpolation across missing samples.
 */
function gradeSpans(run:readonly Point[],c:Extract<TerrainConfig,{enabled:true}>,emit:(a:number,b:number,band:Band)=>void):void {
  const start=run[0].km,end=run[run.length-1].km
  const cuts=new Set<number>([start,end])
  for(const p of run)for(const x of [p.km-WINDOW_HALF_KM,p.km+WINDOW_HALF_KM])if(x>start&&x<end)cuts.add(x)
  const sorted=[...cuts].sort((a,b)=>a-b)
  const window=(km:number)=>{
    const l=Math.max(start,km-WINDOW_HALF_KM),r=Math.min(end,km+WINDOW_HALF_KM)
    const rise=elevationAt(run,r)-elevationAt(run,l),lengthM=(r-l)*1000
    if(!finite(rise)||!positive(lengthM))throw Error('Invalid terrain gradient')
    return {rise,lengthM}
  }
  for(let i=1;i<sorted.length;i++){
    const a=sorted[i-1],b=sorted[i],A=window(a),B=window(b),inner=[a,b]
    for(const threshold of [c.uphillGrade+1e-12,c.downhillGrade-1e-12]){
      const x=A.rise-threshold*A.lengthM,y=B.rise-threshold*B.lengthM
      if(!finite(x)||!finite(y))throw Error('Terrain threshold overflow')
      if((x<0&&y>0)||(x>0&&y<0)){
        // Stable ratio even for large opposite-sign magnitudes.
        const m=Math.max(Math.abs(x),Math.abs(y)),f=(Math.abs(x)/m)/(Math.abs(x)/m+Math.abs(y)/m)
        const root=a+(b-a)*f
        if(root>a&&root<b)inner.push(root)
      }
    }
    inner.sort((x,y)=>x-y)
    for(let j=1;j<inner.length;j++){
      const l=inner[j-1],r=inner[j]
      if(r<=l)continue
      const w=window(l+(r-l)/2),grade=w.rise/w.lengthM
      if(!finite(grade))throw Error('Invalid terrain grade')
      // Inclusive flat thresholds. Tiny round-off at the exact boundary is
      // handled consistently as flat (1e-12 absolute rise/run tolerance).
      emit(l,r,grade>c.uphillGrade+1e-12?'uphill':grade<c.downhillGrade-1e-12?'downhill':'flat')
    }
  }
}
/** Pure per-leg measurements using a captured geometry and occurrence range.
 * A zero-length duplicate breaks the elevation run and contributes no ascent.
 * Unknown distances use neutral factor only after the configured coverage gate;
 * any hard band cap requires full known-distance coverage.
 */
export function measureTerrain(g:GeometrySnapshot,leg:NormalizedLeg,config:TerrainConfig):TerrainMetrics {
  validConfig(config)
  if(!g||!Array.isArray(g.points)||!Array.isArray(g.elevationsM)||!Array.isArray(g.cumulativeKm)||g.points.length<2||g.points.length>100001
    ||g.points.length!==g.elevationsM.length||g.points.length!==g.cumulativeKm.length||!positive(g.lengthKm)||g.cumulativeKm[0]!==0||g.cumulativeKm.at(-1)!==g.lengthKm
    ||!Array.from(g.points).every(validPosition)||!Array.from(g.elevationsM).every(x=>x===null||finite(x)))throw Error('Invalid terrain geometry')
  for(let i=1;i<g.cumulativeKm.length;i++)if(!finite(g.cumulativeKm[i])||g.cumulativeKm[i]<g.cumulativeKm[i-1])throw Error('Invalid cumulative distance')
  const a=leg?.from?.distanceKm,b=leg?.to?.distanceKm
  if(!leg||!nonnegative(a)||!nonnegative(b)||a>b||b>g.lengthKm||leg.from.geometryRevision!==g.revision||leg.to.geometryRevision!==g.revision||leg.lengthKm!==b-a)throw Error('Invalid terrain leg')
  const distanceKm=b-a,c=config.enabled?config:DEFAULT_TERRAIN_CONFIG as Extract<TerrainConfig,{enabled:true}>
  const caps=config.enabled?{uphill:config.uphillMaxKmh??null,flat:config.flatMaxKmh??null,downhill:config.downhillMaxKmh??null}:{uphill:null,flat:null,downhill:null}
  const hard=Object.values(caps).some(v=>v!==null)
  const warnings:string[]=[],spans:TerrainSpan[]=[]
  const distances={uphill:0,flat:0,downhill:0,unknown:0}
  let gainM=0,lossM=0,duplicate=false
  function emit(fromKm:number,toKm:number,band:Band){
    if(toKm<=fromKm)return
    distances[band]+=toKm-fromKm
    const maximumKmh=band==='unknown'?null:caps[band],prev=spans.at(-1)
    if(prev&&prev.toKm===fromKm&&prev.band===band)spans[spans.length-1]=freeze({...prev,toKm})
    else spans.push(freeze({fromKm,toKm,band,maximumKmh}))
  }
  let run:Point[]=[]
  function flush(){if(run.length>1)gradeSpans(run,c,emit);run=[]}
  for(let i=1;i<g.cumulativeKm.length&&distanceKm>0;i++){
    const l=g.cumulativeKm[i-1],r=g.cumulativeKm[i],x=g.elevationsM[i-1],y=g.elevationsM[i]
    if(r<a||l>b)continue
    if(l===r){if(x===null||y===null||x!==y)flush();if(l>=a&&l<=b&&x!==y)duplicate=true;continue}
    const from=Math.max(a,l),to=Math.min(b,r)
    if(to<=from)continue
    if(x===null||y===null){flush();emit(from,to,'unknown');continue}
    const m=(d:number)=>d===l?x:d===r?y:x*(1-(d-l)/(r-l))+y*((d-l)/(r-l))
    const left=m(from),right=m(to),rise=right-left
    if(!finite(left)||!finite(right)||!finite(rise))throw Error('Terrain elevation overflow')
    if(rise>=0)gainM+=rise;else lossM-=rise
    if(!run.length)run.push({km:from,m:left})
    run.push({km:to,m:right})
  }
  flush()
  if(!finite(gainM)||!finite(lossM))throw Error('Terrain metric overflow')
  const unknownKm=distances.unknown,knownKm=distances.uphill+distances.flat+distances.downhill
  if(Math.abs(knownKm+unknownKm-distanceKm)>Math.max(EPS,distanceKm*1e-10))throw Error('Terrain span reconciliation failed')
  const coverage=distanceKm===0?null:unknownKm===0?1:Math.max(0,Math.min(1,knownKm/distanceKm))
  if(duplicate)warnings.push('Duplicate-distance elevation discontinuity ignored; grade window split.')
  if(unknownKm>0)warnings.push('Incomplete elevation: no interpolation across missing spans; gain/loss covers known samples only.')
  const blocked=config.enabled&&distanceKm>0&&(knownKm===0||(coverage ?? 0)<config.minimumCoverage||hard&&unknownKm>0)
  if(blocked)warnings.push(hard&&unknownKm>0?'Hard terrain caps require complete grade coverage. Disable terrain explicitly or supply complete elevation.':'Insufficient known elevation coverage. Disable terrain explicitly or supply more elevation.')
  else if(config.enabled&&unknownKm>0)warnings.push('Unknown fraction uses neutral preference factor 1.0; no terrain cap inferred.')
  const factor=!config.enabled||distanceKm===0?1:blocked?null:
    (distances.uphill/distanceKm)*c.uphillFactor+(distances.flat/distanceKm)*c.flatFactor+(distances.downhill/distanceKm)*c.downhillFactor+unknownKm/distanceKm
  if(factor!==null&&!positive(factor))throw Error('Terrain factor overflow')
  const share=(band:Exclude<Band,'unknown'>)=>knownKm===0?null:distances[band]/knownKm
  return freeze({status:distanceKm===0?'no-distance':!config.enabled?'disabled':blocked?'blocked':'ready',
    geometryRevision:g.revision,legId:leg.id,occurrenceKey:leg.occurrenceKey,distanceKm,knownKm,unknownKm,coverage,gainM,lossM,
    uphillShare:share('uphill'),flatShare:share('flat'),downhillShare:share('downhill'),preferenceFactor:factor,
    spans:freeze(spans),warnings:freeze(warnings)})
}
/** Only adjusts a soft preference. Hard bounds and locked speed remain for
 * schedule validation; a per-band maximum is never averaged into a leg cap. */
export function adjustTerrainPreference(metrics:TerrainMetrics,bounds:Bounds):Readonly<{preferredKmh:number;truncated:boolean}>|null {
  assertBounds(bounds,true)
  if(metrics.status==='blocked'||metrics.preferenceFactor===null)return null
  if(!positive(metrics.preferenceFactor))throw Error('Invalid terrain factor')
  const raw=bounds.preferred*metrics.preferenceFactor
  if(!positive(raw))throw Error('Terrain preference overflow')
  const preferredKmh=Math.max(bounds.min,Math.min(bounds.max,raw))
  return freeze({preferredKmh,truncated:preferredKmh!==raw})
}
