import type { RoutePlan } from '../types/route'

export type ModificationMode = 'out-and-back' | 'reroute'
export interface ModificationDraft {
  mode: ModificationMode
  checkpointId: string
  destination: { longitude: number; latitude: number } | null
}

export function validateModificationDraft(route: RoutePlan, draft: ModificationDraft): string | null {
  if (route.coordinates.length < 2) return 'Load a route first.'
  if (draft.mode !== 'out-and-back' && draft.mode !== 'reroute') return 'Select a modification mode.'
  if (!route.checkpoints.some(cp => cp.id === draft.checkpointId && cp.type !== 'finish')) return 'Select an existing non-finish checkpoint.'
  const point = draft.destination
  if (!point || !Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) || Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180) return 'Select a discovered place or enter valid destination coordinates.'
  return null
}

/** A discovery destination is only a candidate coordinate. It is not a checkpoint
 * or a verified riding detour. Enhanced occurrences are traversal distances. */
export interface ModificationPlace {
  id: string
  name: string | null
  longitude: number
  latitude: number
  poi?: { types: string; occurrenceDistancesKm: readonly number[]; warnings: readonly string[] }
}

export interface MapModificationSelection { placeId: string; mode: ModificationMode }
export function initializeModificationDraft(places: readonly { id: string }[], selection?: MapModificationSelection | null) {
  const selected = selection && places.some(place => place.id === selection.placeId) ? selection : null
  return {
    mode: selected?.mode === 'reroute' ? 'reroute' as const : 'out-and-back' as const,
    source: places.length ? 'discovery' as const : 'custom' as const,
    placeId: selected?.placeId ?? '',
  }
}
