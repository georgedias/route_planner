/**
 * Read-only original/result timing comparison. The original manual estimate
 * mirrors the planner's checkpoint-distance arithmetic; an applied schedule
 * supplies its actual verified timings instead. Elapsed = moving + rest +
 * waiting; slack = limit − elapsed. Bar lengths share one absolute time scale.
 */
import type { RoutePlan } from '../../types/route'
import type { FoundationSchedule } from './scheduleSimulator.ts'
import { currentAppliedSchedule } from './planningApplication.ts'
import { createPinnedClockRules } from './pinnedClockRules.ts'
import { formatComputationDuration } from './computationPresentation.ts'

type Times = {stoppedSec:number;movingSec:number;restSec:number;waitSec:number;elapsedSec:number;remainingSec:number}
type Row = {checkpointId:string;nominalKmh:number;effectiveKmh:number|null;movingSec:number;restSec:number;waitSec:number;arrivalElapsedSec:number;departureElapsedSec:number}
export function compareComputation(route:RoutePlan, schedule:FoundationSchedule) {
  const limit=route.timeLimitMinutes*60
  const applied=currentAppliedSchedule(route)
  const checkpoints=[...route.checkpoints].sort((a,b)=>a.distanceKm-b.distanceKm)
  let previousKm=0,elapsed=0,moving=0,rest=0,wait=0
  const rows:Row[]=applied ? applied.rows.map(r=>({
    ...r,arrivalElapsedSec:(r.arrivalMs-applied.startMs)/1000,departureElapsedSec:(r.departureMs-applied.startMs)/1000
  })) : checkpoints.map(c=>{
    const length=Math.max(0,c.distanceKm-previousKm);previousKm=c.distanceKm
    const speed=route.speedMode==='split'&&c.averageSpeedKmh&&c.averageSpeedKmh>0?c.averageSpeedKmh:route.averageSpeedKmh
    const movingSec=speed>0?length/speed*3600:0,restSec=Math.max(0,c.restDurationMinutes)*60
    const arrivalElapsedSec=elapsed+movingSec;elapsed=arrivalElapsedSec+restSec
    return {checkpointId:c.id,nominalKmh:speed,effectiveKmh:length>0?speed:null,movingSec,restSec,waitSec:0,
      arrivalElapsedSec,departureElapsedSec:elapsed}
  })
  for(const r of rows){moving+=r.movingSec;rest+=r.restSec;wait+=r.waitSec}
  const extraDistanceKm=applied?0:Math.max(0,schedule.actualDistanceKm-Math.max(0,previousKm))
  if(extraDistanceKm&&route.averageSpeedKmh>0)moving+=extraDistanceKm/route.averageSpeedKmh*3600
  const original:Times=applied?{stoppedSec:applied.restSec+applied.waitSec,movingSec:applied.movingSec,restSec:applied.restSec,waitSec:applied.waitSec,
    elapsedSec:applied.elapsedSec,remainingSec:limit-applied.elapsedSec}:
    {stoppedSec:rest+wait,movingSec:moving,restSec:rest,waitSec:wait,elapsedSec:moving+rest+wait,remainingSec:limit-moving-rest-wait}
  const result:Times={stoppedSec:schedule.stoppedSec,movingSec:schedule.movingSec,restSec:schedule.restSec,waitSec:schedule.waitSec,
    elapsedSec:schedule.elapsedSec,remainingSec:schedule.remainingSec}
  const byId=new Map(rows.map(r=>[r.checkpointId,r]))
  const names=new Map(route.checkpoints.map(c=>[c.id,c.name]))
  const comparisons=schedule.legs.map((leg,i)=>{
    const cp=schedule.checkpoints[i]
    return {name:names.get(cp.checkpointId)??cp.checkpointId,checkpointId:cp.checkpointId,lengthKm:leg.lengthKm,
      original:byId.get(cp.checkpointId)??null,result:{nominalKmh:leg.nominalKmh,effectiveKmh:leg.effectiveKmh,
        movingSec:leg.movingSec,restSec:cp.restSec,waitSec:cp.waitSec,arrivalMs:cp.arrivalMs,departureMs:cp.departureMs,
        locked:leg.locked,restLocked:cp.restLocked}}
  })
  const scale=Math.max(limit,original.elapsedSec,result.elapsedSec,1)
  const bar=(v:Times,breakdown?:FoundationSchedule['daylight'])=>[
    ...(breakdown?[{kind:'day',seconds:breakdown.dayMovingSec},{kind:'night',seconds:breakdown.nightMovingSec},{kind:'moving',seconds:breakdown.unknownMovingSec}]:[{kind:'moving',seconds:v.movingSec}]),{kind:'rest',seconds:v.restSec},{kind:'waiting',seconds:v.waitSec},
    {kind:'remaining',seconds:Math.max(0,v.remainingSec)}
  ].map(p=>({...p,percent:p.seconds/scale*100}))
  return {original,result,originalKind:applied?'verified' as const:'manual' as const,extraDistanceKm,comparisons,
    limit,limitPercent:limit/scale*100,originalBar:bar(original),resultBar:bar(result,schedule.daylight),originalStartMs:applied?.startMs??null,originalZone:applied?.startZoneId??null}
}
export function signedDuration(seconds:number):string {
  if(Math.abs(seconds)<.001)return 'No change'
  return (seconds<0?'−':'+')+formatComputationDuration(Math.abs(seconds))
}
export function comparisonClock(ms:number,zone:string,clockFormat:RoutePlan['clockFormat']):string {
  const local=createPinnedClockRules().format(ms,zone)
  if(!local)return 'Unavailable'
  const [h,m,s]=local.time.split(':')
  const time=clockFormat==='12h' ? `${Number(h)%12||12}:${m}:${s} ${Number(h)<12?'AM':'PM'}` :local.time
  return local.date+' '+time
}

/** Legacy manual clock is a civil-time estimate, without zone/DST evaluation. */
export function manualComparisonClock(route:Pick<RoutePlan,'startDate'|'startTime'|'clockFormat'>,elapsedSec:number):string {
  const ms=Date.parse(route.startDate+'T'+route.startTime+':00Z')+Math.round(elapsedSec*1000)
  if(!Number.isFinite(new Date(ms).getTime()))return 'Unavailable'
  const iso=new Date(ms).toISOString()
  const [h,m,s]=iso.slice(11,19).split(':')
  const time=route.clockFormat==='12h'?`${Number(h)%12||12}:${m}:${s} ${Number(h)<12?'AM':'PM'}`:iso.slice(11,19)
  return iso.slice(0,10)+' '+time
}
