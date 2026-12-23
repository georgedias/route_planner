<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { destinationFields, type CustomDestination } from '../services/customDestinationSelection'
import { formatElevation } from '../utils/elevationUnits'
import { reconciliationDistanceSummary } from '../services/routeReconciliationSummary'
import { reconcileRouteModification } from '../services/routeReconciliation'
import type { PreviewVisibility } from '../services/routePreview'
import type { RoutePlan } from '../types/route'
import { validateModificationDraft, initializeModificationDraft, type MapModificationSelection, type ModificationMode, type ModificationDraft, type ModificationPlace } from '../services/routeModificationDraft'

import { recommendModificationCheckpoint } from '../services/poi/poiModification'
import { checkpointProximityCenter, checkpointNearbyPlaces } from '../services/poi/checkpointProximity'
import { selectAnchorCandidates, validateAnchorSelection, type RouteAnchor } from '../services/routeAnchors'

import { calculateRouteModification, deterministicTestProvider, type CalculationResult } from '../services/routeCalculation'

import { API_BASE_URL } from '../config/runtimeMode'
import { createProductionProvider } from '../services/productionRouting'
const productionEnabled = ref(false)
const routingStatus = ref('Checking production routing availability…')
const provider = createProductionProvider(API_BASE_URL)
const statusController = new AbortController()
onMounted(async () => {
  try {
    const response = await fetch(`${API_BASE_URL}/routing/status`, {credentials:'include',signal:statusController.signal})
    if (!response.ok) throw new Error('Status unavailable')
    productionEnabled.value = (await response.json()).enabled === true
    routingStatus.value = productionEnabled.value ? 'OpenRouteService · road cycling. Short access links up to 50 m may be off-network.' : 'Production routing disabled. Test geometry cannot be applied.'
  } catch { routingStatus.value = 'Production routing unavailable. Test geometry cannot be applied.' }
})
onBeforeUnmount(() => statusController.abort())
const props = defineProps<{ route: RoutePlan; places: readonly ModificationPlace[]; enhanced?: boolean; discoveryRadiusKm?: number; formatDistance: (km: number, digits?: number) => string; unit: string; selection?: MapModificationSelection | null; mapReady: boolean; selectingDestination: boolean; selectedDestination: CustomDestination | null }>()
const emit = defineEmits<{ close: []; preview: [result: CalculationResult | null]; visibility: [value: PreviewVisibility]; startSelection: []; stopSelection: []; apply: [draft: ModificationDraft, result: CalculationResult] }>()
const previewing = ref(false)
function startSelection() {
  if (!props.mapReady || source.value !== 'custom' || previewing.value || props.selectingDestination) return
  emit('startSelection')
  if (dialog.value?.open) { ignoredCloseEvents++; dialog.value.close() }
}
function finishSelection(confirm: boolean) {
  if (!props.selectingDestination) return
  if (confirm) {
    if (!props.selectedDestination) return
    const fields = destinationFields({ latitude: latitude.value, longitude: longitude.value }, props.selectedDestination)
    latitude.value = fields.latitude
    longitude.value = fields.longitude
  }
  emit('stopSelection')
  dialog.value?.showModal()
}
function selectionEscape(event: KeyboardEvent) {
  if (event.key === 'Escape' && props.selectingDestination) { event.preventDefault(); finishSelection(false) }
}
const visibility = ref<PreviewVisibility>({ candidate: true, affected: true, markers: true })
let ignoredCloseEvents = 0
function startPreview() {
  if (!calculation.value || error.value || anchorError.value) return
  previewing.value = true
  visibility.value = { candidate: true, affected: true, markers: true }
  emit('visibility', { ...visibility.value })
  emit('preview', calculation.value)
  if (dialog.value?.open) { ignoredCloseEvents++; dialog.value.close() }
}
function editPreview() {
  previewing.value = false
  emit('preview', null)
  dialog.value?.showModal()
}
function handleClose() {
  if (ignoredCloseEvents) { ignoredCloseEvents--; return }
  invalidateCalculation(); emit('close')
}
function cancelPreview() { invalidateCalculation(); emit('close') }
watch(visibility, value => emit('visibility', { ...value }), { deep: true })
const dialog = ref<HTMLDialogElement | null>(null)
const initial = initializeModificationDraft(props.places, props.selection)
const mode = ref<ModificationMode>(initial.mode)
const initialPlace = props.places.find(p => p.id === initial.placeId)
const recommendedCheckpoint = initialPlace ? recommendModificationCheckpoint(props.route, initialPlace, initial.mode) : ''
const checkpointId = ref(recommendedCheckpoint)
const advanced = ref(false)
const source = ref<'discovery' | 'custom'>(initial.source)
const placeId = ref(initial.placeId)
const latitude = ref('')
const longitude = ref('')
const checkpoints = computed(() => props.route.checkpoints.filter(cp => cp.type !== 'finish'))
// Map-driven relocation starts with only the clicked facility. The rider may
// explicitly expand the choices; manual relocation retains its nearby filter.
const showOtherPlaces = ref(false)
const clickedPlaceOnly = computed(()=>!!initial.placeId && !showOtherPlaces.value)
const nearbyOnly = ref(!initial.placeId)
const proximityAvailable = computed(()=>!!props.enhanced && Number.isFinite(props.discoveryRadiusKm) && props.discoveryRadiusKm! > 0)
const proximityCenter = computed(()=>proximityAvailable.value && checkpointId.value ? checkpointProximityCenter(props.route,checkpointId.value) : null)
const proximityActive = computed(()=>!clickedPlaceOnly.value && proximityAvailable.value && nearbyOnly.value && !!checkpointId.value)
const nearbyPlaces = computed(()=>proximityActive.value ? checkpointNearbyPlaces(props.places,proximityCenter.value,props.discoveryRadiusKm!) : [])
const visiblePlaces = computed(()=>clickedPlaceOnly.value ? props.places.filter(p=>p.id===initial.placeId) : proximityActive.value ? nearbyPlaces.value.map(entry=>entry.place) : props.places)
const nearbyDistances = computed(()=>new Map(nearbyPlaces.value.map(entry=>[entry.place.id,entry.distanceKm])))
const filteredSelectionNotice = ref(false)
watch([visiblePlaces,source],([places])=>{
  if(source.value==='discovery' && placeId.value && !places.some(p=>p.id===placeId.value)){
    filteredSelectionNotice.value=proximityActive.value && props.places.some(p=>p.id===placeId.value)
    placeId.value=''
  }
},{flush:'sync'})
watch(showOtherPlaces,expanded=>{
  if(!expanded && initial.placeId){
    placeId.value=props.places.some(p=>p.id===initial.placeId)?initial.placeId:''
  }
},{flush:'sync'})
watch(placeId,id=>{if(id)filteredSelectionNotice.value=false})
watch(proximityActive,active=>{if(!active)filteredSelectionNotice.value=false})
const initialRoute = JSON.stringify(props.route)
const destination = computed(() => {
  if (source.value === 'discovery') return visiblePlaces.value.find(p => p.id === placeId.value) ?? null
  if (!latitude.value.trim() || !longitude.value.trim()) return null
  return { latitude: Number(latitude.value), longitude: Number(longitude.value) }
})
const selectedPoi = computed(() => source.value==='discovery' ? visiblePlaces.value.find(p=>p.id===placeId.value)?.poi : undefined)
const error = computed(() => JSON.stringify(props.route) !== initialRoute ? 'The active route changed. Close and reopen this dialog.' : validateModificationDraft(props.route, { mode: mode.value, checkpointId: checkpointId.value, destination: destination.value }))
const anchorResult = computed(() => {
  if (error.value) return { candidates: null, error: null }
  try { return { candidates: selectAnchorCandidates(props.route, checkpointId.value, mode.value), error: null } }
  catch (e) { return { candidates: null, error: e instanceof Error ? e.message : 'Unable to select anchors.' } }
})
const departureIndex = ref(-1)
const rejoinIndex = ref(-1)
let anchorContext = ''
watch(anchorResult, result => {
  const context = `${checkpointId.value}:${mode.value}`
  const candidates = result.candidates
  if (!candidates) return
  if (context !== anchorContext || validateAnchorSelection(candidates, mode.value, departureIndex.value, mode.value === 'out-and-back' ? departureIndex.value : rejoinIndex.value)) {
    departureIndex.value = candidates.recommendedDeparture
    rejoinIndex.value = candidates.recommendedRejoin
  }
  anchorContext = context
}, { immediate: true })
const anchorError = computed(() => anchorResult.value.candidates ? validateAnchorSelection(anchorResult.value.candidates, mode.value, departureIndex.value, mode.value === 'out-and-back' ? departureIndex.value : rejoinIndex.value) : anchorResult.value.error)
const anchorLabel = (a: RouteAnchor) => `${props.formatDistance(a.distanceKm, 2)} ${props.unit} · point ${a.index + 1} (${a.coordinates[1].toFixed(5)}, ${a.coordinates[0].toFixed(5)})`
const selectedDeparture = computed(() => anchorResult.value.candidates?.departure.find(a => a.index === departureIndex.value))
const selectedRejoin = computed(() => anchorResult.value.candidates?.rejoin.find(a => a.index === rejoinIndex.value))
const calculation = ref<CalculationResult | null>(null)
const reconciliation = computed(() => {
  if (!calculation.value || !destination.value) return { value: null, error: '' }
  try {
    return { value: reconcileRouteModification(props.route, { checkpointId: checkpointId.value, mode: mode.value, destination: { longitude: destination.value.longitude, latitude: destination.value.latitude } }, calculation.value), error: '' }
  } catch (e) { return { value: null, error: e instanceof Error ? e.message : 'Candidate reconciliation failed.' } }
})
const distanceSummary = computed(() => reconciliation.value.value ? reconciliationDistanceSummary(props.route, reconciliation.value.value) : [])
function signedDistance(km: number) {
  const magnitude = props.formatDistance(Math.abs(km), 2)
  return `${Number(magnitude.replace(/,/g, '')) === 0 ? '' : km > 0 ? '+' : km < 0 ? '−' : ''}${magnitude}`
}
function applyPreview() {
  if (!previewing.value || !calculation.value || calculation.value.providerKind !== 'production' || !reconciliation.value.value || !destination.value) return
  emit('apply', { checkpointId: checkpointId.value, mode: mode.value, destination: { longitude: destination.value.longitude, latitude: destination.value.latitude } }, calculation.value)
}
const calculationError = ref('')
const calculating = ref(false)
let controller: AbortController | null = null
function invalidateCalculation() {
  if (previewing.value) { previewing.value = false; emit('preview', null); emit('close') }
  controller?.abort()
  controller = null
  calculating.value = false
  calculation.value = null
  calculationError.value = ''
}
watch([() => JSON.stringify(props.route), checkpointId, mode, source, placeId, latitude, longitude, () => JSON.stringify(destination.value), departureIndex, rejoinIndex], invalidateCalculation, { flush: 'sync' })
async function calculate() {
  if (error.value || anchorError.value || !anchorResult.value.candidates || !destination.value) return
  invalidateCalculation()
  const request = new AbortController()
  controller = request
  calculating.value = true
  try {
    const result = await calculateRouteModification(props.route, { checkpointId: checkpointId.value, mode: mode.value, destination: { longitude: destination.value.longitude, latitude: destination.value.latitude } }, departureIndex.value, mode.value === 'out-and-back' ? departureIndex.value : rejoinIndex.value, productionEnabled.value ? provider : deterministicTestProvider, request.signal)
    if (controller === request && !request.signal.aborted) calculation.value = result
  } catch (e) {
    if (controller === request && !request.signal.aborted) calculationError.value = e instanceof Error ? e.message : 'Calculation failed.'
  } finally {
    if (controller === request) { calculating.value = false; controller = null }
  }
}
onBeforeUnmount(() => { window.removeEventListener('keydown', selectionEscape); invalidateCalculation() })
onMounted(() => { window.addEventListener('keydown', selectionEscape); dialog.value?.showModal() })
</script>

