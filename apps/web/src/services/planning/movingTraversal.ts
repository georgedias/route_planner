import type { NormalizedLeg } from '../../types/route'
import type { RouteGeographicProvider } from './geographicProvider.ts'
import { evaluateNight, fixedDaylight, inspectApproximateSolarStep, type IntervalLeaf } from './nightEvents.ts'
import { createPinnedClockRules } from './pinnedClockRules.ts'
import { occurrenceAt } from './routeSnapshot.ts'
import { measureTerrain, adjustTerrainPreference } from './terrainMetrics.ts'
import { type ScheduleInput } from './scheduleInput.ts'

export type MovingSubleg=Readonly<{
  fromKm:number;toKm:number;beginsMs:number;endsMs:number;movingSec:number
  speedKmh:number;daylight:'day'|'night'|'uncertain';terrainBand:'uphill'|'flat'|'downhill'|'unknown'|'disabled'
}>
export type MovingOptions=Readonly<{ provider?:RouteGeographicProvider;signal?:AbortSignal;maxWork?:number }>
export type MovingFailure=Readonly<{status:'violated'|'unresolved'|'cancelled';code:string;message:string}>
export type MovingResult=MovingFailure|Readonly<{status:'evaluated';movingSec:number;sublegs:readonly MovingSubleg[];warnings:readonly string[]}>
export const MOVING_ALGORITHM_VERSION='schedule-moving-v2'
export class MovingBudget {
  remaining:number
  private options:MovingOptions
  constructor(options:MovingOptions){
    this.options=options
    const n=options.maxWork??1000000
    if(!Number.isSafeInteger(n)||n<1||n>2000000)throw Error('Invalid moving work budget')
    this.remaining=n
  }
  spend(n=1){
    if(this.options.signal?.aborted)throw Error('Cancelled')
    if(n>this.remaining)throw Error('Moving traversal work budget exhausted')
    this.remaining-=n
  }
}

/** Terrain-adjusted preference is an optimizer input, not a second multiplier
 * applied to candidate speeds. Fixed values always retain their exact value. */
export function movingPreference(input:ScheduleInput,leg:NormalizedLeg,budget:MovingBudget):number {
  if(leg.fixedKmh!==undefined)return leg.fixedKmh
  const bounds=leg.speedBoundsKmh!
  if(!input.snapshot.config.terrain.enabled||leg.lengthKm===0)return bounds.preferred
  budget.spend(input.snapshot.geometry.points.length)
  const metrics=measureTerrain(input.snapshot.geometry,leg,input.snapshot.config.terrain)
  const adjusted=adjustTerrainPreference(metrics,bounds)
  if(!adjusted)throw Error('Insufficient elevation coverage for terrain preference')
  return adjusted.preferredKmh
}

/** Walk actual geometry occurrences, splitting at original vertices, terrain
 * bands, and time boundaries. Every accepted moving interval is inspected at
 * its own candidate-dependent arrival time. Solar uncertainty is explicitly
 * retained; when a night cap is enabled, a bracket never uses a faster speed.
 * This is model-relative verification, not physical solar qualification. */
