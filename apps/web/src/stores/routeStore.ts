import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { along, length, lineString, nearestPointOnLine } from '@turf/turf'
import type { DistanceUnit, Position, RouteCheckpoint, RoutePlan } from '../types/route'
import { parseRouteFile } from '../services/routeFiles'
import { KM_PER_MILE } from '../config/appConfig'
import { prepareRouteApplication, prepareRouteUndo, type RouteUndo } from '../services/routeTransaction'
import type { ModificationDraft } from '../services/routeModificationDraft'
import { preparePoiInsertionApplication, type PoiInsertionDraft, type PoiInsertionResult } from '../services/poi/poiStopInsertion'
import type { CalculationResult } from '../services/routeCalculation'
import { consumePlanningApplication, currentAppliedSchedule, type PlanningApplication } from '../services/planning/planningApplication'
import { useAppSettingsStore } from './settingsStore'

/*
  Pinia store for the active route and its checkpoints.
  This is the single source of truth for the route state, including the geometry,
  distance, speed, and time calculations. The store is reactive and can be used
  in any component that needs to access or modify the route data.   
*/

// Illustrative southwest Austin loop; not road-routed or navigation-verified.
const demoCoordinates: Position[] = [
  [-97.887, 30.191],
  [-97.924, 30.192],
  [-97.963, 30.205],
  [-97.985, 30.235],
  [-97.970, 30.268],
  [-97.936, 30.275],
  [-97.899, 30.263],
  [-97.869, 30.241],
  [-97.858, 30.215],
  [-97.887, 30.191],
]
const DEMO_SPEED_KMH = 12 * KM_PER_MILE
const DEMO_TIME_LIMIT_MINUTES = 150
// Measure the sample route with Turf so demo calculations use the same geometry model as imports.
const DEMO_ROUTE_DISTANCE_KM = length(lineString(demoCoordinates), { units: 'kilometers' })
const localDateString = () => {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

// randomUUID() is only available in secure browser contexts in some browsers.
// Check for it, but keep imports working on local/LAN HTTP deployments too.
function createCheckpointId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
    const random = Math.floor(Math.random() * 16)
    const value = character === 'x' ? random : (random & 0x3) | 0x8
    return value.toString(16)
  })
}

