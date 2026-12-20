import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { defaultPoiPreferences, restorePoiPreferences, validatePoiPreferences, withPoiPreset, withPoiSelection, withPoiEntity, withPoiCategory, withAllPoiEntities, withPoiRadius, withPoiLabels, type PoiPreferencesV1, type PresetId, type EntityId, type CategoryId, type StandardRadiusId } from '@endurance-route-planner/shared'
import type { ClockFormat, DistanceUnit, SpeedMode } from '../types/route'

const STORAGE_KEY = 'endurance-route-planner:app-settings:v1'

const DEFAULTS = {
  rwgpsPageSize: 25,
  defaultDistanceUnit: 'mi' as DistanceUnit,
  defaultSpeedMode: 'overall' as SpeedMode,
  defaultSpeedKmh: 20,
  defaultClockFormat: '12h' as ClockFormat,
  // 0.1 miles, stored canonically in kilometres.
  duplicateCheckpointThresholdKm: 0.1609344,
  poiPreferences: defaultPoiPreferences(),
}

interface StoredSettings {
  rwgpsPageSize: number
  defaultDistanceUnit: DistanceUnit
  defaultSpeedMode: SpeedMode
  defaultSpeedKmh: number
  defaultClockFormat: ClockFormat
  duplicateCheckpointThresholdKm: number
  poiPreferences: PoiPreferencesV1
}

// Load the application settings from local storage, falling back to defaults if unavailable or invalid.
function loadSettings(): StoredSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULTS }

  try {
    const saved: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null')
    if (!saved || typeof saved !== 'object') return { ...DEFAULTS }

    const value = saved as Record<string, unknown>
    return {
      rwgpsPageSize: typeof value.rwgpsPageSize === "number" && [10,25,50,100].includes(value.rwgpsPageSize) ? value.rwgpsPageSize : 25,
      defaultDistanceUnit:
        value.defaultDistanceUnit === 'km' || value.defaultDistanceUnit === 'mi'
          ? value.defaultDistanceUnit
          : DEFAULTS.defaultDistanceUnit,
      defaultSpeedMode:
        value.defaultSpeedMode === 'overall' || value.defaultSpeedMode === 'split'
          ? value.defaultSpeedMode
          : DEFAULTS.defaultSpeedMode,
      defaultSpeedKmh:
        typeof value.defaultSpeedKmh === 'number' &&
        Number.isFinite(value.defaultSpeedKmh) &&
        value.defaultSpeedKmh > 0
          ? value.defaultSpeedKmh
          : DEFAULTS.defaultSpeedKmh,
      defaultClockFormat:
        value.defaultClockFormat === '12h' || value.defaultClockFormat === '24h'
          ? value.defaultClockFormat
          : DEFAULTS.defaultClockFormat,
      duplicateCheckpointThresholdKm:
        typeof value.duplicateCheckpointThresholdKm === 'number' &&
        Number.isFinite(value.duplicateCheckpointThresholdKm) &&
        value.duplicateCheckpointThresholdKm >= 0 &&
        value.duplicateCheckpointThresholdKm <= 10
          ? value.duplicateCheckpointThresholdKm
          : DEFAULTS.duplicateCheckpointThresholdKm,
      poiPreferences: restorePoiPreferences(value.poiPreferences),
    }
  } catch {
    return { ...DEFAULTS }
  }
}

// The application settings store manages user preferences for distance units,
// speed modes, clock formats, and other related settings. It persists these
// settings in local storage and provides reactive properties for use throughout the application. 
export const useAppSettingsStore = defineStore('appSettings', () => {
  const initial = loadSettings()

  const rwgpsPageSize = ref(initial.rwgpsPageSize)
  const defaultDistanceUnit = ref<DistanceUnit>(initial.defaultDistanceUnit)
  const defaultSpeedMode = ref<SpeedMode>(initial.defaultSpeedMode)
  const defaultSpeedKmh = ref(initial.defaultSpeedKmh)
  const defaultClockFormat = ref<ClockFormat>(initial.defaultClockFormat)
  const duplicateCheckpointThresholdKm = ref(initial.duplicateCheckpointThresholdKm)

  // Immutable replacement is the only mutation path; UI gets a read-only view.
  const poiState = shallowRef(initial.poiPreferences)
  const poiPreferences = computed(() => poiState.value)
  function setPoiPreferences(value: unknown) { poiState.value = validatePoiPreferences(value) }
  function selectPoiPreset(id: PresetId) { poiState.value = withPoiPreset(poiState.value, id) }
  function selectPoiEntities(ids: readonly EntityId[]) { poiState.value = withPoiSelection(poiState.value, ids) }
  function selectPoiEntity(id: EntityId, selected: boolean) { poiState.value = withPoiEntity(poiState.value, id, selected) }
  function selectPoiCategory(id: CategoryId, selected: boolean) { poiState.value = withPoiCategory(poiState.value, id, selected) }
  function selectAllPoiEntities() { poiState.value = withAllPoiEntities(poiState.value) }
  function clearPoiSelection() { selectPoiEntities([]) }
  function setPoiRadius(id: StandardRadiusId) { poiState.value = withPoiRadius(poiState.value, id) }
  function setPoiShowLabels(show: boolean) { poiState.value = withPoiLabels(poiState.value, show) }
  function restorePoiDefaults() { poiState.value = defaultPoiPreferences() }

  function saveSettings() {
    if (typeof localStorage === 'undefined') return

    try {
      const settings: StoredSettings = {
        rwgpsPageSize: rwgpsPageSize.value,
        defaultDistanceUnit: defaultDistanceUnit.value,
        defaultSpeedMode: defaultSpeedMode.value,
        defaultSpeedKmh: defaultSpeedKmh.value,
        defaultClockFormat: defaultClockFormat.value,
        duplicateCheckpointThresholdKm: duplicateCheckpointThresholdKm.value,
        poiPreferences: poiState.value,
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    } catch {
      // Keep the application usable if browser storage is unavailable or full.
    }
  }

  watch(
    [
      rwgpsPageSize,
      defaultDistanceUnit,
      defaultSpeedMode,
      defaultSpeedKmh,
      defaultClockFormat,
      duplicateCheckpointThresholdKm,
      poiState,
    ],
    saveSettings,
    { flush: 'sync' },
  )

  function resetSettings() {
    rwgpsPageSize.value = 25
    defaultDistanceUnit.value = DEFAULTS.defaultDistanceUnit
    defaultSpeedMode.value = DEFAULTS.defaultSpeedMode
    defaultSpeedKmh.value = DEFAULTS.defaultSpeedKmh
    defaultClockFormat.value = DEFAULTS.defaultClockFormat
    duplicateCheckpointThresholdKm.value = DEFAULTS.duplicateCheckpointThresholdKm
    restorePoiDefaults()
  }

  return {
    rwgpsPageSize,
    defaultDistanceUnit,
    defaultSpeedMode,
    defaultSpeedKmh,
    defaultClockFormat,
    duplicateCheckpointThresholdKm,
    poiPreferences, setPoiPreferences, selectPoiPreset, selectPoiEntities, selectPoiEntity, selectPoiCategory,
    selectAllPoiEntities, clearPoiSelection, setPoiRadius, setPoiShowLabels, restorePoiDefaults,
    resetSettings,
  }
})
