<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import type { RoutePlan, LocalWindow, StartClock } from '../types/route'
import { createAutoComputeDraft, draftPlanningConfig, validateAutoComputeDraft, displaySpeed, deviceStartZone, formatRideClock, stepPacingValue, terrainFactorEffect, terrainRatioPercent, terrainCoveragePresentation, stalePlanningReferences, removeStalePlanningReferences } from '../services/planning/autoComputeDraft'
import { capturePlanningSnapshot } from '../services/planning/routeSnapshot'
import { resolvePlanningStart } from '../services/planning/geographicTime'
import { prepareRouteGeography, createGeographicAssetReader } from '../services/planning/geographicProvider'
import { pinnedZoneNames } from '../services/planning/pinnedZoneData'
import { AutoComputeClient, type ComputationOutcome } from '../services/planning/autoComputeClient'
import type { ComputationInput, ComputationStage } from '../services/planning/computationProtocol'
import { preparePlanningApplication, type PlanningApplication } from '../services/planning/planningApplication'
import { computationPhaseLabels, describeComputation, formatComputationDuration } from '../services/planning/computationPresentation'

import { compareComputation, signedDuration, comparisonClock, manualComparisonClock } from '../services/planning/computationComparison'

const props=withDefaults(defineProps<{route:RoutePlan;workspaceKey?:string;applyPlan?:(application:PlanningApplication)=>Promise<void>}>(),{workspaceKey:'guest'})
// A modal owns one worker client; the worker receives only a detached draft.
const client=new AutoComputeClient()
const initialWorkspace=props.workspaceKey
const computing=ref(false)
const applying=ref(false)
const confirmSplit=ref(false)
const stage=ref<ComputationStage|null>(null)
const outcome=shallowRef<ComputationOutcome|null>(null)
const presentation=computed(()=>outcome.value?describeComputation(outcome.value):null)
const resultPanel=ref<HTMLElement|null>(null)
const warningPanel=ref<HTMLElement|null>(null)
const validationPanel=ref<HTMLElement|null>(null)
let generation=0
let closed=false
const emit=defineEmits<{close:[]}>()
const dialog=ref<HTMLDialogElement|null>(null)
// Help is independent of the computation draft and worker lifecycle.
type HelpSection='strategy'|'pacing'|'nighttime'|'terrain'|'checkpoint'
const activeHelp=ref<HelpSection|null>(null)
function toggleHelp(section:HelpSection){
  if(activeHelp.value===section)closeHelp()
  else activeHelp.value=section
}
function closeHelp(){
  const section=activeHelp.value
  activeHelp.value=null
  if(section)dialog.value?.querySelector<HTMLButtonElement>('#ac-'+section+'-help-button')?.focus()
}
function cancelDialog(){
  if(applying.value)return
  if(activeHelp.value){closeHelp();return}
  closeDialog()
}
const initial=JSON.stringify(props.route)
const route=JSON.parse(initial) as RoutePlan
const comparison=computed(()=>presentation.value?.witness?compareComputation(route,presentation.value.witness.schedule):null)
const comparisonPage=ref(0)
const pageSize=20
const comparisonRows=computed(()=>comparison.value?.comparisons.slice(comparisonPage.value*pageSize,(comparisonPage.value+1)*pageSize)??[])
watch(comparison,()=>{comparisonPage.value=0})
const timeMetrics=[{key:'movingSec',label:'Moving time'},{key:'restSec',label:'Rest duration'},{key:'waitSec',label:'Additional waiting'},{key:'stoppedSec',label:'Total stopped time'},{key:'elapsedSec',label:'Total elapsed time'},{key:'remainingSec',label:'Time remaining (signed)'}] as const
const barLabels={day:'Daylight riding',night:'Nighttime riding',moving:'Moving (unclassified)',rest:'Rest',waiting:'Waiting',remaining:'Remaining'} as const
const unit=route.distanceUnit
const speedUnit=unit==='mi'?'mph':'km/h'
const localZone=deviceStartZone()
const startClock=formatRideClock(route.startTime,route.clockFormat)
const errorText=(e:unknown)=>e instanceof Error?e.message:'Unable to validate configuration.'
const initialization=(()=>{try{return {draft:createAutoComputeDraft(route,localZone),snapshot:capturePlanningSnapshot({...route,planning:undefined},'auto-compute-draft'),error:''}}catch(e){return {draft:null,snapshot:null,error:errorText(e)}}})()
const draft=ref(initialization.draft)
const snapshot=initialization.snapshot
const error=ref(initialization.error)
const status=ref('')
const busy=ref(false)
const metrics=ref<ReturnType<typeof validateAutoComputeDraft>['terrain']|null>(null)
const terrainRows=computed(()=>{
  if(!metrics.value||!draft.value)return []
  const config=draft.value.terrainEnabled?draft.value.terrain:{enabled:false as const}
  return metrics.value.map(m=>({m,presentation:terrainCoveragePresentation(m,config)}))
})
const selected=ref(snapshot?.checkpoints[0]?.id??'')
const checkpoint=computed(()=>snapshot?.checkpoints.find(c=>c.id===selected.value))
const leg=computed(()=>snapshot?.legs.find(l=>l.toCheckpointId===selected.value))
const zones=pinnedZoneNames()
const stale=computed(()=>props.workspaceKey!==initialWorkspace||JSON.stringify(props.route)!==initial)
const labels={min:'Minimum',preferred:'Preferred',max:'Maximum'} as const
const fields=['min','preferred','max'] as const
type PaceField=typeof fields[number]
function paceValue(kind:'speed'|'rest'|'night',f:PaceField='max'){
  const d=draft.value
  return d?(kind==='night'?d.nightSpeed:d[kind][f]):''
}
function setPace(kind:'speed'|'rest'|'night',f:PaceField,value:string){
  const d=draft.value
  if(!d)return
  if(kind==='night')d.nightSpeed=value
  else d[kind][f]=value
}
function stepped(kind:'speed'|'rest'|'night',f:PaceField,direction:-1|1){
  return stepPacingValue(paceValue(kind,f),kind==='rest'?1:0.5,direction,kind!=='rest')
}
function stepPace(kind:'speed'|'rest'|'night',f:PaceField,direction:-1|1){
  setPace(kind,f,stepped(kind,f,direction))
}
function setStartZone(zone:string){
  if(draft.value){draft.value.zone=zone;draft.value.fold=''}
}
const windowFields=[{key:'arrivalNotAfter',label:'Latest arrival'},{key:'departureNotBefore',label:'Earliest departure'},{key:'departureNotAfter',label:'Latest departure'}] as const
const strategyText={balanced:'Adjust speed and rest to preserve preferences while targeting the desired buffer.','speed-only':'Adjust moving speed; retain existing rest durations.','rest-only':'Adjust rest duration; retain existing nominal moving speeds.','assess-only':'Assess the existing plan without changing speed or rest.'}
const format=(n:number)=>n.toLocaleString(undefined,{maximumFractionDigits:2})
const distance=(km:number)=>format(unit==='mi'?km/1.609344:km)+' '+unit
const compareSpeed=(n:number|null)=>n===null?'—':format(Number(displaySpeed(n,unit)))+' '+speedUnit
const compareClock=(ms:number)=>comparisonClock(ms,presentation.value?.computed?.startZoneId??'',route.clockFormat)
const originalClock=(seconds:number)=>comparison.value?.originalStartMs!=null&&comparison.value.originalZone
  ?comparisonClock(comparison.value.originalStartMs+Math.round(seconds*1000),comparison.value.originalZone,route.clockFormat)
  :manualComparisonClock(route,seconds)
