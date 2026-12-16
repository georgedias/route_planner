<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import type { RoutePlan } from '../types/route'
import { validateModificationDraft, initializeModificationDraft, type MapModificationSelection, type ModificationMode } from '../services/routeModificationDraft'

import { closestEligibleCheckpoint, selectAnchorCandidates, validateAnchorSelection, type RouteAnchor } from '../services/routeAnchors'

import { calculateRouteModification, deterministicTestProvider, type CalculationResult } from '../services/routeCalculation'

interface Place { id: string; name: string | null; longitude: number; latitude: number }
const props = defineProps<{ route: RoutePlan; places: Place[]; formatDistance: (km: number, digits?: number) => string; unit: string; selection?: MapModificationSelection | null }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const initial = initializeModificationDraft(props.places, props.selection)
const mode = ref<ModificationMode>(initial.mode)
const initialPlace = props.places.find(p => p.id === initial.placeId)
const recommendedCheckpoint = initialPlace ? closestEligibleCheckpoint(props.route, initialPlace, initial.mode) : ''
const checkpointId = ref(recommendedCheckpoint)
const advanced = ref(false)
const source = ref<'discovery' | 'custom'>(initial.source)
const placeId = ref(initial.placeId)
const latitude = ref('')
const longitude = ref('')
const checkpoints = computed(() => props.route.checkpoints.filter(cp => cp.type !== 'finish'))
const initialRoute = JSON.stringify(props.route)
const destination = computed(() => {
  if (source.value === 'discovery') return props.places.find(p => p.id === placeId.value) ?? null
  if (!latitude.value.trim() || !longitude.value.trim()) return null
  return { latitude: Number(latitude.value), longitude: Number(longitude.value) }
})
const error = computed(() => JSON.stringify(props.route) !== initialRoute ? 'The active route changed. Close and reopen this dialog.' : validateModificationDraft(props.route, { mode: mode.value, checkpointId: checkpointId.value, destination: destination.value }))
const anchorResult = computed(() => {
  if (error.value) return { candidates: null, error: null }
  try { return { candidates: selectAnchorCandidates(props.route, checkpointId.value, mode.value), error: null } }
  catch (e) { return { candidates: null, error: e instanceof Error ? e.message : 'Unable to select anchors.' } }
})
const departureIndex = ref(-1)
const rejoinIndex = ref(-1)
watch(anchorResult, result => {
  departureIndex.value = result.candidates?.recommendedDeparture ?? -1
  rejoinIndex.value = result.candidates?.recommendedRejoin ?? -1
}, { immediate: true })
const anchorError = computed(() => anchorResult.value.candidates ? validateAnchorSelection(anchorResult.value.candidates, mode.value, departureIndex.value, mode.value === 'out-and-back' ? departureIndex.value : rejoinIndex.value) : anchorResult.value.error)
const anchorLabel = (a: RouteAnchor) => `${props.formatDistance(a.distanceKm, 2)} ${props.unit} · point ${a.index + 1} (${a.coordinates[1].toFixed(5)}, ${a.coordinates[0].toFixed(5)})`
const selectedDeparture = computed(() => anchorResult.value.candidates?.departure.find(a => a.index === departureIndex.value))
const selectedRejoin = computed(() => anchorResult.value.candidates?.rejoin.find(a => a.index === rejoinIndex.value))
const calculation = ref<CalculationResult | null>(null)
const calculationError = ref('')
const calculating = ref(false)
let controller: AbortController | null = null
function invalidateCalculation() {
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
    const result = await calculateRouteModification(props.route, { checkpointId: checkpointId.value, mode: mode.value, destination: { longitude: destination.value.longitude, latitude: destination.value.latitude } }, departureIndex.value, mode.value === 'out-and-back' ? departureIndex.value : rejoinIndex.value, deterministicTestProvider, request.signal)
    if (controller === request && !request.signal.aborted) calculation.value = result
  } catch (e) {
    if (controller === request && !request.signal.aborted) calculationError.value = e instanceof Error ? e.message : 'Calculation failed.'
  } finally {
    if (controller === request) { calculating.value = false; controller = null }
  }
}
onBeforeUnmount(invalidateCalculation)
onMounted(() => dialog.value?.showModal())
</script>

