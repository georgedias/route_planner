/**
 * Creates detached Auto Compute UI drafts and validates their planning contracts.
 * Defaults are expressed in mph/minutes; canonical values use km/h and seconds.
 * Preserve exact canonical values when displayed fields are left unchanged.
 */
import type { RoutePlan, RoutePlanningConfigV1, Bounds, Strategy, NightConstraint, TerrainConfig, RestOverride, PreferenceOverride, PlanningSnapshot, PoiLink } from '../../types/route'
import { capturePlanningSnapshot, toKilometres, minutesToSeconds, occurrenceKey } from './routeSnapshot.ts'
import { assertPlanningConfig, validLocalTime } from './constraintValidation.ts'
import { DEFAULT_TERRAIN_CONFIG, measureTerrain, type TerrainMetrics } from './terrainMetrics.ts'
import { resolveWindow } from './geographicTime.ts'
import { validPinnedZone } from './pinnedZoneData.ts'

/** Use the device's reported IANA zone as an editable UI default, not a GPS fix
 * or the clock-rule provider. Unsupported device zones leave geographic lookup available. */
export function deviceStartZone(readZone:()=>unknown=()=>Intl.DateTimeFormat().resolvedOptions().timeZone):string {
  try { const zone=readZone(); return validPinnedZone(zone)?zone:'' }
  catch { return '' }
}
export function formatRideClock(time:string, format:RoutePlan['clockFormat']):string {
  if (!validLocalTime(time) || format==='24h') return time
  const [hour,minute]=time.split(':').map(Number)
  return `${hour%12||12}:${String(minute).padStart(2,'0')} ${hour<12?'AM':'PM'}`
}
/** Live display helpers only. Never round the actual terrain configuration. */
export function terrainFactorEffect(value:unknown):string {
  if(typeof value!=='number'||!Number.isFinite(value)||value<=0)return ''
  const difference=(value-1)*100
  if(!Number.isFinite(difference))return ''
  if(difference===0)return '0% change'
  const magnitude=Math.abs(difference)
  const percentage=magnitude<0.01?'<0.01%':`${Number(magnitude.toFixed(2))}%`
  return `${percentage} ${difference<0?'slower':'faster'}`
}
export function terrainRatioPercent(value:unknown,kind:'uphill'|'downhill'|'coverage'):string {
  if(typeof value!=='number'||!Number.isFinite(value))return ''
  if(kind==='uphill'&&value<=0||kind==='downhill'&&value>=0||kind==='coverage'&&(value<0||value>1))return ''
  const percent=value*100
  if(!Number.isFinite(percent))return ''
  if(percent!==0&&Math.abs(percent)<0.01)return percent<0?'−<0.01%':'<0.01%'
  return `${Number(percent.toFixed(2))}%`
}
/** Step on a display-unit grid, keeping manual entry and full unchanged precision.
 * Positive speeds cannot step to zero; rests may step down to zero. */
export function stepPacingValue(value:string,step:0.5|1,direction:-1|1,positive:boolean):string {
  const current=Number(value)
  if (!value.trim() || !Number.isFinite(current) || current<0 || positive&&current===0) return value
  const scaled=current/step
  if (!Number.isSafeInteger(Math.floor(scaled))) return value
  const index=direction===1?Math.floor(scaled+1e-10)+1:Math.ceil(scaled-1e-10)-1
  const next=Math.max(0,index*step)
  if (positive&&next===0 || next===current || !Number.isFinite(next)) return value
  return String(next)
}

