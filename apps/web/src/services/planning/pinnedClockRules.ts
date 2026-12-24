import type { CivilTime, ClockResolution, ClockRules, LocalLabel } from './geographicTime'
import { validLocalDate, validLocalTime } from './constraintValidation.ts'
import { PINNED_RULES_VERSION, PINNED_START_MS, PINNED_END_MS, pinnedTable, supportedPinnedInstant, validPinnedZone } from './pinnedZoneData.ts'

const MINUTE=60000, DAY=86400000
const offsetText=(offset:number)=>{
  const abs=Math.abs(offset)
  return (offset<0?'-':'+')+String(Math.floor(abs/60)).padStart(2,'0')+':'+String(abs%60).padStart(2,'0')
}
/** Table: initial offset (minutes), followed by alternating transition epoch
 * seconds and post-transition offset (minutes). New offset is active at the exact instant.
 */
function tableOffset(table:readonly number[],ms:number):number {
  let lo=0,hi=(table.length-1)/2
  while(lo<hi){
    const mid=Math.floor((lo+hi+1)/2)
    if(table[2*mid-1]*1000<=ms)lo=mid
    else hi=mid-1
  }
  return table[2*lo]
}
const offsetCache=new Map<readonly number[],readonly number[]>()
function distinctOffsets(table:readonly number[]):readonly number[] {
  let offsets=offsetCache.get(table)
  if(!offsets){
    offsets=Object.freeze([...new Set(table.filter((_,i)=>i%2===0))])
    offsetCache.set(table,offsets)
  }
  return offsets
}
export function pinnedOffsetMinutes(instantMs:number,zoneId:string):number|null {
  const table=pinnedTable(zoneId)
  return table&&supportedPinnedInstant(instantMs)?tableOffset(table,instantMs):null
}
/** Resolve civil inputs by testing all distinct offsets in the selected zone's
 * finite transition table. Never use machine-local time, Intl or an assumed fold.
 */
export function createPinnedClockRules():ClockRules {
  const version=PINNED_RULES_VERSION
  function resolve(input:CivilTime):ClockResolution {
    const zoneId=input?.zoneId??''
    const invalid=(status:'invalid'|'unsupported'|'ambiguous'|'nonexistent',reason:string,candidates:readonly number[]=[]):ClockResolution=>
      Object.freeze({status,reason,candidates:Object.freeze([...candidates]),zoneId,rulesVersion:version})
    if(!input||!validLocalDate(input.localDate)||!validLocalTime(input.localTime)||!validPinnedZone(zoneId)||input.fold!==undefined&&!['earlier','later'].includes(input.fold))
      return invalid('invalid','Invalid civil date, time, zone or fold')
    const civilMs=Date.parse(input.localDate+'T'+input.localTime+':00Z')
    // Reserve a full day at each horizon so inverse candidates cannot silently fall outside coverage.
    if(civilMs<PINNED_START_MS+DAY||civilMs>=PINNED_END_MS-DAY)
      return invalid('unsupported','Civil date outside pinned clock coverage')
    const table=pinnedTable(zoneId)!
    const candidates=Object.freeze(distinctOffsets(table).map(offset=>civilMs-offset*MINUTE)
      .filter(ms=>supportedPinnedInstant(ms)&&ms+tableOffset(table,ms)*MINUTE===civilMs)
      .sort((a,b)=>a-b))
    if(!candidates.length)return invalid('nonexistent','Local time does not exist under pinned rules')
    if(candidates.length>2)return invalid('unsupported','Unexpected local-time multiplicity',candidates)
    if(candidates.length===2&&!input.fold)return invalid('ambiguous','Choose earlier or later occurrence',candidates)
    const instantMs=input.fold==='later'?candidates[candidates.length-1]:candidates[0]
    return Object.freeze({status:'resolved',instantMs,candidates,zoneId,rulesVersion:version})
  }
  function format(instantMs:number,zoneId:string):LocalLabel|null {
    const offsetMinutes=pinnedOffsetMinutes(instantMs,zoneId)
    if(offsetMinutes===null)return null
    const w=new Date(instantMs+offsetMinutes*MINUTE).toISOString().slice(0,19)
    return Object.freeze({date:w.slice(0,10),time:w.slice(11),offsetMinutes,zoneId,text:w.replace('T',' ')+offsetText(offsetMinutes)+' ['+zoneId+']'})
  }
  return Object.freeze({version,resolve,format})
}
