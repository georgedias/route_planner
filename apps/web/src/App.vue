<script setup lang="ts">
  import { observeMapContainer } from './services/observeMapContainer'
  import { createPinnedClockRules } from './services/planning/pinnedClockRules'
  import { defineAsyncComponent, computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
  import CheckpointHelp from './components/CheckpointHelp.vue'
  import PoiDiscoveryPanel from './components/PoiDiscoveryPanel.vue'
  import PoiDiscoveryHelp from './components/PoiDiscoveryHelp.vue'
  import { facilityKey, type DiscoveredFacility } from './services/poi/discoveryProjection'
  import { poiMapData } from './services/poi/poiMapPresentation'
  import { enhancedModificationPlaces, enhancedModificationSelection, canModifyAtPoi, buildEnhancedPoiPopup, type EnhancedPopupMode } from './services/poi/poiModification'
  import { appendPoiInsertionAction, canInsertAtPoi, capturePoiInsertionSelection, type PoiInsertionSelection } from './services/poi/poiInsertionPresentation'
  import { poiRadiusMeters as enhancedPoiRadiusMeters, poiTraditionalRadiusOptions, type CategoryId } from '@endurance-route-planner/shared'
  import * as maplibregl from 'maplibre-gl'
  import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
  import type { Map as MlMap, GeoJSONSource } from 'maplibre-gl'
  import { lineString, nearestPointOnLine } from '@turf/turf'
  import { useRouteStore } from './stores/routeStore'
  import { useAppSettingsStore } from './stores/settingsStore'
  import { API_BASE_URL, APPLICATION_MODE } from './config/runtimeMode'
  import { parseRwgpsRouteId } from './services/rideWithGps'
  import { createRwgpsClient } from './services/rideWithGpsClient'
  import { createRwgpsImporter } from './services/rideWithGpsImport'
  import { makeGpx } from './services/routeFiles'
  import { LocalRouteRepository, type SavedLocalRoute } from './services/persistence/localRouteRepository'
  import { KM_PER_MILE } from './config/appConfig'
  import type { DistanceUnit, RouteCheckpoint, CheckpointType } from './types/route'

  // The route store is the single source of truth for the current route and its checkpoints.
  // It is persisted to local storage and restored on page load.   

  import type { MapModificationSelection, ModificationMode, ModificationDraft } from './services/routeModificationDraft'
  import { mapDestination, type CustomDestination } from './services/customDestinationSelection'
  import { buildRoutePreview, type PreviewVisibility } from './services/routePreview'
  import { buildPoiInsertionPreview, type PoiInsertionPreview } from './services/poi/poiInsertionPreview'
  import type { PoiInsertionDraft, PoiInsertionResult } from './services/poi/poiStopInsertion'
  import type { CalculationResult } from './services/routeCalculation'
  import { buildMetadata } from './buildMetadata'
  import { formatElevation, elevationStats, elevationDistances, nearestElevationIndex } from './utils/elevationUnits'
  const HelpPage = defineAsyncComponent(() => import('./components/HelpPage.vue'))
  const AboutDialog = defineAsyncComponent(() => import('./components/AboutDialog.vue'))
  const RouteModificationDialog = defineAsyncComponent(() => import('./components/RouteModificationDialog.vue'))
  const PoiInsertionDialog = defineAsyncComponent(() => import('./components/PoiInsertionDialog.vue'))
  const poiInsertion = ref<{selection:PoiInsertionSelection;mode:'traditional'|'enhanced';routeSnapshot:string} | null>(null)
  const AutoComputeDialog = defineAsyncComponent(() => import('./components/AutoComputeDialog.vue'))
  const autoComputeOpen = ref(false)
  const routeModificationOpen = ref(false)
  const routeModificationSelection = ref<MapModificationSelection | null>(null)
  let previewLabels: maplibregl.Marker[] = []
  const routePreview = ref<CalculationResult | null>(null)
  const poiPreview = shallowRef<PoiInsertionPreview | null>(null)
  const previewVisibility = ref<PreviewVisibility>({ candidate: true, affected: true, markers: true })
  const selectingDestination = ref(false)
  const selectedDestination = ref<CustomDestination | null>(null)
  let destinationMarker: maplibregl.Marker | null = null
  let previousCursor = ''
  function startDestinationSelection() {
    if (!map || !mapReady.value || routePreview.value || selectingDestination.value) return
    closeDiscoveryPopup()
    selectedDestination.value = null
    previousCursor = map.getCanvas().style.cursor
    map.getCanvas().style.cursor = 'crosshair'
    selectingDestination.value = true
    // Wait for the modal to close and the selection panel to render.
    void nextTick().then(() => {
      if (!selectingDestination.value) return
      const panel = mapEl.value?.closest('.map-panel')
      const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      panel?.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block: 'start', inline: 'nearest' })
    })
  }
  function stopDestinationSelection() {
    destinationMarker?.remove(); destinationMarker = null
    if (selectingDestination.value && map) map.getCanvas().style.cursor = previousCursor
    selectingDestination.value = false
    selectedDestination.value = null
  }
  function pickDestination(longitude: number, latitude: number) {
    if (!map || !selectingDestination.value) return
    const point = mapDestination(longitude, latitude)
    if (!point) return
    selectedDestination.value = point
    if (!destinationMarker) destinationMarker = new maplibregl.Marker({ color: '#36d399' }).setLngLat([point.longitude, point.latitude]).addTo(map)
    else destinationMarker.setLngLat([point.longitude, point.latitude])
  }
  function closeRouteModification() { stopDestinationSelection(); routePreview.value = null; routeModificationOpen.value = false; refreshPreview(false) }
  function setRoutePreview(result: CalculationResult | null) { routePreview.value = result; refreshPreview(!!result) }
  function closePoiInsertion() { poiPreview.value=null; poiInsertion.value=null; refreshPreview(false) }
  function setPoiPreview(value:PoiInsertionPreview|null) {
    if(value && (!poiInsertionAvailable.value || !mapReady.value)) { closePoiInsertion(); return }
    poiPreview.value=value
    refreshPreview(!!value)
    if(value) void nextTick().then(()=>{
      if(poiPreview.value!==value)return
      mapEl.value?.closest('.map-panel')?.scrollIntoView({behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'start',inline:'nearest'})
    })
  }
  function setPreviewVisibility(value: PreviewVisibility) { previewVisibility.value = value; refreshPreview(false) }
  function refreshPreview(fit = false) {
    if (!map || !mapReady.value) return
    const source = map.getSource('route-modification-preview') as GeoJSONSource | undefined
    if (!source) return
    previewLabels.forEach(marker => marker.remove()); previewLabels = []
    if (!routePreview.value && !poiPreview.value) { source.setData({ type: 'FeatureCollection', features: [] }); return }
    try {
      const preview = poiPreview.value ? buildPoiInsertionPreview(store.route, poiPreview.value, previewVisibility.value) : buildRoutePreview(store.route, routePreview.value!, previewVisibility.value)
      source.setData(preview.geojson)
      for (const feature of preview.geojson.features) {
        if (feature.geometry.type !== 'Point' || !('label' in feature.properties)) continue
        const label = document.createElement('span')
        label.textContent = String(feature.properties.label)
        label.style.cssText = 'font:600 11px Arial;color:white;background:#142334e6;padding:3px 5px;border-radius:3px;white-space:nowrap;pointer-events:none;'
        previewLabels.push(new maplibregl.Marker({ element: label, anchor: 'bottom', offset: [0, -12] }).setLngLat(feature.geometry.coordinates).addTo(map))
      }
      if (fit) {
        const bounds = new maplibregl.LngLatBounds()
        preview.fitPoints.forEach(p => bounds.extend(p))
        map.fitBounds(bounds, { padding: 65, maxZoom: 16, duration: 0 })
      }
    } catch (e) { console.error('Route preview invalid', e); if(poiPreview.value)closePoiInsertion();else closeRouteModification(); source.setData({ type: 'FeatureCollection', features: [] }) }
  }
  watch(routePreview, value => { if (!value) refreshPreview(false) })
  let discoveryPopup: maplibregl.Popup | null = null
  function closeDiscoveryPopup() { discoveryPopup?.remove(); discoveryPopup = null }
  function openRouteModification(selection: MapModificationSelection | null = null) {
    if (routeModificationOpen.value || poiInsertion.value || autoComputeOpen.value || store.transactionBusy) return
    closeDiscoveryPopup()
    routeModificationSelection.value = selection
    routeModificationOpen.value = true
  }
  const aboutOpen = ref(false)
  const store = useRouteStore()
  watch(() => JSON.stringify(store.route), () => { if (selectingDestination.value) closeRouteModification() }, { flush: 'sync' })
  async function applyModification(draft: ModificationDraft, result: CalculationResult) {
    try { await store.applyRouteModification(draft, result); closeRouteModification() }
    catch (e) { store.error = e instanceof Error ? e.message : 'Unable to apply route modification.' }
  }
  async function applyPoiStop(draft:PoiInsertionDraft,result:PoiInsertionResult) {
    if(!poiInsertionAvailable.value || !poiPreview.value || JSON.stringify(poiPreview.value)!==JSON.stringify({draft,result})) throw new Error('Preview changed; calculate and preview again.')
    await store.applyPoiInsertion(draft,result,workspaceAccount?'rwgps:'+workspaceAccount.id:'guest')
  }
  async function undoModification() {
    if (poiInsertion.value) return
    if (routeModificationOpen.value || store.transactionBusy || !store.canUndoModification || autoComputeOpen.value) return
    try { await store.undoRouteModification() }
    catch (e) { store.error = e instanceof Error ? e.message : 'Unable to undo route modification.' }
  }
  const checkpointListExpanded = ref(false)
  const checkpointListPreferenceKey = 'endurance-route-planner:checkpoint-list-expanded'
  try { checkpointListExpanded.value = localStorage.getItem(checkpointListPreferenceKey) === 'true' } catch { /* preference is optional */ }
  function toggleCheckpointList() {
    checkpointListExpanded.value = !checkpointListExpanded.value
    try { localStorage.setItem(checkpointListPreferenceKey, String(checkpointListExpanded.value)) } catch { /* preference is optional */ }
  }
  const elevationExpanded = ref(false)
  const elevationPreferenceKey = 'endurance-route-planner:elevation-expanded'
  try { elevationExpanded.value = localStorage.getItem(elevationPreferenceKey) === 'true' } catch { /* preference is optional */ }
  function toggleElevation() {
    elevationExpanded.value = !elevationExpanded.value
    profileIndex.value = null
    try { localStorage.setItem(elevationPreferenceKey, String(elevationExpanded.value)) } catch { /* preference is optional */ }
  }
  const settings = useAppSettingsStore()
  const demoRouteSnapshot = inject<string>('erp-demo-route')
  const demoWarningOpen = ref(false)
  const demoWarningCancel = ref<HTMLButtonElement | null>(null)
  const demoTrigger = ref<HTMLButtonElement | null>(null)
  function loadDemoRoute() {
    if (!demoRouteSnapshot) return
    demoWarningOpen.value = true
    void nextTick().then(() => demoWarningCancel.value?.focus())
  }
  function cancelDemoRoute() {
    demoWarningOpen.value = false
    void nextTick().then(() => demoTrigger.value?.focus())
  }
  function confirmDemoRoute() {
    if (!demoWarningOpen.value || !demoRouteSnapshot) return
    cancelDemoRoute()
    store.route = JSON.parse(demoRouteSnapshot) as typeof store.route
    store.error = ''
    store.setNotice('Demo route loaded.')
    openRoutePlanner()
    void nextTick().then(() => fitRoute())
  }
  const settingsOpen = ref(false)
  const helpOpen = ref(false)
  const myRoutesOpen = ref(false)
  const rideWithGpsOpen = ref(false)
  const workspaceAccount = inject<import('./services/workspace').WorkspaceAccount | null>('erp-workspace-account', null)
  const workspaceUnavailable = inject<boolean>('erp-workspace-unavailable', false)
  const flushWorkspace = inject<() => Promise<void>>('erp-workspace-flush', async () => {})
  const rwgpsConnected = ref(!!workspaceAccount)
  const privacyOpen = ref(false)
  async function reloadWorkspace() {
    try { await flushWorkspace(); window.location.reload() }
    catch { store.setNotice('Unable to save workspace. Export your route before reloading.') }
  }
  const workspaceProfile = ref<HTMLDetailsElement | null>(null)
  const workspaceInitials = computed(() => {
    const words = (workspaceAccount?.name || 'Guest').trim().split(/\s+/).filter(Boolean)
    return (words.length > 1 ? Array.from(words[0])[0] + Array.from(words[words.length - 1])[0] : Array.from(words[0] || 'Guest')[0]).toUpperCase()
  })
  const copyGuestOpen = ref(false)
  const copyGuestCancel = ref<HTMLButtonElement | null>(null)
  function openCopyGuestRoutes() {
    if (!workspaceAccount || copyingGuest.value) return
    if (workspaceProfile.value) workspaceProfile.value.open = false
    copyGuestOpen.value = true
    void nextTick().then(() => copyGuestCancel.value?.focus())
  }
  function cycleCopyGuestFocus(event: KeyboardEvent) {
    const buttons = Array.from((event.currentTarget as HTMLElement).querySelectorAll<HTMLButtonElement>('button:not(:disabled)'))
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
    buttons[(index + (event.shiftKey ? -1 : 1) + buttons.length) % buttons.length]?.focus()
  }
  function cancelCopyGuestRoutes() {
    copyGuestOpen.value = false
    void nextTick().then(() => workspaceProfile.value?.querySelector('summary')?.focus())
  }
  const copyingGuest = ref(false)
  async function copyGuestRoutes() {
    if (!workspaceAccount || copyingGuest.value) return
    if (!copyGuestOpen.value) return
    cancelCopyGuestRoutes()
    copyingGuest.value = true
    try {
      const guest = new LocalRouteRepository()
      const routes = await guest.listSavedRoutes()
      const active = await guest.loadActiveRoute()
      for (const entry of routes) await localRouteRepository.saveToLibrary(entry.route)
      if (active) await localRouteRepository.saveToLibrary(active)
      store.setNotice('Guest routes copied into your account library.')
      await refreshSavedRoutes()
    } catch { store.setNotice('Guest copy incomplete. Original guest routes are preserved.') }
    finally { copyingGuest.value = false }
  }
  const rwgpsLoading = ref(false)
  const rwgpsImportingId = ref<number | null>(null)
  const rwgpsError = ref('')
  const rwgpsNotice = ref('')
  const rwgpsSearch = ref('')
  const rwgpsSource = ref('all')
  const rwgpsVisibility = ref('all')
  const rwgpsVisibilityOptions = ref<string[]>([])
  const rwgpsCount = ref(0)
  const rwgpsWarnings = ref<string[]>([])
  const rwgpsDirect = ref('')
  function rwgpsVisibilityLabel(value?: string) {
    return ({public:'Public',members_only:'Members',managers_only:'Managers',private:'Private',followers_only:'Followers',mutual_followers_only:'Mutual followers'} as Record<string,string>)[value || ''] || value || 'Unknown'
  }
  function importRwgpsDirect() {
    try { void importRideWithGpsRoute(parseRwgpsRouteId(rwgpsDirect.value)) }
    catch (error) { rwgpsError.value = error instanceof Error ? error.message : 'Invalid route ID.' }
  }
  const rwgpsPage = ref(1)
  const rwgpsPageCount = ref(1)
  const rwgpsRoutes = ref<Array<{ id: number; name: string; distance?: number; elevation_gain?: number; updated_at?: string; visibility?: string; sources?: string[] }>>([])
  type RestStopCategory = 'convenience' | 'fuel' | 'food' | 'restrooms' | 'water'
  interface RestStopCandidate {
    id: string
    name: string | null
    category: RestStopCategory
    longitude: number
    latitude: number
    tags: Record<string, string>
    distanceFromRouteKm: number
    distanceAlongRouteKm: number
  }
  const discoveryMode = ref<'traditional' | 'enhanced'>('traditional')
  const enhancedPlaces = ref<readonly DiscoveredFacility[]>([])
  const enhancedCategory = ref<CategoryId|'all'>('all')
  const enhancedCheckpointScope = ref(false)
  const enhancedSelected = ref<string|null>(null)
  const enhancedSourceId = 'enhanced-poi'
  const enhancedLayers = ['enhanced-poi-points', 'enhanced-poi-clusters']
  let enhancedRevision = 0
  let enhancedDecorations = new Map<string, { marker: maplibregl.Marker; signature: string }>()
  const poiRadiusMeters = ref(1000)
  const poiCategories = ref<RestStopCategory[]>(['convenience', 'fuel', 'water'])
  const poiLoading = ref(false)
  const poiError = ref('')
  const poiNotice = ref('')
  const poiResults = ref<RestStopCandidate[]>([])
  const modificationPlaces = computed(() => discoveryMode.value === 'enhanced' ? enhancedModificationPlaces(enhancedPlaces.value) : poiResults.value)
  const poiInsertionAvailable = computed(() => {
    const captured=poiInsertion.value
    if(!captured || captured.mode!==discoveryMode.value || captured.routeSnapshot!==JSON.stringify(store.route))return false
    const current=modificationPlaces.value.find(p=>p.id===captured.selection.id)
    return !!current && JSON.stringify(capturePoiInsertionSelection(current))===JSON.stringify(captured.selection)
  })
  function openPoiInsertion(placeId:string) {
    if(poiInsertion.value||routeModificationOpen.value||autoComputeOpen.value||store.transactionBusy||selectingDestination.value||routePreview.value)return
    const place=modificationPlaces.value.find(p=>p.id===placeId)
    if(!place||!canInsertAtPoi(store.route,place))return
    const selection=capturePoiInsertionSelection(place)
    if(!selection)return
    closeDiscoveryPopup()
    poiInsertion.value={selection,mode:discoveryMode.value,routeSnapshot:JSON.stringify(store.route)}
  }
  let enhancedPopupMode: EnhancedPopupMode = 'details'
  const pendingRestStop = ref<{ place: RestStopCandidate; checkpointName: string; differenceKm: number; thresholdKm: number } | null>(null)
  const poiCategoryOptions: { value: RestStopCategory; label: string }[] = [
    { value: 'convenience', label: 'Convenience stores & supermarkets' },
    { value: 'fuel', label: 'Gas stations' },
    { value: 'food', label: 'Cafés & restaurants' },
    { value: 'restrooms', label: 'Public restrooms' },
    { value: 'water', label: 'Drinking water' },
  ]
  const poiCategoryLabels: Record<RestStopCategory, string> = {
    convenience: 'Convenience store',
    fuel: 'Gas station',
    food: 'Café / restaurant',
    restrooms: 'Public restroom',
    water: 'Drinking water',
  }
  const savedLocalRoutes = ref<SavedLocalRoute[]>([])
  const savedRouteName = ref('')
  const savedRoutesLoading = ref(false)
  const savedRoutesError = ref('')
  const pendingSaveRoute = ref<{ name: string; existing: SavedLocalRoute; uniqueName: string } | null>(null)
  const savingRoute = ref(false)
  const pendingDeleteRoute = ref<SavedLocalRoute | null>(null)
  const deletingSavedRoute = ref(false)
  const pendingRenameRoute = ref<{ entry: SavedLocalRoute; name: string } | null>(null)
  const renamingSavedRoute = ref(false)
  const renameSavedRouteError = ref('')
  const localRouteRepository = inject<LocalRouteRepository>('erp-workspace-repository', new LocalRouteRepository())
  const printSetupOpen = ref(false)
  const includePrintSheetName = ref(false)
  const printSheetName = ref(store.route.name)
  const selectedCheckpointIds = ref<string[]>([])
  const selectedPrintFields = ref<PrintField[]>(['distance', 'arrival', 'departure'])
  
  // The fields that can be included in the printed route sheet, along with their labels for display.
  type PrintField = 'distance' | 'arrival' | 'departure' | 'type' | 'name' | 'segmentSpeed' | 'segmentDistance' | 'weekday' | 'stop'
  // The order of this array determines the order of the fields in the print sheet.
  const printFieldOptions: { key: PrintField; label: string }[] = [
    { key: 'distance', label: 'Acc Distance' },
    { key: 'arrival', label: 'Est Arrival' },
    { key: 'departure', label: 'Est Departure' },
    { key: 'type', label: 'Chk Type' },
    { key: 'segmentSpeed', label: 'Seg Speed' },
    { key: 'segmentDistance', label: 'Dist Travelled' },
    { key: 'weekday', label: 'Weekday' },
    { key: 'stop', label: 'Stop Time' },
  ]

  // The setting is stored in km/h, but displayed in the configured default unit.
  const settingsSpeedDisplay = computed({
    get: () =>
      Number(
        (
          settings.defaultSpeedKmh /
          (settings.defaultDistanceUnit === 'mi' ? KM_PER_MILE : 1)
        ).toFixed(2),
      ),
    set: (value: number) => {
      if (Number.isFinite(value) && value > 0) {
        settings.defaultSpeedKmh =
          value * (settings.defaultDistanceUnit === 'mi' ? KM_PER_MILE : 1)
      }
    },
  })
  const duplicateCheckpointThresholdDisplay = computed({
    get: () =>
      Number(
        (
          settings.duplicateCheckpointThresholdKm /
          (settings.defaultDistanceUnit === 'mi' ? KM_PER_MILE : 1)
        ).toFixed(2),
      ),
    set: (value: number) => {
      if (Number.isFinite(value) && value >= 0 && value <= 10) {
        settings.duplicateCheckpointThresholdKm =
          value * (settings.defaultDistanceUnit === 'mi' ? KM_PER_MILE : 1)
      }
    },
  })  
  const mapEl = ref<HTMLDivElement | null>(null)
  const fileInput = ref<HTMLInputElement | null>(null)
  const uploadingRoute = ref(false)
  const mapReady = ref(false)
  const mapError = ref('')
  const editorOpen = ref(false)
  const checkpointDraft = ref<RouteCheckpoint | null>(null)
  let map: MlMap | null = null
  let checkpointLabels: InstanceType<typeof maplibregl.Marker>[] = []
  const unitLabel = computed(() => store.route.distanceUnit)
  // Route distances and speeds stay canonical in km and km/h inside the store.
  const speedLabel = computed(() => (store.route.distanceUnit === 'mi' ? 'mph' : 'km/h'))
  // Convert canonical kilometre values only when presenting them in the UI.
  const displayDistance = (km: number, digits = 1) => store.fromKm(km).toFixed(Math.min(2, digits))
  const formatDuration = (mins: number) => {
    const totalMinutes = Math.round(Math.max(0, mins))
    return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`
  }
  const formatClock = (elapsedMinutes: number) => {
    const [startHour, startMinute] = store.route.startTime.split(':').map(Number)
    const total = Math.round(startHour * 60 + startMinute + elapsedMinutes)
    const minutesOfDay = ((total % 1440) + 1440) % 1440
    const hour = Math.floor(minutesOfDay / 60)
    const minute = minutesOfDay % 60
    if (store.route.clockFormat === '12h') {
      const displayHour = hour % 12 || 12
      return `${displayHour}:${String(minute).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`
    }
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
  }
  // Estimate each checkpoint's arrival/departure from the preceding ride legs
  // and stops. The weekday calculation includes the configured start clock time.
  const scheduleFor = (cp: RouteCheckpoint) => {
    const applied = store.appliedSchedule
    const row = applied?.rows.find(r => r.checkpointId === cp.id)
    if (applied && row) {
      const local = createPinnedClockRules().format(Math.round(row.arrivalMs/60000)*60000, applied.startZoneId)
      return { arrivalMinutes: (row.arrivalMs-applied.startMs)/60000, departureMinutes:(row.departureMs-applied.startMs)/60000,
        day: local ? new Date(local.date+'T00:00:00Z').toLocaleDateString('en-US',{weekday:'short',timeZone:'UTC'}) : '—' }
    }
    const index = store.segmentRows.findIndex((row) => row.checkpoint.id === cp.id)
    if (index < 0) return { arrivalMinutes: 0, departureMinutes: 0, day: '—' }
    // Include earlier checkpoint stops, but not this checkpoint's stop, in arrival.
    const elapsedBefore = store.segmentRows
      .slice(0, index)
      .reduce((sum, row) => sum + row.ridingMinutes + row.checkpoint.restDurationMinutes, 0)
    const arrivalMinutes = elapsedBefore + store.segmentRows[index].ridingMinutes
    const departureMinutes = arrivalMinutes + Math.max(0, cp.restDurationMinutes)
    // Weekday must be based on the full clock time: ride start time + elapsed
    // riding/stopping time. Starting at midnight here caused arrivals after
    // midnight (e.g. 12:48 AM after a 7:42 PM start) to retain the prior day.
    const start = new Date(`${store.route.startDate}T00:00:00`)
    const [startHour, startMinute] = store.route.startTime.split(':').map(Number)
    start.setMinutes(start.getMinutes() + startHour * 60 + startMinute + Math.round(arrivalMinutes))
    return {
      arrivalMinutes,
      departureMinutes,
      day: Number.isNaN(start.getTime())
        ? '—'
        : start.toLocaleDateString('en-US', { weekday: 'short' }),
    }
  }
  const appliedClock = (cp: RouteCheckpoint, departure: boolean) => {
    const applied=store.appliedSchedule,row=applied?.rows.find(r=>r.checkpointId===cp.id)
    if(!applied||!row)return null
    const local=createPinnedClockRules().format(Math.round((departure?row.departureMs:row.arrivalMs)/60000)*60000,applied.startZoneId)
    if(!local)return '—'
    const [hour,minute]=local.time.split(':').map(Number)
    return store.route.clockFormat==='24h'?local.time.slice(0,5):`${hour%12||12}:${String(minute).padStart(2,'0')} ${hour<12?'AM':'PM'}`
  }
  const arrivalFor = (cp: RouteCheckpoint) => appliedClock(cp,false) ?? formatClock(scheduleFor(cp).arrivalMinutes)
  const departureFor = (cp: RouteCheckpoint) => appliedClock(cp,true) ?? formatClock(scheduleFor(cp).departureMinutes)
  const dayFor = (cp: RouteCheckpoint) => scheduleFor(cp).day
  const scheduledDistance = (cp: RouteCheckpoint) => cp.type==='finish' && store.appliedSchedule ? store.appliedSchedule.actualDistanceKm : cp.distanceKm
  const checkpointRows = computed(() => store.orderedCheckpoints)
  const selectedPrintCheckpoints = computed(() =>
    checkpointRows.value.filter((cp) => selectedCheckpointIds.value.includes(cp.id)),
  )
  watch(
    checkpointRows,
    (rows) => {
      const validIds = new Set(rows.map((cp) => cp.id))
      selectedCheckpointIds.value = selectedCheckpointIds.value.filter((id) => validIds.has(id))
      if (selectedCheckpointIds.value.length === 0 && rows.length > 0) {
        selectedCheckpointIds.value = rows.map((cp) => cp.id)
      }
    },
    { immediate: true },
  )
  const allCheckpointsSelected = computed(
    () => checkpointRows.value.length > 0 && selectedPrintCheckpoints.value.length === checkpointRows.value.length,
  )

  // Select or deselect all checkpoints for printing, based on the provided checked state.
  function toggleAllCheckpoints(checked: boolean) {
    selectedCheckpointIds.value = checked ? checkpointRows.value.map((cp) => cp.id) : []
  }

  // Open the route planner panel, hiding other panels.
  function openRoutePlanner() {
    settingsOpen.value = false
    helpOpen.value = false
    myRoutesOpen.value = false
    rideWithGpsOpen.value = false
  }

  // Open the "My Routes" panel, hiding other panels and refreshing the list of saved routes.
  async function openMyRoutes() {
    settingsOpen.value = false
    helpOpen.value = false
    myRoutesOpen.value = true
    rideWithGpsOpen.value = false
    await refreshSavedRoutes()
  }

  // Make a request to the Ride with GPS integration API, handling JSON parsing and error reporting.
  const rawRwgpsRequest = createRwgpsClient(API_BASE_URL, () => {
    rwgpsConnected.value = false
    rwgpsRoutes.value = []
    rwgpsNotice.value = ''
    rwgpsCount.value = 0
    rwgpsWarnings.value = []
    rwgpsVisibilityOptions.value = []
    rwgpsPage.value = 1
    rwgpsPageCount.value = 1
  })

  const rwgpsRequest = <T,>(path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers)
    if (workspaceAccount) headers.set('x-erp-account', workspaceAccount.id)
    if ((path.startsWith('/routes') || path === '/disconnect') && (!workspaceAccount || !rwgpsConnected.value)) return Promise.reject(new Error('Reload ERP or connect your account first.'))
    return rawRwgpsRequest<T>(path, {...init, headers})
  }

  // Open the Ride with GPS integration panel, checking the connection status and loading saved routes if connected.
  async function openRideWithGps() {
    settingsOpen.value = false
    helpOpen.value = false
    myRoutesOpen.value = false
    rideWithGpsOpen.value = true
    rwgpsError.value = ''
    rwgpsNotice.value = ''
    const callbackState = new URLSearchParams(window.location.search).get('rwgps')
    if (callbackState) {
      window.history.replaceState({}, '', `${window.location.pathname}${window.location.hash}`)
      if (callbackState === 'connected') rwgpsNotice.value = 'Ride with GPS account connected successfully.'
      else if (callbackState === 'disconnected') rwgpsNotice.value = 'Ride with GPS account disconnected.'
      else if (callbackState === 'local-disconnect') rwgpsError.value = 'Local session cleared. Provider token revocation was not confirmed. Review authorized apps in Ride with GPS.'
      else rwgpsError.value = 'Ride with GPS authorization was not completed.'
    }
    try {
      const status = await rwgpsRequest<{ account: {id: string} | null }>('/identity')
      if ((status.account?.id ?? null) !== (workspaceAccount?.id ?? null)) {
        await flushWorkspace(); window.location.reload(); return
      }
      rwgpsConnected.value = !!status.account
      if (status.account) await loadRideWithGpsRoutes(1)
      else { rwgpsRoutes.value = []; if (callbackState !== 'disconnected') rwgpsNotice.value = '' }
    } catch (error) {
      rwgpsError.value = error instanceof Error ? error.message : 'Unable to check Ride with GPS connection.'
    }
  }

  // Start the Ride with GPS OAuth flow, redirecting the user to the authorization page.
  async function connectRideWithGps() {
    rwgpsLoading.value = true
    rwgpsError.value = ''
    try {
      await flushWorkspace()
      const result = await rwgpsRequest<{ authorizationUrl: string }>('/connect')
      window.location.assign(result.authorizationUrl)
    } catch (error) {
      rwgpsError.value = error instanceof Error ? error.message : 'Unable to start Ride with GPS authorization.'
      rwgpsLoading.value = false
    }
  }

  // Disconnect the user's Ride with GPS account, clearing any saved routes and resetting the connection state.
  async function disconnectRideWithGps() {
    rwgpsLoading.value = true
    try {
      rwgpsError.value = ''; rwgpsNotice.value = ''
      await flushWorkspace()
      const result = await rwgpsRequest<{ connected: boolean; revoked: boolean }>('/disconnect', { method: 'POST', headers: { 'x-erp-request': '1' } })
      rwgpsConnected.value = false
      rwgpsRoutes.value = []
      const target = new URL(window.location.href)
      target.searchParams.set('rwgps', result.revoked ? 'disconnected' : 'local-disconnect')
      window.location.assign(target.toString())
    } catch (error) {
      rwgpsError.value = error instanceof Error ? error.message : 'Unable to disconnect Ride with GPS.'
    } finally { rwgpsLoading.value = false }
  }

  // Load the user's saved Ride with GPS routes, optionally specifying a page number for pagination.
  async function loadRideWithGpsRoutes(page = 1, refresh = false) {
    rwgpsCount.value = 0
    rwgpsWarnings.value = []
    rwgpsLoading.value = true
    rwgpsError.value = ''
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: String(settings.rwgpsPageSize), refresh: refresh ? "1" : "0", search: rwgpsSearch.value.trim(), source: rwgpsSource.value, visibility: rwgpsVisibility.value })
      const result = await rwgpsRequest<{ routes: typeof rwgpsRoutes.value; meta?: { pagination?: { page_count?: number; record_count?: number }; warnings?: string[]; visibility_options?: string[] } }>(`/routes?${query}`)
      rwgpsRoutes.value = result.routes || []
      rwgpsCount.value = result.meta?.pagination?.record_count ?? rwgpsRoutes.value.length
      rwgpsWarnings.value = result.meta?.warnings || []
      rwgpsVisibilityOptions.value = result.meta?.visibility_options || []
      rwgpsPageCount.value = Math.max(1, result.meta?.pagination?.page_count || 1)
      if (page > rwgpsPageCount.value) { await loadRideWithGpsRoutes(rwgpsPageCount.value); return }
      rwgpsPage.value = page
    } catch (error) {
      rwgpsRoutes.value = []; rwgpsNotice.value = ''
      rwgpsError.value = error instanceof Error ? error.message : 'Unable to load your Ride with GPS routes.'
      if (rwgpsError.value.toLowerCase().includes('connect your ride')) rwgpsConnected.value = false
    } finally { rwgpsLoading.value = false }
  }

  // Search for mapped places along the current route, filtering by the selected categories and search radius.
  async function searchRestStops() {
    poiError.value = ''
    poiNotice.value = ''
    if (store.route.coordinates.length < 2) {
      poiError.value = 'Import a route before searching for places.'
      return
    }
    if (poiCategories.value.length === 0) {
      poiError.value = 'Select at least one place category.'
      return
    }
    poiLoading.value = true
    try {
      // Send a compact route line rather than every imported track point. This
      // keeps API requests small while retaining enough shape for corridor search.
      const sampleCount = Math.min(250, Math.max(2, Math.ceil(store.distanceKm / 0.5) + 1))
      const searchCoordinates = Array.from({ length: sampleCount }, (_, index) =>
        store.pointAt((store.distanceKm * index) / (sampleCount - 1)),
      )
      const response = await fetch(`${API_BASE_URL}/rest-stops/search`, {
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({
          coordinates: searchCoordinates,
          radiusMeters: poiRadiusMeters.value,
          categories: poiCategories.value,
        }),
      })
      const payload = await response.json().catch(() => ({})) as {
        results?: Array<Omit<RestStopCandidate, 'distanceFromRouteKm' | 'distanceAlongRouteKm'>>
        message?: string | string[]
        cached?: boolean
      }
      if (!response.ok) {
        const message = Array.isArray(payload.message) ? payload.message.join(', ') : payload.message
        throw new Error(message || `Place search failed (${response.status}).`)
      }
      const routeLine = lineString(store.route.coordinates)
      poiResults.value = (payload.results || []).map((place) => {
        const nearest = nearestPointOnLine(routeLine, [place.longitude, place.latitude], { units: 'kilometers' })
        return {
          ...place,
          distanceFromRouteKm: Number(nearest.properties.dist ?? 0),
          distanceAlongRouteKm: Number(nearest.properties.location ?? 0),
        }
      }).sort((a, b) => a.distanceFromRouteKm - b.distanceFromRouteKm)
      poiNotice.value = poiResults.value.length
        ? `Found ${poiResults.value.length} places near the route${payload.cached ? ' (cached results)' : ''}.`
        : 'No mapped places were found for these categories and this search radius.'
      await nextTick()
      refreshMap()
    } catch (error) {
      poiError.value = error instanceof Error ? error.message : 'Unable to search for places along this route.'
    } finally {
      poiLoading.value = false
    }
  }

  // Clear the current place search results and any associated messages, refreshing the map to remove any displayed markers.
  function clearRestStopResults() {
    poiResults.value = []
    poiError.value = ''
    poiNotice.value = ''
    refreshMap()
  }
  
  watch(discoveryMode, () => { setEnhancedPlaces([], 'all', false); clearRestStopResults() }, { flush: 'sync' })

  const checkpointWarning = ref('')
  const creatingCheckpoint = ref(false)
  const creationTypeEditable = ref(false)
  const checkpointEditorError = ref('')
  
  // Default checkpoint names for each type, used when creating a new checkpoint without a specific place.
  function defaultCheckpointName(type: CheckpointType) {
    return type === 'split' ? 'Split' : type === 'rest' ? 'Rest Stop' : type === 'aid_station' ? 'Aid Station' : 'Finish'
  }
  const creationPlace = ref<RestStopCandidate | null>(null)
  const creationDistance = ref<number | string>('')
  const replacementCandidates = ref<RouteCheckpoint[]>([])

  // Open the checkpoint editor for creating a new checkpoint of the given type, optionally at a specific distance or place.
  function requestCheckpoint(type: 'split' | 'rest' | 'aid_station', km?: number, place?: RestStopCandidate, allowTypeChange = false) {
    creatingCheckpoint.value = true
    creationTypeEditable.value = allowTypeChange
    checkpointEditorError.value = ''
    creationPlace.value = place ?? null
    creationDistance.value = km === undefined ? '' : Number(displayDistance(km, 2))
    checkpointDraft.value = { id: '', type, name: place ? place.name || poiCategoryLabels[place.category] : defaultCheckpointName(type), distanceKm: km ?? 0, averageSpeedKmh: store.route.averageSpeedKmh, restDurationMinutes: type === 'split' ? 0 : 15 }
    editorOpen.value = true
    return true
  }
  
  // Dismiss any checkpoint creation warning and clear the draft and replacement candidates.
  function dismissCheckpointWarning() {
    checkpointWarning.value = ''
    replacementCandidates.value = []
    store.error = ''
  }

  // Cancel the checkpoint creation process, dismissing any warnings and closing the editor.
  function cancelCreationWarning() { dismissCheckpointWarning(); closeEditor() }
  
  // Finalize the creation of the checkpoint, committing it to the store and optionally replacing an existing checkpoint by ID.
  function finishCreation(replaceId?: string) {
    const draft = checkpointDraft.value
    if (!draft) return
    if (!store.commitCheckpoint(draft, replaceId)) { checkpointWarning.value = store.error; return }
    if (creationPlace.value) poiResults.value = poiResults.value.filter(p => p.id !== creationPlace.value?.id)
    store.setNotice(`Checkpoint “${draft.name}” ${replaceId ? 'replaced' : 'added'}.`)
    dismissCheckpointWarning()
    closeEditor()
    refreshMap()
  }

  // Add a discovered rest stop to the route at the specified place, using its distance along the route.
  function addDiscoveredRestStop(place: RestStopCandidate) {
    requestCheckpoint('rest', place.distanceAlongRouteKm, place)
  }

  // Commit the pending rest stop to the route, clearing the pending state and adding it as a checkpoint.
  function commitDiscoveredRestStop(place: RestStopCandidate) { pendingRestStop.value = null; addDiscoveredRestStop(place) }

  // Cancel the pending rest stop addition, clearing the pending state without adding it to the route.
  function cancelPendingRestStop() { pendingRestStop.value = null }

  // Import a Ride with GPS route by its ID, converting it to GPX format and adding it to the current route.
  const importRideWithGpsRoute = createRwgpsImporter({
    fetchRoute: id => rwgpsRequest(`/routes/${id}`),
    setLoading: id => { rwgpsImportingId.value = id },
    setError: message => { rwgpsError.value = message },
    importGpx: async (gpx, filename) => {
      await store.importFile(new File([gpx], filename, { type: 'application/gpx+xml' }))
      if (store.error) throw new Error(store.error)
    },
    onSuccess: async () => {
      store.route.source = 'ridewithgps'
      store.setNotice(`Imported “${store.route.name}” from Ride with GPS. The route is now stored in this browser.`)
      rideWithGpsOpen.value = false
      await nextTick()
      fitRoute()
    },
  })

  // Refresh the list of saved routes from local storage, updating the loading and error states accordingly.
  async function refreshSavedRoutes() {
    savedRoutesLoading.value = true
    savedRoutesError.value = ''
    try {
      savedLocalRoutes.value = await localRouteRepository.listSavedRoutes()
    } catch (error) {
      savedRoutesError.value = error instanceof Error ? error.message : 'Unable to load saved routes.'
    } finally {
      savedRoutesLoading.value = false
    }
  }

  // Generate a unique route name by appending a numeric suffix to the base name,
  // ensuring it does not conflict with existing saved route names.

  function nextAvailableRouteName(baseName: string) {
    const existingNames = new Set(savedLocalRoutes.value.map((entry) => entry.route.name.trim().toLocaleLowerCase()))
    let suffix = 1
    let candidate = `${baseName}-${suffix}`
    while (existingNames.has(candidate.toLocaleLowerCase())) {
      suffix += 1
      candidate = `${baseName}-${suffix}`
    }
    return candidate
  }

  // Save the current route to the library, prompting for a name and handling conflicts with existing saved routes.  
  async function saveCurrentRouteToLibrary() {
    const name = savedRouteName.value.trim() || store.route.name.trim()
    if (!name) {
      savedRoutesError.value = 'Enter a route name before saving.'
      return
    }
    try {
      savedRoutesError.value = ''
      await refreshSavedRoutes()
      if (savedRoutesError.value) return
      const existing = savedLocalRoutes.value
        .filter((entry) => entry.route.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())
        .sort((a, b) => new Date(b.savedAt).getTime() - new Date(a.savedAt).getTime())[0]
      if (existing) {
        pendingSaveRoute.value = { name, existing, uniqueName: nextAvailableRouteName(name) }
        return
      }
      await persistCurrentRoute(name)
    } catch (error) {
      savedRoutesError.value = error instanceof Error ? error.message : 'Unable to save this route.'
    }
  }

  // Persist the current route to the library with the specified name, optionally replacing an existing saved route.
  async function persistCurrentRoute(name: string, existing?: SavedLocalRoute) {
    savingRoute.value = true
    try {
      const snapshot = JSON.parse(JSON.stringify({
        ...store.route,
        id: existing?.route.id ?? `saved-${Date.now()}`,
        name,
      })) as typeof store.route
      await localRouteRepository.saveToLibrary(snapshot, existing?.id)
      savedRouteName.value = ''
      pendingSaveRoute.value = null
      await refreshSavedRoutes()
    } catch (error) {
      savedRoutesError.value = error instanceof Error ? error.message : 'Unable to save this route.'
    } finally {
      savingRoute.value = false
    }
  }

  // Confirm overwriting an existing saved route with the current route, if a pending save is present.
  async function confirmOverwriteSavedRoute() {
    const pending = pendingSaveRoute.value
    if (!pending || savingRoute.value) return
    await persistCurrentRoute(pending.name, pending.existing)
  }

  // Confirm saving the current route with a unique name, if a pending save is present.
  async function confirmSaveWithUniqueName() {
    const pending = pendingSaveRoute.value
    if (!pending || savingRoute.value) return
    await persistCurrentRoute(pending.uniqueName)
  }

  // Cancel the pending save operation, clearing any pending state without saving the route.
  function cancelPendingSaveRoute() {
    if (savingRoute.value) return
    pendingSaveRoute.value = null
  }

  // Open a saved route from the library, replacing the current route in the store and fitting it to the map.
  function openSavedRoute(entry: SavedLocalRoute) {
    store.route = JSON.parse(JSON.stringify(entry.route))
    store.setNotice(`Opened “${entry.route.name}” from My Routes.`)
    openRoutePlanner()
    void nextTick().then(() => fitRoute())
  }

  // Begin the process of renaming a saved route, storing the entry and its current name in pending state.
  function renameSavedRoute(entry: SavedLocalRoute) {
    renameSavedRouteError.value = ''
    pendingRenameRoute.value = { entry, name: entry.route.name }
  }

  // Cancel the renaming of a saved route, clearing any pending state without making changes.
  function cancelRenameSavedRoute() {
    if (renamingSavedRoute.value) return
    pendingRenameRoute.value = null
    renameSavedRouteError.value = ''
  }

  // Confirm the renaming of a saved route, validating the new name and persisting it to the library if valid.
  async function confirmRenameSavedRoute() {
    const pending = pendingRenameRoute.value
    if (!pending || renamingSavedRoute.value) return
    const name = pending.name.trim()
    if (!name) {
      renameSavedRouteError.value = 'Route name cannot be empty.'
      return
    }
    renamingSavedRoute.value = true
    renameSavedRouteError.value = ''
    try {
      await localRouteRepository.saveToLibrary({ ...pending.entry.route, name }, pending.entry.id)
      pendingRenameRoute.value = null
      await refreshSavedRoutes()
    } catch (error) {
      renameSavedRouteError.value = error instanceof Error ? error.message : 'Unable to rename this route.'
    } finally {
      renamingSavedRoute.value = false
    }
  }

  // Duplicate a saved route, creating a new entry in the library with a unique name and ID.
  async function duplicateSavedRoute(entry: SavedLocalRoute) {
    try {
      await localRouteRepository.saveToLibrary({ ...entry.route, id: `copy-${Date.now()}`, name: `${entry.route.name} (Copy)` })
      await refreshSavedRoutes()
    } catch (error) {
      savedRoutesError.value = error instanceof Error ? error.message : 'Unable to duplicate this route.'
    }
  }

  // Begin the process of deleting a saved route, storing the entry in pending state for confirmation.
  function deleteSavedRoute(entry: SavedLocalRoute) {
    pendingDeleteRoute.value = entry
  }

  // Cancel the deletion of a saved route, clearing any pending state without deleting the route.
  function cancelDeleteSavedRoute() {
    if (deletingSavedRoute.value) return
    pendingDeleteRoute.value = null
  }

  // Confirm the deletion of a saved route, removing it from the library and refreshing the list of saved routes.
  async function confirmDeleteSavedRoute() {
    const entry = pendingDeleteRoute.value
    if (!entry || deletingSavedRoute.value) return
    deletingSavedRoute.value = true
    savedRoutesError.value = ''
    try {
      await localRouteRepository.deleteSavedRoute(entry.id)
      pendingDeleteRoute.value = null
      await refreshSavedRoutes()
    } catch (error) {
      savedRoutesError.value = error instanceof Error ? error.message : 'Unable to delete this route.'
    } finally {
      deletingSavedRoute.value = false
    }
  }

  // Export a saved route to a GPX file, generating the GPX content and triggering a download in the browser.
  function exportSavedRoute(entry: SavedLocalRoute) {
    const route = entry.route
    const xml = makeGpx(route.name, route.coordinates, route.elevations, route.checkpoints, {
      targetDistanceKm: route.targetDistanceKm, timeLimitMinutes: route.timeLimitMinutes,
      averageSpeedKmh: route.averageSpeedKmh, speedMode: route.speedMode,
      distanceUnit: route.distanceUnit, startDate: route.startDate,
      startTime: route.startTime, clockFormat: route.clockFormat,
    })
    const url = URL.createObjectURL(new Blob([xml], { type: 'application/gpx+xml' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = `${route.name.replace(/[^a-z0-9-_]+/gi, '-').replace(/^-|-$/g, '') || 'route'}.gpx`
    anchor.click()
    URL.revokeObjectURL(url)
  }

  // Open the settings panel, hiding other panels.
  function openSettings() {
    settingsOpen.value = true
    helpOpen.value = false
    myRoutesOpen.value = false
    rideWithGpsOpen.value = false
  }

  // Open the help panel, hiding other panels.
  function openHelp() {
    settingsOpen.value = false
    helpOpen.value = true
    myRoutesOpen.value = false
    rideWithGpsOpen.value = false
  }

  // Open the print setup panel, allowing the user to select checkpoints and fields for printing.
  function openPrintSetup() {
    printSetupOpen.value = true
  }

  // Print the selected checkpoints and fields as a cheat sheet, closing the print setup panel and triggering the browser's print dialog.
  async function printCheckpointCheatSheet() {
    if (selectedPrintCheckpoints.value.length === 0 || selectedPrintFields.value.length === 0) return
    printSetupOpen.value = false
    await nextTick()
    window.print()
  }

  // Convert the elevation profile into a compact SVG path for the chart preview.
  const elevationSummary = computed(() => elevationStats(store.route.elevations))
  const profileDistances = computed(() => elevationDistances(store.route.coordinates))
  const profileTotal = computed(() => profileDistances.value.at(-1) || 0)
  const profileIndex = ref<number | null>(null)
  const profileX = (i: number) => profileTotal.value ? (profileDistances.value[i] ?? 0) / profileTotal.value * 1000 : 0
  const profileY = (v: number) => 150 - (v - (elevationSummary.value.min ?? 0)) / Math.max(1, (elevationSummary.value.max ?? 0) - (elevationSummary.value.min ?? 0)) * 125
  const elevationPath = computed(() => {
    let previous = false
    return store.route.elevations.map((v,i) => {
      if (v === null || !Number.isFinite(v)) { previous = false; return '' }
      const point = `${previous ? 'L' : 'M'} ${profileX(i)} ${profileY(v)}`
      previous = true
      return point
    }).join(' ')
  })
  const profilePoint = computed(() => {
    const i = profileIndex.value
    if (i === null) return null
    const value = store.route.elevations[i]
    return value == null || !Number.isFinite(value) ? null : { value, x: profileX(i), y: profileY(value), distance: profileDistances.value[i] ?? 0 }
  })
  function selectElevation(event: PointerEvent) {
    const bounds = (event.currentTarget as SVGElement).getBoundingClientRect()
    if (bounds.width) profileIndex.value = nearestElevationIndex(profileDistances.value, Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width)) * profileTotal.value)
  }
  function stepElevation(delta: number) {
    profileIndex.value = Math.max(0, Math.min(store.route.elevations.length - 1, (profileIndex.value ?? 0) + delta))
  }
  watch(() => store.route.coordinates, () => { profileIndex.value = null })
  const elevationGain = computed(() => elevationSummary.value.gain)
  const sourceLabel = computed(() =>
    store.route.source === 'demo' ? 'DEMO ROUTE' : store.route.source.toUpperCase() + ' IMPORT',
  )

  // Convert the route's time limit from minutes to hours for display, and allow setting it in hours while storing it in minutes.
  const timeLimitHours = computed({
    get: () => Number((store.route.timeLimitMinutes / 60).toFixed(2)),
    set: (v: number) => {
      store.route.timeLimitMinutes = Math.max(0.1, v) * 60
    },
  })

  // Convert the route's target distance from kilometres to the user's selected distance unit for display, and allow setting it in that unit while storing it in kilometres.
  const targetDistanceDisplay = computed({
    get: () => Number(displayDistance(store.route.targetDistanceKm, 2)),
    set: (v: number) => {
      if (Number.isFinite(v)) store.setTargetDistanceKm(store.toKm(Math.max(0, v)))
    },
  })

  // Convert the route's average speed from kilometres per hour to the user's selected speed unit for display, and allow setting it in that unit while storing it in kilometres per hour.
  const overallSpeedDisplay = computed({
    get: () =>
      Number(store.speedFromKmh(store.route.speedMode === 'split'
        ? store.elapsedAverageSpeedKmh
        : store.route.averageSpeedKmh).toFixed(2)),
    set: (v: number) => {
      if (Number.isFinite(v) && v > 0) store.route.averageSpeedKmh = store.speedToKmh(v)
    },
  })

  // Convert the computed riding and elapsed average speeds from kilometres per hour to the user's selected speed unit for display.
  const ridingSpeedDisplay = computed(() =>
    store.speedFromKmh(store.ridingAverageSpeedKmh).toFixed(1),
  )

  // Convert the computed elapsed average speed from kilometres per hour to the user's selected speed unit for display.
  const elapsedSpeedDisplay = computed(() =>
    store.speedFromKmh(store.elapsedAverageSpeedKmh).toFixed(1),
  )

  // Convert the draft checkpoint's distance from kilometres to the user's selected distance unit for display, and allow setting it in that unit while storing it in kilometres.
  const draftDistanceDisplay = computed({
    get: () =>
      checkpointDraft.value ? Number(displayDistance(checkpointDraft.value.distanceKm, 2)) : 0,
    set: (v: number) => {
      if (checkpointDraft.value && Number.isFinite(v))
        checkpointDraft.value.distanceKm = store.toKm(Math.max(0, v))
    },
  })

  // Convert the draft checkpoint's average speed from kilometres per hour to the user's selected speed unit for display, and allow setting it in that unit while storing it in kilometres per hour.
  const draftSpeedDisplay = computed({
    get: () =>
      checkpointDraft.value
        ? Number(
            store
              .speedFromKmh(checkpointDraft.value.averageSpeedKmh ?? store.route.averageSpeedKmh)
              .toFixed(2),
          )
        : 0,
    set: (v: number) => {
      if (checkpointDraft.value && Number.isFinite(v))
        checkpointDraft.value.averageSpeedKmh = store.speedToKmh(Math.max(0.1, v))
    },
  })

  // Round the presentation only. Opening an editor does not change the stored duration.
  const draftRestDisplay = computed({
    get: () => {
      const minutes = checkpointDraft.value?.restDurationMinutes ?? 0
      return typeof minutes === 'number' ? Number(minutes.toFixed(2)) : minutes
    },
    set: (v: number) => {
      if (checkpointDraft.value) checkpointDraft.value.restDurationMinutes = v
    },
  })
  const displayStopMinutes = (minutes: number) => Number(minutes.toFixed(2))

  // Human-readable checkpoint type.
  function typeLabel(type: CheckpointType) {
    return type === 'aid_station'
      ? 'Aid Station (A)'
      : type === 'rest'
        ? 'Rest stop'
        : type === 'finish'
          ? 'Finish'
          : 'Split'
  }

  // Return the average speed for the leg ending at this checkpoint, converting from kilometres per hour to the user's selected speed unit for display.
  function segmentSpeedFor(cp: RouteCheckpoint) {
    const row = store.segmentRows.find((item) => item.checkpoint.id === cp.id)
    return row ? `${store.speedFromKmh(row.speedKmh).toFixed(1)} ${speedLabel.value}` : '—'
  }

  /**
   * Return the distance travelled on the leg ending at this checkpoint.
   * Segment distances are stored in canonical kilometres; convert only for display
   * so the value and unit follow the user's selected route units.
   */
  function segmentDistanceDisplay(cp: RouteCheckpoint) {
    const row = store.segmentRows.find((item) => item.checkpoint.id === cp.id)
    if (!row) return '—'

    return displayDistance(row.segmentDistanceKm, 1)
  }

  // MapLibre sources consume GeoJSON; the route/checkpoint model remains canonical.
  function routeGeoJson() {
    return {
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'LineString' as const, coordinates: store.route.coordinates.map((coordinate) => [...coordinate]) },
    }
  }

  // Convert the route checkpoints into a GeoJSON feature collection for MapLibre.
  function checkpointGeoJson() {
    return {
      type: 'FeatureCollection' as const,
      features: store.route.checkpoints.map((cp) => ({
        type: 'Feature' as const,
        properties: {
          id: cp.id,
          name: cp.name,
          type: cp.type,
          distance: store.fromKm(cp.distanceKm),
        },
        geometry: {
          type: 'Point' as const,
          coordinates: [...(cp.coordinates ?? store.pointAt(cp.distanceKm))],
        },
      })),
    }
  }

  // Convert the discovered rest stop search results into a GeoJSON feature collection for MapLibre.
  function discoveryGeoJson() {
    return {
      type: 'FeatureCollection' as const,
      features: poiResults.value.map((place) => ({
        type: 'Feature' as const,
        properties: { id: place.id, name: place.name || poiCategoryLabels[place.category], category: place.category },
        geometry: { type: 'Point' as const, coordinates: [place.longitude, place.latitude] },
      })),
    }
  }

  function showDiscoveryPopup(placeId: string) {
    const place = poiResults.value.find(p => p.id === placeId)
    if (!map || !place || discoveryMode.value!=='traditional' || poiInsertion.value || routeModificationOpen.value || autoComputeOpen.value || store.transactionBusy || selectingDestination.value || routePreview.value) return
    closeDiscoveryPopup()
    const routeAtOpen=JSON.stringify(store.route)
    const content = document.createElement('div')
    content.className = 'route-discovery-menu panel'
    const addText = (tag: string, value: string, className: string) => {
      const element = document.createElement(tag)
      element.className = className
      element.textContent = value
      content.append(element)
    }
    addText('strong', place.name || 'Unnamed place', 'poi-result-title')
    addText('div', poiCategoryLabels[place.category], 'poi-result-category')
    addText('div', `${displayDistance(place.distanceFromRouteKm, 2)} ${unitLabel.value} from route · ${displayDistance(place.distanceAlongRouteKm, 1)} ${unitLabel.value} along route`, 'poi-result-meta')
    if (place.tags.opening_hours) addText('div', `Mapped hours: ${place.tags.opening_hours}`, 'poi-result-meta')
    const canModify = store.route.coordinates.length >= 2 && store.route.checkpoints.some(cp => cp.type !== 'finish')
    const current=()=>discoveryPopup===popup && discoveryMode.value==='traditional' && routeAtOpen===JSON.stringify(store.route) && poiResults.value.includes(place) && !selectingDestination.value && !routePreview.value && !poiInsertion.value && !routeModificationOpen.value && !autoComputeOpen.value && !store.transactionBusy
    appendPoiInsertionAction(document,content,canInsertAtPoi(store.route,place),()=>{if(current())openPoiInsertion(placeId)})
    const actions: [ModificationMode, string][] = [['out-and-back', 'Relocate checkpoint — out and back'], ['reroute', 'Relocate checkpoint — localized reroute']]
    for (const [mode, label] of actions) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'secondary-btn'
      button.textContent = label
      button.disabled = !canModify
      button.setAttribute('aria-haspopup', 'dialog')
      button.addEventListener('click', () => {
        if (current()) openRouteModification({ placeId, mode })
      })
      content.append(button)
    }
    if (!canModify) addText('div', 'Relocation requires an existing non-finish checkpoint.', 'poi-result-meta')
    const popup = new maplibregl.Popup({ className: 'route-discovery-popup', closeOnClick: false, maxWidth: '300px', offset: 12 })
      .setLngLat([place.longitude, place.latitude]).setDOMContent(content).addTo(map)
    discoveryPopup=popup
    popup.on('close',()=>{if(discoveryPopup===popup)discoveryPopup=null})
  }
  watch(poiResults, closeDiscoveryPopup, { flush: 'sync' })

  // Enhanced discovery has its own clustered source and never mutates route data.
  function clearEnhancedDecorations() {
    enhancedDecorations.forEach(item => item.marker.remove())
    enhancedDecorations.clear()
  }
  function setEnhancedPlaces(places: readonly DiscoveredFacility[], category: CategoryId|'all', checkpointScope: boolean) {
    enhancedPlaces.value = discoveryMode.value === 'enhanced' ? places : []
    enhancedCategory.value = category
    enhancedCheckpointScope.value = checkpointScope
    enhancedSelected.value = null
    enhancedRevision++
    closeDiscoveryPopup()
    clearEnhancedDecorations()
    const source = map?.getSource(enhancedSourceId) as GeoJSONSource | undefined
    source?.setData(poiMapData(enhancedPlaces.value, category))
  }
  // DOM text avoids an additional glyph provider. MapLibre circles own hit testing;
  // the count/symbol/label markers are pointer-transparent and only decorate rendered points.
  function syncEnhancedDecorations() {
    if (!map || !map.getSource(enhancedSourceId) || discoveryMode.value !== 'enhanced' || !enhancedPlaces.value.length || !map.isSourceLoaded(enhancedSourceId)) {
      clearEnhancedDecorations()
      return
    }
    const seen = new Set<string>()
    for (const f of map.queryRenderedFeatures({layers: enhancedLayers})) {
      if (f.geometry.type !== 'Point') continue
      const cluster = !!f.properties.cluster
      const key = cluster ? 'cluster:'+f.properties.cluster_id : String(f.properties.id)
      if (seen.has(key)) continue
      seen.add(key)
      const position = f.geometry.coordinates as [number,number]
      const symbol = cluster ? String(f.properties.point_count) : String(f.properties.symbol)
      const name = !cluster && settings.poiPreferences.showLabels ? String(f.properties.name) : ''
      const signature = JSON.stringify([position,symbol,name])
      const old = enhancedDecorations.get(key)
      if (old?.signature === signature) continue
      old?.marker.remove()
      const el = document.createElement('div')
      el.className = 'enhanced-map-decoration'
      el.setAttribute('aria-hidden','true')
      el.style.pointerEvents = 'none'
      const glyph = document.createElement('span')
      glyph.className = 'enhanced-map-glyph'
      glyph.textContent = symbol
      el.append(glyph)
      if (name) {
        const label = document.createElement('span')
        label.className = 'enhanced-map-label'
        label.textContent = name
        el.append(label)
      }
      const marker = new maplibregl.Marker({element:el,anchor:'center'}).setLngLat(position).addTo(map)
      el.style.pointerEvents = 'none'
      enhancedDecorations.set(key,{marker,signature})
    }
    enhancedDecorations.forEach((item,key)=>{if(!seen.has(key)){item.marker.remove();enhancedDecorations.delete(key)}})
  }
  watch(()=>store.route.distanceUnit,()=>{if(enhancedSelected.value)showEnhancedPopup(enhancedSelected.value,false,enhancedPopupMode)})
  watch(()=>settings.poiPreferences.showLabels,()=>{clearEnhancedDecorations();syncEnhancedDecorations()})
  function showEnhancedPopup(key: string, focus = false, mode: EnhancedPopupMode = 'details') {
    const place = enhancedPlaces.value.find(p=>facilityKey(p.facility)===key)
    if (!map || !mapReady.value || !place || discoveryMode.value !== 'enhanced' || selectingDestination.value || routePreview.value || routeModificationOpen.value || poiInsertion.value || autoComputeOpen.value || store.transactionBusy) return
    closeDiscoveryPopup()
    enhancedPopupMode = mode
    enhancedSelected.value = key
    const revision = enhancedRevision, routeAtOpen = JSON.stringify(store.route)
    const popup = new maplibregl.Popup({className:'route-discovery-popup',closeOnClick:false,maxWidth:'310px',offset:14})
    const current = () => discoveryPopup===popup && revision===enhancedRevision && routeAtOpen===JSON.stringify(store.route) && discoveryMode.value==='enhanced' && !selectingDestination.value && !routePreview.value && !routeModificationOpen.value && !poiInsertion.value && !autoComputeOpen.value && !store.transactionBusy
    const content = buildEnhancedPoiPopup(document,place,mode,(km,precision)=>displayDistance(km,precision)+' '+unitLabel.value,enhancedCheckpointScope.value,canModifyAtPoi(store.route),requestedMode=>{
      if (!current()) return
      const selection = enhancedModificationSelection(enhancedPlaces.value,key,requestedMode,store.route)
      if(selection)openRouteModification(selection)
    },()=>{if(current())showEnhancedPopup(key,false,'details')},{enabled:store.route.coordinates.length>=2,onSelect:()=>{if(current())openPoiInsertion(key)}})
    const position: [number,number] = [...place.facility.position]
    if (focus) map.easeTo({center:position,zoom:Math.max(map.getZoom(),16)})
    discoveryPopup = popup
    popup.setLngLat(position).setDOMContent(content).addTo(map)
    popup.on('close',()=>{if(discoveryPopup===popup){discoveryPopup=null;enhancedSelected.value=null}})
  }
  function handleEnhancedHit(point: maplibregl.Point, expand: boolean): boolean {
    if (!map || discoveryMode.value !== 'enhanced' || !map.getSource(enhancedSourceId)) return false
    const hit = map.queryRenderedFeatures(point,{layers:enhancedLayers})[0]
    if (!hit) return false
    // Consume even a stale marker during source replacement; never create a split.
    if (!map.isSourceLoaded(enhancedSourceId)) return true
    if (!hit.properties.cluster) {showEnhancedPopup(String(hit.properties.id),false,expand?'details':'actions');return true}
    if (expand && hit.geometry.type==='Point') {
      const source = map.getSource(enhancedSourceId) as GeoJSONSource
      const currentMap = map, revision = enhancedRevision
      const center = hit.geometry.coordinates as [number,number]
      closeDiscoveryPopup()
      void source.getClusterExpansionZoom(Number(hit.properties.cluster_id)).then(zoom=>{
        if (map===currentMap && revision===enhancedRevision && discoveryMode.value==='enhanced' && !selectingDestination.value && !routePreview.value) currentMap.easeTo({center,zoom})
      }).catch(()=>{/* Cluster may be invalidated during replacement. */})
    }
    return true
  }

  // Push current reactive route/checkpoint data into the existing MapLibre sources.
  function refreshMap() {
    if (!map || !mapReady.value) return
    const routeSource = map.getSource('route-line') as GeoJSONSource | undefined
    const cpSource = map.getSource('route-checkpoints') as GeoJSONSource | undefined
    const poiSource = map.getSource('rest-stop-discovery') as GeoJSONSource | undefined
    routeSource?.setData(routeGeoJson() as never)
    cpSource?.setData(checkpointGeoJson() as never)
    poiSource?.setData(discoveryGeoJson() as never)
    checkpointLabels.forEach((marker) => marker.remove())
    checkpointLabels = []
    for (const cp of store.route.checkpoints) {
      const label = document.createElement('span')
      label.textContent = `${Math.round(store.fromKm(cp.distanceKm))} ${unitLabel.value} · ${cp.name}`
      label.style.cssText = 'font: 600 11px Arial,sans-serif;color:white;text-shadow: -1px -1px 1px #142334,1px 1px 2px #142334;background:#142334cc;padding:2px 4px;border-radius:3px;white-space:nowrap;pointer-events:none;'
      const marker = new maplibregl.Marker({ element: label, anchor: 'top', offset: [0, 12] })
        .setLngLat(cp.coordinates ?? store.pointAt(cp.distanceKm)).addTo(map)
      checkpointLabels.push(marker)
    }
  }
  // Create the map once, then add route and checkpoint layers after its style loads.
  // Preserve the MapLibre attribution options and OpenStreetMap source attribution.
  function initMap() {
    if (!mapEl.value) return
    maplibregl.setWorkerUrl(maplibreWorkerUrl)
    console.info('[ERP MapLibre] Explicit worker URL', maplibreWorkerUrl)
    map = new maplibregl.Map({
      container: mapEl.value,
      style: {
        version: 8,
        sources: {
          osm: {
            type: 'raster',
            tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            tileSize: 256,
            attribution: '© OpenStreetMap contributors',
          },
        },
        layers: [{ id: 'osm', type: 'raster', source: 'osm' }],
      },
      center: store.route.coordinates[0],
      zoom: 8.5,
      attributionControl: {},
    })
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')
    map.on('error', (e) => {
      console.error('[ERP MapLibre]', e.error ?? e)

      if (String(e.error?.message || '').includes('tile')) {
        mapError.value =
          'Map tiles may be unavailable. Check your internet connection.'
      }
    })
    // Initialize overlays when the style is ready, without waiting for raster tiles.
    map.once('style.load', () => {
      console.info('[ERP MapLibre] Style loaded; initializing overlays')
      try {
        if (!map) return
        map.addSource('route-line', { type: 'geojson', data: routeGeoJson() as never })
        map.addLayer({
          id: 'route-casing',
          type: 'line',
          source: 'route-line',
          paint: { 'line-color': '#092b45', 'line-width': 9, 'line-opacity': 0.85 },
        })
        map.addLayer({
          id: 'route-stroke',
          type: 'line',
          source: 'route-line',
          paint: { 'line-color': '#168cf5', 'line-width': 5, 'line-opacity': 0.98 },
        })
        map.addSource('route-checkpoints', { type: 'geojson', data: checkpointGeoJson() as never })
        map.addLayer({
          id: 'checkpoint-circles',
          type: 'circle',
          source: 'route-checkpoints',
          paint: {
            'circle-radius': 9,
            'circle-color': [
              'match',
              ['get', 'type'],
              'rest',
              '#f59e0b',
              'aid_station',
              '#a78bfa',
              'finish',
              '#22c55e',
              '#38bdf8',
            ],
            'circle-stroke-width': 3,
            'circle-stroke-color': '#fff',
          },
        })
        map.addSource('rest-stop-discovery', { type: 'geojson', data: discoveryGeoJson() as never })
        map.addLayer({
          id: 'rest-stop-discovery-circles',
          type: 'circle',
          source: 'rest-stop-discovery',
          paint: {
            'circle-radius': 7,
            'circle-color': [
              'match', ['get', 'category'],
              'convenience', '#16a34a',
              'fuel', '#f97316',
              'food', '#a855f7',
              'restrooms', '#2563eb',
              'water', '#0891b2',
              '#64748b',
            ],
            'circle-stroke-width': 2,
            'circle-stroke-color': '#ffffff',
          },
        })
        map.addSource(enhancedSourceId, {type:'geojson',data:poiMapData(enhancedPlaces.value,enhancedCategory.value),cluster:true,clusterRadius:45,clusterMaxZoom:15})
        map.addLayer({id:'enhanced-poi-clusters',type:'circle',source:enhancedSourceId,filter:['has','point_count'],paint:{'circle-radius':18,'circle-color':'#17648a','circle-stroke-width':2,'circle-stroke-color':'#fff'}})
        map.addLayer({id:'enhanced-poi-points',type:'circle',source:enhancedSourceId,filter:['!', ['has','point_count']],paint:{'circle-radius':10,'circle-color':['get','color'],'circle-stroke-width':2,'circle-stroke-color':'#fff'}})
        map.on('render',syncEnhancedDecorations)
        map.addSource('route-modification-preview', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } })
        map.addLayer({ id: 'preview-affected', type: 'line', source: 'route-modification-preview', filter: ['==', ['get', 'role'], 'affected'], paint: { 'line-color': '#f2b34d', 'line-width': 7, 'line-dasharray': [2, 1] } }, 'checkpoint-circles')
        map.addLayer({ id: 'preview-candidate', type: 'line', source: 'route-modification-preview', filter: ['==', ['get', 'role'], 'candidate'], paint: { 'line-color': '#36d399', 'line-width': 5, 'line-dasharray': [2, 1] } }, 'checkpoint-circles')
        map.addLayer({ id: 'preview-markers', type: 'circle', source: 'route-modification-preview', filter: ['match', ['get', 'role'], ['anchor', 'destination'], true, false], paint: { 'circle-radius': 9, 'circle-color': ['match', ['get', 'role'], 'destination', '#36d399', '#168cf5'], 'circle-stroke-width': 2, 'circle-stroke-color': '#fff' } })

        map.on('click', (e) => {
          if (selectingDestination.value) { pickDestination(e.lngLat.lng, e.lngLat.lat); return }
          if (!map || routePreview.value || poiInsertion.value || store.route.coordinates.length < 2) return
          if (handleEnhancedHit(e.point,true)) return
          // Clicking a discovered place selects that marker; it must not also add a split.
          const discovered = map.queryRenderedFeatures(e.point, { layers: ['rest-stop-discovery-circles'] })[0]
          if (discovered) { showDiscoveryPopup(String(discovered.properties.id)); return }
          closeDiscoveryPopup()
          const hit = map.queryRenderedFeatures(e.point, { layers: ['checkpoint-circles'] })[0]
          if (hit) {
            const checkpoint = store.route.checkpoints.find((cp) => cp.id === hit.properties.id)
            if (checkpoint) editCheckpoint(checkpoint)
            return
          }
          if (!map.queryRenderedFeatures(e.point, { layers: ['route-stroke'] }).length) return
          const nearest = nearestPointOnLine(
            lineString(store.route.coordinates),
            [e.lngLat.lng, e.lngLat.lat],
            { units: 'kilometers' },
          )
          const km = Number(nearest.properties.location)
          requestCheckpoint('split', km, undefined, true)
        })
        map.on('contextmenu', (e) => {
          if (selectingDestination.value) { e.preventDefault(); e.originalEvent.preventDefault(); return }
          if (!map || routePreview.value || poiInsertion.value) return
          if (handleEnhancedHit(e.point,false)) {e.preventDefault();e.originalEvent.preventDefault();return}
          const discovered = map.queryRenderedFeatures(e.point, { layers: ['rest-stop-discovery-circles'] })[0]
          if (!discovered) return
          e.preventDefault()
          e.originalEvent.preventDefault()
          showDiscoveryPopup(String(discovered.properties.id))
        })
        const bounds = new maplibregl.LngLatBounds()
        store.route.coordinates.forEach((c) => bounds.extend(c))
        store.route.checkpoints.forEach((cp) => {
          if (cp.coordinates) bounds.extend(cp.coordinates)
        })
        map.resize()
        map.fitBounds(bounds, { padding: 55, duration: 0 })
        mapReady.value = true
        refreshPreview(!!(routePreview.value||poiPreview.value))
        if (pendingRouteFit) fitRoute()
        refreshMap()
        map.once('idle', () => {
          if (!map) return
          console.info('[ERP MapLibre] Render diagnostics', {
            routeLoaded: map.isSourceLoaded('route-line'),
            checkpointsLoaded: map.isSourceLoaded('route-checkpoints'),
            routeFeatures: map.queryRenderedFeatures({ layers: ['route-stroke'] }).length,
            checkpointFeatures: map.queryRenderedFeatures({ layers: ['checkpoint-circles'] }).length,
            labels: checkpointLabels.length,
          })
        })
        console.info('[ERP MapLibre] Overlays initialized', {
          routeCoordinates: store.route.coordinates.length,
          checkpoints: store.route.checkpoints.length,
          sources: ['route-line', 'route-checkpoints', 'rest-stop-discovery'].map((id) => ({ id, present: !!map?.getSource(id) })),
          layers: ['route-casing', 'route-stroke', 'checkpoint-circles', 'rest-stop-discovery-circles'].map((id) => ({ id, present: !!map?.getLayer(id) })),
        })
      } catch (error) {
        console.error('[ERP MapLibre] Overlay initialization failed', error)
        mapError.value = 'Map overlay initialization failed. See browser console.'
      }
    })

  }

  // Open the native file picker for importing a GPX file, unless a route is currently being uploaded.
  function openFilePicker() {
    if (uploadingRoute.value) return
    // Keep the native picker activation directly inside the button's click gesture.
    fileInput.value?.click()
  }

  // Import a selected GPX file, reading it into the route store and fitting the map to the new geometry.
  async function importSelected(e: Event) {
    const input = e.target as HTMLInputElement
    const file = input.files?.[0]
    // Clear immediately so choosing the same file again still triggers a change event.
    input.value = ''
    if (!file || uploadingRoute.value) return

    uploadingRoute.value = true
    store.error = ''
    store.setNotice(`Reading ${file.name}…`)
    try {
      await store.importFile(file)
      if (store.error) {
        store.setNotice(`Import failed for ${file.name}. See the error message.`)
        return
      }
      await nextTick()
      fitRoute()
    } catch (error) {
      store.error = error instanceof Error ? error.message : 'Unable to import this route.'
      store.setNotice(`Import failed for ${file.name}.`)
    } finally {
      uploadingRoute.value = false
    }
  }

  // Fit both the route line and any off-line imported waypoint coordinates.
  let pendingRouteFit = false
  function fitRoute() {
    pendingRouteFit = true
    if (!map || !mapReady.value || !store.route.coordinates.length || settingsOpen.value || helpOpen.value || myRoutesOpen.value || rideWithGpsOpen.value || !mapEl.value?.clientWidth || !mapEl.value?.clientHeight) return
    map.resize()
    pendingRouteFit = false
    const b = new maplibregl.LngLatBounds()
    store.route.coordinates.forEach((c) => b.extend(c))
    store.route.checkpoints.forEach((cp) => {
      if (cp.coordinates) b.extend(cp.coordinates)
    })
    map.fitBounds(b, { padding: 65, duration: 700 })
    refreshMap()
  }
  watch(
    () => store.route.coordinates,
    async () => {
      poiResults.value = []
      poiNotice.value = ''
      poiError.value = ''
      await nextTick()
      fitRoute()
    },
  )

  // Export the original route geometry; planning target edits do not reshape it.
  function exportGpx() {
    const content = makeGpx(
      store.route.name,
      store.route.coordinates,
      store.route.elevations,
      store.route.checkpoints,
      {
        targetDistanceKm: store.route.targetDistanceKm,
        timeLimitMinutes: store.route.timeLimitMinutes,
        averageSpeedKmh: store.route.averageSpeedKmh,
        speedMode: store.route.speedMode,
        distanceUnit: store.route.distanceUnit,
        startDate: store.route.startDate,
        startTime: store.route.startTime,
        clockFormat: store.route.clockFormat,
      },
    )
    const blob = new Blob([content], { type: 'application/gpx+xml' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${store.route.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.gpx`
    a.click()
    URL.revokeObjectURL(url)
    store.setNotice(
      `GPX export generated with ${store.route.checkpoints.length} checkpoints and planner settings.` + (store.route.planning ? ' GPX does not include Auto Compute constraints or the verified timeline; save to My Routes to retain those.' : ''),
    )
  }

  // Open the checkpoint editor with the specified checkpoint's data, preparing for editing.
  function editCheckpoint(cp: RouteCheckpoint) {
    creatingCheckpoint.value = false
    checkpointEditorError.value = ''
    creationPlace.value = null
    checkpointDraft.value = {
      ...cp,
      averageSpeedKmh: cp.averageSpeedKmh ?? store.route.averageSpeedKmh,
    }
    editorOpen.value = true
    store.error = ''
  }

  // Close the checkpoint editor, clearing any draft or error state.
  function closeEditor() {
    editorOpen.value = false
    checkpointEditorError.value = ''
    creationTypeEditable.value = false
    creatingCheckpoint.value = false
    creationPlace.value = null
    checkpointDraft.value = null
  }

  // Validate and persist the edited checkpoint, keeping Finish tied to target distance.
  function saveCheckpoint() {
    const draft = checkpointDraft.value
    if (!draft) return
    if (creatingCheckpoint.value) {
      if (creationDistance.value === "" || !Number.isFinite(Number(creationDistance.value))) { checkpointEditorError.value = "Enter a checkpoint distance."; return }
      // A preselected map occurrence retains its exact distance unless the rider changes the displayed value.
      if (Number(creationDistance.value) !== Number(displayDistance(draft.distanceKm, 2)))
        draft.distanceKm = store.toKm(Number(creationDistance.value))
      const place = creationPlace.value
      draft.coordinates = place && Math.abs(draft.distanceKm - place.distanceAlongRouteKm) < 0.001 ? [place.longitude, place.latitude] : undefined
      if (!draft.name.trim() || draft.distanceKm <= 0 || draft.distanceKm > store.distanceKm || draft.distanceKm >= store.route.targetDistanceKm || !Number.isFinite(draft.averageSpeedKmh) || (draft.averageSpeedKmh ?? 0) <= 0 || !Number.isFinite(draft.restDurationMinutes) || draft.restDurationMinutes < 0) { checkpointEditorError.value = "Enter a valid name, distance before Finish, speed and stop duration."; return }
      replacementCandidates.value = store.checkpointConflicts(draft.distanceKm)
      if (replacementCandidates.value.length) { checkpointWarning.value = "The proposed checkpoint is within the configured proximity threshold."; return }
      finishCreation()
      return
    }
    if (
      !draft.name.trim() ||
      !Number.isFinite(draft.distanceKm) ||
      draft.distanceKm < 0 ||
      (draft.type !== 'finish' && draft.distanceKm > store.distanceKm)
    ) {
      checkpointEditorError.value = `Enter a name and a distance between 0 and ${displayDistance(store.distanceKm)} ${unitLabel.value}.`
      return
    }
    if (
      !Number.isFinite(draft.restDurationMinutes) ||
      draft.restDurationMinutes < 0 ||
      !Number.isFinite(draft.averageSpeedKmh) ||
      (draft.averageSpeedKmh ?? 0) <= 0
    ) {
      checkpointEditorError.value = 'Enter a valid segment speed and a non-negative stop duration.'
      return
    }
    const updated = { ...draft, name: draft.name.trim() }
    if (updated.type === 'finish') updated.distanceKm = store.route.targetDistanceKm
    if (updated.type !== 'finish' && updated.distanceKm !== store.route.checkpoints.find(cp => cp.id === updated.id)?.distanceKm) updated.coordinates = undefined
    if (updated.type !== 'finish' && updated.distanceKm >= store.route.targetDistanceKm) { checkpointEditorError.value = 'Checkpoint must precede Finish.'; return }
    store.updateCheckpoint(updated)
    checkpointEditorError.value = ''
    store.setNotice(`${typeLabel(updated.type)} “${updated.name}” updated.`)
    closeEditor()
  }

  // Handle changing the checkpoint type in the editor, adjusting name and rest duration defaults as appropriate.
  function onCheckpointTypeChange(type: CheckpointType) {
    if (!checkpointDraft.value) return
    if (creatingCheckpoint.value) {
      if (!creationTypeEditable.value || type === 'finish') return
      const draft = checkpointDraft.value
      const oldType = draft.type
      if (draft.name === defaultCheckpointName(oldType)) draft.name = defaultCheckpointName(type)
      if (draft.restDurationMinutes === (oldType === 'split' ? 0 : 15)) draft.restDurationMinutes = type === 'split' ? 0 : 15
      draft.type = type
      return
    }
    checkpointDraft.value.type = type
    if (type === 'finish') {
      checkpointDraft.value.name = 'Finish'
      checkpointDraft.value.distanceKm = store.route.targetDistanceKm
    } else if (type === 'aid_station' && !checkpointDraft.value.name.toLowerCase().includes('aid'))
      checkpointDraft.value.name = 'Aid Station'
    else if (type === 'rest' && checkpointDraft.value.restDurationMinutes === 0)
      checkpointDraft.value.restDurationMinutes = 15
  }

  // Handle changing the distance unit in the settings, updating the store and triggering any necessary recalculations.
  function onUnitChange(unit: DistanceUnit) {
    store.setDistanceUnit(unit)
  }
  watch(
    () => [store.route.coordinates, store.route.checkpoints, store.route.distanceUnit],
    refreshMap,
    { deep: true },
  )
  
  // Keep the MapLibre instance mounted while Settings is open. Once the route
  // workspace is visible again, recalculate its dimensions so the map renders
  // correctly instead of retaining the zero-sized hidden layout.
  watch([settingsOpen, helpOpen, myRoutesOpen, rideWithGpsOpen], async ([isSettingsOpen, isHelpOpen, isMyRoutesOpen, isRideWithGpsOpen]) => {
    if (isSettingsOpen || isHelpOpen || isMyRoutesOpen || isRideWithGpsOpen) return
    await nextTick()
    window.requestAnimationFrame(() => {
      if (!map || !mapReady.value) return
      map.resize()
      if (pendingRouteFit) fitRoute()
      else refreshMap()
    })
  })
  // Track the map container rather than the window alone. Grid breakpoints,
  // orientation changes and a previously hidden workspace can resize it.
  // Preserve the current camera; fitting is still an explicit route action.
  let stopMapContainerObserver: (() => void) | undefined
  onMounted(() => {
    initMap()
    if (mapEl.value) {
      stopMapContainerObserver = observeMapContainer(mapEl.value, () => {
        if (!map) return
        map.resize()
        if (mapReady.value && pendingRouteFit) fitRoute()
      })
    }
    if (new URLSearchParams(window.location.search).has('rwgps')) void openRideWithGps()
  })
  onBeforeUnmount(() => {
    stopMapContainerObserver?.()
    enhancedRevision++; clearEnhancedDecorations(); stopDestinationSelection(); closeDiscoveryPopup(); previewLabels.forEach(marker => marker.remove()); map?.remove()
  })
</script>

<template>
  <div v-if="store.transactionBusy" role="status" style="position:fixed;top:0;left:0;right:0;z-index:9999;background:#172a3b;color:white;padding:12px;text-align:center">Saving route transaction…</div>
  <div class="app-shell" :inert="store.transactionBusy || undefined">
    <AutoComputeDialog v-if="autoComputeOpen" :route="store.route" :workspace-key="workspaceAccount ? 'rwgps:' + workspaceAccount.id : 'guest'" :apply-plan="store.applyAutoCompute" @close="autoComputeOpen = false" />
    <PoiInsertionDialog v-if="poiInsertion" :route="store.route" :selection="poiInsertion.selection" :available="poiInsertionAvailable" :format-distance="displayDistance" :unit="unitLabel" :map-ready="mapReady" :apply-stop="applyPoiStop" @preview="setPoiPreview" @visibility="setPreviewVisibility" @close="closePoiInsertion" />
    <RouteModificationDialog v-if="routeModificationOpen" :route="store.route" :places="modificationPlaces" :enhanced="discoveryMode === 'enhanced'" :discovery-radius-km="enhancedPoiRadiusMeters(settings.poiPreferences.radiusId) / 1000" :selection="routeModificationSelection" :format-distance="displayDistance" :unit="unitLabel" @close="closeRouteModification" @preview="setRoutePreview" @visibility="setPreviewVisibility" :map-ready="mapReady" :selecting-destination="selectingDestination" :selected-destination="selectedDestination" @apply="applyModification" @start-selection="startDestinationSelection" @stop-selection="stopDestinationSelection" />
    <div v-if="workspaceUnavailable" role="status" class="workspace-warning">Account identity unavailable. Guest workspace loaded; reload to retry before accessing account routes.</div>
    <div v-if="copyGuestOpen" class="modal-backdrop" @click.self="cancelCopyGuestRoutes" @keydown.esc.stop="cancelCopyGuestRoutes">
      <section class="confirmation-modal panel" role="alertdialog" aria-modal="true" aria-labelledby="copy-guest-title" aria-describedby="copy-guest-note" @keydown.tab.prevent="cycleCopyGuestFocus">
        <div class="modal-heading">
          <div><span class="section-label">MY ROUTES</span><h2 id="copy-guest-title">Copy Guest Routes?</h2><p>Copy the guest saved routes and active route into your connected account library.</p></div>
          <button class="modal-close" aria-label="Close copy guest routes dialog" @click="cancelCopyGuestRoutes">×</button>
        </div>
        <div class="confirmation-details"><p><strong>Destination:</strong> {{ workspaceAccount?.name }} · My Routes</p><p>Original guest routes will remain available in Guest.</p></div>
        <p id="copy-guest-note" class="confirmation-note">Copying again may create duplicate saved routes.</p>
        <div class="modal-actions">
          <button ref="copyGuestCancel" class="secondary-btn" @click="cancelCopyGuestRoutes">Cancel</button>
          <button class="primary-btn" @click="copyGuestRoutes">Copy Routes</button>
        </div>
      </section>
    </div>
    <div v-if="privacyOpen" class="modal-backdrop" @click.self="privacyOpen = false" @keydown.esc="privacyOpen = false"><section class="confirmation-modal panel" role="dialog" aria-modal="true" aria-label="Privacy notice"><h2>ERP privacy notice</h2><p>Ride with GPS handles your login. ERP uses shared application credentials on the server and an encrypted HTTP-only session cookie to access authorized routes. ERP does not collect your Ride with GPS password.</p><p>Active and saved routes are stored in this browser, separately by account or Guest. Disconnecting does not delete these routes. Browser storage is not encrypted by ERP; use separate browser profiles on shared computers. Export routes before clearing site data.</p><p>Map tiles are requested from OpenStreetMap; rest stop discovery sends location queries to the backend and its upstream services. Hosting and upstream services may process IP addresses and request metadata. No server route database is required.</p><button class="primary-btn" @click="privacyOpen = false">Close</button></section></div>
    <div v-if="demoWarningOpen" class="modal-backdrop" @click.self="cancelDemoRoute" @keydown.esc.stop="cancelDemoRoute" tabindex="-1">
      <section class="confirmation-modal panel" role="alertdialog" aria-modal="true" aria-labelledby="demo-warning-title" aria-describedby="demo-warning-note">
        <div class="modal-heading">
          <div><span class="section-label">ROUTE PLANNER</span><h2 id="demo-warning-title">Load Demo Route?</h2><p>This will replace your current active route.</p></div>
          <button class="modal-close" aria-label="Close Demo route warning" @click="cancelDemoRoute">×</button>
        </div>
        <div class="confirmation-details">
          <p><strong>Current route:</strong> {{ store.route.name }}</p>
          <p><strong>Distance:</strong> {{ displayDistance(store.route.distanceKm, 2) }} {{ unitLabel }}</p>
          <p><strong>Checkpoints:</strong> {{ store.route.checkpoints.length }}</p>
        </div>
        <p id="demo-warning-note" class="confirmation-note">Unsaved changes to the active route will be replaced. Save important work to My Routes or export GPX first. Existing saved routes and application settings will not be deleted.</p>
        <div class="modal-actions">
          <button ref="demoWarningCancel" class="secondary-btn" @click="cancelDemoRoute">Cancel</button>
          <button class="danger-btn" @click="confirmDemoRoute">Load Demo Route</button>
        </div>
      </section>
    </div>
    <div v-if="checkpointWarning" class="modal-backdrop" @click.self="dismissCheckpointWarning" @keydown.esc="dismissCheckpointWarning" tabindex="-1">
      <section class="confirmation-modal panel" role="alertdialog" aria-modal="true" aria-labelledby="checkpoint-warning-title">
        <div class="modal-heading"><h2 id="checkpoint-warning-title">Checkpoint warning</h2><button class="modal-close" aria-label="Close warning" @click="dismissCheckpointWarning">×</button></div>
        <p class="confirmation-note">{{ checkpointWarning }}</p>
        <div v-if="checkpointDraft" class="confirmation-details">
          <p>Proposed: {{ checkpointDraft.name }} ({{ typeLabel(checkpointDraft.type) }}) — {{ displayDistance(checkpointDraft.distanceKm, 2) }} {{ unitLabel }}</p>
          <p v-for="cp in replacementCandidates" :key="cp.id">Existing: {{ cp.name }} ({{ typeLabel(cp.type) }}) — {{ displayDistance(cp.distanceKm, 2) }} {{ unitLabel }}; separation {{ displayDistance(Math.abs(cp.distanceKm - checkpointDraft.distanceKm), 2) }} {{ unitLabel }}</p>
          <p>Threshold: {{ displayDistance(settings.duplicateCheckpointThresholdKm, 2) }} {{ unitLabel }}</p>
          <p v-if="replacementCandidates.length > 1 || replacementCandidates.some(cp => cp.type === 'finish')">Replacement unavailable: Finish is protected and all other conflicts must be resolved.</p>
        </div>
        <div class="modal-actions"><button class="secondary-btn" @click="cancelCreationWarning">Cancel</button><button class="secondary-btn" @click="dismissCheckpointWarning">Edit Location</button><button v-if="replacementCandidates.length === 1 && replacementCandidates[0].type !== 'finish'" class="primary-btn" @click="finishCreation(replacementCandidates[0].id)">Replace Existing Checkpoint</button></div>
      </section>
    </div>
    <div v-if="pendingRestStop" class="modal-backdrop" @click.self="cancelPendingRestStop" @keydown.esc="cancelPendingRestStop" tabindex="-1">
      <section class="confirmation-modal panel" role="dialog" aria-modal="true" aria-labelledby="rest-stop-warning-title">
        <div class="modal-heading">
          <div><span class="section-label">CHECKPOINT PROXIMITY</span><h2 id="rest-stop-warning-title">Rest Stop Near Existing Checkpoint</h2><p>This discovered place is very close to a checkpoint already on your route.</p></div>
          <button class="modal-close" aria-label="Close warning" @click="cancelPendingRestStop">×</button>
        </div>
        <div class="confirmation-details">
          <p><strong>Discovered Rest Stop:</strong> {{ pendingRestStop.place.name || poiCategoryLabels[pendingRestStop.place.category] }}</p>
          <p><strong>Nearby checkpoint:</strong> {{ pendingRestStop.checkpointName }}</p>
          <p><strong>Distance between checkpoints:</strong> {{ displayDistance(pendingRestStop.differenceKm, 2) }} {{ unitLabel }}</p>
          <p><strong>Warning threshold:</strong> {{ displayDistance(pendingRestStop.thresholdKm, 2) }} {{ unitLabel }}</p>
        </div>
        <p class="confirmation-note">Adding it may create two checkpoints at nearly the same accumulated route distance. Choose a different location. No checkpoint has been added.</p>
        <div class="modal-actions"><button class="secondary-btn" @click="cancelPendingRestStop">Cancel</button></div>
      </section>
    </div>

    <div v-if="pendingSaveRoute" class="modal-backdrop" @click.self="cancelPendingSaveRoute" @keydown.esc="cancelPendingSaveRoute" tabindex="-1">
      <section class="confirmation-modal panel" role="dialog" aria-modal="true" aria-labelledby="save-route-conflict-title">
        <div class="modal-heading">
          <div><span class="section-label">ROUTE LIBRARY</span><h2 id="save-route-conflict-title">A Route With This Name Already Exists</h2><p>“{{ pendingSaveRoute.name }}” is already saved in My Routes. How would you like to continue?</p></div>
          <button class="modal-close" aria-label="Close save options" :disabled="savingRoute" @click="cancelPendingSaveRoute">×</button>
        </div>
        <div class="confirmation-details">
          <p><strong>Existing route:</strong> {{ pendingSaveRoute.existing.route.name }}</p>
          <p><strong>Last saved:</strong> {{ new Date(pendingSaveRoute.existing.savedAt).toLocaleString() }}</p>
          <p><strong>Alternative name:</strong> {{ pendingSaveRoute.uniqueName }}</p>
        </div>
        <p class="confirmation-note">Overwrite replaces the saved route with your current route. Saving with a unique name keeps the existing route and creates a separate saved copy.</p>
        <div class="modal-actions modal-actions-wrap">
          <button class="secondary-btn" :disabled="savingRoute" @click="cancelPendingSaveRoute">Cancel</button>
          <button class="secondary-btn" :disabled="savingRoute" @click="confirmSaveWithUniqueName">Save as {{ pendingSaveRoute.uniqueName }}</button>
          <button class="primary-btn" :disabled="savingRoute" @click="confirmOverwriteSavedRoute">{{ savingRoute ? 'Saving…' : 'Overwrite Existing Route' }}</button>
        </div>
      </section>
    </div>

    <div v-if="pendingRenameRoute" class="modal-backdrop" @click.self="cancelRenameSavedRoute" @keydown.esc="cancelRenameSavedRoute" tabindex="-1">
      <section class="confirmation-modal panel" role="dialog" aria-modal="true" aria-labelledby="rename-route-title">
        <div class="modal-heading">
          <div><span class="section-label">ROUTE LIBRARY</span><h2 id="rename-route-title">Rename Saved Route</h2><p>Enter a new name for this route in My Routes.</p></div>
          <button class="modal-close" aria-label="Close rename dialog" :disabled="renamingSavedRoute" @click="cancelRenameSavedRoute">×</button>
        </div>
        <div class="confirmation-details rename-route-fields">
          <label for="rename-route-name">Route name</label>
          <input id="rename-route-name" v-model="pendingRenameRoute.name" type="text" maxlength="120" autocomplete="off" :disabled="renamingSavedRoute" @keyup.enter="confirmRenameSavedRoute" />
          <p class="rename-route-current"><strong>Current name:</strong> {{ pendingRenameRoute.entry.route.name }}</p>
        </div>
        <p v-if="renameSavedRouteError" class="saved-routes-error" role="alert">{{ renameSavedRouteError }}</p>
        <div class="modal-actions">
          <button class="secondary-btn" :disabled="renamingSavedRoute" @click="cancelRenameSavedRoute">Cancel</button>
          <button class="primary-btn" :disabled="renamingSavedRoute || !pendingRenameRoute.name.trim()" @click="confirmRenameSavedRoute">{{ renamingSavedRoute ? 'Saving…' : 'Save New Name' }}</button>
        </div>
      </section>
    </div>

    <div v-if="pendingDeleteRoute" class="modal-backdrop" @click.self="cancelDeleteSavedRoute" @keydown.esc="cancelDeleteSavedRoute" tabindex="-1">
      <section class="confirmation-modal panel" role="dialog" aria-modal="true" aria-labelledby="delete-route-title">
        <div class="modal-heading">
          <div><span class="section-label">ROUTE LIBRARY</span><h2 id="delete-route-title">Delete Saved Route?</h2><p>This will remove the saved browser copy of this route.</p></div>
          <button class="modal-close" aria-label="Close delete confirmation" :disabled="deletingSavedRoute" @click="cancelDeleteSavedRoute">×</button>
        </div>
        <div class="confirmation-details"><p><strong>Route:</strong> {{ pendingDeleteRoute.route.name }}</p><p><strong>Distance:</strong> {{ (pendingDeleteRoute.route.distanceUnit === 'mi' ? pendingDeleteRoute.route.distanceKm / KM_PER_MILE : pendingDeleteRoute.route.distanceKm).toFixed(1) }} {{ pendingDeleteRoute.route.distanceUnit }}</p><p><strong>Checkpoints:</strong> {{ pendingDeleteRoute.route.checkpoints.length }}</p></div>
        <p class="confirmation-note">This does not delete any GPX files you previously exported.</p>
        <p v-if="savedRoutesError" class="saved-routes-error" role="alert">{{ savedRoutesError }}</p>
        <div class="modal-actions"><button class="secondary-btn" :disabled="deletingSavedRoute" @click="cancelDeleteSavedRoute">Cancel</button><button class="danger-btn" :disabled="deletingSavedRoute" @click="confirmDeleteSavedRoute">{{ deletingSavedRoute ? 'Deleting…' : 'Delete Saved Route' }}</button></div>
      </section>
    </div>

    <header class="topbar">
      <button type="button" class="brand brand-about" title="About" aria-label="About Endurance Route Planner" aria-haspopup="dialog" @click="aboutOpen = true">
        <span class="brand-mark" aria-hidden="true">⌁</span>
        <span class="brand-text"><strong>ENDURANCE</strong><span>ROUTE PLANNER</span></span>
      </button>
      <nav>
        <a
          class="nav-action"
          :class="{ active: !settingsOpen && !helpOpen && !myRoutesOpen && !rideWithGpsOpen }"
          @click="openRoutePlanner"
          >⌖ Route Planner</a
        >
        <a class="nav-action" :class="{ active: myRoutesOpen }" @click="openMyRoutes">▤ My Routes</a>
        <a class="nav-action" :class="{ active: rideWithGpsOpen }" @click="openRideWithGps">↗ Ride with GPS</a>
        <a
          class="nav-action"
          :class="{ active: settingsOpen }"
          @click="openSettings"
          >⚙ Settings</a
        >
        <a
          class="nav-action"
          :class="{ active: helpOpen }"
          @click="openHelp"
          >? Help</a
        >
      </nav>
      <div class="profile">
        <span class="mode-pill">{{
          APPLICATION_MODE === 'local' ? 'LOCAL MODE' : 'HOSTED MODE'
        }}</span
        ><details ref="workspaceProfile" class="workspace-profile"><summary><span class="avatar" aria-hidden="true">{{ workspaceInitials }}</span><span class="workspace-profile-label"><strong>{{ workspaceAccount?.name || 'Guest' }}</strong><small :class="{ 'workspace-connected': rwgpsConnected }">{{ rwgpsConnected ? 'Connected' : workspaceAccount ? 'Reconnect required' : 'Guest workspace' }}</small></span><span class="workspace-chevron" aria-hidden="true"></span></summary><div class="workspace-menu panel"><button class="secondary-btn" @click="openRideWithGps">{{ workspaceAccount ? 'Ride with GPS account' : 'Connect to Ride with GPS' }}</button><button class="secondary-btn" @click="openMyRoutes">My Routes</button><button v-if="workspaceAccount" class="secondary-btn" :disabled="copyingGuest" @click="openCopyGuestRoutes">Copy guest routes</button><button v-if="rwgpsConnected" class="danger-btn" :disabled="rwgpsLoading || rwgpsImportingId !== null" @click="disconnectRideWithGps">Disconnect</button><button class="secondary-btn" @click="privacyOpen = true">Privacy notice</button><button v-if="workspaceUnavailable || (workspaceAccount && !rwgpsConnected)" class="secondary-btn" @click="reloadWorkspace()">Reload workspace</button></div></details>
      </div>
    </header>
    <main v-if="settingsOpen" class="settings-page">
      <section class="settings-panel panel">
        <div class="panel-heading">⚙ Application Settings</div>
        <p class="settings-description">
          Configure the default planning preferences used when creating or importing routes.
          These settings do not change routes that are already loaded.
        </p>

        <div class="settings-section">
          <h3>Distance and speed</h3>
          <label class="settings-row">
            <span>Default distance unit:</span>
            <select v-model="settings.defaultDistanceUnit">
              <option value="mi">Miles (mi)</option>
              <option value="km">Kilometres (km)</option>
            </select>
          </label>
          <label class="settings-row settings-row-with-note">
            <span>Duplicate checkpoint warning threshold ({{ settings.defaultDistanceUnit === 'mi' ? 'miles' : 'km' }}):</span>
            <input
              v-model.number="duplicateCheckpointThresholdDisplay"
              type="number"
              min="0"
              max="10"
              step="0.01"
            />
            <small>
              Warn when a discovered Rest Stop is this close to an existing checkpoint.
              Set to 0 to warn only at the exact same accumulated route distance.
            </small>
          </label>          
          <label class="settings-row settings-row-with-note">
            <span>Default average speed ({{ settings.defaultDistanceUnit === 'mi' ? 'mph' : 'km/h' }}):</span>
            <input
              v-model.number="settingsSpeedDisplay"
              type="number"
              min="0.1"
              max="100"
              step="0.01"
            />
            <small>Stored internally as {{ settings.defaultSpeedKmh.toFixed(2) }} km/h.</small>
          </label>
          <label class="settings-row">
            <span>Default speed planning method:</span>
            <select v-model="settings.defaultSpeedMode">
              <option value="overall">One overall average speed</option>
              <option value="split">Speed for each segment</option>
            </select>
          </label>
        </div>

        <div class="settings-section">
          <h3>Time display</h3>
          <label class="settings-row">
            <span>Default clock format:</span>
            <select v-model="settings.defaultClockFormat">
              <option value="12h">12-hour (AM / PM)</option>
              <option value="24h">24-hour</option>
            </select>
          </label>
        </div>

        <div class="settings-actions">
          <button class="secondary-btn" @click="settings.resetSettings()">Restore defaults</button>
          <button class="primary-btn" @click="settingsOpen = false">Done</button>
        </div>
      </section>
    </main>
    <main v-if="myRoutesOpen" class="my-routes-page">
      <section class="my-routes-panel panel">
        <div class="my-routes-heading">
          <div>
            <span class="section-label">ROUTE LIBRARY</span>
            <h1>My Routes</h1>
            <p>Routes saved in this browser. They remain available in both Local and Hosted modes.</p>
          </div>
          <span class="mode-pill">LOCAL STORAGE</span>
        </div>
        <div class="save-route-form">
          <label>Save current route to My Routes
            <input v-model="savedRouteName" :placeholder="store.route.name || 'Enter a route name'" @keyup.enter="saveCurrentRouteToLibrary" />
          </label>
          <button class="primary-btn" @click="saveCurrentRouteToLibrary">Save Current Route</button>
        </div>
        <p v-if="savedRoutesError" class="saved-routes-error">{{ savedRoutesError }}</p>
        <div class="saved-routes-toolbar">
          <h2>Saved locally <span>{{ savedLocalRoutes.length }}</span></h2>
          <button class="secondary-btn" @click="refreshSavedRoutes">↻ Refresh</button>
        </div>
        <p v-if="savedRoutesLoading" class="saved-routes-empty">Loading saved routes…</p>
        <div v-else-if="savedLocalRoutes.length === 0" class="saved-routes-empty">
          <strong>No saved routes yet</strong>
          <span>Open a route in the planner and select Save Current Route to add it to this library.</span>
        </div>
        <div v-else class="saved-route-list">
          <article v-for="entry in savedLocalRoutes" :key="entry.id" class="saved-route-card">
            <div class="saved-route-info">
              <h3>{{ entry.route.name }}</h3>
              <p>{{ (entry.route.distanceUnit === 'mi' ? entry.route.distanceKm / 1.609344 : entry.route.distanceKm).toFixed(1) }} {{ entry.route.distanceUnit }} · {{ entry.route.checkpoints.length }} checkpoints</p>
              <small>Saved {{ new Date(entry.savedAt).toLocaleString() }} · This browser</small>
            </div>
            <span class="saved-route-source">LOCAL</span>
            <div class="saved-route-actions">
              <button class="primary-btn" @click="openSavedRoute(entry)">Open</button>
              <button class="secondary-btn" @click="renameSavedRoute(entry)">Rename</button>
              <button class="secondary-btn" @click="duplicateSavedRoute(entry)">Duplicate</button>
              <button class="secondary-btn" @click="exportSavedRoute(entry)">Export GPX</button>
              <button class="danger-btn" @click="deleteSavedRoute(entry)">Delete</button>
            </div>
          </article>
        </div>
        <div class="my-routes-footer"><button class="secondary-btn" @click="openRoutePlanner">Back to Route Planner</button></div>
      </section>
    </main>
    <main v-if="rideWithGpsOpen" class="my-routes-page">
      <section class="my-routes-panel panel">
        <div class="my-routes-heading">
          <div>
            <span class="section-label">EXTERNAL ROUTE IMPORT</span>
            <h1>Ride with GPS</h1>
            <p>Connect your account to browse and import routes. Imported routes and planning data stay in this browser.</p>
          </div>
          <span class="mode-pill">IMPORT ONLY</span>
        </div>
        <div class="rwgps-privacy-note"><strong>Import-only in this planner.</strong> We only retrieve routes you authorize us to access. This application does not upload, edit, delete, or synchronize routes back to Ride with GPS. Ride with GPS may describe its OAuth permission as access to read and modify account content; this planner's integration only calls read and revoke operations.</div>
        <p v-if="rwgpsNotice" class="rwgps-success" role="status">{{ rwgpsNotice }}</p>
        <p v-if="rwgpsError" class="saved-routes-error" role="alert">{{ rwgpsError }}</p>
        <div v-if="!rwgpsConnected" class="rwgps-connect panel">
          <h2>Connect your Ride with GPS account</h2>
          <p>You will be redirected to Ride with GPS to sign in and approve access. Your Ride with GPS password is never entered into or stored by this planner.</p>
          <button class="primary-btn" :disabled="rwgpsLoading" @click="connectRideWithGps">{{ rwgpsLoading ? 'Connecting…' : 'Connect to Ride with GPS' }}</button>
          <p class="rwgps-small">An internet connection is required. Your imported routes remain stored locally in your browser.</p>
        </div>
        <div v-else>
          <div class="saved-routes-toolbar">
            <h2>{{ workspaceAccount?.name }} — Ride with GPS routes</h2>
            <div class="rwgps-toolbar-actions"><button class="secondary-btn" :disabled="rwgpsLoading" @click="loadRideWithGpsRoutes(rwgpsPage, true)">↻ Refresh</button><button class="danger-btn" :disabled="rwgpsLoading || rwgpsImportingId !== null" @click="disconnectRideWithGps">Disconnect</button></div>
          </div>
          <div class="rwgps-search">
            <label>Source <select v-model="rwgpsSource" :disabled="rwgpsLoading" @change="rwgpsVisibility = 'all'; loadRideWithGpsRoutes(1)"><option value="all">All routes</option><option value="account">Account</option><option value="pinned">Pinned</option></select></label>
            <label>Visibility <select v-model="rwgpsVisibility" :disabled="rwgpsLoading" @change="loadRideWithGpsRoutes(1)"><option value="all">All accessible</option><option v-for="v in rwgpsVisibilityOptions" :key="v" :value="v">{{ rwgpsVisibilityLabel(v) }}</option></select></label>
          </div>
          <form class="rwgps-search" @submit.prevent="importRwgpsDirect"><input v-model="rwgpsDirect" placeholder="Ride with GPS route URL or ID" aria-label="Ride with GPS route URL or ID"/><button class="secondary-btn" type="submit" :disabled="rwgpsLoading || rwgpsImportingId !== null">Import</button></form>
          <p v-for="warning in rwgpsWarnings" :key="warning" class="saved-routes-error" role="alert">{{ warning }}</p>
          <p v-if="!rwgpsLoading">{{ rwgpsCount }} matching routes{{ rwgpsWarnings.length ? ' (possibly incomplete)' : '' }}</p>
          <form class="rwgps-search" @submit.prevent="loadRideWithGpsRoutes(1)"><input v-model="rwgpsSearch" type="search" placeholder="Search your routes by name" /><button class="secondary-btn" type="submit" :disabled="rwgpsLoading">Search</button></form>
          <p v-if="rwgpsLoading" class="saved-routes-empty">Loading Ride with GPS routes…</p>
          <div v-else-if="rwgpsRoutes.length === 0" class="saved-routes-empty"><strong>No routes found</strong><span>Try another search or refresh your route list.</span></div>
          <div v-else class="saved-route-list">
            <article v-for="route in rwgpsRoutes" :key="route.id" class="saved-route-card">
              <div class="saved-route-info"><h3>{{ route.name }}</h3><p>{{ route.distance != null ? `${displayDistance(route.distance / 1000)} ${unitLabel}` : 'Distance unavailable' }}<span v-if="route.elevation_gain != null"> · {{ formatElevation(route.elevation_gain, unitLabel) }} elevation gain</span></p><small>Ride with GPS route #{{ route.id }} · {{ rwgpsVisibilityLabel(route.visibility) }} · {{ route.sources?.join(" / ") }}</small></div>
              <span class="saved-route-source">RWGPS</span>
              <div class="saved-route-actions"><button class="primary-btn" :disabled="rwgpsLoading || rwgpsImportingId !== null" @click="importRideWithGpsRoute(route.id)">{{ rwgpsImportingId === route.id ? 'Importing…' : 'Import into Route Planner' }}</button></div>
            </article>
          </div>
          <div class="rwgps-pagination"><label>Routes per page <select v-model.number="settings.rwgpsPageSize" :disabled="rwgpsLoading" @change="loadRideWithGpsRoutes(1)"><option v-for="size in [10,25,50,100]" :key="size" :value="size">{{ size }}</option></select></label><button class="secondary-btn" :disabled="rwgpsPage <= 1 || rwgpsLoading" @click="loadRideWithGpsRoutes(rwgpsPage - 1)">Previous</button><span>Page {{ rwgpsPage }} of {{ rwgpsPageCount }}</span><button class="secondary-btn" :disabled="rwgpsPage >= rwgpsPageCount || rwgpsLoading" @click="loadRideWithGpsRoutes(rwgpsPage + 1)">Next</button></div>
        </div>
        <div class="my-routes-footer"><button class="secondary-btn" @click="openRoutePlanner">Back to Route Planner</button></div>
      </section>
    </main>
    <HelpPage v-if="helpOpen" @planner="openRoutePlanner" @settings="openSettings" />
    <main v-show="!settingsOpen && !helpOpen && !myRoutesOpen && !rideWithGpsOpen" class="workspace">
      <aside class="sidebar panel">
        <div class="panel-heading">
          <span>⚙</span> Route configuration <small>{{ sourceLabel }}</small>
        </div>
        <label>Route name<input v-model="store.route.name" /></label>
        <div class="two-fields">
          <label
            >Target distance ({{ unitLabel }})<input
              v-model.number="targetDistanceDisplay"
              type="number"
              min="1"
              step="0.1" /></label
          ><label
            >Time limit (hours)<input
              v-model.number="timeLimitHours"
              type="number"
              min="0.1"
              max="48"
              step="0.5"
          /></label>
        </div>
        <div class="two-fields unit-speed-row">
          <label
            >Distance units<select
              :value="store.route.distanceUnit"
              @change="onUnitChange(($event.target as HTMLSelectElement).value as DistanceUnit)"
            >
              <option value="km">Kilometres (km)</option>
              <option value="mi">Miles (mi)</option>
            </select></label
          ><label
            >Speed planning<select v-model="store.route.speedMode">
              <option value="overall">One overall speed</option>
              <option value="split">Speed for each segment</option>
            </select></label
          >
        </div>
        <label
          >{{
            store.route.speedMode === 'split'
              ? 'Calculated overall average speed (incl. stops)'
              : 'Overall average riding speed'
          }}
          <div class="input-suffix">
            <input
              v-model.number="overallSpeedDisplay"
              type="number"
              min="0.1"
              max="100"
              step="0.1"
              :readonly="store.route.speedMode === 'split'"
            /><span>{{ speedLabel }}</span>
          </div></label
        >
        <div v-if="store.route.speedMode === 'split'" class="speed-summary">
          <span>Riding average (moving time)</span>
          <strong>{{ ridingSpeedDisplay }} {{ speedLabel }}</strong>
          <span>Elapsed average (incl. stops)</span>
          <strong>{{ elapsedSpeedDisplay }} {{ speedLabel }}</strong>
          <span>Total stoppage time</span>
          <strong>{{ formatDuration(store.restMinutes) }}</strong>
          <small
            >Set the segment speed and stop duration in each checkpoint editor. The overall average
            recalculates automatically.</small
          >
        </div>
        <p v-if="store.appliedSchedule" class="muted" role="status">Auto Compute applied · verified timeline. Clock labels use {{ store.appliedSchedule.startZoneId }}. Finish estimates use the actual track distance. Segment speeds are nominal; total stoppage includes {{ formatDuration(store.appliedSchedule.waitSec / 60) }} waiting.</p>
        <p v-else-if="store.route.appliedSchedule" class="muted" role="status">Previous Auto Compute schedule is no longer current. Showing manual estimates; calculate and apply again to refresh the verified timeline.</p>
        <div class="two-fields">
          <label>Ride start date<input v-model="store.route.startDate" type="date" /></label
          ><label>Ride start time<input v-model="store.route.startTime" type="time" /></label>
        </div>
        <label
          >Clock format<select v-model="store.route.clockFormat">
            <option value="12h">12-hour (AM / PM)</option>
            <option value="24h">24-hour</option>
          </select></label
        >
        <button type="button" class="primary-btn" style="width: 100%; margin-top: 12px" aria-haspopup="dialog" :disabled="store.route.coordinates.length < 2 || routeModificationOpen || !!poiInsertion" @click="autoComputeOpen = true">Auto Compute</button>
        <div class="section-label">IMPORT / LOAD ROUTE</div>
        <div class="import-actions">
          <button type="button" :disabled="uploadingRoute" @click="openFilePicker">
            <b>⇧</b>{{ uploadingRoute ? 'Importing…' : 'Upload GPX / TCX' }}</button
          ><button type="button" @click="openRideWithGps">
            <b>↗</b>Ride with GPS
          </button>
        </div>
        <input
          ref="fileInput"
          class="file-picker-input"
          type="file"
          accept=".gpx,.tcx,application/gpx+xml,application/xml,text/xml"
          aria-label="Choose a GPX or TCX route file"
          @change="importSelected"
        />
        <div v-if="uploadingRoute" class="upload-feedback" role="status" aria-live="polite">
          Reading route file and preparing the map…
        </div>
        <div v-else-if="store.error" class="upload-feedback upload-error" role="alert">
          {{ store.error }}
        </div>
        <CheckpointHelp :count="checkpointRows.length" />
        <div class="legend">
          <span><i class="dot split"></i> Split</span><span><i class="dot rest"></i> Rest stop</span
          ><span><i class="dot aid_station"></i> Aid station (A)</span>
        </div>
        <button type="button" class="checkpoint-list-toggle" :aria-expanded="checkpointListExpanded" aria-controls="checkpoint-list-body" @click="toggleCheckpointList">
          <span>{{ checkpointListExpanded ? 'Hide' : 'Show' }} checkpoint list ({{ checkpointRows.length }})</span>
          <span aria-hidden="true">{{ checkpointListExpanded ? '▴' : '▾' }}</span>
        </button>
        <div id="checkpoint-list-body" class="checkpoint-list" v-show="checkpointListExpanded">
          <div v-for="(cp, index) in checkpointRows" :key="cp.id" class="checkpoint-item">
            <span class="drag">⠿</span><i class="dot" :class="cp.type"></i>
            <div class="checkpoint-info">
              <strong>{{ cp.name }}</strong
              ><small
                >{{ displayDistance(scheduledDistance(cp)) }} {{ unitLabel }} · ETA
                {{ arrivalFor(cp) }}</small
              >
            </div>
            <button class="icon-btn" title="Edit checkpoint" @click="editCheckpoint(cp)">✎</button
            ><button
              class="icon-btn danger"
              title="Remove checkpoint"
              @click="store.removeCheckpoint(cp.id)"
              :disabled="cp.type === 'finish'"
            >
              ×
            </button>
          </div>
        </div>
        <div class="add-actions">
          <button @click="requestCheckpoint('split')">＋ Add split</button
          ><button @click="requestCheckpoint('rest')">＋ Rest stop</button
          ><button class="wide-action" @click="requestCheckpoint('aid_station')">
            ＋ Aid Station (A)
          </button>
        </div>
        <div class="hint">
          Tip: click the blue route line to add a checkpoint, or click an existing checkpoint to edit it.
        </div>
        <div class="sidebar-foot">
          <span>ROUTE GEOMETRY</span><strong>Preserve original roads</strong
          ><small>Relocate an existing checkpoint via a route detour.</small>
          <button type="button" class="primary-btn" style="width: 100%; margin-top: 10px" aria-haspopup="dialog" :disabled="store.route.coordinates.length < 2 || !!poiInsertion || !store.route.checkpoints.some(cp => cp.type !== 'finish')" @click="openRouteModification()">Modify Route</button>
        </div>
      </aside>

      <section class="center-column">
        <div class="map-panel panel">
          <div ref="mapEl" class="map-canvas"></div>
          <div v-if="!mapReady" class="map-loading">Loading route map…</div>
          <div class="map-tag">
            ⌖ {{ displayDistance(store.distanceKm) }} {{ unitLabel.toUpperCase() }} ROUTE
          </div>
          <div v-if="store.targetOutOfSync" class="map-sync-warning">
            <strong>⚠ Target / imported route mismatch</strong
            ><span
              >Target is {{ displayDistance(Math.abs(store.distanceSyncDifferenceKm)) }}
              {{ unitLabel }} {{ store.distanceSyncDifferenceKm > 0 ? 'longer' : 'shorter' }} than
              the imported route. The map still shows the original track.</span
            >
          </div>
          <div class="map-help">{{ selectingDestination ? 'SELECT DESTINATION · Click map to position the marker' : (poiPreview || routePreview) ? ((poiPreview?.result.calculation?.providerKind === 'test' || routePreview?.providerKind === 'test') ? 'TEST PREVIEW · Pan and zoom to inspect' : 'ROUTE PREVIEW · Pan and zoom to inspect') : 'Click route to add a checkpoint · Click a discovered place to modify route' }}</div>
        </div>
        <div id="route-preview-panel" v-show="routePreview || poiPreview || selectingDestination"></div>
        <div v-if="store.canUndoModification && store.undoKind === 'geometry'" class="panel route-undo-panel">
          <button type="button" class="route-undo-btn" :disabled="routeModificationOpen || store.transactionBusy || !!poiInsertion || autoComputeOpen"
            title="Restore the route to its state before the last modification"
            aria-describedby="route-undo-description" @click="undoModification">
            <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
            </svg>
            Undo route modification
          </button>
          <p id="route-undo-description" class="route-undo-description">Restore the route to its previous state.</p>
        </div>
        <div class="elevation-panel panel">
          <button type="button" class="panel-heading elevation-toggle" :aria-expanded="elevationExpanded" aria-controls="elevation-profile-body" @click="toggleElevation">
            <span>⌁ Elevation profile</span><span class="muted">{{ elevationExpanded ? 'Collapse' : 'Expand' }} {{ elevationExpanded ? '▴' : '▾' }}</span>
          </button>
          <div class="elevation-summary"><span>Gain <strong>{{ formatElevation(elevationGain, unitLabel) }}</strong></span><span>Loss <strong>{{ formatElevation(elevationSummary.loss, unitLabel) }}</strong></span><span>Min <strong>{{ formatElevation(elevationSummary.min, unitLabel) }}</strong></span><span>Max <strong>{{ formatElevation(elevationSummary.max, unitLabel) }}</strong></span></div>
          <div v-if="!elevationPath" class="empty-chart">Elevation data is not available in this route file.</div>
          <div v-else-if="store.route.elevations.some(v => v === null)" class="muted elevation-warning">Elevation incomplete — gain and loss are partial estimates.</div>
          <div id="elevation-profile-body" v-show="elevationExpanded">
          <div v-if="elevationPath" class="elevation-chart">
            <svg viewBox="0 0 1000 180" preserveAspectRatio="none" tabindex="0" aria-label="Elevation profile. Use arrow keys to inspect points." @pointermove="selectElevation" @pointerdown="selectElevation" @pointerleave="profileIndex = null" @keydown.left.prevent="stepElevation(-1)" @keydown.right.prevent="stepElevation(1)">
              <defs>
                <linearGradient id="elevFill" x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0%" stop-color="#36c98b" stop-opacity=".55" />
                  <stop offset="100%" stop-color="#36c98b" stop-opacity=".02" />
                </linearGradient>
              </defs>
              <title>Elevation: {{ formatElevation(elevationSummary.min, unitLabel) }} to {{ formatElevation(elevationSummary.max, unitLabel) }}</title>
              <path
                :d="elevationPath"
                fill="none"
                stroke="#4cdb9a"
                stroke-width="4"
                vector-effect="non-scaling-stroke"
              />
              <g v-if="profilePoint"><line :x1="profilePoint.x" :x2="profilePoint.x" y1="0" y2="180" stroke="currentColor" vector-effect="non-scaling-stroke"/><circle :cx="profilePoint.x" :cy="profilePoint.y" r="5" fill="#4cdb9a"/></g>
            </svg>
            <div class="chart-axis chart-inspection" aria-live="polite"><span v-if="profilePoint">{{ displayDistance(profilePoint.distance) }} {{ unitLabel }} · {{ formatElevation(profilePoint.value, unitLabel) }}</span><span v-else-if="profileIndex !== null">Elevation unavailable at this point</span><span v-else>Hover or use arrow keys to inspect elevation</span></div>
            <div class="chart-axis chart-distance">
              <span>0 {{ unitLabel }}</span
              ><span>{{ displayDistance(store.distanceKm * 0.25, 0) }} {{ unitLabel }}</span
              ><span>{{ displayDistance(store.distanceKm * 0.5, 0) }} {{ unitLabel }}</span
              ><span>{{ displayDistance(store.distanceKm * 0.75, 0) }} {{ unitLabel }}</span
              ><span>{{ displayDistance(store.distanceKm, 0) }} {{ unitLabel }}</span>
            </div>
          </div>
          </div>
        </div>
        <div v-if="store.canUndoModification && store.undoKind === 'planning'" class="panel route-undo-panel">
          <button type="button" class="route-undo-btn" :disabled="routeModificationOpen || store.transactionBusy || !!poiInsertion || autoComputeOpen"
            title="Restore the pacing plan from before Auto Compute"
            aria-describedby="planning-undo-description" @click="undoModification">
            <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
            </svg>
            Undo Auto Compute
          </button>
          <p id="planning-undo-description" class="route-undo-description">Restore the speeds, stop durations and pacing plan from before Auto Compute.</p>
        </div>
        <div class="table-panel panel">
          <div class="panel-heading checkpoint-table-heading">
            <span>Checkpoint details <span class="muted">{{ checkpointRows.length }} checkpoints</span></span>
            <button class="primary-btn print-open-btn" :disabled="checkpointRows.length === 0" @click="openPrintSetup">Print checkpoints</button>
          </div>
          <div class="table-scroll">
            <table>
              <thead>
                <tr>
                  <th colspan="2" class="checkpoint-group-header">CHECKPOINT</th>
                  <th rowspan="2">ACCUMULATED<br />DISTANCES</th>
                  <th rowspan="2">SEGMENT<br />SPEED</th>
                  <th rowspan="2">
                    {{ unitLabel === 'mi' ? 'MILES' : 'KILOMETERS' }}<br />TRAVELLED
                  </th>
                  <th rowspan="2">WEEK<br />DAY</th>
                  <th rowspan="2">EST.<br />ARRIVAL</th>
                  <th rowspan="2">STOP<br />TIME</th>
                  <th rowspan="2">EST.<br />DEPARTURE</th>
                  <th rowspan="2"></th>
                </tr>
                <tr>
                  <th>TYPE</th>
                  <th>NAME</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="cp in checkpointRows" :key="cp.id">
                  <td><i class="dot" :class="cp.type"></i></td>
                  <td>{{ cp.name }}</td>
                  <td>{{ displayDistance(scheduledDistance(cp)) }} {{ unitLabel }}</td>
                  <td>{{ segmentSpeedFor(cp) }}</td>
                  <td>{{ segmentDistanceDisplay(cp) }} {{ unitLabel }}</td>
                  <td>{{ dayFor(cp) }}</td>
                  <td>{{ arrivalFor(cp) }}</td>
                  <td>{{ cp.restDurationMinutes ? displayStopMinutes(cp.restDurationMinutes) + ' min' : '—' }}</td>
                  <td>{{ cp.type === 'finish' ? '—' : departureFor(cp) }}</td>
                  <td><button class="table-edit" @click="editCheckpoint(cp)">Edit</button></td>
                </tr>
                <tr v-if="checkpointRows.length === 0">
                  <td colspan="10" class="empty-checkpoints">
                    No checkpoints have been imported yet.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <aside class="right-column">
        <div class="summary-panel panel">
          <div class="panel-heading summary-heading">
            <span>Route summary</span
            ><span
              v-if="store.targetOutOfSync"
              class="summary-sync-warning"
              role="status"
              aria-live="polite"
              >⚠ Out of sync</span
            >
          </div>
          <div v-if="store.targetOutOfSync" class="summary-sync-detail">
            Target is {{ displayDistance(Math.abs(store.distanceSyncDifferenceKm)) }}
            {{ unitLabel }} {{ store.distanceSyncDifferenceKm > 0 ? 'longer' : 'shorter' }} than the
            imported route.
          </div>
          <div class="metric-grid">
            <div class="metric">
              <span>⌖</span
              ><strong
                >{{ displayDistance(store.distanceKm) }}<small> {{ unitLabel }}</small></strong
              ><label>ROUTE DISTANCE</label>
            </div>
            <div class="metric">
              <span>⌁</span><strong>{{ formatElevation(elevationGain, unitLabel) }}</strong
              ><label>ELEVATION GAIN</label>
            </div>
            <div class="metric">
              <span>◷</span><strong>{{ formatDuration(store.rideMinutes) }}</strong
              ><label>EST. RIDE TIME</label>
            </div>
            <div class="metric">
              <span>☕</span><strong>{{ formatDuration(store.restMinutes) }}</strong
              ><label>STOP TIME</label>
            </div>
          </div>
          <div class="total-time">
            <span>Estimated elapsed time</span
            ><strong>{{ formatDuration(store.totalMinutes) }}</strong>
          </div>
          <div class="validation" :class="store.withinConstraints ? 'valid' : 'invalid'">
            <span>{{ store.withinConstraints ? '✓' : '!' }}</span>
            <div>
              <strong>{{
                store.withinConstraints ? 'Plan meets limits' : 'Plan needs adjustment'
              }}</strong
              ><small>{{
                !store.distanceWithinTarget
                  ? 'Route is ' +
                    displayDistance(store.distanceKm - store.route.targetDistanceKm) +
                    ' ' +
                    unitLabel +
                    ' over target'
                  : store.onTime
                    ? formatDuration(store.remainingMinutes) + ' remaining time buffer'
                    : 'Exceeds cutoff by ' + formatDuration(-store.remainingMinutes)
              }}</small>
            </div>
          </div>
          <div class="limit-row">
            <span>Time limit</span
            ><strong>{{ formatDuration(store.route.timeLimitMinutes) }}</strong>
          </div>
          <div class="progress-track">
            <div
              :style="{
                width:
                  Math.min(100, (store.totalMinutes / store.route.timeLimitMinutes) * 100) + '%',
              }"
              :class="store.onTime ? 'progress-ok' : 'progress-bad'"
            ></div>
          </div>
        </div>
        <div class="poi-panel panel">
          <div class="panel-heading">⌖ Point of interest discovery <PoiDiscoveryHelp /></div>
          <label class="poi-mode-label"><span>Discovery mode</span>
            <select v-model="discoveryMode" :disabled="poiLoading">
              <option value="traditional">Traditional Rest Stops</option>
              <option value="enhanced">Enhanced POI Discovery</option>
            </select>
          </label>
          <PoiDiscoveryPanel v-if="discoveryMode === 'enhanced'" :route="store.route" :actual-distance-km="store.distanceKm" :selected-key="enhancedSelected" :map-ready="mapReady" @places="setEnhancedPlaces" @focus="key => showEnhancedPopup(key,true)" />
          <template v-else>
          <p>Find mapped places within the selected distance of your route.</p>
          <label class="poi-radius-label">Search radius
            <select v-model.number="poiRadiusMeters">
              <option v-for="radius in poiTraditionalRadiusOptions(unitLabel)" :key="radius.meters" :value="radius.meters">{{ radius.label }}</option>
            </select>
          </label>
          <div class="poi-options">
            <label v-for="option in poiCategoryOptions" :key="option.value">
              <input v-model="poiCategories" type="checkbox" :value="option.value" /> {{ option.label }}
            </label>
          </div>
          <button class="primary-btn poi-search-btn" :disabled="poiLoading || store.route.coordinates.length < 2" @click="searchRestStops">
            {{ poiLoading ? 'Searching…' : 'Find places along route' }}
          </button>
          <div v-if="poiError" class="poi-feedback poi-error">{{ poiError }}</div>
          <div v-else-if="poiNotice" class="poi-feedback">{{ poiNotice }}</div>
          <div v-if="poiResults.length" class="poi-results-heading">
            <strong>Places found</strong>
            <button class="text-action" @click="clearRestStopResults">Clear</button>
          </div>
          <div v-if="poiResults.length" class="poi-results-list">
            <article v-for="place in poiResults" :key="place.id" class="poi-result">
              <div class="poi-result-title">{{ place.name || 'Unnamed place' }}</div>
              <div class="poi-result-category">{{ poiCategoryLabels[place.category] }}</div>
              <div class="poi-result-meta">
                {{ displayDistance(place.distanceFromRouteKm, 2) }} {{ unitLabel }} from route ·
                {{ displayDistance(place.distanceAlongRouteKm, 1) }} {{ unitLabel }} along route
              </div>
              <div v-if="place.tags.opening_hours" class="poi-result-meta">Mapped hours: {{ place.tags.opening_hours }}</div>
              <button class="secondary-btn poi-add-btn" @click="addDiscoveredRestStop(place)">＋ Add as Rest Stop</button>
            </article>
          </div>
          <small class="integration-note">Place data comes from OpenStreetMap and may be incomplete or out of date. Route geometry is sent to the OpenStreetMap search service. Distances from the route are straight-line estimates, not road detours.</small>
          </template>
        </div>
      </aside>
    </main>
    <footer v-if="!settingsOpen && !helpOpen && !myRoutesOpen && !rideWithGpsOpen" class="bottom-bar">
      <div class="status"><span class="status-dot"></span>{{ store.error || store.notice }}</div>
      <div class="footer-actions">
        <button ref="demoTrigger" @click="loadDemoRoute">Load Demo route</button><button @click="fitRoute">◎ Fit route</button>
        ><button @click="exportGpx">⇩ Export GPX</button
        ><button
          class="primary-btn"
          @click="
            store.setNotice(
              store.withinConstraints
                ? 'Route validation passed. Distance and elapsed time are within configured limits.'
                : !store.distanceWithinTarget
                  ? 'Route validation failed: route exceeds the target distance.'
                  : 'Route validation failed: estimated elapsed time exceeds the configured limit.',
            )
          "
        >
          ✓ Validate route
        </button>
      </div>
    </footer>
    <div class="erp-version-footer">ERP · v{{ buildMetadata.version }}</div>
    <AboutDialog v-if="aboutOpen" @close="aboutOpen = false" />
    <div
      v-if="editorOpen && checkpointDraft && !checkpointWarning"
      class="modal-backdrop"
      @click.self="closeEditor"
      @keydown.esc="closeEditor"
    >
      <section
        class="checkpoint-modal panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="checkpoint-editor-title"
      >
        <div class="modal-heading">
          <div>
            <span class="section-label">ROUTE PLANNING</span>
            <h2 id="checkpoint-editor-title">{{ creatingCheckpoint ? "Add checkpoint" : "Edit checkpoint" }}</h2>
            <p>Configure every planning value for this checkpoint. Planning-only changes preserve course geometry. External routing is not enabled.</p>
          </div>
          <button class="modal-close" aria-label="Close editor" @click="closeEditor">×</button>
        </div>
        <div class="modal-grid">
          <label
            >Checkpoint type<select
              :value="checkpointDraft.type"
              :disabled="creatingCheckpoint && !creationTypeEditable"
              @change="
                onCheckpointTypeChange(($event.target as HTMLSelectElement).value as CheckpointType)
              "
            >
              <option value="split">Split</option>
              <option value="rest">Rest stop</option>
              <option value="aid_station">Aid Station (A)</option>
              <option v-if="!creatingCheckpoint" value="finish">Finish</option>
            </select></label
          >
          <label>Checkpoint name<input v-model="checkpointDraft.name" maxlength="80" /></label>
          <label
            >Distance from route start ({{ unitLabel }})<input
              v-if="!creatingCheckpoint"
              v-model.number="draftDistanceDisplay"
              type="number"
              min="0"
              :max="
                displayDistance(
                  checkpointDraft.type === 'finish'
                    ? store.route.targetDistanceKm
                    : store.distanceKm,
                  2,
                )
              "
              step="0.1"
              :disabled="checkpointDraft.type === 'finish'"
          /><input v-else v-model.number="creationDistance" type="number" min="0" step="0.01" placeholder="Enter distance" /></label>
          <label
            >Average speed for preceding segment ({{ speedLabel }})<input
              v-model.number="draftSpeedDisplay"
              type="number"
              min="0.1"
              max="100"
              step="0.1"
          /></label>
          <label
            >Stop duration (minutes)<input
              v-model.number="draftRestDisplay"
              type="number"
              min="0"
              max="1440"
              step="1"
          /></label>
          <div class="modal-field-note">
            <strong>How speed is applied</strong
            ><span
              >This speed applies from the previous checkpoint (or route start) to this checkpoint.
              Stop duration is added after arrival.</span
            >
          </div>
        </div>
        <div v-if="checkpointEditorError" class="modal-error">{{ checkpointEditorError }}</div>
        <div class="modal-actions">
          <button class="secondary-btn" @click="closeEditor">Cancel</button
          ><button class="primary-btn" @click="saveCheckpoint">{{ creatingCheckpoint ? "Add Checkpoint" : "Save checkpoint" }}</button>
        </div>
      </section>
    </div>
    <div v-if="mapError" class="toast">{{ mapError }}</div>
    <div v-if="printSetupOpen" class="modal-backdrop" @click.self="printSetupOpen = false">
      <section class="print-setup-modal panel" role="dialog" aria-modal="true" aria-labelledby="print-setup-title">
        <div class="modal-heading">
          <div><span class="section-label">CYCLING CHEAT SHEET</span><h2 id="print-setup-title">Print checkpoints</h2><p>All checkpoints are selected by default. Choose which checkpoints and information to include.</p></div>
          <button class="modal-close" aria-label="Close print setup" @click="printSetupOpen = false">×</button>
        </div>
        <div class="print-sheet-name-section">
          <label class="print-check-label"><input v-model="includePrintSheetName" type="checkbox" /> Include a sheet name</label>
          <input v-model="printSheetName" class="print-sheet-name-input" type="text" maxlength="80" placeholder="Enter a title for the printed sheet" :disabled="!includePrintSheetName" />
          <small class="muted">The title will appear at the top of the printed page.</small>
        </div>
        <div class="print-selection-actions">
          <label class="print-check-label"><input type="checkbox" :checked="allCheckpointsSelected" @change="toggleAllCheckpoints(($event.target as HTMLInputElement).checked)" /> Select all checkpoints</label>
          <span class="muted">{{ selectedPrintCheckpoints.length }} selected</span>
        </div>
        <div class="print-checkpoint-list">
          <label v-for="cp in checkpointRows" :key="cp.id" class="print-check-label">
            <input v-model="selectedCheckpointIds" type="checkbox" :value="cp.id" />
            <span>{{ cp.name }}</span><small>{{ displayDistance(scheduledDistance(cp)) }} {{ unitLabel }}</small>
          </label>
        </div>
        <div class="print-fields-section">
          <div class="print-fields-heading">
            <h3>Information to print</h3>
            <label class="print-check-label print-name-option">
              <input v-model="selectedPrintFields" type="checkbox" value="name" />
              Include checkpoint name
            </label>
          </div>
          <div class="print-fields-grid">
            <label v-for="field in printFieldOptions" :key="field.key" class="print-check-label">
              <input v-model="selectedPrintFields" type="checkbox" :value="field.key" />{{ field.label }}
            </label>
          </div>
          <small class="muted">Checkpoint names are off by default to keep the cheat sheet compact. Accumulated distance, estimated arrival and estimated departure are selected by default; Finish checkpoints show arrival only.</small>
        </div>
        <div class="modal-actions">
          <button class="secondary-btn" @click="printSetupOpen = false">Cancel</button>
          <button class="primary-btn" :disabled="selectedPrintCheckpoints.length === 0 || selectedPrintFields.length === 0" @click="printCheckpointCheatSheet">Print {{ selectedPrintCheckpoints.length }} checkpoints</button>
        </div>
      </section>
    </div>
    <section class="print-sheet" aria-hidden="true">
      <header v-if="includePrintSheetName && printSheetName.trim()" class="print-sheet-header"><strong>{{ printSheetName.trim() }}</strong><span>CHECKPOINT CHEAT SHEET</span></header>
      <article v-for="cp in selectedPrintCheckpoints" :key="cp.id" class="print-strip">
        <div class="print-strip-heading"><strong v-if="selectedPrintFields.includes('name')">{{ cp.name }}</strong><span>{{ typeLabel(cp.type) }}</span></div>
        <div class="print-strip-values">
          <div v-for="field in printFieldOptions.filter((item) => selectedPrintFields.includes(item.key) && item.key !== 'name' && (item.key !== 'departure' || cp.type !== 'finish'))" :key="field.key" class="print-strip-value">
            <span>{{ field.label }}</span>
            <strong v-if="field.key === 'distance'">{{ displayDistance(scheduledDistance(cp)) }} {{ unitLabel }}</strong>
            <strong v-else-if="field.key === 'arrival'">{{ arrivalFor(cp) }}</strong>
            <strong v-else-if="field.key === 'departure'">{{ departureFor(cp) }}</strong>
            <strong v-else-if="field.key === 'type'">{{ typeLabel(cp.type) }}</strong>
            <strong v-else-if="field.key === 'segmentSpeed'">{{ segmentSpeedFor(cp) }}</strong>
            <strong v-else-if="field.key === 'segmentDistance'">{{ segmentDistanceDisplay(cp) }} {{ unitLabel }}</strong>
            <strong v-else-if="field.key === 'weekday'">{{ dayFor(cp) }}</strong>
            <strong v-else-if="field.key === 'stop'">{{ cp.restDurationMinutes ? displayStopMinutes(cp.restDurationMinutes) + ' min' : '—' }}</strong>
          </div>
        </div>
      </article>
    </section>
  </div>