<template>
  <dialog ref="dialog" class="checkpoint-modal panel route-modification-dialog" aria-labelledby="route-modification-title" @close="handleClose" @cancel.prevent="dialog?.close()">
    <div class="modal-heading">
      <div><div class="section-label">ROUTE GEOMETRY</div><h2 id="route-modification-title">Modify Route</h2><p>Relocate an existing checkpoint by extending or rerouting {{ route.name }}.</p></div>
      <button type="button" class="modal-close" aria-label="Close route modification" @click="dialog?.close()">×</button>
    </div>
    <div class="modal-grid">
      <label class="full-field">Existing checkpoint
        <select v-model="checkpointId" autofocus><option value="">Select checkpoint</option><option v-for="cp in checkpoints" :key="cp.id" :value="cp.id">{{ cp.name }} ({{ formatDistance(cp.distanceKm, 2) }} {{ unit }})</option></select>
        <span v-if="recommendedCheckpoint && checkpointId === recommendedCheckpoint" class="recommendation-note">{{ initialPlace?.poi ? 'Eligible checkpoint nearest the discovered route occurrence recommended. Confirm the intended checkpoint.' : 'Closest eligible checkpoint recommended for the original map selection.' }}</span>
      </label>
      <label class="full-field">Destination source
        <select v-model="source"><option value="discovery">{{ enhanced ? 'Discovered POI' : 'Discovered rest stop' }}</option><option value="custom">Custom coordinates</option></select>
      </label>
      <div v-if="source === 'discovery' && initial.placeId" class="modal-field-note full-field">
        <label class="nearby-filter poi-other-filter"><input type="checkbox" v-model="showOtherPlaces"/> Choose another discovered POI</label>
        <span v-if="clickedPlaceOnly && visiblePlaces.length">Only the POI selected on the map is listed. Enable this option to choose another.</span>
        <span v-else-if="clickedPlaceOnly">The selected POI is no longer available. Enable this option to choose another or close the dialog and search again.</span>
      </div>
      <div v-if="source === 'discovery' && !clickedPlaceOnly && proximityAvailable && places.length" class="modal-field-note full-field">
        <label class="nearby-filter"><input type="checkbox" v-model="nearbyOnly" :disabled="!checkpointId"/> Only show POIs near selected checkpoint</label>
        <span v-if="!checkpointId">Select an existing checkpoint to enable the proximity filter.</span>
        <span v-else-if="proximityActive && !proximityCenter">Checkpoint location unavailable. Uncheck the filter to show all discovered POIs.</span>
        <span v-else-if="proximityActive">{{ visiblePlaces.length }} of {{ places.length }} discovered POIs within {{ formatDistance(discoveryRadiusKm!,2) }} {{ unit }} of the selected checkpoint, sorted nearest first. Geographic distance, not riding distance.</span>
        <span v-else>Showing all {{ places.length }} discovered POIs. Check to limit choices to {{ formatDistance(discoveryRadiusKm!,2) }} {{ unit }}.</span>
        <span v-if="filteredSelectionNotice && proximityActive" role="status">Previous destination is outside the available nearby results. Select a different POI or uncheck the filter.</span>
        <span v-if="proximityActive && proximityCenter && !visiblePlaces.length">No discovered POIs within this radius. Uncheck the filter or run a new discovery search.</span>
      </div>
      <label v-if="source === 'discovery'" class="full-field">{{ enhanced ? 'Discovered point of interest' : 'Discovered rest stop' }}
        <select v-model="placeId" :disabled="clickedPlaceOnly"><option v-if="!clickedPlaceOnly || !placeId" value="">Select a place</option><option v-for="place in visiblePlaces" :key="place.id" :value="place.id">{{ place.name || 'Unnamed place' }}{{ place.poi ? ' · '+place.poi.types : '' }}{{ proximityActive ? ' · '+formatDistance(nearbyDistances.get(place.id)!,2)+' '+unit+' from checkpoint' : '' }} ({{ place.latitude.toFixed(5) }}, {{ place.longitude.toFixed(5) }})</option></select>
      </label>
      <div v-if="source === 'discovery' && !places.length" class="modal-field-note full-field">Use {{ enhanced ? 'Enhanced POI Discovery' : 'Rest stop discovery' }} to find places, then reopen this dialog.</div>
      <div v-if="selectedPoi" class="modal-field-note full-field">
        <strong>Mapped facility destination</strong>
        <div v-if="selectedPoi.occurrenceDistancesKm.length">Route occurrence{{ selectedPoi.occurrenceDistancesKm.length===1?'':'s' }}: {{ selectedPoi.occurrenceDistancesKm.map(km=>formatDistance(km,3)+' '+unit).join(' · ') }}</div>
        <div v-if="selectedPoi.occurrenceDistancesKm.length!==1">Select the intended existing checkpoint and review the route anchors. No occurrence is automatically chosen.</div>
        <div v-for="warning in selectedPoi.warnings" :key="warning">{{ warning }}</div>
        <div>Mapped positions do not establish cycling access or riding distance. Review the calculated route before applying.</div>
      </div>
      <template v-if="source === 'custom'">
        <label>Latitude<input v-model="latitude" inputmode="decimal" placeholder="-90 to 90" /></label>
        <label>Longitude<input v-model="longitude" inputmode="decimal" placeholder="-180 to 180" /></label>
        <div class="full-field"><button type="button" class="secondary-btn select-on-map-btn" :disabled="!mapReady" @click="startSelection">⌖ Select on map</button><p class="muted">Enter coordinates manually or select a destination directly on the map.</p></div>
      </template>
      <label class="full-field">Modification mode
        <select v-model="mode"><option value="out-and-back">Out and back</option><option value="reroute">Localized reroute</option></select>
      </label>
      <div class="modal-field-note full-field anchor-summary">
        <strong>{{ mode === 'out-and-back' ? 'Return to the same route location' : 'Rejoin the route farther ahead' }}</strong>
        <div v-if="selectedDeparture" class="result-row"><span>{{ mode === 'out-and-back' ? 'Departure and return' : 'Departure' }}</span><span>{{ anchorLabel(selectedDeparture) }}</span></div>
        <div v-if="mode === 'reroute' && selectedRejoin" class="result-row"><span>Rejoin</span><span>{{ anchorLabel(selectedRejoin) }}</span></div>
        <span>Original geometry outside the modified segment will be preserved. Preview is available after calculation. Apply requires a validated production route.</span>
      </div>
      <div v-if="anchorResult.candidates" class="full-field">
        <button type="button" class="anchor-toggle" :aria-expanded="advanced" aria-controls="advanced-route-anchors" @click="advanced = !advanced"><span>Advanced anchor settings</span><span aria-hidden="true">{{ advanced ? '▴' : '▾' }}</span></button>
        <div v-if="advanced" id="advanced-route-anchors" class="advanced-anchors">
          <label>Departure anchor
            <select v-model.number="departureIndex"><option v-for="a in anchorResult.candidates.departure" :key="a.index" :value="a.index">{{ anchorLabel(a) }}</option></select>
          </label>
          <label v-if="mode === 'reroute'">Rejoin anchor
            <select v-model.number="rejoinIndex"><option v-for="a in anchorResult.candidates.rejoin" :key="a.index" :value="a.index">{{ anchorLabel(a) }}</option></select>
          </label>
          <span class="recommendation-note">Anchors identify original route occurrences. Defaults use the selected checkpoint's traversal distance.</span>
        </div>
      </div>
    </div>
    <div class="modal-field-note draft-status" role="status">
      <div class="result-heading"><svg class="warning-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/></svg><strong>{{ error || anchorError || 'Configuration and anchors valid.' }}</strong></div>
      <span>{{ routingStatus }}</span>
    </div>
    <div v-if="calculationError" class="modal-field-note routing-error" role="alert"><strong>Routing calculation failed</strong><div>{{ calculationError }}</div><div>Active route unchanged. Correct the issue and retry calculation.</div></div>
    <div v-if="calculation" class="modal-field-note calculation-panel" role="status">
      <div class="result-heading"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2m4 0h2m-8 4h2m4 0h2"/></svg><strong>{{ calculation.providerKind === 'test' ? 'Test calculation result' : 'Road cycling calculation result' }}</strong></div>
      <div v-if="calculation.warnings?.length" class="modal-field-note" role="status"><strong>Provider warnings</strong><div v-for="warning in calculation.warnings" :key="warning.code">{{ warning.message }} ({{ warning.code }})</div></div>
      <div class="summary-heading">Segment calculation</div>
      <dl class="calculation-values">
        <div class="result-row"><dt>Original segment</dt><dd>{{ formatDistance(calculation.originalKm, 2) }} {{ unit }}</dd></div>
        <div class="result-row"><dt>Replacement segment</dt><dd>{{ formatDistance(calculation.replacementKm, 2) }} {{ unit }}</dd></div>
        <div class="result-row net-change"><dt>Net distance change</dt><dd>{{ calculation.deltaKm > 0 ? '+' : calculation.deltaKm < 0 ? '−' : '' }}{{ formatDistance(Math.abs(calculation.deltaKm), 2) }} {{ unit }}</dd></div>
      </dl>
      <div v-if="reconciliation.value" class="modal-field-note">
        <div class="result-heading"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="5" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 5h10a4 4 0 0 1 0 8H7a3 3 0 0 0 0 6h10"/></svg><strong>Reconciled candidate — not applied</strong></div>
        <template v-for="group in distanceSummary" :key="group.title">
          <div class="summary-heading">{{ group.title }}</div>
          <dl class="calculation-values">
            <div v-for="item in group.rows" :key="item.label" class="result-row" :class="{ 'net-change': item.signed }"><dt>{{ item.label }}</dt><dd>{{ item.signed ? signedDistance(item.km) : formatDistance(item.km, 2) }} {{ unit }}</dd></div>
          </dl>
        </template>
        <div class="summary-heading">Elevation</div>
        <dl class="calculation-values">
          <div class="result-row"><dt>Estimated elevation gain</dt><dd>{{ formatElevation(reconciliation.value.elevationSummary.gain, unit === 'mi' ? 'mi' : 'km') }}</dd></div>
        </dl>
        <span v-if="reconciliation.value.missingElevationPoints">Elevation incomplete — {{ reconciliation.value.missingElevationPoints }} points unavailable; gain is partial.</span>
        <span>{{ reconciliation.value.targetSynchronized ? 'Target synchronized with candidate route length.' : 'Independent planning target preserved.' }}</span>
      </div>
      <div v-else-if="reconciliation.error" class="modal-field-note" role="alert">Candidate not valid: {{ reconciliation.error }} Segment preview remains available for inspection only.</div>
      <div class="route-unchanged"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z"/><path d="m8 12 3 3 5-6"/></svg><span>Active route unchanged.</span></div>
    </div>
    <div class="modal-actions"><button v-if="calculating" type="button" class="secondary-btn" @click="invalidateCalculation()">Cancel calculation</button><button v-else type="button" class="primary-btn" :disabled="!!error || !!anchorError || !anchorResult.candidates" @click="calculate">{{ productionEnabled ? 'Calculate cycling route' : 'Calculate test geometry' }}</button><button v-if="calculation" type="button" class="primary-btn" @click="startPreview">Preview on map</button><button type="button" class="secondary-btn" @click="dialog?.close()">Cancel</button></div>
  </dialog>
  <Teleport to="#route-preview-panel" v-if="selectingDestination">
    <section class="panel preview-panel" aria-label="Select custom destination">
      <div class="result-heading"><strong>⌖ Select custom destination</strong></div>
      <p>Pan or zoom, then click the map. Click again to reposition the temporary marker.</p>
      <dl v-if="selectedDestination" class="calculation-values" aria-live="polite">
        <div class="result-row"><dt>Latitude</dt><dd>{{ selectedDestination.latitude.toFixed(6) }}</dd></div>
        <div class="result-row"><dt>Longitude</dt><dd>{{ selectedDestination.longitude.toFixed(6) }}</dd></div>
      </dl>
      <p v-else>Click the map to select a location.</p>
      <div class="route-unchanged">Active route unchanged.</div>
      <div class="modal-actions"><button type="button" class="primary-btn" :disabled="!selectedDestination" @click="finishSelection(true)">Use selected location</button><button type="button" class="secondary-btn" @click="finishSelection(false)">Cancel selection</button></div>
    </section>
  </Teleport>
  <Teleport to="#route-preview-panel" v-if="previewing && calculation">
    <section class="panel preview-panel" aria-label="Route modification preview">
      <div class="result-heading"><strong>Route modification preview</strong><span class="preview-tag">{{ calculation.providerKind === 'test' ? 'TEST PREVIEW' : 'PRODUCTION PREVIEW' }}</span></div>
      <p>{{ mode === 'out-and-back' ? 'Out and back' : 'Localized reroute' }} · {{ source === 'discovery' ? places.find(p => p.id === placeId)?.name || 'Discovered place' : 'Custom destination' }}</p>
      <div v-if="calculation.warnings?.length" class="modal-field-note" role="status"><strong>Provider warnings</strong><div v-for="warning in calculation.warnings" :key="warning.code">{{ warning.message }} ({{ warning.code }})</div></div>
      <div class="summary-heading">Segment calculation</div>
      <dl class="calculation-values">
        <div class="result-row"><dt>Original segment</dt><dd>{{ formatDistance(calculation.originalKm, 2) }} {{ unit }}</dd></div>
        <div class="result-row"><dt>Replacement segment</dt><dd>{{ formatDistance(calculation.replacementKm, 2) }} {{ unit }}</dd></div>
        <div class="result-row net-change"><dt>Net distance change</dt><dd>{{ calculation.deltaKm > 0 ? '+' : calculation.deltaKm < 0 ? '−' : '' }}{{ formatDistance(Math.abs(calculation.deltaKm), 2) }} {{ unit }}</dd></div>
      </dl>
      <div v-if="reconciliation.value" class="modal-field-note">
        <div class="result-heading"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="5" cy="5" r="2"/><circle cx="19" cy="19" r="2"/><path d="M7 5h10a4 4 0 0 1 0 8H7a3 3 0 0 0 0 6h10"/></svg><strong>Reconciled candidate — not applied</strong></div>
        <template v-for="group in distanceSummary" :key="group.title">
          <div class="summary-heading">{{ group.title }}</div>
          <dl class="calculation-values">
            <div v-for="item in group.rows" :key="item.label" class="result-row" :class="{ 'net-change': item.signed }"><dt>{{ item.label }}</dt><dd>{{ item.signed ? signedDistance(item.km) : formatDistance(item.km, 2) }} {{ unit }}</dd></div>
          </dl>
        </template>
        <div class="summary-heading">Elevation</div>
        <dl class="calculation-values">
          <div class="result-row"><dt>Estimated elevation gain</dt><dd>{{ formatElevation(reconciliation.value.elevationSummary.gain, unit === 'mi' ? 'mi' : 'km') }}</dd></div>
        </dl>
        <span v-if="reconciliation.value.missingElevationPoints">Elevation incomplete — {{ reconciliation.value.missingElevationPoints }} points unavailable; gain is partial.</span>
        <span>{{ reconciliation.value.targetSynchronized ? 'Target synchronized with candidate route length.' : 'Independent planning target preserved.' }}</span>
      </div>
      <div v-else-if="reconciliation.error" class="modal-field-note" role="alert">Candidate not valid: {{ reconciliation.error }} Segment preview remains available for inspection only.</div>
      <div class="preview-options">
        <span class="original-key">Original route (blue)</span>
        <label><input type="checkbox" v-model="visibility.candidate"/> Proposed geometry (green)</label>
        <label v-if="mode === 'reroute'"><input type="checkbox" v-model="visibility.affected"/> Affected segment (amber)</label>
        <label><input type="checkbox" v-model="visibility.markers"/> Anchor and destination markers</label>
      </div>
      <div class="route-unchanged"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z"/><path d="m8 12 3 3 5-6"/></svg>Active route unchanged.</div>
      <p v-if="calculation.providerKind === 'test'">Test geometry only — not a navigable cycling route. Production routing is required to apply.</p>
      <p v-if="calculation.providerKind === 'production'">Road cycling · OpenRouteService. Short access links may be off-network; verify road access and safety.</p><p>Route editing on the map is paused during preview.</p>
      <button type="button" class="primary-btn" style="width:100%" :disabled="calculation.providerKind !== 'production' || !reconciliation.value" @click="applyPreview">{{ calculation.providerKind === 'test' ? '🔒 ' : '' }}Apply route modification</button>
      <div class="modal-actions"><button type="button" class="primary-btn" @click="editPreview">Edit modification</button><button type="button" class="secondary-btn" @click="cancelPreview">Cancel preview</button></div>
    </section>
  </Teleport>