export const useRouteStore = defineStore('route', () => {
  const settings = useAppSettingsStore()

  const route = ref<RoutePlan>({
    id: 'demo-route',
    name: 'Austin Hill Country Loop',
    source: 'demo',
    coordinates: demoCoordinates,
    elevations: demoCoordinates.map(
      (_, i) => 240 + Math.round(45 * Math.sin(i * Math.PI * 2 / (demoCoordinates.length - 1)) ** 2),
    ),
    distanceKm: DEMO_ROUTE_DISTANCE_KM,
    targetDistanceKm: DEMO_ROUTE_DISTANCE_KM,
    timeLimitMinutes: DEMO_TIME_LIMIT_MINUTES,
    averageSpeedKmh: DEMO_SPEED_KMH,
    speedMode: 'overall',
    distanceUnit: 'mi',
    startTime: '07:00',
    startDate: localDateString(),
    clockFormat: settings.defaultClockFormat,
    checkpoints: [
      {
        id: 'cp-1',
        type: 'split',
        name: 'Split 1',
        distanceKm: DEMO_ROUTE_DISTANCE_KM * 0.25,
        restDurationMinutes: 0,
        averageSpeedKmh: DEMO_SPEED_KMH,
      },
      {
        id: 'cp-2',
        type: 'rest',
        name: 'Rest Stop',
        distanceKm: DEMO_ROUTE_DISTANCE_KM * 0.50,
        restDurationMinutes: 10,
        averageSpeedKmh: DEMO_SPEED_KMH,
      },
      {
        id: 'cp-3',
        type: 'aid_station',
        name: 'Aid Station',
        distanceKm: DEMO_ROUTE_DISTANCE_KM * 0.75,
        restDurationMinutes: 5,
        averageSpeedKmh: DEMO_SPEED_KMH,
      },
      {
        id: 'cp-finish',
        type: 'finish',
        name: 'Finish',
        distanceKm: DEMO_ROUTE_DISTANCE_KM,
        restDurationMinutes: 0,
        averageSpeedKmh: DEMO_SPEED_KMH,
      },
    ],
  })
  const notice = ref('Demo route loaded. Import a GPX or TCX file to plan your own ride.')
  const error = ref('')
  const line = computed(() =>
    route.value.coordinates.length >= 2 ? lineString(route.value.coordinates) : null,
  )
  // Always derive route length from the actual line geometry; never from the editable target.
  const distanceKm = computed(() => (line.value ? length(line.value, { units: 'kilometers' }) : 0))
  const distanceSyncDifferenceKm = computed(() => route.value.targetDistanceKm - distanceKm.value)
  // Target distance is displayed/entered to 2 decimal places. Treat a value
  // that differs only by display rounding as synchronized.
  const targetDisplayToleranceKm = () =>
    0.005 * (route.value.distanceUnit === 'mi' ? KM_PER_MILE : 1)
  const targetOutOfSync = computed(
    () => Math.abs(distanceSyncDifferenceKm.value) > targetDisplayToleranceKm(),
  )
  const appliedSchedule = computed(() => currentAppliedSchedule(route.value))
  const orderedCheckpoints = computed(() => {
    if (!appliedSchedule.value) return [...route.value.checkpoints].sort((a, b) => a.distanceKm - b.distanceKm)
    const byId = new Map(route.value.checkpoints.map(c => [c.id,c]))
    return appliedSchedule.value.rows.map(row => byId.get(row.checkpointId)!)
  })
  // Build one row per checkpoint. Each row describes the leg from the previous
  // checkpoint to this one, with the speed selected for that leg.
  const segmentRows = computed(() => {
    if (appliedSchedule.value) return orderedCheckpoints.value.map((checkpoint, i) => {
      const row = appliedSchedule.value!.rows[i]
      return { checkpoint, segmentDistanceKm: row.lengthKm, speedKmh: row.nominalKmh, ridingMinutes: row.movingSec / 60 }
    })
    let previousKm = 0
    return orderedCheckpoints.value.map((cp) => {
      const segmentDistanceKm = Math.max(0, cp.distanceKm - previousKm)
      previousKm = cp.distanceKm
      const speedKmh =
        route.value.speedMode === 'split'
          ? cp.averageSpeedKmh && cp.averageSpeedKmh > 0
            ? cp.averageSpeedKmh
            : route.value.averageSpeedKmh
          : route.value.averageSpeedKmh
      return {
        checkpoint: cp,
        segmentDistanceKm,
        speedKmh,
        ridingMinutes: speedKmh > 0 ? (segmentDistanceKm / speedKmh) * 60 : 0,
      }
    })
  })
  const rideMinutes = computed(() => {
    if (appliedSchedule.value) return appliedSchedule.value.movingSec / 60
    const planned = segmentRows.value.reduce((sum, row) => sum + row.ridingMinutes, 0)
    const coveredKm = segmentRows.value.reduce((sum, row) => sum + row.segmentDistanceKm, 0)
    const remainingKm = Math.max(0, distanceKm.value - coveredKm)
    return (
      planned +
      (route.value.averageSpeedKmh > 0 ? (remainingKm / route.value.averageSpeedKmh) * 60 : 0)
    )
  })
  const restMinutes = computed(() =>
    appliedSchedule.value ? (appliedSchedule.value.restSec + appliedSchedule.value.waitSec) / 60 : route.value.checkpoints.reduce((sum, cp) => sum + Math.max(0, cp.restDurationMinutes), 0),
  )
  const totalMinutes = computed(() => rideMinutes.value + restMinutes.value)
  /** Elapsed average includes all planned checkpoint dwell time. */
  const elapsedAverageSpeedKmh = computed(() =>
    totalMinutes.value > 0 ? (appliedSchedule.value?.actualDistanceKm ?? route.value.targetDistanceKm) / (totalMinutes.value / 60) : 0,
  )
  /** Riding average excludes stop time and reflects the selected segment plan. */
  const ridingAverageSpeedKmh = computed(() =>
    rideMinutes.value > 0 ? (appliedSchedule.value?.actualDistanceKm ?? route.value.targetDistanceKm) / (rideMinutes.value / 60) : 0,
  )
  const onTime = computed(() => totalMinutes.value <= route.value.timeLimitMinutes)
  const distanceWithinTarget = computed(
    () =>
      distanceKm.value <=
      route.value.targetDistanceKm + (route.value.distanceUnit === 'mi' ? 0.5 * KM_PER_MILE : 0.5),
  )
  const withinConstraints = computed(() => onTime.value && distanceWithinTarget.value)
  const remainingMinutes = computed(() => route.value.timeLimitMinutes - totalMinutes.value)

  // Unit conversion happens at the store/UI boundary. Persisted route values
  // remain kilometres and km/h regardless of the selected display preference.
  function toKm(value: number, unit: DistanceUnit = route.value.distanceUnit) {
    return unit === 'mi' ? value * KM_PER_MILE : value
  }
  function fromKm(value: number, unit: DistanceUnit = route.value.distanceUnit) {
    return unit === 'mi' ? value / KM_PER_MILE : value
  }
  function speedToKmh(value: number, unit: DistanceUnit = route.value.distanceUnit) {
    return unit === 'mi' ? value * KM_PER_MILE : value
  }
  function speedFromKmh(value: number, unit: DistanceUnit = route.value.distanceUnit) {
    return unit === 'mi' ? value / KM_PER_MILE : value
  }
  function setDistanceUnit(unit: DistanceUnit) {
    route.value.distanceUnit = unit
  }
  function pointAt(km: number): Position {
    if (!line.value) return [0, 0]
    const bounded = Math.max(0, Math.min(km, distanceKm.value))
    return along(line.value, bounded, { units: 'kilometers' }).geometry.coordinates as Position
  }
  // Keep non-Finish checkpoints within the imported geometry and always anchor
  // the Finish checkpoint to the user-selected target distance.
  function normalizeCheckpoints() {
    route.value.checkpoints = route.value.checkpoints
      .map((cp) => ({
        ...cp,
        distanceKm:
          cp.type === 'finish'
            ? route.value.targetDistanceKm
            : Math.max(0, Math.min(cp.distanceKm, distanceKm.value)),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm)
    route.value.distanceKm = distanceKm.value
  }
  function setTargetDistanceKm(value: number) {
    if (!Number.isFinite(value) || value < 0) return
    // Replace the array and Finish object so every dependent Vue computed/view
    // (including the one-row checkpoint table) receives an explicit update.
    const targetValue =
      Math.abs(value - distanceKm.value) <= targetDisplayToleranceKm() ? distanceKm.value : value
    route.value.targetDistanceKm = targetValue
    const hasFinish = route.value.checkpoints.some((cp) => cp.type === 'finish')
    route.value.checkpoints = route.value.checkpoints.map((cp) =>
      cp.type === 'finish' ? { ...cp, distanceKm: targetValue } : cp,
    )
    if (!hasFinish) {
      const finish: RouteCheckpoint = {
        id: createCheckpointId(),
        type: 'finish',
        name: 'Finish',
        distanceKm: targetValue,
        restDurationMinutes: 0,
        averageSpeedKmh: route.value.averageSpeedKmh,
      }
      route.value.checkpoints = [...route.value.checkpoints, finish]
    }
    route.value.checkpoints.sort((a, b) => a.distanceKm - b.distanceKm)
  }
  function addCheckpoint(type: 'split' | 'rest' | 'aid_station', km = distanceKm.value * 0.5) {
    const count = route.value.checkpoints.filter((c) => c.type === type).length + 1
    const name =
      type === 'rest'
        ? `Rest Stop ${count}`
        : type === 'aid_station'
          ? `Aid Station ${count}`
          : `Split ${count}`

    const finishKm = route.value.checkpoints.find((cp) => cp.type === 'finish')?.distanceKm ?? route.value.targetDistanceKm
    if (!Number.isFinite(km) || km < 0 || km > distanceKm.value || km >= finishKm) {
      error.value = 'Checkpoint not added: select a location on the route before Finish.'
      return false
    }
    const insertionKm = km
    const thresholdKm = Math.max(0, settings.duplicateCheckpointThresholdKm)
    const nearby = route.value.checkpoints
      .map((cp) => ({ cp, differenceKm: Math.abs(cp.distanceKm - insertionKm) }))
      .filter((item) => item.differenceKm <= thresholdKm)
      .sort((a, b) => a.differenceKm - b.differenceKm)[0]
    if (nearby) {
      const unit = route.value.distanceUnit
      error.value = `Checkpoint not added: “${nearby.cp.name}” is ${fromKm(nearby.differenceKm).toFixed(2)} ${unit} away (warning threshold: ${fromKm(thresholdKm).toFixed(2)} ${unit}).`
      return false
    }
    error.value = ''

    // Each checkpoint's averageSpeedKmh describes the segment ending at
    // that checkpoint. Inherit the speed from the segment containing the
    // insertion point instead of resetting a newly inserted checkpoint to
    // the route-wide average. Use a strictly later checkpoint so an insert
    // exactly at an existing boundary inherits the following segment's
    // speed (the new checkpoint is appended after existing equal-distance
    // checkpoints by the stable distance sort).
    const orderedExisting = [...route.value.checkpoints].sort(
      (a, b) => a.distanceKm - b.distanceKm,
    )
    const segmentEnd =
      orderedExisting.find((checkpoint) => checkpoint.distanceKm > insertionKm) ??
      orderedExisting[orderedExisting.length - 1]
    const inheritedSpeedKmh =
      route.value.speedMode === 'split' &&
      segmentEnd?.averageSpeedKmh !== undefined &&
      segmentEnd.averageSpeedKmh > 0
        ? segmentEnd.averageSpeedKmh
        : route.value.averageSpeedKmh

    route.value.checkpoints.push({
      id: createCheckpointId(),
      type,
      name,
      distanceKm: insertionKm,
      restDurationMinutes: type === 'rest' || type === 'aid_station' ? 15 : 0,
      averageSpeedKmh: inheritedSpeedKmh,
    })
    normalizeCheckpoints()
    return true
  }
  function checkpointConflicts(km: number, excludeId?: string) {
    return route.value.checkpoints.filter(cp => cp.id !== excludeId && Math.abs(cp.distanceKm - km) <= Math.max(0, settings.duplicateCheckpointThresholdKm)).sort((a,b) => Math.abs(a.distanceKm-km)-Math.abs(b.distanceKm-km))
  }
  function commitCheckpoint(draft: RouteCheckpoint, replaceId?: string) {
    const finishKm = route.value.checkpoints.find(cp => cp.type === 'finish')?.distanceKm ?? route.value.targetDistanceKm
    if (draft.type === 'finish' || !draft.name.trim() || !Number.isFinite(draft.distanceKm) || draft.distanceKm <= 0 || draft.distanceKm > distanceKm.value || draft.distanceKm >= finishKm || !Number.isFinite(draft.averageSpeedKmh) || (draft.averageSpeedKmh ?? 0) <= 0 || !Number.isFinite(draft.restDurationMinutes) || draft.restDurationMinutes < 0) {
      error.value = 'Enter a valid name, distance before Finish, positive speed and non-negative stop duration.'
      return false
    }
    const conflicts = checkpointConflicts(draft.distanceKm)
    if (replaceId && (conflicts.length !== 1 || conflicts[0].id !== replaceId || conflicts[0].type === 'finish')) {
      error.value = 'Replacement is no longer valid or would leave another proximity conflict.'
      return false
    }
    if (!replaceId && conflicts.length) { error.value = 'Checkpoint proximity conflict.'; return false }
    const next = { ...draft, name: draft.name.trim(), id: replaceId ?? createCheckpointId() }
    route.value.checkpoints = replaceId ? route.value.checkpoints.map(cp => cp.id === replaceId ? next : cp) : [...route.value.checkpoints, next]
    normalizeCheckpoints()
    error.value = ''
    return true
  }
  function removeCheckpoint(id: string) {
    if (route.value.checkpoints.some(c => c.id === id && c.type === 'finish')) return
    route.value.checkpoints = route.value.checkpoints.filter((c) => c.id !== id)
  }
  function updateCheckpoint(cp: RouteCheckpoint) {
    const i = route.value.checkpoints.findIndex((c) => c.id === cp.id)
    if (i >= 0) route.value.checkpoints[i] = { ...cp }
    normalizeCheckpoints()
  }
  // Parse a GPX/TCX file, retain its original geometry and waypoint labels,
  // then replace the active route and its checkpoints as one reactive update.
  async function importFile(file: File) {
    error.value = ''
    try {
      const parsed = await parseRouteFile(file)
      if (parsed.coordinates.length < 2)
        throw new Error('The file contains fewer than two usable track points.')
      const importedDistance = length(lineString(parsed.coordinates), { units: 'kilometers' })
      // Build imported checkpoints before replacing the route. This includes
      // every supported stop waypoint from the file, plus a single Finish.
      const importedAverageSpeedKmh =
        parsed.plannerSettings?.averageSpeedKmh ?? settings.defaultSpeedKmh
      const importedLine = lineString(parsed.coordinates)
      const waypointCheckpoints: RouteCheckpoint[] = parsed.waypoints.map((waypoint, index) => {
        const snapped = nearestPointOnLine(importedLine, waypoint.coordinates, {
          units: 'kilometers',
        })
        const snappedLocation = Number(snapped.properties.location)
        const distanceKm = Number.isFinite(snappedLocation)
          ? Math.max(0, Math.min(importedDistance, snappedLocation))
          : 0
        const type = waypoint.category
        return {
          id: createCheckpointId(),
          type: waypoint.checkpointType ?? type,
          name: waypoint.name || `${type === 'rest' ? 'Rest Stop' : 'Aid Station'} ${index + 1}`,
          distanceKm: Number.isFinite(waypoint.distanceKm)
            ? waypoint.checkpointType === 'finish'
              ? Math.max(0, waypoint.distanceKm!)
              : Math.max(0, Math.min(importedDistance, waypoint.distanceKm!))
            : distanceKm,
          restDurationMinutes: waypoint.restDurationMinutes ?? (type === 'rest' ? 15 : 0),
          averageSpeedKmh: waypoint.averageSpeedKmh ?? importedAverageSpeedKmh,
          coordinates: waypoint.coordinates,
        }
      })
      const importedFinish = waypointCheckpoints.find((cp) => cp.type === 'finish')
      const checkpoints: RouteCheckpoint[] = [
        ...waypointCheckpoints.filter((cp) => cp.type !== 'finish'),
        importedFinish ?? {
          id: createCheckpointId(),
          type: 'finish' as const,
          name: 'Finish',
          distanceKm: parsed.plannerSettings?.targetDistanceKm ?? importedDistance,
          restDurationMinutes: 0,
          averageSpeedKmh: settings.defaultSpeedKmh,
        },
      ].sort((a, b) => a.distanceKm - b.distanceKm)

      // Replace the complete route object in one reactive assignment. This
      // guarantees the sidebar and checkpoint table see the new checkpoint
      // collection rather than retaining stale rows from the previous route.
      route.value = {
        ...route.value,
        name: parsed.name,
        source: parsed.source,
        coordinates: parsed.coordinates,
        elevations: parsed.elevations,
        distanceKm: importedDistance,
        targetDistanceKm:
          parsed.plannerSettings?.targetDistanceKm ??
          importedFinish?.distanceKm ??
          importedDistance,
        averageSpeedKmh: importedAverageSpeedKmh,
        timeLimitMinutes:
          parsed.plannerSettings?.timeLimitMinutes ??
          (importedDistance / importedAverageSpeedKmh) * 60,
        speedMode: parsed.plannerSettings?.speedMode ?? settings.defaultSpeedMode,
        distanceUnit: parsed.plannerSettings?.distanceUnit ?? settings.defaultDistanceUnit,
        startDate: parsed.plannerSettings?.startDate ?? route.value.startDate,
        startTime: parsed.plannerSettings?.startTime ?? route.value.startTime,
        clockFormat: parsed.plannerSettings?.clockFormat ?? settings.defaultClockFormat,
        checkpoints,
      }
      const importedDisplayDistance = fromKm(importedDistance).toFixed(2)
      const estimatedHours = (importedDistance / route.value.averageSpeedKmh).toFixed(2)
      const restored = parsed.plannerSettings ? ' · planner settings restored' : ''
      notice.value = `Imported ${file.name} · ${importedDisplayDistance} ${route.value.distanceUnit} · estimated ${estimatedHours} hours · ${waypointCheckpoints.length} waypoint${waypointCheckpoints.length === 1 ? '' : 's'} added as checkpoints${restored}.`
    } catch (e) {
      error.value = e instanceof Error ? e.message : 'Unable to import this route.'
    }
  }
  const undoSnapshot = ref<(RouteUndo & {kind?: 'planning'}) | null>(null)
  const undoKind = computed(() => undoSnapshot.value?.kind ?? 'geometry')
  const canUndoModification = computed(() => !!undoSnapshot.value && JSON.stringify(route.value) === undoSnapshot.value.after)
  watch(route, (next,previous) => { if (undoSnapshot.value && (next!==previous || !canUndoModification.value)) undoSnapshot.value = null }, { deep: true, flush: 'sync' })
  type Commit = (before: string, next: RoutePlan, publish: () => void) => Promise<void>
  let commit: Commit | undefined
  let transactionWorkspace = 'guest'
  const transactionBusy = ref(false)
  function configureTransaction(value: Commit, workspaceKey = 'guest') { commit = value; transactionWorkspace = workspaceKey; undoSnapshot.value = null }
  async function applyRouteModification(draft: ModificationDraft, result: CalculationResult) {
    if (!commit || transactionBusy.value) throw new Error('Route persistence unavailable or busy.')
    const prepared = prepareRouteApplication(route.value, draft, result)
    transactionBusy.value = true
    try { await commit(prepared.undo.before, prepared.route, () => {
      route.value = prepared.route
      undoSnapshot.value = prepared.undo
    }); error.value = ''; notice.value = 'Route modification applied and saved.' }
    finally { transactionBusy.value = false }
  }
  async function applyPoiInsertion(draft: PoiInsertionDraft, result: PoiInsertionResult, workspaceKey: string) {
    if (!commit || transactionBusy.value) throw new Error('Route persistence unavailable or busy.')
    if (workspaceKey !== transactionWorkspace) throw new Error('Workspace changed; calculate again.')
    const prepared = preparePoiInsertionApplication(route.value, draft, result)
    transactionBusy.value = true
    try { await commit(prepared.undo.before, prepared.route, () => {
      route.value = prepared.route
      undoSnapshot.value = prepared.undo
    }); error.value = ''; notice.value = 'New POI checkpoint added and saved.' }
    finally { transactionBusy.value = false }
  }
  async function applyAutoCompute(application: PlanningApplication) {
    if (!commit || transactionBusy.value) throw new Error('Route persistence unavailable or busy.')
    const next = consumePlanningApplication(application, route.value, transactionWorkspace)
    const undo = {before: application.before, after: JSON.stringify(next), kind: 'planning' as const}
    transactionBusy.value = true
    try { await commit(undo.before, next, () => {
      route.value = next
      undoSnapshot.value = undo
    }); error.value = ''; notice.value = 'Auto Compute pacing plan applied and saved.' }
    finally { transactionBusy.value = false }
  }
  async function undoRouteModification() {
    if (!commit || transactionBusy.value) throw new Error('Route persistence unavailable or busy.')
    if (!undoSnapshot.value) throw new Error('No route modification to undo.')
    const original = prepareRouteUndo(route.value, undoSnapshot.value)
    transactionBusy.value = true
    try { await commit(undoSnapshot.value.after, original, () => {
      route.value = original
      undoSnapshot.value = null
    }); error.value = ''; notice.value = 'Original route restored and saved.' }
    finally { transactionBusy.value = false }
  }
  function setNotice(message: string) {
    notice.value = message
  }
  return {
    route,
    canUndoModification,
    undoKind,
    appliedSchedule,
    applyAutoCompute,
    configureTransaction,
    transactionBusy,
    applyRouteModification,
    applyPoiInsertion,
    undoRouteModification,
    notice,
    error,
    line,
    distanceKm,
    distanceSyncDifferenceKm,
    targetOutOfSync,
    setTargetDistanceKm,
    orderedCheckpoints,
    segmentRows,
    rideMinutes,
    restMinutes,
    totalMinutes,
    elapsedAverageSpeedKmh,
    ridingAverageSpeedKmh,
    onTime,
    distanceWithinTarget,
    withinConstraints,
    remainingMinutes,
    toKm,
    fromKm,
    speedToKmh,
    speedFromKmh,
    setDistanceUnit,
    pointAt,
    addCheckpoint,
    checkpointConflicts,
    commitCheckpoint,
    removeCheckpoint,
    updateCheckpoint,
    importFile,
    setNotice,
  }
})