</template>


<style scoped>
/* Only the two working navigation destinations advertise clickability. */
.topbar nav .nav-action {
  cursor: pointer;
}

.settings-page {
  width: min(760px, calc(100% - 40px));
  margin: 32px auto;
  padding-bottom: 32px;
}



.settings-panel {
  display: grid;
  gap: 20px;
  padding: 24px;
}

.settings-description {
  margin: 0;
  color: var(--muted, #9aa8b7);
  line-height: 1.55;
}

.settings-section {
  display: grid;
  gap: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--border, #263748);
}

.settings-section h3 {
  margin: 0;
  font-size: 1rem;
}

.settings-section label {
  display: grid;
  gap: 7px;
}

.settings-section input,
.settings-section select {
  box-sizing: border-box;
  width: 100%;
  min-height: 40px;
}

.settings-section small {
  color: var(--muted, #9aa8b7);
}

.settings-actions {
  display: flex;
  justify-content: flex-end;
  gap: 12px;
  padding-top: 8px;
}

.poi-radius-label {
  display: grid;
  grid-template-columns: 1fr minmax(110px, 42%);
  align-items: center;
  gap: 10px;
}
.poi-radius-label select { min-width: 0; }
/* Give the long discovery mode names the full control width on narrow sidebars. */
.poi-mode-label { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
.poi-mode-label select { flex: 1 1 195px; min-width: 0; margin-top: 0; }
.poi-search-btn { width: 100%; }
.poi-feedback { margin-top: 8px; color: var(--muted, #9aa8b7); font-size: 0.82rem; line-height: 1.4; }
.poi-error { color: #f87171; }
.poi-results-heading { display: flex; align-items: center; justify-content: space-between; margin-top: 12px; }
.poi-results-list { display: grid; gap: 8px; max-height: 330px; overflow-y: auto; padding-right: 3px; }
.poi-result { display: grid; gap: 4px; padding: 10px; border: 1px solid var(--border, #263748); border-radius: 8px; }
.poi-result-title { font-size: 0.9rem; font-weight: 650; overflow-wrap: anywhere; }
.poi-result-category, .poi-result-meta { color: var(--muted, #9aa8b7); font-size: 0.76rem; line-height: 1.4; }
.poi-add-btn { justify-self: start; margin-top: 4px; }
.text-action { padding: 2px 4px; border: 0; background: transparent; color: var(--accent, #36c98b); cursor: pointer; }

/* Optional title for the printed checkpoint sheet */
.print-sheet-name-section { display: grid; gap: 8px; margin: 14px 0; }
.print-sheet-name-input { width: 100%; box-sizing: border-box; padding: 10px 12px; border: 1px solid var(--border-color, #cbd5e1); border-radius: 8px; font: inherit; }
.print-sheet-name-input:disabled { opacity: 0.55; cursor: not-allowed; }

/* Checkpoint print setup */
.checkpoint-table-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.print-open-btn {
  white-space: nowrap;
}
.checkpoint-select {
  width: 16px;
  height: 16px;
  accent-color: #16865b;
}
.print-sheet {
  display: none;
}
/* In-app confirmation panels for route actions */
.confirmation-modal {
  width: min(560px, calc(100vw - 32px));
  max-height: min(88vh, 760px);
  overflow-y: auto;
  padding: 24px;
}
.confirmation-details {
  display: grid;
  gap: 8px;
  margin: 18px 0;
  padding: 14px 16px;
  border: 1px solid var(--border, #263748);
  border-radius: 10px;
  background: var(--surface-raised, rgba(255,255,255,.025));
}
.confirmation-details p { margin: 0; line-height: 1.5; overflow-wrap: anywhere; }
.rename-route-fields { gap: 10px; }
.rename-route-fields label { color: var(--text, inherit); font-weight: 600; }
.rename-route-fields input {
  width: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 11px 12px;
  border: 1px solid var(--border, #263748);
  border-radius: 8px;
  color: var(--text, inherit);
  background: var(--surface, #102030);
  font: inherit;
}
.rename-route-fields input:focus { outline: 2px solid var(--accent, #168cf5); outline-offset: 1px; }
.rename-route-current { color: var(--muted, #9aa8b7); font-size: .92rem; }

.confirmation-note { color: var(--muted, #9aa8b7); line-height: 1.55; }
.modal-actions-wrap { flex-wrap: wrap; }
.modal-actions button:disabled { opacity: .6; cursor: not-allowed; }

.print-setup-modal {
  width: min(680px, calc(100vw - 32px));
  max-height: min(88vh, 900px);
  overflow-y: auto;
  padding: 24px;
}
.print-selection-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-bottom: 1px solid var(--border, #263748);
}
.print-checkpoint-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 16px;
  max-height: 220px;
  overflow-y: auto;
  padding: 12px 0;
}
.print-check-label {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  font-size: 0.9rem;
}
.print-check-label input {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  accent-color: #16865b;
}
.print-check-label span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.print-check-label small { margin-left: auto; white-space: nowrap; color: var(--muted, #9aa8b7); }
.print-fields-section {
  display: grid;
  gap: 12px;
  padding: 16px 0;
  border-top: 1px solid var(--border, #263748);
}
.print-fields-section h3 { margin: 0; font-size: 1rem; }
.print-fields-heading { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.print-name-option { margin-left: auto; white-space: nowrap; }
.print-fields-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 16px; }
@media (max-width: 560px) {
  .print-checkpoint-list, .print-fields-grid { grid-template-columns: 1fr; }
  .print-fields-heading { align-items: flex-start; flex-wrap: wrap; }
  .print-name-option { margin-left: 0; white-space: normal; }
  .checkpoint-table-heading { align-items: flex-start; flex-direction: column; }
}
@media print {
  @page { size: letter portrait; margin: 0.35in; }
  html, body { background: #fff !important; color: #000 !important; }
  .app-shell > :not(.print-sheet) { display: none !important; }
  .app-shell { display: block !important; width: 100% !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; background: #fff !important; }
  .print-sheet { display: block !important; color: #000 !important; font-family: Arial, Helvetica, sans-serif; }
  .print-sheet-header { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin-bottom: 12px; padding-bottom: 6px; border-bottom: 2px solid #000; font-size: 10pt; text-transform: uppercase; }
  .print-sheet-header span { font-size: 8pt; letter-spacing: 1px; }
  .print-strip { break-inside: avoid; page-break-inside: avoid; border: 1px dashed #555; margin: 0 0 8px; padding: 8px 10px; }
  .print-strip-heading { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; margin-bottom: 6px; }
  .print-strip-heading strong { font-size: 13pt; text-transform: uppercase; }
  .print-strip-heading span { font-size: 8pt; text-transform: uppercase; }
  .print-strip-values { display: flex; flex-wrap: wrap; gap: 8px 22px; }
  .print-strip-value { display: flex; flex-direction: column; gap: 2px; min-width: 1.15in; }
  .print-strip-value span { font-size: 7pt; font-weight: 700; text-transform: uppercase; letter-spacing: .3px; }
  .print-strip-value strong { font-size: 16pt; line-height: 1.1; }
}

@media (max-width: 560px) {
  .settings-page {
    width: calc(100% - 24px);
    margin: 16px auto;
  }


  .settings-panel {
    padding: 16px;
  }

  .settings-actions {
    flex-wrap: wrap;
  }
}
</style>
