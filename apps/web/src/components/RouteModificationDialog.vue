<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import type { RoutePlan } from '../types/route'
import { validateModificationDraft, initializeModificationDraft, type MapModificationSelection, type ModificationMode } from '../services/routeModificationDraft'

import { selectAnchorCandidates, validateAnchorSelection, type RouteAnchor } from '../services/routeAnchors'

interface Place { id: string; name: string | null; longitude: number; latitude: number }
const props = defineProps<{ route: RoutePlan; places: Place[]; formatDistance: (km: number, digits?: number) => string; unit: string; selection?: MapModificationSelection | null }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const initial = initializeModificationDraft(props.places, props.selection)
const mode = ref<ModificationMode>(initial.mode)
const checkpointId = ref('')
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
onMounted(() => dialog.value?.showModal())
</script>

<template>
  <dialog ref="dialog" class="checkpoint-modal panel route-modification-dialog" aria-labelledby="route-modification-title" @close="emit('close')" @cancel.prevent="dialog?.close()">
    <div class="modal-heading">
      <div><div class="section-label">ROUTE GEOMETRY</div><h2 id="route-modification-title">Modify Route</h2><p>Relocate an existing checkpoint by extending or rerouting {{ route.name }}.</p></div>
      <button type="button" class="modal-close" aria-label="Close route modification" @click="dialog?.close()">×</button>
    </div>
    <div class="modal-grid">
      <label class="full-field">Existing checkpoint
        <select v-model="checkpointId" autofocus><option value="">Select checkpoint</option><option v-for="cp in checkpoints" :key="cp.id" :value="cp.id">{{ cp.name }} ({{ formatDistance(cp.distanceKm, 2) }} {{ unit }})</option></select>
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
      <template v-if="anchorResult.candidates">
        <label class="full-field">Departure anchor
          <select v-model.number="departureIndex"><option v-for="a in anchorResult.candidates.departure" :key="a.index" :value="a.index">{{ anchorLabel(a) }}</option></select>
        </label>
        <label v-if="mode === 'reroute'" class="full-field">Rejoin anchor
          <select v-model.number="rejoinIndex"><option v-for="a in anchorResult.candidates.rejoin" :key="a.index" :value="a.index">{{ anchorLabel(a) }}</option></select>
        </label>
        <div class="modal-field-note full-field">Anchors are original route points, identified by traversal distance and point number. Recommendations use the selected checkpoint position.</div>
      </template>
      <div class="modal-field-note full-field"><strong>{{ mode === 'out-and-back' ? 'Return to the same route location' : 'Rejoin the route farther ahead' }}</strong>Original geometry outside the modified segment will be preserved. Preview and apply are not available in this increment.</div>
    </div>
    <div class="modal-field-note draft-status" role="status">{{ error || anchorError || 'Configuration and anchors valid. Route calculation and preview are not available yet.' }}</div>
    <div class="modal-actions"><button type="button" class="secondary-btn" @click="dialog?.close()">Cancel</button></div>
  </dialog>
</template>

<style scoped>
.route-modification-dialog { margin: auto; color: inherit; color: #e8eef6; width: min(620px, calc(100% - 32px)); }
.route-modification-dialog::backdrop { background: #050b13c9; backdrop-filter: blur(5px); }
.full-field { grid-column: 1 / -1; min-width: 0; }
.modal-close { flex: 0 0 34px; }
.draft-status { margin-top: 16px; }
</style>