const changeText=(a:number,b:number)=>Math.abs(a-b)<.000001?'Unchanged':'Changed'
const signedTime=(s:number)=>s<0?'−'+formatComputationDuration(-s):formatComputationDuration(s)
const duration=(s:number)=>Math.floor(s/3600)+'h '+format((s%3600)/60)+'m'
const staleReferences=computed(()=>draft.value&&snapshot?stalePlanningReferences(draft.value,snapshot):[])
const staleReferenceMessage='Saved checkpoint constraints need review.'
function clearStaleReferences(){
  if(!draft.value||!snapshot||stale.value||applying.value||busy.value||computing.value)return
  removeStalePlanningReferences(draft.value,snapshot)
  status.value='Outdated references removed from this draft only. Review the checkpoint constraints before calculating.'
}
const liveError=computed(()=>{if(!draft.value)return initialization.error;if(staleReferences.value.length)return staleReferenceMessage;try{draftPlanningConfig(draft.value,route);return ''}catch(e){return errorText(e)}})
const validationMessage=computed(()=>stale.value?'The active route or workspace changed. Close and reopen Auto Compute.':liveError.value||error.value)
// Presentation only: the canonical draft validator still controls eligibility.
const validationWarning=computed(()=>{
  const message=validationMessage.value
  if(message===staleReferenceMessage)return {title:'Review saved checkpoint constraints',detail:'The route or checkpoint order has changed. The following saved references no longer match the current route.',guidance:'Remove these outdated references from this draft, then review and reselect any constraints you still need. Other constraints, checkpoint details and the saved route are unchanged until you Apply.'}
  if(message==='Invalid bounds: min <= preferred <= max required'){
    const invalid=(b:{min:string;preferred:string;max:string},speed:boolean)=>{
      const values=[b.min,b.preferred,b.max].map(Number)
      return values.some(v=>!Number.isFinite(v)||(speed?v<=0:v<0))||values[0]>values[1]||values[1]>values[2]
    }
    const speedInvalid=!!draft.value&&invalid(draft.value.speed,true)
    const restInvalid=!!draft.value&&invalid(draft.value.rest,false)
    const group=speedInvalid&&!restInvalid?'moving speed':restInvalid&&!speedInvalid?'rest duration':'pacing'
    return {title:group==='pacing'?'Invalid pacing bounds':group==='moving speed'?'Invalid moving speed bounds':'Invalid rest duration bounds',
      detail:message,guidance:'For '+group+', the minimum must be less than or equal to the preferred value, and the preferred value must be less than or equal to the maximum. Adjust the values in Rider pacing constraints.'}
  }
  if(message==='Lock conflicts with bounds')return {title:message,detail:'',guidance:'Review the locked checkpoint speed or stop duration and the rider pacing minimum and maximum values. Adjust the bounds or unlock the conflicting value.'}
  return {title:stale.value?'Route or workspace changed':'Configuration requires attention',detail:message,guidance:''}
})
async function revealWarning(message:string){
  if(!message)return
  await nextTick()
  if(!closed&&validationMessage.value===message)
    warningPanel.value?.scrollIntoView?.({block:'center'})
}
watch(validationMessage,(message,previous)=>{
  // Avoid pulling the viewport away repeatedly while the same error persists.
  if(message&&message!==previous&&!controller)void revealWarning(message)
},{flush:'post'})
function lockSpeed(checked:boolean){
  if(!draft.value||!leg.value)return
  const l=leg.value,old=draft.value.speedOverrides[l.id]
  if(checked)draft.value.speedOverrides[l.id]={...old,occurrenceKey:l.occurrenceKey,lockedValue:l.originalKmh}
  else if(old){const {lockedValue:_,...keep}=old;if(keep.bounds)draft.value.speedOverrides[l.id]=keep;else delete draft.value.speedOverrides[l.id]}
}
function editRest(patch:Partial<import('../types/route').RestOverride>){
  if(!draft.value||!checkpoint.value||checkpoint.value.type==='finish')return
  const c=checkpoint.value,old=draft.value.restOverrides[c.id]
  const next={...old,occurrenceKey:old?.occurrenceKey??c.occurrenceKey,...patch}
  if(next.bounds||next.lockedValue!==undefined||next.allocationWeight!==undefined||next.window&&Object.keys(next.window).length)draft.value.restOverrides[c.id]=next
  else delete draft.value.restOverrides[c.id]
}
function lockRest(checked:boolean){if(checkpoint.value?.restEligible)editRest({lockedValue:checked?checkpoint.value.originalRestSec:undefined})}
const restOverride=computed(()=>checkpoint.value&&draft.value?.restOverrides[checkpoint.value.id])
const speedOverride=computed(()=>leg.value&&draft.value?.speedOverrides[leg.value.id])
function editWindow(key:keyof LocalWindow,field:keyof StartClock,value:string){
  const existing=restOverride.value?.window??{}
  const clock=existing[key]??{localDate:route.startDate,localTime:route.startTime,zoneId:draft.value?.zone??''}
  editRest({window:{...existing,[key]:{...clock,[field]:value||undefined}}})
}
function toggleWindow(key:keyof LocalWindow,checked:boolean){
  const window={...restOverride.value?.window}
  if(checked)window[key]={localDate:route.startDate,localTime:route.startTime,zoneId:draft.value?.zone??''}
  else delete window[key]
  editRest({window})
}
let controller:AbortController|undefined
function invalidate(){
  confirmSplit.value=false;generation++;controller?.abort();controller=undefined;client.invalidate()
  computing.value=false;stage.value=null;outcome.value=null
  busy.value=false;status.value='';metrics.value=null;error.value=''
}
function closeDialog(){if(applying.value)return;invalidate();dialog.value?.close()}
function onDialogClose(){closed=true;invalidate();client.dispose();emit('close')}
const canCalculate=computed(()=>!!draft.value&&!!snapshot&&!stale.value&&!liveError.value&&!busy.value&&!computing.value&&!applying.value&&
  (!snapshot.distanceMismatch||!!draft.value.acknowledgeMismatch))
function currentInput():ComputationInput {
  if(!draft.value||stale.value)throw Error('The route or workspace changed.')
  return {route:{...route,planning:draftPlanningConfig(draft.value,route)},workspaceKey:initialWorkspace,acknowledgeMismatch:draft.value.acknowledgeMismatch}
}
const canApply=computed(()=>!!props.applyPlan&&!applying.value&&!computing.value&&!busy.value&&!stale.value&&
  !liveError.value&&!!outcome.value?.previewEligible&&(route.speedMode==='split'||confirmSplit.value))
async function applyPlan(){
  if(!canApply.value||!outcome.value||!props.applyPlan)return
  applying.value=true
  try{
    const application=preparePlanningApplication(client,outcome.value,currentInput(),route,confirmSplit.value)
    await props.applyPlan(application)
    applying.value=false;closeDialog()
  }catch(e){applying.value=false;error.value=errorText(e);void revealWarning(error.value)}
}
async function calculate(){
  if(closed||!canCalculate.value)return
  invalidate()
  const revision=generation
  computing.value=true
  try{
    const captured=currentInput()
    const result=await client.run(captured,{onProgress:phase=>{if(revision===generation&&!closed)stage.value=phase}})
    if(revision!==generation||closed||stale.value)return
    // The client checks exact canonical input as well as result object identity.
    if(result.previewEligible&&!client.canPreview(result,currentInput())){invalidate();return}
    outcome.value=result
  }catch(e){if(revision===generation&&!closed)error.value=errorText(e)}
  finally{
    if(revision===generation&&!closed){
      computing.value=false;stage.value=null
      await nextTick()
      if(revision===generation&&!closed)resultPanel.value?.scrollIntoView?.({block:'nearest'})
    }
  }
}
function cancelCalculation(){
  if(!computing.value)return
  client.cancel()
}
function diagnosticLocation(d:{checkpointId?:string;legId?:string}){
  const id=d.checkpointId??snapshot?.legs.find(l=>l.id===d.legId)?.toCheckpointId
  return id?snapshot?.checkpoints.find(c=>c.id===id)?.name??id:''
}

watch(draft,()=>{
  const hadComputation=computing.value||outcome.value!==null
  invalidate()
  if(hadComputation&&!stale.value)status.value='Configuration changed. Calculate again to establish a new result.'
},{deep:true,flush:'sync'})
watch(stale,invalidate,{flush:'sync'})
async function validate(){
  if(closed||!draft.value||stale.value||liveError.value||computing.value||busy.value||applying.value)return
  invalidate()
  const current=new AbortController();controller=current;busy.value=true
  try {
    const result=validateAutoComputeDraft(route,draft.value);metrics.value=result.terrain
    let checks=[...result.errors]
    let provider
    if(!result.snapshot.start.zoneId){
      try{
        provider=await prepareRouteGeography([result.snapshot.geometry.points[0]],createGeographicAssetReader(new URL(import.meta.env.BASE_URL+'planning-geography/',location.origin)),current.signal)
      }catch(e){checks.push('Geographic start zone unavailable. Select an explicit start time zone. '+errorText(e))}
    }
    if(current.signal.aborted)return
    const start=resolvePlanningStart(result.snapshot,undefined,provider)
    if(start.status==='zone-unresolved')checks.push(start.zone.status==='resolved'?'Start zone could not be resolved.':start.zone.reason)
    else if(start.clock.status!=='resolved')checks.push(start.clock.reason)
    else status.value='Ride start: '+route.startDate+' '+startClock+' · '+start.clock.zoneId+' ('+start.zoneSource+')'
    if(checks.length)error.value=checks.join('\n')
    else status.value='Configuration validated. '+status.value+' No pacing calculation has been performed.'
  }catch(e){if(!current.signal.aborted)error.value=errorText(e)}
  finally{
    if(controller===current){
      busy.value=false
      // Keep ownership through the DOM update so only this request scrolls.
      await nextTick()
      if(controller===current&&!closed&&!stale.value){
        controller=undefined
        const panel=validationMessage.value?warningPanel.value:validationPanel.value
        panel?.scrollIntoView?.({block:'center'})
      }
    }
  }
}
onMounted(()=>{dialog.value?.showModal();void revealWarning(validationMessage.value)})
onBeforeUnmount(()=>{closed=true;invalidate();client.dispose()})
</script>