<template>
  <dialog ref="dialog" class="checkpoint-modal panel route-modification-dialog" aria-labelledby="route-modification-title" @close="invalidateCalculation(); emit('close')" @cancel.prevent="dialog?.close()">
    <div class="modal-heading">
      <div><div class="section-label">ROUTE GEOMETRY</div><h2 id="route-modification-title">Modify Route</h2><p>Relocate an existing checkpoint by extending or rerouting {{ route.name }}.</p></div>
      <button type="button" class="modal-close" aria-label="Close route modification" @click="dialog?.close()">×</button>
    </div>
    <div class="modal-grid">
      <label class="full-field">Existing checkpoint
        <select v-model="checkpointId" autofocus><option value="">Select checkpoint</option><option v-for="cp in checkpoints" :key="cp.id" :value="cp.id">{{ cp.name }} ({{ formatDistance(cp.distanceKm, 2) }} {{ unit }})</option></select>
        <span v-if="recommendedCheckpoint && checkpointId === recommendedCheckpoint" class="recommendation-note">Closest eligible checkpoint recommended for the original map selection.</span>
      </label>
      <label class="full-field">Destination source
        <select v-model="source"><option value="discovery">Discovered rest stop</option><option value="custom">Custom coordinates</option></select>
      </label>
      <label v-if="source === 'discovery'" class="full-field">Discovered rest stop
        <select v-model="placeId"><option value="">Select a place</option><option v-for="place in places" :key="place.id" :value="place.id">{{ place.name || 'Unnamed place' }} ({{ place.latitude.toFixed(5) }}, {{ place.longitude.toFixed(5) }})</option></select>
      </label>
      <div v-if="source === 'discovery' && !places.length" class="modal-field-note full-field">Use Rest stop discovery to find places, then reopen this dialog.</div>
      <template v-if="source === 'custom'">
        <label>Latitude<input v-model="latitude" inputmode="decimal" placeholder="-90 to 90" /></label>
        <label>Longitude<input v-model="longitude" inputmode="decimal" placeholder="-180 to 180" /></label>
      </template>
      <label class="full-field">Modification mode
        <select v-model="mode"><option value="out-and-back">Out and back</option><option value="reroute">Localized reroute</option></select>
      </label>
      <div class="modal-field-note full-field anchor-summary">
        <strong>{{ mode === 'out-and-back' ? 'Return to the same route location' : 'Rejoin the route farther ahead' }}</strong>
        <div v-if="selectedDeparture" class="result-row"><span>{{ mode === 'out-and-back' ? 'Departure and return' : 'Departure' }}</span><span>{{ anchorLabel(selectedDeparture) }}</span></div>
        <div v-if="mode === 'reroute' && selectedRejoin" class="result-row"><span>Rejoin</span><span>{{ anchorLabel(selectedRejoin) }}</span></div>
        <span>Original geometry outside the modified segment will be preserved. Preview and apply are not available yet.</span>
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
      <div class="result-heading"><svg class="warning-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/></svg><strong>{{ error || anchorError || 'Configuration and anchors valid. Test calculation is available.' }}</strong></div>
      <span>Test calculation only — straight-line geometry, not a navigable cycling route. Production routing is disabled.</span>
    </div>
    <div v-if="calculationError" class="modal-field-note" role="alert">{{ calculationError }}</div>
    <div v-if="calculation" class="modal-field-note calculation-panel" role="status">
      <div class="result-heading"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M8 7h8M8 12h2m4 0h2m-8 4h2m4 0h2"/></svg><strong>Test calculation result</strong></div>
      <dl class="calculation-values">
        <div class="result-row"><dt>Original segment</dt><dd>{{ formatDistance(calculation.originalKm, 2) }} {{ unit }}</dd></div>
        <div class="result-row"><dt>Replacement segment</dt><dd>{{ formatDistance(calculation.replacementKm, 2) }} {{ unit }}</dd></div>
        <div class="result-row net-change"><dt>Net distance change</dt><dd>{{ calculation.deltaKm > 0 ? '+' : calculation.deltaKm < 0 ? '−' : '' }}{{ formatDistance(Math.abs(calculation.deltaKm), 2) }} {{ unit }}</dd></div>
      </dl>
      <div class="route-unchanged"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3 4 6v6c0 5 8 9 8 9s8-4 8-9V6z"/><path d="m8 12 3 3 5-6"/></svg><span>Active route unchanged.</span></div>
    </div>
    <div class="modal-actions"><button v-if="calculating" type="button" class="secondary-btn" @click="invalidateCalculation()">Cancel calculation</button><button v-else type="button" class="primary-btn" :disabled="!!error || !!anchorError || !anchorResult.candidates" @click="calculate">Calculate test geometry</button><button type="button" class="secondary-btn" @click="dialog?.close()">Cancel</button></div>
  </dialog>
</template>

<style scoped>
.route-modification-dialog { margin: auto; color: inherit; color: #e8eef6; width: min(620px, calc(100% - 32px)); }
.route-modification-dialog::backdrop { background: #050b13c9; backdrop-filter: blur(5px); }
.full-field { grid-column: 1 / -1; min-width: 0; }
.modal-close { flex: 0 0 34px; }
.draft-status { margin-top: 16px; }
 .recommendation-note { display: block; margin-top: 5px; color: #91a7bf; font-size: 11px; }
.anchor-toggle { display: flex; justify-content: space-between; align-items: center; width: 100%; background: transparent; color: #cce7fa; border: 1px solid #344e63; border-radius: 7px; padding: 9px 12px; cursor: pointer; font: inherit; }
.advanced-anchors { display: grid; gap: 10px; padding: 12px; border: 1px solid #344e63; border-radius: 7px; margin-top: 8px; }
.result-heading, .route-unchanged { display: flex; align-items: center; gap: 8px; }
.result-heading svg, .route-unchanged svg { width: 19px; height: 19px; flex: 0 0 19px; color: #9bc9ef; }
.result-heading .warning-icon { color: #e8b75e; }
.calculation-panel { margin-top: 12px; border-color: #48677e; padding: 14px; gap: 10px; font-size: 12px; }
.calculation-panel strong { font-size: 13px; }
.calculation-values { margin: 0; padding: 10px 0; border-top: 1px solid #344e63; border-bottom: 1px solid #344e63; display: grid; gap: 8px; }
.result-row { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.result-row > :last-child { text-align: right; font-variant-numeric: tabular-nums; }
.calculation-values dd { margin: 0; color: #edf4fc; font-weight: 600; white-space: nowrap; }
.net-change dd { color: #75c9ff; }
.route-unchanged { color: #b7c8dc; }
.route-unchanged svg { color: #34d399; }
</style>