</template>

<style scoped>
.route-modification-dialog { margin: auto; color: inherit; color: #e8eef6; width: min(620px, calc(100% - 32px)); }
.route-modification-dialog::backdrop { background: #050b13c9; backdrop-filter: blur(5px); }
.full-field { grid-column: 1 / -1; min-width: 0; }
.nearby-filter { display: flex; gap: 8px; align-items: center; font-weight: 600; cursor: pointer; }
.nearby-filter input[type="checkbox"] { width: auto; flex: none; }
.select-on-map-btn { display: block; width: 100%; box-sizing: border-box; text-align: center; }
.modal-close { flex: 0 0 34px; }
.draft-status { margin-top: 16px; }
 .recommendation-note { display: block; margin-top: 5px; color: #91a7bf; font-size: 11px; }
.anchor-toggle { display: flex; justify-content: space-between; align-items: center; width: 100%; background: transparent; color: #cce7fa; border: 1px solid #344e63; border-radius: 7px; padding: 9px 12px; cursor: pointer; font: inherit; }
.advanced-anchors { display: grid; gap: 10px; padding: 12px; border: 1px solid #344e63; border-radius: 7px; margin-top: 8px; }
.result-heading, .route-unchanged { display: flex; align-items: center; gap: 8px; }
.result-heading svg, .route-unchanged svg { width: 19px; height: 19px; flex: 0 0 19px; color: #9bc9ef; }
.routing-error { border-color: #b66b60; color: #f4a09a; }
.result-heading .warning-icon { color: #e8b75e; }
.calculation-panel { margin-top: 12px; border-color: #48677e; padding: 14px; gap: 10px; font-size: 12px; }
.calculation-panel strong { font-size: 13px; }
.calculation-values { margin: 0; padding: 10px 0; border-top: 1px solid #344e63; border-bottom: 1px solid #344e63; display: grid; gap: 8px; }
.summary-heading { color: #9bb3c8; font-size: 10px; font-weight: 600; letter-spacing: .06em; text-transform: uppercase; margin-top: 5px; }
.result-row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.result-row > :last-child { text-align: right; font-variant-numeric: tabular-nums; }
.calculation-values dd { margin: 0; color: #edf4fc; font-weight: 600; white-space: nowrap; }
.net-change dd { color: #75c9ff; }
.route-unchanged { color: #b7c8dc; }
.route-unchanged svg { color: #34d399; }
.preview-panel { padding: 14px; display: grid; gap: 10px; margin-bottom: 12px; color: #e8eef6; font-size: 12px; }
.preview-panel p { margin: 0; color: #91a7bf; }
.preview-tag { margin-left: auto; color: #e8b75e; font-size: 10px; }
.preview-options { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
.preview-options label { display: flex; align-items: center; gap: 5px; }
.original-key { color: #75c9ff; }
</style>
