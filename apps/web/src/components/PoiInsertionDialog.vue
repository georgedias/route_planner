<script setup lang="ts">
/**
 * Configure and calculate a new POI checkpoint without editing the active route.
 * The selected traversal occurrence, not a nearby checkpoint, defines the anchor.
 * Calculation and preview are read-only; Apply delegates to the durable route transaction.
 */
import {computed,nextTick,onMounted,onBeforeUnmount,ref,shallowRef,watch} from 'vue'
import type {RoutePlan} from '../types/route'
import {insertionOptions,recommendedInsertionIndex,insertionDraftError,type InsertionOption,type PoiInsertionSelection} from '../services/poi/poiInsertionPresentation'
import {calculatePoiInsertion,reconcilePoiInsertion,type PoiInsertionDraft,type PoiInsertionResult} from '../services/poi/poiStopInsertion'
import type {PoiInsertionPreview} from '../services/poi/poiInsertionPreview'
import type {PreviewVisibility} from '../services/routePreview'
import {deterministicTestProvider} from '../services/routeCalculation'
import {createProductionProvider} from '../services/productionRouting'
import {API_BASE_URL} from '../config/runtimeMode'
import {elevationStats,formatElevation} from '../utils/elevationUnits'

const props=defineProps<{route:RoutePlan;selection:PoiInsertionSelection;available:boolean;formatDistance:(km:number,digits?:number)=>string;unit:string;mapReady:boolean;applyStop:(draft:PoiInsertionDraft,result:PoiInsertionResult)=>Promise<void>}>()
const emit=defineEmits<{close:[];preview:[value:PoiInsertionPreview|null];visibility:[value:PreviewVisibility]}>()
const dialog=ref<HTMLDialogElement|null>(null)
const original=JSON.stringify(props.route)
const selection:PoiInsertionSelection=JSON.parse(JSON.stringify(props.selection))
let options:InsertionOption[]=[]
let projectionError=''
try{options=insertionOptions(props.route,selection)}catch(e){projectionError=e instanceof Error?e.message:'Unable to locate this POI along the route.'}
const occurrenceIndex=ref(recommendedInsertionIndex(options))
const selected=computed(()=>options[occurrenceIndex.value])
const name=ref(selection.name)
const type=ref<PoiInsertionDraft['stop']['type']>('rest')
const duration=ref<number|string>(30)
watch(type,(value)=>{if(value==='split')duration.value=0;else if(duration.value===0)duration.value=30})
const stopId=(()=>{let id='';do{id=typeof crypto!=='undefined'&&typeof crypto.randomUUID==='function'?crypto.randomUUID():'poi-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2)}while(props.route.checkpoints.some(c=>c.id===id));return id})()
const production=ref(false)
const checking=ref(options.some(o=>o.mode==='out-and-back'))
const status=new AbortController()
const provider=createProductionProvider(API_BASE_URL)
const routingStatus=computed(()=>checking.value?'Checking cycling routing availability…':production.value?'OpenRouteService · road cycling. Short access links may be off-network.':'Cycling routing unavailable. Only test geometry can be calculated.')
const invalid=computed(()=>JSON.stringify(props.route)!==original||!props.available?'The route or discovery results changed. Close and reopen this dialog.':projectionError||insertionDraftError(props.route,selected.value,name.value,duration.value))
const draft=computed<PoiInsertionDraft|null>(()=>invalid.value||!selected.value||typeof duration.value!=='number'?null:{
  destination:[...selection.destination],occurrence:selected.value.occurrence,mode:selected.value.mode,stop:{id:stopId,name:name.value.trim(),type:type.value,restDurationMinutes:duration.value}
})
const calculation=shallowRef<PoiInsertionResult|null>(null)
const calculating=ref(false)
const error=ref('')
const applyError=ref('')
const previewing=ref(false)
const applying=ref(false)
const visibility=ref<PreviewVisibility>({candidate:true,affected:false,markers:true})
let ignoredCloseEvents=0
let disposed=false
function clearPreview(reopen=false){
  if(!previewing.value)return
  previewing.value=false
  emit('preview',null)
  if(reopen&&!applying.value)void nextTick().then(()=>{if(!disposed&&!dialog.value?.open)dialog.value?.showModal()})
}
watch(visibility,value=>{if(previewing.value)emit('visibility',{...value})},{deep:true})
let active:AbortController|null=null
function invalidate(reopen=false){
  clearPreview(reopen)
  active?.abort();active=null;calculating.value=false;calculation.value=null;error.value='';applyError.value=''
}
watch([draft,()=>JSON.stringify(props.route),()=>props.available],()=>invalidate(true),{flush:'sync'})
watch(()=>props.mapReady,ready=>{if(!ready&&previewing.value)clearPreview(true)})
const candidate=computed(()=>{
  if(!calculation.value||!draft.value)return null
  try{return reconcilePoiInsertion(props.route,draft.value,calculation.value)}catch{return null}
})
const gain=computed(()=>candidate.value?elevationStats(candidate.value.candidate.elevations).gain:0)
const missing=computed(()=>candidate.value?.candidate.elevations.filter(e=>e===null).length??0)
const canPreview=computed(()=>!!candidate.value&&!!calculation.value&&!!draft.value&&props.mapReady&&!applying.value)
const canApply=computed(()=>previewing.value&&canPreview.value&&(draft.value?.mode==='direct'||calculation.value?.calculation?.providerKind==='production'))
function startPreview(){
  if(!canPreview.value||!draft.value||!calculation.value||previewing.value)return
  previewing.value=true;applyError.value=''
  visibility.value={candidate:true,affected:false,markers:true}
  emit('visibility',{...visibility.value})
  emit('preview',{draft:draft.value,result:calculation.value})
  if(dialog.value?.open){ignoredCloseEvents++;dialog.value.close()}
}
function editPreview(){
  if(applying.value)return
  clearPreview(true);applyError.value=''
}
async function apply(){
  if(!canApply.value||!draft.value||!calculation.value)return
  const d=draft.value,r=calculation.value
  applying.value=true;applyError.value=''
  try{await props.applyStop(d,r);close()}
  catch(e){
    if(disposed)return
    applyError.value=e instanceof Error?e.message:'Unable to save new checkpoint.'
    if(!previewing.value&&!dialog.value?.open)dialog.value?.showModal()
  }finally{applying.value=false}
}
const canCalculate=computed(()=>!!draft.value&&!calculating.value&&(draft.value.mode==='direct'||!checking.value))
const distance=(km:number,digits=2)=>props.formatDistance(km,Math.min(2,digits))+' '+props.unit
const occurrenceLabel=(o:InsertionOption,i:number)=>'Passage '+(i+1)+' · '+distance(o.occurrence.distanceKm,2)+' · '+distance(o.geometricDistanceKm)+' from POI'
async function calculate(){
  if(!canCalculate.value||!draft.value)return
  invalidate()
  const request=new AbortController()
  active=request;calculating.value=true
  const d=draft.value
  try{
    const r=await calculatePoiInsertion(props.route,d,production.value?provider:deterministicTestProvider,request.signal)
    if(active===request&&!request.signal.aborted&&props.available&&JSON.stringify(draft.value)===JSON.stringify(d))calculation.value=r
  }catch(e){if(active===request&&!request.signal.aborted)error.value=e instanceof Error?e.message:'Unable to calculate new stop.'}
  finally{if(active===request){active=null;calculating.value=false}}
}
onMounted(async()=>{
  dialog.value?.showModal()
  if(!checking.value)return
  try{
    const response=await fetch(`${API_BASE_URL}/routing/status`,{credentials:'include',signal:status.signal})
    if(response.ok)production.value=(await response.json()).enabled===true
  }catch{/* Explicit test-only mode on unavailable production routing. */}
  finally{checking.value=false}
})
onBeforeUnmount(()=>{disposed=true;status.abort();invalidate()})
function close(){invalidate();emit('close')}
function handleClose(){if(ignoredCloseEvents){ignoredCloseEvents--;return}if(!applying.value)close()}
function cancelPreview(){if(!applying.value)close()}
</script>

<template>
  <dialog ref="dialog" class="checkpoint-modal panel poi-insertion-dialog" aria-labelledby="poi-insertion-title" @close="handleClose" @cancel.prevent="dialog?.close()">
    <div class="modal-heading">
      <div><div class="section-label">ROUTE GEOMETRY</div><h2 id="poi-insertion-title">Add new POI stop</h2><p>Add a checkpoint to {{ route.name }} without relocating any existing checkpoint.</p></div>
      <button class="modal-close" type="button" aria-label="Close new POI stop" @click="dialog?.close()">×</button>
    </div>
    <div class="modal-field-note place-details">
      <strong>{{ selection.name }}</strong>
      <span v-if="selection.category">{{ selection.category }}</span>
      <span>{{ selection.destination[1].toFixed(6) }}, {{ selection.destination[0].toFixed(6) }}</span>
      <span v-for="warning in selection.warnings" :key="warning">{{ warning }}</span>
      <span>Mapped positions do not guarantee cycling access. Verify facility and road access independently.</span>
    </div>
    <div class="modal-grid">
      <label class="full-field">Route occurrence
        <select v-model.number="occurrenceIndex" autofocus>
          <option :value="-1">Select route passage</option>
          <option v-for="(option,i) in options" :key="i" :value="i">{{ occurrenceLabel(option,i) }}</option>
        </select>
        <span class="recommendation-note">{{ options.length===1?'Nearest route position recommended.':options.length>1?'The route passes near this POI more than once. Select the intended passage along the full route.':'No route position is available.' }}</span>
      </label>
      <div v-if="selected" class="modal-field-note full-field">
        <strong>{{ selected.mode==='direct'?'Add checkpoint directly on route':'Out and back — return to the same route position' }}</strong>
        <div class="result-row"><span>{{ selected.mode==='direct'?'Checkpoint position':'Departure / return' }}</span><strong>{{ distance(selected.occurrence.distanceKm,2) }}</strong></div>
        <div class="result-row"><span>Geometric distance to POI</span><strong>{{ distance(selected.geometricDistanceKm) }}</strong></div>
        <span v-if="selected.mode==='direct'">Within 1 metre of the route; checkpoint snaps to the route. No cycling detour is needed.</span>
        <span v-else>Actual riding distance is determined by cycling routing, not geometric proximity.</span>
      </div>
      <label class="full-field">Checkpoint name<input v-model="name" maxlength="200" /></label>
      <label>Checkpoint type<select v-model="type"><option value="rest">Rest stop</option><option value="aid_station">Aid station</option><option value="split">Split</option></select></label>
      <label>Stop duration (min)<input v-model.number="duration" type="number" min="0" step="1" /></label>
      <div class="modal-field-note full-field">Rest stops and aid stations are eligible adjustable stops in Auto Compute. Split stop durations remain fixed.</div>
    </div>
    <div v-if="invalid" class="modal-error" role="alert">{{ invalid }}</div>
    <div v-if="selected?.mode==='out-and-back'" class="modal-field-note poi-routing-status" role="status">{{ routingStatus }}</div>
    <div v-if="error" class="modal-error" role="alert"><strong>Unable to calculate new stop</strong><div>{{ error }}</div></div>
    <Teleport to="#route-preview-panel" :disabled="!previewing">
    <section v-if="candidate && calculation" class="modal-field-note result-panel" :class="{'panel poi-preview-panel':previewing}" aria-label="New POI checkpoint preview" role="status">
      <div v-if="previewing" class="result-row"><strong>New POI checkpoint preview</strong><span class="preview-tag">{{ calculation.calculation?.providerKind==='test'?'TEST PREVIEW':calculation.calculation?'CYCLING PREVIEW':'ON-ROUTE PREVIEW' }}</span></div>
      <template v-if="previewing">
        <strong>{{ candidate.checkpoint.name }}</strong>
        <span>{{ candidate.checkpoint.type==='aid_station'?'Aid station':candidate.checkpoint.type==='rest'?'Rest stop':'Split' }} · {{ Number(candidate.checkpoint.restDurationMinutes.toFixed(2)) }} min stop</span>
      </template>
      <strong>{{ calculation.calculation?.providerKind==='test'?'Test geometry — not navigable':calculation.calculation?'Cycling route calculation':'On-route checkpoint calculation' }}</strong>
      <dl>
        <div class="result-row"><dt>New checkpoint distance</dt><dd>{{ distance(candidate.checkpoint.distanceKm) }}</dd></div>
        <div class="result-row"><dt>Original route distance</dt><dd>{{ distance(route.distanceKm) }}</dd></div>
        <div class="result-row"><dt>Proposed route distance</dt><dd>{{ distance(candidate.candidate.distanceKm) }}</dd></div>
        <div class="result-row net"><dt>Added riding distance</dt><dd>{{ candidate.deltaKm>0?'+':'' }}{{ distance(candidate.deltaKm) }}</dd></div>
        <div class="result-row"><dt>Proposed target distance</dt><dd>{{ distance(candidate.candidate.targetDistanceKm) }}</dd></div>
        <div class="result-row"><dt>Estimated elevation gain</dt><dd>{{ formatElevation(gain,unit==='mi'?'mi':'km') }}</dd></div>
      </dl>
      <span v-if="missing">Elevation incomplete — {{ missing }} points unavailable; gain is partial.</span>
      <div v-if="calculation.calculation?.warnings?.length"><strong>Routing provider warnings</strong><div v-for="warning in calculation.calculation.warnings" :key="warning.code">{{ warning.message }} ({{ warning.code }})</div></div>
      <span class="unchanged">Active route unchanged. Existing checkpoints are preserved.</span>
      <template v-if="previewing">
        <div class="preview-options">
          <span>Original route (blue)</span>
          <label v-if="calculation.calculation"><input type="checkbox" v-model="visibility.candidate" :disabled="applying"/> Proposed detour (green)</label>
          <label><input type="checkbox" v-model="visibility.markers" :disabled="applying"/> Proposed checkpoint and anchor markers</label>
        </div>
        <span v-if="calculation.calculation?.providerKind==='test'">Test geometry only — not navigable. Production cycling routing is required to apply.</span>
        <span v-else-if="calculation.calculation">Verify cycling access and provider warnings before applying.</span>
        <span v-else>No change to the original route geometry.</span>
        <span>Auto Compute must be recalculated after adding a checkpoint. Any stale constraints require review.</span>
        <div v-if="applyError" class="modal-error" role="alert">{{ applyError }}</div>
        <button type="button" class="primary-btn apply-stop" :disabled="!canApply" @click="apply">{{ applying?'Saving…':'Apply new checkpoint' }}</button>
        <div class="modal-actions preview-actions">
          <button type="button" class="secondary-btn" :disabled="applying" @click="editPreview">Edit new stop</button>
          <button type="button" class="secondary-btn" :disabled="applying" @click="cancelPreview">Cancel preview</button>
        </div>
      </template>
    </section>
    </Teleport>
    <div v-if="applyError && !previewing" class="modal-error" role="alert">{{ applyError }}</div>
    <div class="modal-actions">
      <button v-if="calculating" class="secondary-btn" type="button" @click="invalidate()">Cancel calculation</button>
      <button v-else class="primary-btn" type="button" :disabled="!canCalculate" @click="calculate">{{ selected?.mode==='direct'?'Calculate checkpoint':production?'Calculate cycling route':'Calculate test geometry' }}</button>
      <button v-if="candidate && calculation" class="primary-btn" type="button" :disabled="!canPreview" @click="startPreview">Preview on map</button>
      <button class="secondary-btn" type="button" @click="dialog?.close()">Close</button>
    </div>
  </dialog>
</template>

<style scoped>
.poi-insertion-dialog { margin:auto; color:#e8eef6; width:min(620px,calc(100% - 32px)); }
.poi-insertion-dialog::backdrop { background:#050b13c9; backdrop-filter:blur(5px); }
.full-field { grid-column:1/-1; min-width:0; }
.place-details { margin-bottom:16px; overflow-wrap:anywhere; }
.recommendation-note { display:block; color:#91a7bf; margin-top:5px; font-size:11px; }
.modal-close { flex:0 0 34px; }
.poi-routing-status,.result-panel { margin-top:12px; }
.poi-routing-status { width:100%; max-width:100%; box-sizing:border-box; white-space:normal; overflow-wrap:anywhere; align-items:flex-start; }
.result-panel { font-size:12px; gap:9px; }
.result-panel strong { font-size:13px; }
.result-panel dl { display:grid; gap:8px; margin:0; padding:10px 0; border-block:1px solid #344e63; }
.result-row { display:flex; justify-content:space-between; align-items:baseline; gap:12px; }
.result-row dd { color:#edf4fc; font-weight:600; margin:0; text-align:right; font-variant-numeric:tabular-nums; }
.net dd { color:#75c9ff; }
.unchanged { color:#80dcb5; }
.poi-preview-panel { padding:14px; margin-bottom:12px; }
.preview-tag { color:#e8b75e; font-size:10px; }
.preview-options { display:flex; flex-wrap:wrap; align-items:center; gap:10px; }
.preview-options label { display:flex; align-items:center; gap:5px; }
.apply-stop { width:100%; }
.preview-actions { margin-top:0; padding-top:10px; }
</style>
