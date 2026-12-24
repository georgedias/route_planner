import type { LocalWindow, PlanningPosition, PlanningSnapshot, StartClock } from '../../types/route'
import { createPinnedClockRules } from './pinnedClockRules.ts'
import { validLocalDate, validLocalTime, validPosition, validZone } from './constraintValidation.ts'

export type CivilTime = Readonly<{ localDate: string; localTime: string; zoneId: string; fold?: 'earlier' | 'later' }>
export type ClockResolution =
  | Readonly<{ status: 'resolved'; instantMs: number; candidates: readonly number[]; zoneId: string; rulesVersion: string }>
  | Readonly<{ status: 'ambiguous' | 'nonexistent' | 'invalid' | 'unsupported'; candidates: readonly number[]; zoneId: string; rulesVersion: string; reason: string }>
export type LocalLabel = Readonly<{ date: string; time: string; offsetMinutes: number; zoneId: string; text: string }>
/** The production provider must publish its data version, license and supported coverage. No network or host-zone fallback. */
export interface GeographicZoneLookup {
  readonly dataVersion: string
  readonly license: string
  lookup(position: PlanningPosition): readonly string[] | null
}
export type ZoneResolution =
  | Readonly<{ status: 'resolved'; zoneId: string; dataVersion: string }>
  | Readonly<{ status: 'unknown-zone' | 'ambiguous-zone' | 'invalid-position'; dataVersion: string; reason: string }>