export const displaySpeed = (kmh:number, unit:'mi'|'km') => {
  const value=unit==='mi'?kmh/1.609344:kmh
  return String(Number(value.toFixed(2)))
}
const displayMinutes = (seconds:number) => String(Number((seconds/60).toFixed(2)))
export type DraftBounds = {min:string;preferred:string;max:string}
type EnabledTerrain = Extract<TerrainConfig,{enabled:true}>
const defaultTerrain = DEFAULT_TERRAIN_CONFIG as EnabledTerrain
const clone = <T>(value:T):T => JSON.parse(JSON.stringify(value))
const number = (value:string, label:string) => {
  if (!value.trim() || !Number.isFinite(Number(value))) throw Error(`Enter a valid ${label}.`)
  return Number(value)
}
export function createAutoComputeDraft(route:RoutePlan, deviceZone=deviceStartZone()) {
  // Preserve existing route validation before creating a detached draft.
  capturePlanningSnapshot({...route,planning:undefined},'auto-compute-draft')
  const existing=route.planning
  if(route.appliedSchedule!==undefined&&route.appliedSchedule?.schemaVersion!==1)throw Error('Unsupported applied schedule version. Preserve the route before updating its planning data.')
  if(existing!==undefined)assertPlanningConfig(existing,minutesToSeconds(route.timeLimitMinutes))
  // Editable defaults, not physiological recommendations. Use one physical
  // value for each setting, independent of the selected display units.
  const mph=(value:number)=>toKilometres(value,'mi')
  const defaultNightKmh=mph(12.5)
  const speed=existing?.speedBoundsKmh??{min:mph(10),preferred:mph(12),max:mph(15)}
  const rest=existing?.restBoundsSec??{min:minutesToSeconds(15),preferred:minutesToSeconds(30),max:minutesToSeconds(60)}
  const display=(b:Bounds,f:(v:number)=>string):DraftBounds=>({min:f(b.min),preferred:f(b.preferred),max:f(b.max)})
  const terrain=existing?.terrain.enabled?existing.terrain:defaultTerrain
  const nightly=existing?.night??{mode:'automatic' as const,maxKmh:defaultNightKmh}
  return {
    strategy:existing?.strategy??'balanced' as Strategy,
    speed:display(speed,v=>displaySpeed(v,route.distanceUnit)),rest:display(rest,displayMinutes),
    originalSpeed:clone(speed),originalRest:clone(rest),
    buffer:displayMinutes(existing?.desiredBufferSec??0),originalBuffer:existing?.desiredBufferSec??0,
    zone:existing ? existing.startZoneId??'' : validPinnedZone(deviceZone)?deviceZone:'',fold:existing?.startFold??'' as ''|'earlier'|'later',
    nightMode:nightly.mode as NightConstraint['mode'],nightSpeed:displaySpeed(nightly.mode==='disabled'?defaultNightKmh:nightly.maxKmh,route.distanceUnit),
    originalNightSpeed:nightly.mode==='disabled'?defaultNightKmh:nightly.maxKmh,
    nightStart:nightly.mode==='fixed-local'?nightly.startsAt:'22:00',nightEnd:nightly.mode==='fixed-local'?nightly.endsAt:'06:00',
    terrainEnabled:existing?.terrain.enabled??false,terrain:clone(terrain),
    speedOverrides:clone(existing?.speedOverridesByLegId??{}) as Record<string,PreferenceOverride>,
    restOverrides:clone(existing?.restOverridesByCheckpointId??{}) as Record<string,RestOverride>,
    restAllocation:existing?.restAllocation??'preferred' as RoutePlanningConfigV1['restAllocation'],
    poiLinks:clone(existing?.poiLinksByCheckpointId??{}) as Record<string,PoiLink>,
    acknowledgeMismatch:false
  }
}
export type AutoComputeDraft=ReturnType<typeof createAutoComputeDraft>
/** Identify only references that no longer bind to the current occurrence.
 * No automatic rebinding: a lock on an old leg must not affect a new leg.
 * Reset operates on the detached draft; saved route changes only via Apply.
 */
export function stalePlanningReferences(d:AutoComputeDraft,snapshot:PlanningSnapshot){
  const legs=new Map(snapshot.legs.map(l=>[l.id,l]))
  const checkpoints=new Map(snapshot.checkpoints.map(c=>[c.id,c]))
  const refs:{kind:'speed'|'rest'|'poi';id:string;label:string}[]=[]
  for(const [id,o] of Object.entries(d.speedOverrides)){
    const leg=legs.get(id)
    if(!leg||o.occurrenceKey!==leg.occurrenceKey){
      let destination=leg?.toCheckpointId
      if(!destination)try{const pair=JSON.parse(id);if(Array.isArray(pair)&&typeof pair[1]==='string')destination=pair[1]}catch{/* orphaned identifier */}
      refs.push({kind:'speed',id,label:'Incoming speed — '+(checkpoints.get(destination??'')?.name??'previous route segment')})
    }
  }
  for(const [id,o] of Object.entries(d.restOverrides)){
    const c=checkpoints.get(id)
    if(!c||o.occurrenceKey!==c.occurrenceKey||c.type==='finish'||!c.restEligible&&(o.bounds!==undefined||o.lockedValue!==undefined||o.allocationWeight!==undefined))
      refs.push({kind:'rest',id,label:'Stop duration / time constraints — '+(c?.name??'previous checkpoint')})
  }
  for(const [id,o] of Object.entries(d.poiLinks)){
    const c=checkpoints.get(id)
    if(!c||o.planned&&(!c.restEligible||o.reconciliation!=='valid'||occurrenceKey(o.occurrence)!==c.occurrenceKey))
      refs.push({kind:'poi',id,label:'Planned POI association — '+(c?.name??'previous checkpoint')})
  }
  return refs
}
export function removeStalePlanningReferences(d:AutoComputeDraft,snapshot:PlanningSnapshot){
  for(const ref of stalePlanningReferences(d,snapshot)){
    if(ref.kind==='speed')delete d.speedOverrides[ref.id]
    else if(ref.kind==='rest')delete d.restOverrides[ref.id]
    else delete d.poiLinks[ref.id]
  }
}

