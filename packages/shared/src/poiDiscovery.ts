/** Versioned, provider-independent discovery request; coordinates are [longitude, latitude].
 * A line represents ordered traversal (including repeats); points represent independent centers.
 * Distances and query halos are calculated server-side, never supplied by a client.
 */
import type { EntityId, RadiusId } from './planning'

export type PoiSearchCoordinate = readonly [longitude: number, latitude: number]
export type PoiSearchShape =
  | Readonly<{ kind: 'corridor'; coordinates: readonly PoiSearchCoordinate[] }>
  | Readonly<{ kind: 'points'; centers: readonly PoiSearchCoordinate[] }>
export interface PoiSearchRequestV1 {
  readonly contractVersion: 1
  readonly catalogVersion: 1
  readonly entityIds: readonly EntityId[]
  readonly radiusId: RadiusId
  readonly shape: PoiSearchShape
}

/** Provider identities are stable across partitions; representative centers are not entrances. */
export type PoiFacility = Readonly<{
  key: import('./planning').ProviderKey
  entityIds: readonly EntityId[]
  position: PoiSearchCoordinate
  positionKind: 'mapped-point' | 'representative-center'
  mappingConfidence: 'standard' | 'candidate-limited'
  name?: string
  address?: string
  openingHours?: string
  phone?: string
  website?: string
  access?: string
}>
export type PoiDiscoveryCoverage = Readonly<{
  plannedPartitions: number
  completedPartitions: number
  truncated: boolean
  gaps: readonly string[]
}>
export type PoiSearchResponseV1 = Readonly<{
  contractVersion: 1
  catalogVersion: 1
  status: 'complete' | 'partial' | 'unavailable' | 'failed'
  candidates: readonly PoiFacility[]
  coverage: PoiDiscoveryCoverage
  fetchedAtMs: number
  osmTimestamp?: string
  fromCache: boolean
  attribution: string
  diagnostics: readonly string[]
}>
