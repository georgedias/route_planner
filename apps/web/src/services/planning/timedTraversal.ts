import type { NightConstraint, PlanningPosition } from '../../types/route'
import { positive, validLocalTime, validPosition, validZone } from './constraintValidation.ts'
import type { RouteGeographicProvider } from './geographicProvider.ts'
import { supportedInstant } from './geographicTime.ts'
import { inspectApproximateSolarStep, inspectFixedZoneStep, type Transition } from './nightEvents.ts'
import { createPinnedClockRules } from './pinnedClockRules.ts'
import { PINNED_RULES_VERSION } from './pinnedZoneData.ts'
import { SOLAR_MODEL_VERSION } from './solarTime.ts'
import { EARTH_RADIUS_KM, sphericalArc } from './sphericalArc.ts'

/** One actual traversal edge, or an explicitly scheduled stationary dwell.
 * Times are supplied by a candidate simulator; this adapter never chooses speeds,
 * invents stops, or applies its results. Each edge follows the minor great circle. */
export type TimedEdge=Readonly<{ kind:'moving'|'stopped'; startMs:number; endMs:number; from:PlanningPosition; to:PlanningPosition }>
type GeographicState='constant'|'boundary'|'unresolved'|'not-requested'
export type GeographicSpan=Readonly<{ startMs:number; endMs:number; state:GeographicState; zoneId?:string }>
export type GeographicBracket=Readonly<{ loMs:number; hiMs:number; fromZone:string; toZone:string }>
export type DaylightSpan=Readonly<{ startMs:number; endMs:number; state:'day'|'night'|'uncertain'; kind:TimedEdge['kind']; edgeIndex:number; distanceKm:number }>
export type TraversalInspection=Readonly<{
  status:'bounded'|'unresolved'|'cancelled'; geographicStatus:'bounded'|'unresolved'|'not-requested'
  rulesVersion:string; solarVersion:string; geographicVersion:string|null
  // Both bounds are model-relative; no physical ephemeris accuracy or applicability claim.
  daylight:readonly DaylightSpan[]; geography:readonly GeographicSpan[]
  nightTransitions:readonly Transition[]; geographicBrackets:readonly GeographicBracket[]
  totals:{dayMovingMs:number;nightMovingMs:number;uncertainMovingMs:number;stoppedMs:number;dayKm:number;nightKm:number;uncertainKm:number}|null
  visited:number; reason?:string
}>
const same=(a:PlanningPosition,b:PlanningPosition)=>a[0]===b[0]&&a[1]===b[1]

/** Inspect a contiguous timed traversal. Geographic brackets are POSSIBLE
 * transitions, not an assertion about the zone inside the bracket. Automatic
 * solar classification is independent of zone; fixed local classification
 * must fail closed anywhere the geographic zone is not certified.
 * Spans describe half-open time accounting; endpoint labels are separate.
 * The budget counts logical inspections, not polygon edge operations.
 * Use conservative uncertain durations in a solver; never treat this report
 * as a speed-cap verification or authorization to Apply.
 */
