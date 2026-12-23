import type { NightConstraint, PlanningPosition } from '../../types/route'
import { createPinnedClockRules } from './pinnedClockRules.ts'
import { validLocalTime, validPosition } from './constraintValidation.ts'
import { type ClockRules, type GeographicZoneLookup, resolveGeographicZone, supportedInstant } from './geographicTime.ts'
import { EARTH_RADIUS_KM, sphericalArc } from './sphericalArc.ts'
import { APPARENT_HORIZON_DEG, approximateSolar, type Daylight, type SolarModel, solarDaylight, solarElevation } from './solarTime.ts'

const minute=(s:string)=>Number(s.slice(0,2))*60+Number(s.slice(3,5))
export function fixedDaylight(rules:ClockRules,instantMs:number,zoneId:string,start:string,end:string):Daylight {
  if(!validLocalTime(start)||!validLocalTime(end)||start===end)return 'unknown'
  const label=rules.format(instantMs,zoneId)
  if(!label)return 'unknown'
  const a=minute(start),b=minute(end),t=minute(label.time)
  return (a<b?t>=a&&t<b:t>=a||t<b)?'night':'day'
}
export type NightEvaluation=Readonly<{ daylight:Daylight; maximumKmh:number|null; status:'resolved'|'unresolved' }>
export function evaluateNight(constraint:NightConstraint,instantMs:number,position:PlanningPosition,rules:ClockRules=createPinnedClockRules(),lookup?:GeographicZoneLookup,solar:SolarModel=approximateSolar):NightEvaluation {
  let daylight:Daylight
  if(constraint.mode==='fixed-local'){
    const z=resolveGeographicZone(position,lookup)
    daylight=z.status==='resolved'?fixedDaylight(rules,instantMs,z.zoneId,constraint.startsAt,constraint.endsAt):'unknown'
  }else daylight=solarDaylight(solar,instantMs,position)
  if(constraint.mode==='disabled')return {daylight,maximumKmh:null,status:'resolved'}
  if(daylight==='unknown'||!Number.isFinite(constraint.maxKmh)||constraint.maxKmh<=0)return {daylight,maximumKmh:null,status:'unresolved'}
  return {daylight,maximumKmh:daylight==='night'?constraint.maxKmh:null,status:'resolved'}
}

export type MarginSample=Readonly<{ marginDeg:number; errorDeg:number }>
export type IntervalLeaf=Readonly<{ startMs:number; endMs:number; state:'day'|'night'|'uncertain' }>
export type Transition=Readonly<{ loMs:number; hiMs:number; from:'day'|'night'; to:'day'|'night' }>
export type IntervalInspection=Readonly<{ status:'bounded'|'unresolved'; leaves:readonly IntervalLeaf[]; transitions:readonly Transition[]; visited:number; reason?:string }>
/** An interval proof for the supplied continuous mathematical margin and a caller-proven Lipschitz rate.
 * No endpoint-only inference. Uncertainty at a tangency, interval edge or work limit stays unresolved.
 * A bounded transition is a sign change confined to <=1s, not a claim of a unique physical crossing.
 */
export function inspectMarginInterval(sample:(instantMs:number)=>MarginSample|null,startMs:number,endMs:number,rateDegPerSecond:number,maxNodes=4096):IntervalInspection {
  let visited=0
  const leaves:IntervalLeaf[]=[],transitions:Transition[]=[]
  const unresolved=(reason:string):IntervalInspection=>({status:'unresolved',leaves:[],transitions:[],visited,reason})
  if(!supportedInstant(startMs)||!supportedInstant(endMs)||endMs<=startMs||endMs-startMs>60000||!Number.isFinite(rateDegPerSecond)||rateDegPerSecond<0||!Number.isSafeInteger(maxNodes)||maxNodes<1||maxNodes>20000)return unresolved('Invalid interval or work limit')
  const stack:[number,number][]=[[startMs,endMs]]
  try{
    while(stack.length){
      if(++visited>maxNodes)return unresolved('Work budget exhausted')
      const [a,b]=stack.pop()!,m=Math.floor((a+b)/2),s=sample(m)
      if(!s||!Number.isFinite(s.marginDeg)||!Number.isFinite(s.errorDeg)||s.errorDeg<0)return unresolved('Unknown margin')
      const excursion=rateDegPerSecond*Math.max(m-a,b-m)/1000+s.errorDeg+1e-10
      if(s.marginDeg>excursion){leaves.push({startMs:a,endMs:b,state:'day'});continue}
      if(s.marginDeg< -excursion){leaves.push({startMs:a,endMs:b,state:'night'});continue}
      if(b-a<=125){leaves.push({startMs:a,endMs:b,state:'uncertain'});continue}
      stack.push([m,b],[a,m])
    }
  }catch{return unresolved('Margin evaluation failed')}
  let unknown=false
  for(let i=0;i<leaves.length;i++){
    if(leaves[i].state!=='uncertain')continue
    const lo=i;while(i+1<leaves.length&&leaves[i+1].state==='uncertain')i++
    const a=leaves[lo].startMs,b=leaves[i].endMs,from=leaves[lo-1]?.state,to=leaves[i+1]?.state
    if((from==='day'||from==='night')&&(to==='day'||to==='night')&&from!==to&&b-a<=1000)transitions.push({loMs:a,hiMs:b,from,to})
    else unknown=true
  }
  return {status:unknown?'unresolved':'bounded',leaves,transitions,visited,...(unknown?{reason:'Uncertain horizon interval'}:{})}
}

