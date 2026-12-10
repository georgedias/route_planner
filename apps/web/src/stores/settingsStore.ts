import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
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
}

interface StoredSettings {
  rwgpsPageSize: number
  defaultDistanceUnit: DistanceUnit
  defaultSpeedMode: SpeedMode
  defaultSpeedKmh: number
  defaultClockFormat: ClockFormat
  duplicateCheckpointThresholdKm: number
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
  }

  return {
    rwgpsPageSize,
    defaultDistanceUnit,
    defaultSpeedMode,
    defaultSpeedKmh,
    defaultClockFormat,
    duplicateCheckpointThresholdKm,
    resetSettings,
  }
})