<template>
  <dialog ref="dialog" class="panel checkpoint-modal auto-compute-dialog" aria-labelledby="auto-compute-title" @close="onDialogClose" @cancel.prevent="cancelDialog()">
    <header class="modal-heading"><div><h2 id="auto-compute-title">Auto Compute</h2><p>{{ route.name }} · Configure rider pacing constraints</p></div><button class="modal-close" type="button" aria-label="Close Auto Compute" @click="closeDialog">×</button></header>
    <fieldset v-if="draft && snapshot" class="ac-fields" :disabled="applying">
      <div class="ac-summary">
        <div><small>Actual route distance</small><strong>{{ distance(snapshot.geometry.lengthKm) }}</strong><span>Full GPS track, start to finish. Used by Auto Compute.</span></div>
        <div><small>Configured target distance</small><strong>{{ distance(snapshot.targetDistanceKm) }}</strong><span>Distance set in Route configuration. Normally matches the current track, including applied detours.</span></div>
        <div><small>Ride time limit</small><strong>{{ duration(snapshot.targetDurationSec) }}</strong><span>Total time allowed, including stops.</span></div>
      </div>
      <div v-if="snapshot.distanceMismatch" class="ac-warning ac-distance-warning">
        <strong>Target distance does not match the loaded route.</strong>
        <p>The full {{ distance(snapshot.geometry.lengthKm) }} GPS track will be used, not the {{ distance(snapshot.targetDistanceKm) }} configured target. Auto Compute cannot shorten or extend the track. Use Modify Route to add actual detours (for example, to a gas station). To align the target with the current track, synchronize it in Route configuration.</p>
        <label class="ac-check"><input type="checkbox" v-model="draft.acknowledgeMismatch"> Acknowledge and use the full route without changing the configured target.</label>
      </div>
      <section aria-labelledby="ac-strategy-heading">
        <div class="ac-section-heading">
          <h3 id="ac-strategy-heading">Computation strategy</h3>
          <button id="ac-strategy-help-button" type="button" class="ac-help-icon" aria-label="Help: Computation strategy" title="Help: Computation strategy" :aria-expanded="activeHelp==='strategy'" aria-controls="ac-strategy-help" @click="toggleHelp('strategy')">?</button>
        </div>
        <div v-show="activeHelp==='strategy'" id="ac-strategy-help" class="ac-help-panel" role="region" aria-labelledby="ac-strategy-help-title">
          <div class="ac-help-heading"><h4 id="ac-strategy-help-title">Choose what Auto Compute may adjust</h4><button type="button" class="ac-help-close" aria-label="Close strategy help" @click="closeHelp()">×</button></div>
          <p><strong>Balanced speed and rest:</strong> Adjusts unlocked segment speeds and eligible rest durations together, minimizing deviations from your preferences while trying to meet the ride time limit and desired buffer.</p>
          <p><strong>Speed only:</strong> Adjusts unlocked segment speeds while retaining existing rest durations.</p>
          <p><strong>Rest only:</strong> Adjusts unlocked rest durations at rest stops and aid stations while retaining existing segment speeds.</p>
          <p><strong>Assess existing plan:</strong> Evaluates your existing speeds and rest durations without optimizing or proposing changes.</p>
          <p><strong>Desired finish buffer:</strong> Reserve this much time before the ride time limit. For example, a 30-minute buffer targets completion at least 30 minutes early. All strategies respect configured hard constraints; assessment reports whether the current plan meets them.</p>
        </div>
        <label>Strategy<select v-model="draft.strategy"><option value="balanced">Balanced speed and rest</option><option value="speed-only">Speed only</option><option value="rest-only">Rest only</option><option value="assess-only">Assess existing plan</option></select></label>
        <p class="ac-note">{{ strategyText[draft.strategy] }}</p>
        <label>Desired finish buffer (minutes)<input v-model="draft.buffer" inputmode="decimal"></label>
      </section>
      <section aria-labelledby="ac-pacing-heading">
        <div class="ac-section-heading">
          <h3 id="ac-pacing-heading">Rider pacing constraints</h3>
          <button id="ac-pacing-help-button" type="button" class="ac-help-icon" aria-label="Help: Rider pacing constraints" title="Help: Rider pacing constraints" :aria-expanded="activeHelp==='pacing'" aria-controls="ac-pacing-help" @click="toggleHelp('pacing')">?</button>
        </div>
        <div v-show="activeHelp==='pacing'" id="ac-pacing-help" class="ac-help-panel" role="region" aria-labelledby="ac-pacing-help-title">
          <div class="ac-help-heading"><h4 id="ac-pacing-help-title">Route-wide pacing defaults</h4><button type="button" class="ac-help-close" aria-label="Close pacing help" @click="closeHelp()">×</button></div>
          <p><strong>Moving speed:</strong> The minimum, preferred and maximum are route-wide defaults for every riding segment (between the start and first checkpoint, between checkpoints, and to Finish). They do not require every segment to use the same speed. The optimizer may choose different speeds within these limits, subject to nighttime, terrain and checkpoint constraints.</p>
          <p><strong>Rest duration:</strong> The minimum, preferred, and maximum apply to each eligible rest stop or aid station individually, not to the total ride rest time. <strong>Split and Finish stop durations</strong> remain fixed. Eligible adjustable rests are allocated proportionally to their preferred durations by default.</p>
          <p><strong>Split:</strong> An intermediate checkpoint used for pacing and progress measurement. It defaults to zero minutes of stop time. Auto Compute can change its incoming segment speed and estimated arrival and departure times, subject to the selected strategy and constraints, but preserves its configured stop duration.</p>
          <p><strong>Minimum and maximum:</strong> Hard limits. <strong>Preferred:</strong> The value the optimizer tries to preserve, not a required value. Minimum ≤ preferred ≤ maximum.</p>
          <p><strong>Checkpoint exceptions:</strong> Lock the incoming segment speed or current eligible rest duration in Checkpoint constraints. Locks and existing fixed values must remain within applicable hard limits; conflicts are reported rather than silently relaxed. Your computation strategy determines which values may be adjusted.</p>
        </div>
        <div v-for="kind in (['speed','rest'] as const)" :key="kind" class="ac-grid three">
          <div v-for="f in fields" :key="f" class="ac-spin-field">
            <label :for="'ac-'+kind+'-'+f">{{ labels[f] }} {{ kind==='speed'?'moving speed ('+speedUnit+')':'rest (min)' }}</label>
            <div class="ac-stepper">
              <button type="button" :aria-label="'Decrease '+labels[f]+' '+kind" :disabled="stepped(kind,f,-1)===paceValue(kind,f)" @click="stepPace(kind,f,-1)">−</button>
              <input :id="'ac-'+kind+'-'+f" type="text" inputmode="decimal" role="spinbutton" :aria-valuenow="paceValue(kind,f).trim()&&Number.isFinite(Number(paceValue(kind,f)))?Number(paceValue(kind,f)):undefined" :aria-valuemin="0" :value="paceValue(kind,f)" @input="setPace(kind,f,($event.target as HTMLInputElement).value)" @keydown.up.prevent="stepPace(kind,f,1)" @keydown.down.prevent="stepPace(kind,f,-1)">
              <button type="button" :aria-label="'Increase '+labels[f]+' '+kind" :disabled="stepped(kind,f,1)===paceValue(kind,f)" @click="stepPace(kind,f,1)">+</button>
            </div>
          </div>
        </div>
        <p class="ac-note">Speed limits apply to every riding segment; rest limits apply to each eligible stop. Rest allocation: {{ draft.restAllocation==='preferred'?'proportional to preferred durations':'existing explicit weights' }}. Split and Finish stop durations are fixed. Speed/rest constraints apply to the selected strategy.</p>
      </section>
      <section aria-labelledby="ac-nighttime-heading">
        <div class="ac-section-heading">
          <h3 id="ac-nighttime-heading">Nighttime pacing</h3>
          <button id="ac-nighttime-help-button" type="button" class="ac-help-icon" aria-label="Help: Nighttime pacing" title="Help: Nighttime pacing" :aria-expanded="activeHelp==='nighttime'" aria-controls="ac-nighttime-help" @click="toggleHelp('nighttime')">?</button>
        </div>
        <div v-show="activeHelp==='nighttime'" id="ac-nighttime-help" class="ac-help-panel" role="region" aria-labelledby="ac-nighttime-help-title">
          <div class="ac-help-heading"><h4 id="ac-nighttime-help-title">How nighttime affects the calculation</h4><button type="button" class="ac-help-close" aria-label="Close nighttime help" @click="closeHelp()">×</button></div>
          <p><strong>Automatic sunset / sunrise (default):</strong> ERP uses the ride start date and time, the route position and the computed elapsed time to determine whether the rider is moving in daylight or darkness. A single segment may contain both.</p>
          <p><strong>Fixed local time override:</strong> Specify the local clock times when nighttime starts and ends instead of using sunset and sunrise. For example, 22:00–06:00 spans midnight; the applicable time zone follows the route position.</p>
          <p><strong>Disabled:</strong> Do not enforce a separate nighttime moving-speed limit. Other configured constraints still apply.</p>
          <p><strong>Maximum night moving speed:</strong> A hard upper limit during nighttime movement, in your selected distance units per hour. It does not affect rest duration directly. If the limit conflicts with a minimum speed or a fixed or locked speed, Auto Compute reports the conflict.</p>
          <p><strong>Ride start time zone:</strong> Use the time zone where the ride begins, or choose route-start lookup. If the start time falls within a repeated daylight-saving hour, choose the earlier or later occurrence. A nonexistent local time must be corrected before computation.</p>
        </div>
        <p class="ac-note">Ride start: <strong>{{ route.startDate }} {{ startClock }}</strong> (from Route configuration)</p>
        <div class="ac-grid"><label>Start time zone<input v-model="draft.zone" list="ac-zones" placeholder="Automatic route-start lookup" @input="draft.fold=''"></label><label>DST ambiguity resolution<select v-model="draft.fold" :disabled="!draft.zone"><option value="">Require explicit choice if ambiguous</option><option value="earlier">Earlier occurrence</option><option value="later">Later occurrence</option></select></label></div>
        <div class="ac-zone-actions">
          <button type="button" class="secondary-btn" :disabled="!localZone || draft.zone===localZone" @click="setStartZone(localZone)">Use device time zone</button>
          <button type="button" class="secondary-btn" :disabled="!draft.zone" @click="setStartZone('')">Use route start location</button>
        </div>
        <p class="ac-note">The default is your device's time zone. If your ride starts elsewhere, select its time zone or use the route start location. No device location permission is needed.</p>
        <datalist id="ac-zones"><option v-for="z in zones" :key="z" :value="z"/></datalist>
        <div class="ac-grid"><label>Nighttime definition<select v-model="draft.nightMode"><option value="automatic">Automatic sunset / sunrise</option><option value="fixed-local">Fixed local time override</option><option value="disabled">Disabled</option></select></label><div v-if="draft.nightMode!=='disabled'" class="ac-spin-field">
          <label for="ac-night-speed">Maximum night moving speed ({{ speedUnit }})</label>
          <div class="ac-stepper">
            <button type="button" aria-label="Decrease maximum night moving speed" :disabled="stepped('night','max',-1)===draft.nightSpeed" @click="stepPace('night','max',-1)">−</button>
            <input id="ac-night-speed" type="text" inputmode="decimal" role="spinbutton" :aria-valuenow="draft.nightSpeed.trim()&&Number.isFinite(Number(draft.nightSpeed))?Number(draft.nightSpeed):undefined" :aria-valuemin="0" :value="draft.nightSpeed" @input="setPace('night','max',($event.target as HTMLInputElement).value)" @keydown.up.prevent="stepPace('night','max',1)" @keydown.down.prevent="stepPace('night','max',-1)">
            <button type="button" aria-label="Increase maximum night moving speed" :disabled="stepped('night','max',1)===draft.nightSpeed" @click="stepPace('night','max',1)">+</button>
          </div>
        </div></div>
        <div v-if="draft.nightMode==='fixed-local'" class="ac-grid"><label>Night begins<input v-model="draft.nightStart" type="time"></label><label>Night ends<input v-model="draft.nightEnd" type="time"></label></div>
        <p class="ac-note" v-if="draft.nightMode==='automatic'">Night is determined from route location and elapsed time, not from the browser's clock.</p>
      </section>
      <section aria-labelledby="ac-terrain-heading">
        <div class="ac-section-heading">
          <h3 id="ac-terrain-heading">Elevation-aware pacing</h3>
          <button id="ac-terrain-help-button" type="button" class="ac-help-icon" aria-label="Help: Elevation-aware pacing" title="Help: Elevation-aware pacing" :aria-expanded="activeHelp==='terrain'" aria-controls="ac-terrain-help" @click="toggleHelp('terrain')">?</button>
        </div>
        <div v-show="activeHelp==='terrain'" id="ac-terrain-help" class="ac-help-panel" role="region" aria-labelledby="ac-terrain-help-title">
          <div class="ac-help-heading"><h4 id="ac-terrain-help-title">How elevation-aware pacing works</h4><button type="button" class="ac-help-close" aria-label="Close elevation help" @click="closeHelp()">×</button></div>
          <p><strong>Grade thresholds:</strong> ERP calculates average rise/run over local sections of about 100 m, not the whole route. Sections above the uphill threshold are uphill; below the downhill threshold are downhill; between them (including the boundaries) is flat.</p>
          <figure class="ac-terrain-figure">
            <svg viewBox="0 0 320 150" role="img" aria-labelledby="ac-grade-diagram-title ac-grade-diagram-desc">
              <title id="ac-grade-diagram-title">Example route elevation profile and local grade window</title>
              <desc id="ac-grade-diagram-desc">A route climbs, levels out, descends and levels out again. A bracket on the climbing section represents an approximately 100-meter window for average grade. In this example the thresholds are plus and minus two percent.</desc>
              <path d="M12 104 L40 88 L80 57 L119 32 L173 32 L207 58 L252 104 L308 104 L308 115 L12 115 Z" fill="#263e52"/>
              <path d="M12 104 L40 88 L80 57 L119 32" fill="none" stroke="#f2ad68" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
              <path d="M119 32 L173 32" stroke="#6bd5ab" stroke-width="3" stroke-linecap="round"/>
              <path d="M173 32 L207 58 L252 104" fill="none" stroke="#86bffa" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>
              <path d="M252 104 L308 104" stroke="#6bd5ab" stroke-width="3" stroke-linecap="round"/>
              <text x="34" y="29" fill="#f2ad68" font-size="11" font-weight="600">Uphill</text>
              <text x="146" y="20" text-anchor="middle" fill="#6bd5ab" font-size="11" font-weight="600">Flat</text>
              <text x="231" y="29" fill="#86bffa" font-size="11" font-weight="600">Downhill</text>
              <line x1="40" y1="88" x2="40" y2="121" stroke="#c2d3e3" stroke-width="1" stroke-dasharray="3 3"/>
              <line x1="80" y1="57" x2="80" y2="121" stroke="#c2d3e3" stroke-width="1" stroke-dasharray="3 3"/>
              <path d="M40 117 V123 M40 120 H80 M80 117 V123" stroke="#c2d3e3" stroke-width="1.3" fill="none"/>
              <text x="60" y="137" text-anchor="middle" fill="#e8eef6" font-size="11">~100 m</text>
              <text x="308" y="137" text-anchor="end" fill="#c2d3e3" font-size="10">Distance along route →</text>
            </svg>
            <figcaption>Illustrative profile, not your route data. Example thresholds: uphill &gt; +2%, flat −2% to +2%, downhill &lt; −2%.</figcaption>
          </figure>
          <p><strong>Speed factors:</strong> Elevation factors multiply your preferred moving speed by terrain: 0.8 means 20% slower uphill, 1.0 keeps your preferred speed, and 1.2 means 20% faster downhill. The terrain mix by distance determines each leg’s preferred-speed adjustment. Hard speed limits still apply.</p>
          <p><strong>Minimum elevation coverage (0–1):</strong> the fraction of each riding leg's distance with usable elevation data. For example, 0.9 requires 90%. Below that minimum, or with no usable elevation data, terrain-aware validation fails. Any allowed unknown portion uses the neutral factor 1.0.</p>
          <p><strong>Incomplete elevation:</strong> ERP does not draw an estimated grade across missing data. Gain and loss are calculated only from known sections. If coverage is sufficient, unknown portions use a neutral factor of 1.0, not an assumption of flat terrain. Hard terrain-specific speed limits require complete coverage.</p>
          <figure class="ac-terrain-figure">
            <svg viewBox="0 0 320 130" role="img" aria-labelledby="ac-missing-elevation-title ac-missing-elevation-desc">
              <title id="ac-missing-elevation-title">Known and missing elevation along a route</title>
              <desc id="ac-missing-elevation-desc">Two known elevation traces are separated by a shaded gap. No elevation line joins them because the terrain in the gap is unknown.</desc>
              <rect x="118" y="12" width="89" height="88" fill="#f2ad68" opacity=".14"/>
              <path d="M12 100 H308" stroke="#8399ac" fill="none"/>
              <path d="M12 85 L40 68 L70 31 L95 21 L118 42 M207 70 L235 37 L264 57 L308 85" stroke="#6bd5ab" stroke-width="3" stroke-linejoin="round" fill="none"/>
              <path d="M118 12 V100 M207 12 V100" stroke="#f2ad68" stroke-dasharray="3 3"/>
              <text x="162" y="25" text-anchor="middle" fill="#f2ad68" font-size="11" font-weight="600">Missing data</text>
              <text x="162" y="79" text-anchor="middle" fill="#f2ad68" font-size="10">Unknown terrain</text>
              <text x="55" y="113" text-anchor="middle" fill="#6bd5ab" font-size="10">Known elevation</text>
              <text x="259" y="113" text-anchor="middle" fill="#6bd5ab" font-size="10">Known elevation</text>
              <text x="308" y="126" text-anchor="end" fill="#c2d3e3" font-size="9">Distance along route →</text>
            </svg>
            <figcaption>Illustrative elevation gap. No slope or elevation change is inferred across the gap.</figcaption>
          </figure>
          <p class="ac-help-note">Grade 0.02 = 2%. The percentage in a factor label indicates the preferred-speed change, not the slope.</p>
        </div>
        <label class="ac-check"><input v-model="draft.terrainEnabled" type="checkbox"> Adjust preferred speed by terrain</label>
        <template v-if="draft.terrainEnabled">
          <div class="ac-grid three">
            <label>Uphill factor<span v-if="terrainFactorEffect(draft.terrain.uphillFactor)"> ({{ terrainFactorEffect(draft.terrain.uphillFactor) }})</span><input v-model.number="draft.terrain.uphillFactor" type="number" min="0" step="0.05"></label>
            <label>Flat factor<span v-if="terrainFactorEffect(draft.terrain.flatFactor)"> ({{ terrainFactorEffect(draft.terrain.flatFactor) }})</span><input v-model.number="draft.terrain.flatFactor" type="number" min="0" step="0.05"></label>
            <label>Downhill factor<span v-if="terrainFactorEffect(draft.terrain.downhillFactor)"> ({{ terrainFactorEffect(draft.terrain.downhillFactor) }})</span><input v-model.number="draft.terrain.downhillFactor" type="number" min="0" step="0.05"></label>
          </div>
          <div class="ac-grid three">
            <label>Uphill grade threshold<span v-if="terrainRatioPercent(draft.terrain.uphillGrade,'uphill')"> ({{ terrainRatioPercent(draft.terrain.uphillGrade,'uphill') }})</span><input v-model.number="draft.terrain.uphillGrade" type="number" step="0.01"></label>
            <label>Downhill grade threshold<span v-if="terrainRatioPercent(draft.terrain.downhillGrade,'downhill')"> ({{ terrainRatioPercent(draft.terrain.downhillGrade,'downhill') }})</span><input v-model.number="draft.terrain.downhillGrade" type="number" step="0.01"></label>
            <label>Minimum elevation coverage<span v-if="terrainRatioPercent(draft.terrain.minimumCoverage,'coverage')"> ({{ terrainRatioPercent(draft.terrain.minimumCoverage,'coverage') }})</span><input v-model.number="draft.terrain.minimumCoverage" type="number" min="0" max="1" step="0.05"></label>
          </div>
        </template>
        <p class="ac-note">Adjust preferred moving speed using local terrain. Hard speed limits still apply.</p>
        <div v-if="metrics" class="ac-terrain">
          <div v-for="({m,presentation},i) in terrainRows" :key="m.legId" :class="'ac-terrain-'+presentation.severity">
            <strong>{{ snapshot.checkpoints[i].name }}</strong>
            <span>{{ presentation.coverageText }}</span>
            <span>Elevation gain / loss: +{{ format(m.gainM*(unit==='mi'?3.280839895:1)) }} / −{{ format(m.lossM*(unit==='mi'?3.280839895:1)) }} {{ unit==='mi'?'ft':'m' }}{{ m.unknownKm>0?' (known portions only)':'' }}</span>
            <strong v-if="presentation.title" class="ac-terrain-message-title">{{ presentation.title }}</strong>
            <span v-if="presentation.message">{{ presentation.message }}</span>
            <small v-for="w in presentation.diagnostics" :key="w">{{ w }}</small>
          </div>
        </div>
      </section>
      <section aria-labelledby="ac-checkpoint-heading">
        <div class="ac-section-heading">
          <h3 id="ac-checkpoint-heading">Checkpoint constraints</h3>
          <button id="ac-checkpoint-help-button" type="button" class="ac-help-icon" aria-label="Help: Checkpoint constraints" title="Help: Checkpoint constraints" :aria-expanded="activeHelp==='checkpoint'" aria-controls="ac-checkpoint-help" @click="toggleHelp('checkpoint')">?</button>
        </div>
        <div v-show="activeHelp==='checkpoint'" id="ac-checkpoint-help" class="ac-help-panel" role="region" aria-labelledby="ac-checkpoint-help-title">
          <div class="ac-help-heading"><h4 id="ac-checkpoint-help-title">Configure constraints at individual checkpoints</h4><button type="button" class="ac-help-close" aria-label="Close checkpoint help" @click="closeHelp()">×</button></div>
          <p><strong>Lock incoming segment speed:</strong> Keeps the current speed of the segment leading to the selected checkpoint, not the following segment. The route-wide hard limits still apply.</p>
          <p><strong>Lock current rest:</strong> Keeps the existing rest duration at an eligible rest stop or aid station. <strong>Split and Finish stop durations</strong> are already fixed.</p>
          <p><strong>Latest arrival:</strong> Arrive no later than the specified date and local time. <strong>Earliest departure:</strong> Depart no earlier than the specified time; extra waiting is allowed only at eligible stops. <strong>Latest departure:</strong> Complete rest and leave no later than the specified time.</p>
          <p>Set dates, local times and time zones for any enabled time constraints. Arrival and departure constraints are not available at Finish; the ride time limit and desired buffer govern overall completion.</p>
        </div>
        <p id="ac-checkpoint-instructions" class="ac-note">Select each checkpoint in turn and review its available constraints. Check and configure only those you want to enforce during Auto Compute. Changing the selected checkpoint retains the settings you configured for other checkpoints.</p>
        <label>Checkpoint<select v-model="selected" aria-describedby="ac-checkpoint-instructions"><option v-for="c in snapshot.checkpoints" :key="c.id" :value="c.id">{{ c.name }} · {{ distance(c.occurrence.distanceKm) }}</option></select></label>
        <template v-if="checkpoint && leg">
          <label class="ac-check"><input type="checkbox" :checked="speedOverride?.lockedValue!==undefined" :disabled="leg.lengthKm===0" @change="lockSpeed(($event.target as HTMLInputElement).checked)"> Lock incoming segment speed ({{ format(Number(displaySpeed(speedOverride?.lockedValue ?? leg.originalKmh,unit))) }} {{ speedUnit }})</label>
          <label class="ac-check" v-if="checkpoint.restEligible"><input type="checkbox" :checked="restOverride?.lockedValue!==undefined" @change="lockRest(($event.target as HTMLInputElement).checked)"> Lock current rest ({{ format((restOverride?.lockedValue ?? checkpoint.originalRestSec)/60) }} min)</label>
          <p v-else class="ac-note">Current stop duration is fixed: {{ format(checkpoint.originalRestSec/60) }} min.</p>
          <template v-if="checkpoint.type!=='finish'"><div v-for="w in windowFields" :key="w.key" class="ac-window">
            <label class="ac-check"><input type="checkbox" :checked="!!restOverride?.window?.[w.key]" @change="toggleWindow(w.key,($event.target as HTMLInputElement).checked)">{{ w.label }}</label>
            <div v-if="restOverride?.window?.[w.key]" class="ac-grid window-grid">
              <label>Date<input type="date" :value="restOverride.window[w.key]?.localDate" @input="editWindow(w.key,'localDate',($event.target as HTMLInputElement).value)"></label>
              <label>Local time<input type="time" :value="restOverride.window[w.key]?.localTime" @input="editWindow(w.key,'localTime',($event.target as HTMLInputElement).value)"></label>
              <label>Time zone<input list="ac-zones" :value="restOverride.window[w.key]?.zoneId" @input="editWindow(w.key,'zoneId',($event.target as HTMLInputElement).value)"></label>
              <label>DST occurrence<select :value="restOverride.window[w.key]?.fold??''" @change="editWindow(w.key,'fold',($event.target as HTMLSelectElement).value)"><option value="">Unspecified</option><option value="earlier">Earlier</option><option value="later">Later</option></select></label>
            </div>
          </div></template>
        </template>
      </section>
      <p v-if="status" ref="validationPanel" class="ac-status" role="status">{{ status }}</p>
      <section v-if="computing" class="ac-execution" aria-label="Computation progress" aria-busy="true">
        <h3>Calculating pacing plan</h3>
        <div class="ac-progress" role="status"><span class="ac-spinner" aria-hidden="true"></span>{{ stage?computationPhaseLabels[stage]:'Starting background computation' }}</div>
        <progress aria-label="Computation in progress"></progress>
        <p class="ac-note">Progress is phase-based. You can cancel or edit constraints to stop this calculation.</p>
      </section>
      <section v-if="presentation" ref="resultPanel" class="ac-result" :class="'ac-result-'+presentation.severity" aria-labelledby="ac-result-heading">
        <h3 id="ac-result-heading" role="status">{{ presentation.title }}</h3>
        <p>{{ presentation.detail }}</p>
        <template v-if="presentation.computed">
          <p class="ac-note">{{ presentation.computed.engine==='static'?'Static':'Time-dependent' }} optimization · {{ presentation.computed.startZoneId }} · {{ presentation.computed.optimization.attempted }} candidates attempted<span v-if="presentation.computed.strategy!=='assess-only'"> · {{ presentation.computed.optimization.verified }} meeting both time objectives</span></p>
          <p v-if="presentation.computed.optimization.exhausted" class="ac-note">Search budget reached. Unexamined candidates are not ruled out.</p>
          <div v-if="presentation.witness" class="ac-witness">
            <h4>{{ presentation.witnessLabel }}</h4>
            <dl class="ac-result-grid">
              <div><dt>Total elapsed time</dt><dd>{{ formatComputationDuration(presentation.witness.schedule.elapsedSec) }}</dd></div>
              <div><dt>Moving time</dt><dd>{{ formatComputationDuration(presentation.witness.schedule.movingSec) }}</dd></div>
              <div><dt>Rest duration</dt><dd>{{ formatComputationDuration(presentation.witness.schedule.restSec) }}</dd></div>
              <div><dt>Additional waiting</dt><dd>{{ formatComputationDuration(presentation.witness.schedule.waitSec) }}</dd></div>
              <div :class="presentation.witness.schedule.targetMet?'ac-time-met':'ac-time-missed'"><dt>{{ presentation.witness.schedule.targetMet?'Time remaining at completion':'Time limit exceeded by' }}</dt><dd>{{ formatComputationDuration(Math.abs(presentation.witness.schedule.remainingSec)) }}</dd></div>
              <div :class="presentation.witness.schedule.desiredBufferMet?'ac-time-met':presentation.witness.schedule.targetMet?'ac-buffer-short':'ac-time-missed'"><dt>Desired finish buffer</dt><dd>{{ presentation.witness.schedule.desiredBufferMet?'Met':'Short by '+formatComputationDuration(presentation.witness.schedule.bufferShortfallSec) }}</dd></div>
            </dl>
            <p class="ac-note">Elapsed time includes all rest and waiting, including the configured Finish stop duration.</p>
            <div v-if="comparison" class="ac-comparison">
              <h4>Compare time distribution</h4>
              <p class="ac-note">Original: {{ comparison.originalKind==='verified'?'previously applied verified schedule':'manual planner estimate (not evaluated against these constraints)' }}. {{ presentation.witnessLabel }}: evaluated for the full GPS track. Both use the same ride time limit. <template v-if="comparison.originalKind==='manual'">Original manual times use the existing civil-clock estimate, without DST adjustment.</template><template v-else>Original clock zone: {{ comparison.originalZone }}.</template></p>
              <p v-if="comparison.originalKind==='manual'&&snapshot.distanceMismatch" class="ac-note">The original estimate uses the existing checkpoint distances, including the configured Finish distance. Its timing difference may therefore include the target/track mismatch, not just pacing changes.</p>
              <p v-if="comparison.extraDistanceKm>0.001" class="ac-note">The original estimate includes {{ distance(comparison.extraDistanceKm) }} beyond its last checkpoint at overall speed.</p>
              <div class="ac-chart" aria-label="Time distribution comparison">
                <div v-for="item in [{label:'Original',times:comparison.original,parts:comparison.originalBar},{label:presentation.witnessLabel,times:comparison.result,parts:comparison.resultBar}]" :key="item.label" class="ac-chart-row">
                  <div class="ac-chart-label"><strong>{{ item.label }}</strong><span>· Elapsed: {{ formatComputationDuration(item.times.elapsedSec) }}</span></div>
                  <div class="ac-chart-track" aria-hidden="true">
                    <span v-for="part in item.parts" :key="part.kind" :class="'ac-bar-'+part.kind" :style="{width:part.percent+'%'}"></span>
                    <span class="ac-limit-marker" :style="{left:comparison.limitPercent+'%'}"></span>
                  </div>
                  <div class="ac-chart-label"><span>{{ item.times.remainingSec>=0?'Remaining':'Over limit' }}: <strong :class="item.times.remainingSec<0?'ac-overrun':'ac-slack'">{{ formatComputationDuration(Math.abs(item.times.remainingSec)) }}</strong></span></div>
                </div>
                <div class="ac-chart-legend"><span v-for="(label,kind) in barLabels" :key="kind"><i :class="'ac-bar-'+kind"></i>{{ label }}</span><span><i class="ac-limit-key"></i>Time limit: {{ formatComputationDuration(comparison.limit) }}</span></div>
              </div>
              <div class="ac-table-scroll" tabindex="0" role="region" aria-label="Timing comparison">
                <table class="ac-comparison-table">
                  <thead><tr><th scope="col">Measure</th><th scope="col">Original</th><th scope="col">Result</th><th scope="col">Change</th></tr></thead>
                  <tbody><tr v-for="metric in timeMetrics" :key="metric.key">
                    <th scope="row">{{ metric.label }}</th><td>{{ signedTime(comparison.original[metric.key]) }}</td><td>{{ signedTime(comparison.result[metric.key]) }}</td><td>{{ signedDuration(comparison.result[metric.key]-comparison.original[metric.key]) }}</td>
                  </tr><tr><th scope="row">Completion time</th><td>{{ originalClock(comparison.original.elapsedSec) }}</td><td>{{ compareClock(presentation.witness.schedule.completionMs) }}</td><td>—</td></tr></tbody>
                </table>
              </div>
              <h4 class="ac-detail-heading">Daylight and nighttime riding</h4>
              <p class="ac-note">Distance and moving time only; unknown/uncertain intervals are not counted as daylight. Original day/night totals are not available from the current saved schedule. <template v-if="draft">Day maximum: {{ draft.speed.max }} {{ speedUnit }}; <template v-if="draft.nightMode!=='disabled'">night maximum: {{ draft.nightSpeed }} {{ speedUnit }}.</template><template v-else>night pacing disabled.</template></template></p>
              <div class="ac-table-scroll" tabindex="0" role="region" aria-label="Daylight and nighttime breakdown">
                <table class="ac-comparison-table">
                  <thead><tr><th scope="col">Condition</th><th scope="col">Distance</th><th scope="col">Moving time</th></tr></thead>
                  <tbody>
                    <tr><th scope="row">Daylight</th><td>{{ distance(presentation.witness.schedule.daylight.dayKm) }}</td><td>{{ formatComputationDuration(presentation.witness.schedule.daylight.dayMovingSec) }}</td></tr>
                    <tr><th scope="row">Nighttime</th><td>{{ distance(presentation.witness.schedule.daylight.nightKm) }}</td><td>{{ formatComputationDuration(presentation.witness.schedule.daylight.nightMovingSec) }}</td></tr>
                    <tr><th scope="row">Unknown / uncertain</th><td>{{ distance(presentation.witness.schedule.daylight.unknownKm) }}</td><td>{{ formatComputationDuration(presentation.witness.schedule.daylight.unknownMovingSec) }}</td></tr>
                  </tbody>
                </table>
              </div>
              <details class="ac-checkpoint-review">
                <summary>Checkpoint comparison ({{ comparison.comparisons.length }})</summary>
                <p class="ac-note">Each row describes the incoming riding segment and stop at its destination. Nominal speed is the setting; effective speed includes modeled terrain and nighttime adjustments. Result clock times use the ride start time zone ({{ presentation.computed.startZoneId }}), not each checkpoint’s local time. Completion includes the Finish stop.</p>
                <div class="ac-table-scroll" tabindex="0" role="region" aria-label="Checkpoint pacing comparison">
                  <table class="ac-comparison-table ac-checkpoint-table">
                    <thead><tr><th scope="col">Checkpoint / segment</th><th scope="col">Original</th><th scope="col">Result</th></tr></thead>
                    <tbody><tr v-for="row in comparisonRows" :key="row.checkpointId">
                      <th scope="row">{{ row.name }}<small>{{ distance(row.lengthKm) }} result segment</small></th>
                      <td v-if="row.original"><span>Nominal: {{ compareSpeed(row.original.nominalKmh) }}</span><span>{{ comparison.originalKind==='verified'?'Effective':'Estimated' }}: {{ compareSpeed(row.original.effectiveKmh) }}</span><span>Moving: {{ formatComputationDuration(row.original.movingSec) }}</span><span>Rest: {{ formatComputationDuration(row.original.restSec) }}</span><span>Wait: {{ formatComputationDuration(row.original.waitSec) }}</span><span>Arrival: {{ originalClock(row.original.arrivalElapsedSec) }}</span><span>Departure: {{ originalClock(row.original.departureElapsedSec) }}</span></td>
                      <td v-else>Unavailable</td>
                      <td><span>Nominal: {{ compareSpeed(row.result.nominalKmh) }}<template v-if="row.result.locked"> (fixed)</template><small v-if="row.original"> · {{ changeText(row.original.nominalKmh,row.result.nominalKmh) }}</small></span><span>Effective: {{ compareSpeed(row.result.effectiveKmh) }}</span><span>Moving: {{ formatComputationDuration(row.result.movingSec) }}</span><span>Rest: {{ formatComputationDuration(row.result.restSec) }}<template v-if="row.result.restLocked"> (fixed)</template><small v-if="row.original"> · {{ changeText(row.original.restSec,row.result.restSec) }}</small></span><span>Wait: {{ formatComputationDuration(row.result.waitSec) }}</span><span>Arrival: {{ compareClock(row.result.arrivalMs) }}</span><span>Departure: {{ compareClock(row.result.departureMs) }}</span></td>
                    </tr></tbody>
                  </table>
                </div>
                <div v-if="comparison.comparisons.length>pageSize" class="ac-pagination"><button type="button" :disabled="comparisonPage===0" @click="comparisonPage--">Previous</button><span role="status">{{ comparisonPage*pageSize+1 }}–{{ Math.min((comparisonPage+1)*pageSize,comparison.comparisons.length) }} of {{ comparison.comparisons.length }}</span><button type="button" :disabled="(comparisonPage+1)*pageSize>=comparison.comparisons.length" @click="comparisonPage++">Next</button></div>
              </details>
            </div>
          </div>
          <div v-if="presentation.computed.optimization.bounds" class="ac-bounds">
            <h4>Fastest possible ride time</h4>
            <p class="ac-note">These times help you judge how quickly the ride could be completed with your current speed limits, stop durations and checkpoint constraints. They include riding and stopped time, and are not the recommended pacing plan.</p>
            <dl class="ac-result-grid">
              <div><dt>Cannot finish sooner than (approx.)</dt><dd>{{ formatComputationDuration(presentation.computed.optimization.bounds.lowerSec) }}</dd><small>A theoretical limit; this time may not be achievable.</small></div>
              <div><dt>Fastest valid ride found (approx.)</dt><dd>{{ presentation.computed.optimization.bounds.upperSec===null?'None found yet':formatComputationDuration(presentation.computed.optimization.bounds.upperSec) }}</dd><small v-if="presentation.computed.optimization.bounds.upperSec!==null">A ride checked against your constraints, even if it misses your time limit or desired buffer.</small></div>
            </dl>
            <p class="ac-note" v-if="presentation.computed.optimization.bounds.minimumStatus==='certified-within-tolerance'">The calculation has confirmed the fastest possible ride time for these settings to within {{ presentation.computed.optimization.bounds.toleranceSec }} seconds.</p>
            <p class="ac-note" v-else-if="presentation.computed.optimization.bounds.gapSec!==null">A faster ride may be possible. The two times differ by about {{ formatComputationDuration(Math.max(0,presentation.computed.optimization.bounds.gapSec)) }}. The exact fastest time is not known.</p>
            <p class="ac-note" v-else>No ride meeting all your speed, stop and checkpoint constraints has been confirmed yet. This does not, by itself, mean the ride is impossible.</p>
          </div>
        </template>
        <details v-if="presentation.diagnostics.length" class="ac-diagnostics" :open="presentation.severity==='warning'">
          <summary>Diagnostics ({{ presentation.diagnostics.length }})</summary>
          <p v-if="presentation.computed" class="ac-note">Includes observations from examined candidates, not necessarily the selected schedule.</p>
          <p v-if="presentation.computed?.optimization.status==='unknown' && presentation.diagnostics.some(d=>d.code==='night-cap'||d.code==='night-cap-uncertain')" class="ac-note">A locked or minimum moving speed can conflict with the maximum nighttime speed if a segment is ridden at night. Review the indicated checkpoints and compare the locked and minimum speeds with the nighttime maximum. Changing rest or earlier speeds can also change when a segment is ridden. The search has not proved that every possible schedule violates these constraints.</p>
          <ul><li v-for="(d,i) in presentation.diagnostics.slice(0,50)" :key="i"><strong v-if="diagnosticLocation(d)">{{ diagnosticLocation(d) }}: </strong>{{ d.message }}</li></ul>
          <p v-if="presentation.diagnostics.length>50" class="ac-note">Showing the first 50 diagnostics.</p>
        </details>
      </section>
    </fieldset>
    <div v-if="validationMessage" ref="warningPanel" class="ac-warning ac-message" role="alert">
      <div class="ac-warning-heading"><span aria-hidden="true">⚠</span><strong>{{ validationWarning.title }}</strong></div>
      <p v-if="validationWarning.detail">{{ validationWarning.detail }}</p>
      <p v-if="validationWarning.guidance">{{ validationWarning.guidance }}</p>
      <template v-if="!stale && staleReferences.length">
        <ul class="ac-stale-list"><li v-for="reference in staleReferences" :key="reference.kind+reference.id">{{ reference.label }}</li></ul>
        <button type="button" class="secondary-btn" :disabled="applying || busy || computing" @click="clearStaleReferences">Remove outdated references from draft</button>
      </template>
    </div>
    <div v-if="outcome?.previewEligible && route.speedMode==='overall'" class="ac-warning">
      <label class="ac-check"><input type="checkbox" v-model="confirmSplit" :disabled="applying"> Switch to speed for each segment when applying this plan.</label>
    </div>
    <p v-if="draft && snapshot" class="ac-note">Calculate does not change the route. Apply saves the verified pacing plan to the active route; use My Routes to update a saved library copy. Editing the draft or closing the dialog discards the current result.</p>
    <footer class="modal-actions ac-actions">
      <button type="button" class="primary-btn" :disabled="!draft || !!liveError || stale || busy || computing || applying" @click="validate">{{ busy?'Validating…':'Validate configuration' }}</button>
      <button v-if="computing" type="button" class="danger-btn" @click="cancelCalculation">Cancel computation</button>
      <button v-else type="button" class="primary-btn" :disabled="!canCalculate" @click="calculate">Calculate</button>
      <button type="button" class="primary-btn" :disabled="!canApply" @click="applyPlan">{{ applying ? 'Saving…' : 'Apply' }}</button>
      <button type="button" class="secondary-btn" :disabled="applying" @click="closeDialog">Close</button>
    </footer>
  </dialog>