export function inspectTimedTraversal(edges:readonly TimedEdge[],night:NightConstraint,provider?:RouteGeographicProvider,
  options:Readonly<{ maxWork?:number; signal?:AbortSignal }>={}):TraversalInspection {
  let visited=0
  const daylight:DaylightSpan[]=[],geography:GeographicSpan[]=[],nightTransitions:Transition[]=[],geographicBrackets:GeographicBracket[]=[]
  const version={rulesVersion:PINNED_RULES_VERSION,solarVersion:SOLAR_MODEL_VERSION,geographicVersion:provider?.dataVersion??null}
  const failed=(reason:string,status:'unresolved'|'cancelled'='unresolved'):TraversalInspection=>({
    ...version,status,geographicStatus:provider?'unresolved':'not-requested',daylight:[],geography:[],nightTransitions:[],geographicBrackets:[],totals:null,visited,reason})
  const budget=options.maxWork??400000
  if(!Number.isSafeInteger(budget)||budget<1||budget>1000000)return failed('Invalid work budget')
  if(!Array.isArray(edges)||!edges.length||edges.length>100001||!night||!['automatic','fixed-local','disabled'].includes(night.mode)
    ||night.mode!=='disabled'&&!positive(night.maxKmh)
    ||night.mode==='fixed-local'&&(!validLocalTime(night.startsAt)||!validLocalTime(night.endsAt)||night.startsAt===night.endsAt))return failed('Invalid traversal or nighttime constraint')
  const spend=(count=1)=>{
    if(options.signal?.aborted)throw Error('Cancelled')
    if(count>budget-visited)throw Error('Traversal work budget exhausted')
    visited+=count
  }
  const rules=createPinnedClockRules()
  let fixedUnknown=false
  try{
    for(let i=0;i<edges.length;i++){
      spend()
      const e=edges[i],prev=edges[i-1]
      if(!e||!['moving','stopped'].includes(e.kind)||!supportedInstant(e.startMs)||!supportedInstant(e.endMs)||e.endMs<=e.startMs
        ||!validPosition(e.from)||!validPosition(e.to)||prev&&(prev.endMs!==e.startMs||!same(prev.to,e.from)))return failed('Invalid or discontinuous timed edge')
      const arc=sphericalArc(e.from,e.to)
      if(!arc)return failed('Unsupported traversal arc')
      const km=arc.angle*EARTH_RADIUS_KM,duration=e.endMs-e.startMs
      if(e.kind==='stopped'&&!same(e.from,e.to)||e.kind==='moving'&&km<=1e-9)return failed('Moving/stopped edge geometry mismatch')
      const steps=Math.max(1,Math.ceil(duration/60000),Math.ceil(km/.5))
      if(steps>duration||steps>budget-visited)return failed('Traversal subdivision exceeds work budget')
      const position=(ms:number)=>arc.at((ms-e.startMs)/duration)
      const add=(a:number,b:number,state:DaylightSpan['state'])=>daylight.push({startMs:a,endMs:b,state,kind:e.kind,edgeIndex:i,distanceKm:km*(b-a)/duration})
      function inspectGeography(a:number,b:number):void {
        spend()
        const start=position(a),end=position(b)
        const z=provider?.inspectGeodesicSegment(start,end)
        if(provider&&(!z||!['constant','boundary','unresolved'].includes(z.status)))throw Error('Invalid geographic inspection')
        if(z?.status==='boundary'&&b-a>125){
          const m=Math.floor((a+b)/2);inspectGeography(a,m);inspectGeography(m,b);return
        }
        if(z?.status==='constant'&&!validZone(z.zoneId))throw Error('Invalid geographic zone')
        const prior=geography[geography.length-1]
        // Adjacent closed arc certificates must agree at their shared instant.
        if(prior?.state==='constant'&&z?.status==='constant'&&prior.zoneId!==z.zoneId)throw Error('Inconsistent adjacent geographic certificates')
        geography.push({startMs:a,endMs:b,state:z?.status??'not-requested',...(z?.status==='constant'?{zoneId:z.zoneId}:{})})
        if(night.mode!=='fixed-local')return
        if(z?.status!=='constant'){fixedUnknown=true;add(a,b,'uncertain');return}
        const result=inspectFixedZoneStep(rules,z.zoneId,a,b,night.startsAt,night.endsAt,true)
        spend(result.visited)
        if(result.status!=='bounded'||!result.leaves.length)throw Error('Fixed time inspection unavailable')
        for(const span of result.leaves)add(span.startMs,span.endMs,span.state)
      }
      // Integer quotient/remainder avoids a floating-point extra millisecond
      // at an exact 60-second subdivision or huge duration*index product.
      const quotient=Math.floor(duration/steps),remainder=duration%steps
      const cut=(j:number)=>e.startMs+quotient*j+Math.floor(remainder*j/steps)
      for(let j=0;j<steps;j++){
        spend()
        const a=cut(j),b=cut(j+1)
        if(provider||night.mode==='fixed-local')inspectGeography(a,b)
        if(night.mode==='fixed-local')continue
        if(budget-visited<1)throw Error('Traversal work budget exhausted')
        const result=inspectApproximateSolarStep(a,b,position(a),position(b),Math.min(4096,budget-visited))
        spend(result.visited)
        if(!result.leaves.length)throw Error(result.reason??'Solar interval unavailable')
        // Retain complete uncertain leaves: the event may straddle an edge or
        // a 60-second subdivision boundary. Join before judging its bracket.
        for(const span of result.leaves)add(span.startMs,span.endMs,span.state)
      }
    }
    let unknown=fixedUnknown
    for(let i=0;i<daylight.length;i++){
      spend()
      const span=daylight[i],before=daylight[i-1]
      if(span.state==='uncertain'){
        const lo=i
        while(daylight[i+1]?.state==='uncertain'){i++;spend()}
        const after=daylight[i+1],a=daylight[lo].startMs,b=daylight[i].endMs
        if(night.mode!=='fixed-local'&&before&&after&&before.state!=='uncertain'&&after.state!=='uncertain'&&before.state!==after.state&&b-a<=1000)
          nightTransitions.push({loMs:a,hiMs:b,from:before.state,to:after.state})
        else unknown=true
      }else if(before&&before.state!=='uncertain'&&before.state!==span.state){
        if(night.mode==='fixed-local')nightTransitions.push({loMs:span.startMs,hiMs:span.startMs,from:before.state,to:span.state})
        else unknown=true // Continuous solar margin cannot jump sign without uncertainty.
      }
    }
    let geoUnknown=false
    for(let i=0;i<geography.length;i++){
      spend()
      if(geography[i].state==='constant')continue
      const lo=i,before=geography[i-1];let boundaryOnly=geography[i].state==='boundary'
      while(geography[i+1]&&geography[i+1].state!=='constant'){i++;spend();boundaryOnly=boundaryOnly&&geography[i].state==='boundary'}
      const after=geography[i+1],a=geography[lo].startMs,b=geography[i].endMs
      if(boundaryOnly&&before?.zoneId&&after?.zoneId&&before.zoneId!==after.zoneId&&b-a<=1000)
        geographicBrackets.push({loMs:a,hiMs:b,fromZone:before.zoneId,toZone:after.zoneId})
      else geoUnknown=true
    }
    // Even a tight geographic bracket with differing endpoints cannot establish
    // exclusive coverage or a single crossing. Do not authorize fixed-local use.
    const geographicStatus=provider?(geoUnknown||geographicBrackets.length?'unresolved':'bounded'):'not-requested'
    const totals={dayMovingMs:0,nightMovingMs:0,uncertainMovingMs:0,stoppedMs:0,dayKm:0,nightKm:0,uncertainKm:0}
    for(const x of daylight){
      spend()
      const duration=x.endMs-x.startMs
      if(x.kind==='stopped'){totals.stoppedMs+=duration;continue}
      if(x.state==='day'){totals.dayMovingMs+=duration;totals.dayKm+=x.distanceKm}
      else if(x.state==='night'){totals.nightMovingMs+=duration;totals.nightKm+=x.distanceKm}
      else {totals.uncertainMovingMs+=duration;totals.uncertainKm+=x.distanceKm}
    }
    return {...version,status:unknown?'unresolved':'bounded',geographicStatus,daylight,geography,nightTransitions,geographicBrackets,totals,visited,
      ...(unknown?{reason:'Unresolved nighttime interval'}:{})}
  }catch(error){return failed(options.signal?.aborted?'Cancelled':error instanceof Error?error.message:'Traversal inspection failed',options.signal?.aborted?'cancelled':'unresolved')}
}