/** Conservative bound for the USNO approximation only:
 * sidereal rotation < .00419 deg/s + solar ecliptic angular motion < .000013 deg/s,
 * covered by .005 deg/s, plus observer angular speed on the short great-circle arc.
 * The bound is not a physical ephemeris-error certificate. A moving solver must re-evaluate at each event.
 */
export function inspectApproximateSolarStep(startMs:number,endMs:number,from:PlanningPosition,to:PlanningPosition,maxNodes=4096):IntervalInspection {
  if(!validPosition(from)||!validPosition(to)||!supportedInstant(startMs)||!supportedInstant(endMs)||endMs<=startMs||endMs-startMs>60000)return {status:'unresolved',leaves:[],transitions:[],visited:0,reason:'Unsupported step'}
  const arc=sphericalArc(from,to)
  if(!arc||arc.angle*EARTH_RADIUS_KM>1+1e-9)return {status:'unresolved',leaves:[],transitions:[],visited:0,reason:'Step exceeds one kilometre'}
  const durationSec=(endMs-startMs)/1000,rate=.005+arc.angle*180/Math.PI/durationSec
  return inspectMarginInterval(t=>{
    const elevation=solarElevation(t,arc.at((t-startMs)/(endMs-startMs)))
    return elevation===null?null:{marginDeg:elevation-APPARENT_HORIZON_DEG,errorDeg:0}
  },startMs,endMs,rate,maxNodes)
}
/** Fixed local boundaries are only bounded for a caller-certified constant zone over this step,
 * under the modern minute-aligned rule contract (verified for the pinned IANA table). Geographic zone transitions need
 * the reviewed polygon provider; point lookup alone cannot certify a moving interval.
 */
export function inspectFixedZoneStep(rules:ClockRules,zoneId:string,startMs:number,endMs:number,nightStart:string,nightEnd:string,constantZoneCertified:boolean):IntervalInspection {
  if(!constantZoneCertified||!supportedInstant(startMs)||!supportedInstant(endMs)||endMs<=startMs||endMs-startMs>60000)return {status:'unresolved',leaves:[],transitions:[],visited:0,reason:'Constant geographic zone not established or invalid step'}
  const cuts=[startMs]
  const next=(Math.floor(startMs/60000)+1)*60000
  if(next<endMs)cuts.push(next)
  cuts.push(endMs)
  const leaves:IntervalLeaf[]=[],transitions:Transition[]=[]
  let previous:'day'|'night'|undefined
  for(let i=0;i<cuts.length-1;i++){
    const state=fixedDaylight(rules,cuts[i],zoneId,nightStart,nightEnd)
    if(state==='unknown')return {status:'unresolved',leaves:[],transitions:[],visited:i+1,reason:'Local time unavailable'}
    if(previous&&previous!==state)transitions.push({loMs:cuts[i],hiMs:cuts[i],from:previous,to:state})
    leaves.push({startMs:cuts[i],endMs:cuts[i+1],state});previous=state
  }
  const end=fixedDaylight(rules,endMs,zoneId,nightStart,nightEnd)
  if(end==='unknown')return {status:'unresolved',leaves:[],transitions:[],visited:cuts.length,reason:'Local time unavailable'}
  if(previous&&previous!==end)transitions.push({loMs:endMs,hiMs:endMs,from:previous,to:end})
  return {status:'bounded',leaves,transitions,visited:cuts.length}
}