</template>

<style scoped>
.auto-compute-dialog{margin:auto;width:min(760px,calc(100% - 24px));color:#e8eef6}
.auto-compute-dialog::backdrop{background:#050b13c9;backdrop-filter:blur(5px)}
.ac-fields{border:0;padding:0;margin:0;min-width:0}
.ac-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px}
.ac-summary div{display:grid;gap:5px;background:#10283b;border:1px solid #304b63;border-radius:7px;padding:12px}
.ac-summary small,.ac-note{color:#a6b9cc;font-size:12px;line-height:1.5}
.ac-summary strong{font-size:18px}
.ac-distance-warning{display:block;font-size:12px;line-height:1.5}
.ac-distance-warning p{margin:6px 0}
.ac-distance-warning .ac-check{margin-bottom:0;color:inherit}
.ac-summary span{color:#a6b9cc;font-size:11px;line-height:1.4}
.ac-spin-field{min-width:0;display:flex;flex-direction:column;gap:5px}
.ac-stepper{display:grid;grid-template-columns:34px minmax(0,1fr) 34px;align-items:stretch;gap:3px;margin-top:auto}
.ac-stepper input{min-width:0;width:100%;text-align:center;margin:0}
.ac-stepper button{font-size:18px;border:1px solid #39566f;background:#20374b;color:#e8eef6;border-radius:6px;min-height:36px;padding:0;cursor:pointer}
.ac-stepper button:hover:not(:disabled){background:#304d65}
.ac-stepper button:focus-visible,.ac-stepper input:focus-visible{outline:2px solid #43d99b;outline-offset:2px}
.ac-zone-actions{display:flex;flex-wrap:wrap;gap:6px}
section{border-top:1px solid #30465b;padding-top:14px;margin-top:16px}
h3{font-size:14px;margin:0 0 10px;color:#dcecff}
label{display:block;font-size:12px;color:#afc1d2}
label input:not([type=checkbox]),label select{display:block;width:100%;min-width:0;margin-top:5px}
.ac-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:8px 0}
.ac-grid.three{grid-template-columns:repeat(3,minmax(0,1fr))}
.ac-check{display:flex;align-items:center;gap:9px;margin:9px 0;line-height:1.4}
.ac-check input{width:auto;margin:0;accent-color:#43d99b;flex-shrink:0}
.ac-warning{color:#ffcf91;background:#403328;border:1px solid #87663e;padding:10px;border-radius:6px}
.ac-section-heading{display:flex;align-items:center;gap:8px;margin:0 0 10px}
.ac-section-heading h3{margin:0}
.ac-help-icon{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;padding:0;border-radius:50%;border:1px solid #6485a4;color:#dcecff;background:#20374b;font-size:14px;font-weight:700;cursor:pointer;flex-shrink:0}
.ac-help-icon:hover,.ac-help-icon[aria-expanded=true]{background:#304d65;border-color:#8db5d3}
.ac-help-icon:focus-visible,.ac-help-close:focus-visible{outline:2px solid #43d99b;outline-offset:2px}
.ac-help-panel{background:#122b3d;border:1px solid #3c596e;border-radius:8px;padding:12px;margin:0 0 12px;color:#d0dfed;font-size:12px;line-height:1.5}
.ac-help-heading{display:flex;justify-content:space-between;align-items:center;gap:8px}
.ac-help-heading h4{font-size:13px;color:#e8eef6;margin:0}
.ac-help-close{width:26px;height:26px;flex-shrink:0;padding:0;border:1px solid #516b81;border-radius:5px;background:#20374b;color:#e8eef6;font-size:19px;cursor:pointer}
.ac-help-panel p{margin:9px 0}
.ac-help-panel p:last-child{margin-bottom:0}
.ac-terrain-figure{margin:10px 0;background:#0d1e2d;border:1px solid #355065;border-radius:6px;padding:8px}
.ac-terrain-figure svg{display:block;width:100%;max-width:430px;height:auto;margin:0 auto}
.ac-terrain-figure figcaption,.ac-help-note{color:#a6b9cc;font-size:11px;line-height:1.45}
.ac-terrain{max-height:180px;overflow:auto;background:#10283b;padding:8px;border-radius:6px;font-size:12px}
.ac-terrain div{display:grid;gap:3px;padding:8px;border-bottom:1px solid #30465b}
.ac-terrain small{color:#f1c58c}
.ac-terrain .ac-terrain-info .ac-terrain-message-title{color:#a8d4ff}
.ac-terrain .ac-terrain-warning .ac-terrain-message-title{color:#f1c58c}
.ac-terrain .ac-terrain-blocked .ac-terrain-message-title{color:#ffb7b7}
.ac-terrain .ac-terrain-info{border-left:3px solid #86bffa}
.ac-terrain .ac-terrain-warning{border-left:3px solid #f2ad68}
.ac-terrain .ac-terrain-blocked{border-left:3px solid #f28a8a}
.ac-window{padding:4px 0}
.ac-message{white-space:pre-line;padding:12px;line-height:1.5;font-size:13px;overflow-wrap:anywhere;margin:12px 0}
.ac-stale-list{margin:8px 0 12px;padding-left:20px;overflow-wrap:anywhere}
.ac-warning-heading{display:flex;align-items:center;gap:8px;font-size:14px;line-height:1.4}
.ac-warning-heading span{font-size:16px;line-height:1;flex-shrink:0}
.ac-message p{margin:8px 0 0;color:inherit;font-size:12px;line-height:1.5}
.ac-status{color:#abefcd;background:#163c33;border:1px solid #3c8064;padding:10px;font-size:12px;border-radius:6px}
.ac-execution,.ac-result{padding:12px;border:1px solid #46627a;border-radius:8px;background:#10283b;font-size:13px;line-height:1.5}
.ac-result-success{border-color:#3c8064}.ac-result-warning{border-color:#87663e}
.ac-result-success h3{color:#abefcd}.ac-result-warning h3{color:#ffcf91}
.ac-result p{margin:6px 0}
.ac-progress{display:flex;align-items:center;gap:8px;color:#dcecff}
.ac-spinner{width:15px;height:15px;border:2px solid #526d85;border-top-color:#43d99b;border-radius:50%;animation:ac-spin .8s linear infinite}
@keyframes ac-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.ac-spinner{animation:none}}
.ac-execution progress{width:100%;height:8px;accent-color:#43d99b;margin:8px 0}
.ac-witness,.ac-bounds{margin-top:12px;padding-top:10px;border-top:1px solid #30465b}
.ac-result h4{margin:0 0 8px;font-size:13px;color:#dcecff}
.ac-result-grid{margin:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.ac-result-grid div{min-width:0;padding:8px;border:1px solid #30465b;border-radius:6px;background:#132335}
.ac-result-grid div.ac-time-met{background:#183a30;border-color:#3c8064;color:#abefcd}
.ac-result-grid div.ac-buffer-short{background:#403328;border-color:#87663e;color:#ffcf91}
.ac-result-grid div.ac-time-missed{background:#422a30;border-color:#a9545d;color:#ffb4bd}
.ac-result-grid div.ac-time-met dt,.ac-result-grid div.ac-buffer-short dt,.ac-result-grid div.ac-time-missed dt{color:inherit}
.ac-result-grid dt,.ac-result-grid small{font-size:11px;color:#afc1d2}
.ac-result-grid dd{margin:3px 0;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.ac-comparison{margin-top:14px;padding-top:12px;border-top:1px solid #30465b}
.ac-chart{display:grid;gap:12px;margin:12px 0}
.ac-chart-label{display:flex;justify-content:flex-start;gap:8px;flex-wrap:wrap;font-size:12px}
.ac-chart-track{position:relative;display:flex;height:18px;background:#0b1927;border:1px solid #52697c;border-radius:4px;margin:5px 0;min-width:0}
.ac-chart-track>span:not(.ac-limit-marker){display:block;height:100%;min-width:0}
.ac-bar-day{background:#4395e7}.ac-bar-night{background:#8274df}.ac-bar-moving{background:#708b9d}.ac-bar-rest{background:#d8a04b}.ac-bar-waiting{background:#b69aef}.ac-bar-remaining{background:#48a978}
.ac-limit-marker{position:absolute;top:-4px;bottom:-4px;width:2px;background:#edf5ff;transform:translateX(-1px)}
.ac-chart-legend{display:flex;gap:7px 14px;flex-wrap:wrap;font-size:11px;color:#dcecff}
.ac-chart-legend span{display:flex;align-items:center;gap:5px}.ac-chart-legend i{display:inline-block;width:11px;height:11px;border-radius:2px}.ac-chart-legend .ac-limit-key{width:2px;background:#edf5ff}
.ac-slack{color:#abefcd}.ac-overrun{color:#ffb4bd}
.ac-table-scroll{overflow-x:auto;max-width:100%;border:1px solid #30465b;border-radius:6px}
.ac-table-scroll:focus-visible{outline:2px solid #8bc9ff;outline-offset:2px}
.ac-comparison-table{width:100%;border-collapse:collapse;text-align:left;font-size:12px;font-variant-numeric:tabular-nums}
.ac-comparison-table th,.ac-comparison-table td{padding:7px 8px;border-bottom:1px solid #30465b;vertical-align:top}
.ac-comparison-table thead{background:#1c3449}.ac-comparison-table tbody tr:last-child>*{border-bottom:0}
.ac-comparison-table td{white-space:nowrap}.ac-comparison-table tbody th{font-weight:500}
.ac-detail-heading{margin-top:14px!important}
.ac-checkpoint-review{margin-top:12px}.ac-checkpoint-review summary{cursor:pointer;font-weight:600}
.ac-checkpoint-table td span,.ac-checkpoint-table th small{display:block}.ac-checkpoint-table th small{font-weight:400;color:#afc1d2}
.ac-checkpoint-table th{min-width:100px}.ac-checkpoint-table td{white-space:normal;min-width:150px}
.ac-pagination{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:8px}
.ac-diagnostics{margin-top:12px;border-top:1px solid #30465b;padding-top:8px}
.ac-diagnostics summary{cursor:pointer;color:#dcecff;font-weight:600}
.ac-diagnostics ul{padding-left:20px;max-height:220px;overflow:auto;overflow-wrap:anywhere}
.ac-diagnostics li{margin:5px 0}
.ac-actions{flex-wrap:wrap;position:sticky;bottom:-24px;background:#132335;padding-bottom:12px}
button:disabled{cursor:not-allowed;opacity:.5}
@media(max-width:520px){.ac-summary{grid-template-columns:1fr}.ac-summary strong{font-size:14px}.ac-summary div{padding:8px}.ac-grid,.ac-grid.three,.ac-result-grid{grid-template-columns:1fr}.ac-actions{bottom:-18px}}
</style>