export function draftPlanningConfig(d:AutoComputeDraft,route:RoutePlan):RoutePlanningConfigV1 {
  const speed=(s:string,original:number)=>s===displaySpeed(original,route.distanceUnit)?original:toKilometres(number(s,'speed'),route.distanceUnit)
  const duration=(s:string,original:number)=>s===displayMinutes(original)?original:minutesToSeconds(number(s,'duration'))
  const b=(v:DraftBounds,o:Bounds,f:(s:string,n:number)=>number):Bounds=>({min:f(v.min,o.min),preferred:f(v.preferred,o.preferred),max:f(v.max,o.max)})
  const config:RoutePlanningConfigV1={
    schemaVersion:1,strategy:d.strategy,desiredBufferSec:duration(d.buffer,d.originalBuffer),
    ...(d.zone.trim()?{startZoneId:d.zone.trim(),...(d.fold?{startFold:d.fold}:{})}:{}),
    speedBoundsKmh:b(d.speed,d.originalSpeed,speed),restBoundsSec:b(d.rest,d.originalRest,duration),
    night:d.nightMode==='disabled'?{mode:'disabled'}:d.nightMode==='automatic'?{mode:'automatic',maxKmh:speed(d.nightSpeed,d.originalNightSpeed)}:{mode:'fixed-local',maxKmh:speed(d.nightSpeed,d.originalNightSpeed),startsAt:d.nightStart,endsAt:d.nightEnd},
    terrain:d.terrainEnabled?clone(d.terrain):{enabled:false},restAllocation:d.restAllocation,
    speedOverridesByLegId:clone(d.speedOverrides),restOverridesByCheckpointId:clone(d.restOverrides),poiLinksByCheckpointId:clone(d.poiLinks)
  }
  assertPlanningConfig(config,route.timeLimitMinutes*60)
  return config
}
/** Translate measured terrain evidence into user-facing guidance without changing
 * any coverage gates, pacing factors, or underlying diagnostics. */
export function terrainCoveragePresentation(m:TerrainMetrics,config:TerrainConfig) {
  const percent=(n:number)=>n.toLocaleString(undefined,{style:'percent',maximumFractionDigits:4})
  const coverage=m.coverage===null?'No distance':percent(m.coverage)+' elevation coverage'
  const coverageText=coverage+(config.enabled&&m.coverage!==null?' · minimum '+percent(config.minimumCoverage)+' required':'')
  const diagnostics=m.warnings.filter(w=>!w.startsWith('Incomplete elevation:')&&!w.startsWith('Unknown fraction uses')&&!w.startsWith('Insufficient known elevation coverage.')&&!w.startsWith('Hard terrain caps require'))
  const partial=m.unknownKm>0
  const explanation='Some portions have no usable elevation data. ERP does not estimate missing terrain; reported elevation gain and loss include only known portions and may underestimate actual climbing and descending.'
  const hard=config.enabled&&[config.uphillMaxKmh,config.flatMaxKmh,config.downhillMaxKmh].some(v=>v!==undefined)
  if(m.status==='blocked'){
    const reason=hard&&partial?'Hard terrain-specific speed limits require complete elevation coverage.':m.knownKm===0?'No usable elevation data is available for this riding leg.':'Available elevation coverage is below the configured minimum.'
    const remedy=hard&&partial?'Provide complete elevation data or disable elevation-aware pacing.':'Provide more complete elevation data, disable elevation-aware pacing, or review the minimum coverage requirement. At least some usable data is always required.'
    return {severity:'blocked',title:'Action required — insufficient elevation coverage',coverageText,message:explanation+' '+reason+' Auto Compute cannot proceed with elevation-aware pacing enabled. '+remedy,diagnostics}
  }
  if(partial&&m.status==='disabled')return {severity:'info',title:'Incomplete elevation data',coverageText,message:explanation+' This does not affect Auto Compute because elevation-aware pacing is disabled.',diagnostics}
  if(partial&&m.status==='ready')return {severity:'warning',title:'Incomplete elevation data — coverage requirement met',coverageText,message:explanation+' Auto Compute uses a neutral speed factor (1.0) for unknown portions, not an assumption of flat terrain. Actual riding times may differ from the estimates.',diagnostics}
  return {severity:'none',title:'',coverageText,message:'',diagnostics}
}
export function validateAutoComputeDraft(route:RoutePlan,draft:AutoComputeDraft) {
  const config=draftPlanningConfig(draft,route)
  const snapshot=capturePlanningSnapshot({...route,planning:config},'auto-compute-draft',draft.acknowledgeMismatch)
  const errors:string[]=[]
  if(snapshot.distanceMismatch&&!snapshot.distanceMismatchAcknowledged)errors.push('Acknowledge the actual route and target distance difference.')
  for(const c of snapshot.checkpoints)if(c.window){
    const result=resolveWindow(c.window)
    if(result.status!=='resolved')errors.push(`${c.name}: ${result.field} — ${result.reason}`)
  }
  const terrain=snapshot.legs.map(leg=>measureTerrain(snapshot.geometry,leg,config.terrain))
  for(const [i,t] of terrain.entries())if(t.status==='blocked')errors.push(`${snapshot.checkpoints[i].name}: ${terrainCoveragePresentation(t,config.terrain).title}. Review the elevation coverage details above.`)
  return {snapshot,terrain,errors}
}