export interface ClockRules {
  readonly version: string
  resolve(input: CivilTime): ClockResolution
  format(instantMs: number, zoneId: string): LocalLabel | null
}
const LOWER=Date.UTC(2000,0,1), UPPER=Date.UTC(2100,0,1), MINUTE=60000
export const supportedInstant = (ms: number): boolean => Number.isSafeInteger(ms) && ms>=LOWER && ms<UPPER
const offsetText=(offset:number)=> {
  const abs=Math.abs(offset)
  return (offset<0?'-':'+')+String(Math.floor(abs/60)).padStart(2,'0')+':'+String(abs%60).padStart(2,'0')
}
const formatters=new Map<string,Intl.DateTimeFormat>()
function wall(ms:number,zoneId:string):string {
  let f=formatters.get(zoneId)
  if(!f){
    f=new Intl.DateTimeFormat('en-CA',{timeZone:zoneId,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',calendar:'gregory',numberingSystem:'latn'})
    formatters.set(zoneId,f)
    if(formatters.size>64)formatters.delete(formatters.keys().next().value!)
  }
  const p=Object.fromEntries(f.formatToParts(ms).filter(part=>part.type!=='literal').map(part=>[part.type,part.value]))
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`
}
/** Runtime Intl is a provisional adapter: runtime tzdb is not pinned in browsers.
 * Exhaustive minute-offset inversion is deliberately limited to modern minute-aligned IANA offsets.
 * It is used only for civil inputs (start/windows), never in a solver's moving-sample loop.
 */
export function createIntlClockRules():ClockRules {
  const version='runtime-intl-unpinned:modern-minute-offsets-v1'
  const cache=new Map<string,readonly number[]>()
  function resolve(input:CivilTime):ClockResolution {
    const zoneId=input?.zoneId??''
    const invalid=(status:'invalid'|'unsupported'|'ambiguous'|'nonexistent',reason:string,candidates:readonly number[]=[]):ClockResolution=>Object.freeze({status,reason,candidates:Object.freeze([...candidates]),zoneId,rulesVersion:version})
    if(!input||!validLocalDate(input.localDate)||!validLocalTime(input.localTime)||!validZone(zoneId)||input.fold!==undefined&&!['earlier','later'].includes(input.fold))return invalid('invalid','Invalid civil date, time, zone or fold')
    const civil=input.localDate+'T'+input.localTime+':00',n=Date.parse(civil+'Z')
    // One day either side is reserved for inversion near the supported date limits.
    if(n<LOWER+86400000||n>=UPPER-86400000)return invalid('unsupported','Civil date outside supported modern range')
    const key=JSON.stringify([zoneId,civil])
    let candidates=cache.get(key)
    if(!candidates){
      const found:number[]=[]
      try{
        for(let offset=-12*60;offset<=14*60;offset++){const t=n-offset*MINUTE;if(wall(t,zoneId)===civil)found.push(t)}
      }catch{return invalid('unsupported','Time-zone rules unavailable')}
      candidates=Object.freeze(found.sort((a,b)=>a-b))
      cache.set(key,candidates);if(cache.size>256)cache.delete(cache.keys().next().value!)
    }
    if(candidates.length===0)return invalid('nonexistent','Local time does not exist under supported rules')
    if(candidates.length>2)return invalid('unsupported','Unexpected local-time multiplicity',candidates)
    if(candidates.length===2&&!input.fold)return invalid('ambiguous','Choose earlier or later occurrence',candidates)
    const instantMs=input.fold==='later'?candidates[candidates.length-1]:candidates[0]
    return Object.freeze({status:'resolved',instantMs,candidates,zoneId,rulesVersion:version})
  }
  function format(instantMs:number,zoneId:string):LocalLabel|null {
    if(!supportedInstant(instantMs)||!validZone(zoneId))return null
    try{
      const w=wall(instantMs,zoneId),offset=(Date.parse(w+'Z')-Math.floor(instantMs/1000)*1000)/MINUTE
      if(!Number.isInteger(offset)||offset< -720||offset>840)return null
      return Object.freeze({date:w.slice(0,10),time:w.slice(11),offsetMinutes:offset,zoneId,text:w.replace('T',' ')+offsetText(offset)+' ['+zoneId+']'})
    }catch{return null}
  }
  return Object.freeze({version,resolve,format})
}
export function resolveGeographicZone(position:PlanningPosition,lookup?:GeographicZoneLookup):ZoneResolution {
  const dataVersion=lookup?.dataVersion??'unavailable'
  const fail=(status:'unknown-zone'|'ambiguous-zone'|'invalid-position',reason:string):ZoneResolution=>({status,dataVersion,reason})
  if(!validPosition(position))return fail('invalid-position','Invalid coordinates')
  if(!lookup||!lookup.dataVersion||!lookup.license)return fail('unknown-zone','Versioned geographic data unavailable')
  try{
    const zones=lookup.lookup(position)
    if(!Array.isArray(zones)||!zones.length||zones.some(z=>!validZone(z)))return fail('unknown-zone','No supported geographic time zone')
    const unique=[...new Set(zones)]
    if(unique.length!==1)return fail('ambiguous-zone','Position has multiple possible time zones')
    return {status:'resolved',zoneId:unique[0],dataVersion}
  }catch{return fail('unknown-zone','Geographic lookup failed')}
}
export type StartResolution = Readonly<{ status:'zone-unresolved'; zone:ZoneResolution }> |
  Readonly<{ status:'clock'; zoneSource:'explicit'|'geographic'; zoneDataVersion:string; clock:ClockResolution }>
export function resolvePlanningStart(snapshot:PlanningSnapshot,rules:ClockRules=createPinnedClockRules(),lookup?:GeographicZoneLookup):StartResolution {
  const start=snapshot.start
  if(start.zoneId!==undefined)return {status:'clock',zoneSource:'explicit',zoneDataVersion:lookup?.dataVersion??'unavailable',clock:rules.resolve({...start,zoneId:start.zoneId})}
  const zone=resolveGeographicZone(snapshot.geometry.points[0],lookup)
  if(zone.status!=='resolved')return {status:'zone-unresolved',zone}
  return {status:'clock',zoneSource:'geographic',zoneDataVersion:zone.dataVersion,clock:rules.resolve({...start,zoneId:zone.zoneId})}
}
export type ResolvedWindow = Readonly<{ arrivalNotAfterMs?:number; departureNotBeforeMs?:number; departureNotAfterMs?:number }>
export function resolveWindow(window:LocalWindow,rules:ClockRules=createPinnedClockRules()):Readonly<{status:'resolved';window:ResolvedWindow}>|Readonly<{status:'unresolved';field:string;reason:string}> {
  const out:{arrivalNotAfterMs?:number;departureNotBeforeMs?:number;departureNotAfterMs?:number}={}
  for(const k of ['arrivalNotAfter','departureNotBefore','departureNotAfter'] as const){
    const input:StartClock|undefined=window[k]
    if(input===undefined)continue
    const r=rules.resolve(input)
    if(r.status!=='resolved')return {status:'unresolved',field:k,reason:r.reason}
    out[`${k}Ms`]=r.instantMs
  }
  if(out.departureNotBeforeMs!==undefined&&out.departureNotAfterMs!==undefined&&out.departureNotBeforeMs>out.departureNotAfterMs)return {status:'unresolved',field:'departure',reason:'Earliest departure exceeds latest departure'}
  return {status:'resolved',window:Object.freeze(out)}
}
export function addElapsedSeconds(startMs:number,seconds:number):number|null {
  if(!supportedInstant(startMs)||!Number.isFinite(seconds)||seconds<0)return null
  const ms=startMs+Math.round(seconds*1000)
  return supportedInstant(ms)?ms:null
}