export function evaluateMovingLeg(input:ScheduleInput,leg:NormalizedLeg,nominal:number,stamp:(seconds:number)=>number|null,
  options:MovingOptions,budget:MovingBudget):MovingResult {
  const fail=(status:MovingFailure['status'],code:string,message:string):MovingFailure=>({status,code,message})
  const g=input.snapshot.geometry,{night,terrain}=input.snapshot.config
  const sublegs:MovingSubleg[]=[],warnings:string[]=[]
  if(leg.lengthKm===0)return {status:'evaluated',movingSec:0,sublegs,warnings}
  let elapsed=0,correction=0
  const preview=(seconds:number)=>elapsed+(seconds-correction)
  const add=(seconds:number)=>{const y=seconds-correction,t=elapsed+y;correction=(t-elapsed)-y;elapsed=t}
  try{
    budget.spend(g.points.length)
    const metrics=terrain.enabled?measureTerrain(g,leg,terrain):null
    if(metrics?.status==='blocked')return fail('unresolved','terrain-coverage',metrics.warnings.join(' '))
    if(metrics)warnings.push(...metrics.warnings)
    const cuts=new Set<number>([leg.from.distanceKm,leg.to.distanceKm])
    for(const km of g.cumulativeKm)if(km>leg.from.distanceKm&&km<leg.to.distanceKm)cuts.add(km)
    for(const span of metrics?.spans??[]){cuts.add(span.fromKm);cuts.add(span.toKm)}
    const ordered=[...cuts].sort((a,b)=>a-b),rules=createPinnedClockRules()
    let bandIndex=0,previousZone:string|undefined
    for(let i=1;i<ordered.length;i++){
      const end=ordered[i];let at=ordered[i-1]
      while(metrics&&metrics.spans[bandIndex]?.toKm<=at)bandIndex++
      const band=metrics?.spans[bandIndex]
      if(metrics&&(!band||band.fromKm>at||band.toKm<end))return fail('unresolved','terrain-span','Terrain span does not cover traversal')
      const daySpeed=Math.min(nominal,band?.maximumKmh??Infinity)
      const nightSpeed=night.mode==='disabled'?daySpeed:Math.min(daySpeed,night.maxKmh)
      const incompatible=(speed:number)=>speed<(leg.speedBoundsKmh?.min??0)||leg.fixedKmh!==undefined&&speed!==leg.fixedKmh
      if(incompatible(daySpeed))return fail('violated','terrain-cap','Terrain maximum conflicts with a fixed or minimum moving speed')
      while(at<end){
        budget.spend()
        const start=stamp(elapsed)
        if(start===null)return fail('unresolved','horizon','Moving traversal exceeds clock horizon')
        const from=occurrenceAt(g,at).position
        let speed=daySpeed,limit=60,leaves:readonly IntervalLeaf[]=[]
        if(night.mode==='fixed-local'){
          // The location, not the configured start zone, selects fixed-local time.
          const z=options.provider?.inspectGeodesicSegment(from,from)
          if(z?.status!=='constant')return fail('unresolved','geographic-boundary','Constant geographic zone not established')
          if(previousZone!==undefined&&previousZone!==z.zoneId)return fail('unresolved','geographic-boundary','Adjacent geographic certificates disagree')
          const state=fixedDaylight(rules,start,z.zoneId,night.startsAt,night.endsAt)
          if(state==='unknown')return fail('unresolved','local-clock','Fixed local nighttime unavailable')
          speed=state==='night'?nightSpeed:daySpeed
          if(incompatible(speed))return fail('violated','night-cap','Night maximum conflicts with a fixed or minimum moving speed')
          limit=((Math.floor(start/60000)+1)*60000-start)/1000
          const to=Math.min(end,at+Math.min(.5,speed*limit/3600))
          const seconds=(to-at)/speed*3600,finish=stamp(preview(seconds))
          if(to<=at||finish===null||finish<=start||finish>(Math.floor(start/60000)+1)*60000)return fail('unresolved','time-resolution','Moving interval cannot be represented')
          const cert=options.provider?.inspectGeodesicSegment(from,occurrenceAt(g,to).position)
          if(cert?.status!=='constant'||cert.zoneId!==z.zoneId)return fail('unresolved','geographic-boundary','Fixed local nighttime requires a certified constant zone along the moving arc')
          previousZone=z.zoneId
          sublegs.push({fromKm:at,toKm:to,beginsMs:start,endsMs:finish,movingSec:seconds,speedKmh:speed,daylight:state,terrainBand:band?.band??'disabled'})
          add(seconds);at=to;continue
        }
        const point=evaluateNight(night,start,from,rules)
        if(point.daylight==='night'||point.daylight==='unknown')speed=nightSpeed
        let to=at,seconds=0,finish:number|null=null
        // Re-evaluate after changing speed. A trial is never appended before
        // inspection. Halving also bounds feedback at a moving solar crossing.
        for(;;){
          budget.spend()
          // A 59s ceiling leaves ample room for millisecond timestamp rounding.
          to=Math.min(end,at+Math.min(.5,speed*Math.min(limit,59)/3600))
          seconds=(to-at)/speed*3600;finish=stamp(preview(seconds))
          if(to<=at||finish===null||finish<=start)return fail('unresolved','time-resolution','Moving interval cannot be represented')
          if(budget.remaining<1)throw Error('Moving traversal work budget exhausted')
          const proof=inspectApproximateSolarStep(start,finish,from,occurrenceAt(g,to).position,Math.min(4096,budget.remaining))
          budget.spend(proof.visited)
          if(!proof.leaves.length)return fail('unresolved','solar-inspection',proof.reason??'Solar inspection unavailable')
          leaves=proof.leaves
          const allDay=leaves.every(x=>x.state==='day'),allNight=leaves.every(x=>x.state==='night')
          if(daySpeed===nightSpeed||allDay&&speed===daySpeed||allNight&&speed===nightSpeed)break
          if(seconds<=.25&&speed===nightSpeed)break
          // First try the matching cap for a wholly classified interval;
          // reduce the trial horizon as well to guarantee progress.
          speed=allDay?daySpeed:nightSpeed
          limit=Math.min(limit/2,Math.max(.25,seconds/2))
        }
        if(incompatible(speed)){
          if(leaves.some(x=>x.state==='night'))return fail('violated','night-cap','Night maximum conflicts with a fixed or minimum moving speed')
          return fail('unresolved','night-cap-uncertain','Cannot verify fixed or minimum speed within uncertain solar interval')
        }
        // Split the accepted constant-speed trial by the actual inspection
        // leaves. Fractional distance/time derives from that same trial.
        let left=at,used=0
        for(let j=0;j<leaves.length;j++){
          budget.spend()
          const leaf=leaves[j],last=j===leaves.length-1
          const fraction=(leaf.endMs-start)/(finish!-start),right=last?to:at+(to-at)*fraction
          const cumulative=last?seconds:seconds*fraction
          sublegs.push({fromKm:left,toKm:right,beginsMs:leaf.startMs,endsMs:leaf.endMs,movingSec:cumulative-used,speedKmh:speed,daylight:leaf.state,terrainBand:band?.band??'disabled'})
          left=right;used=cumulative
        }
        add(seconds);at=to
      }
    }
    // An enabled solar constraint allows only bounded, bracketed uncertainty.
    // End-of-leg ambiguity/tangencies are deliberately unresolved in this version.
    if(night.mode==='automatic'){
      for(let i=0;i<sublegs.length;i++){
        budget.spend()
        if(sublegs[i].daylight!=='uncertain')continue
        const first=i
        while(sublegs[i+1]?.daylight==='uncertain'){i++;budget.spend()}
        const before=sublegs[first-1],after=sublegs[i+1]
        if(!before||!after||before.daylight===after.daylight||sublegs[i].endsMs-sublegs[first].beginsMs>1000)
          return fail('unresolved','solar-bracket','Solar transition not bounded within this leg')
      }
    }
    budget.spend()
    return {status:'evaluated',movingSec:elapsed,sublegs,warnings}
  }catch(e){return fail(options.signal?.aborted?'cancelled':'unresolved','moving-traversal',e instanceof Error?e.message:'Moving traversal failed')}
}
