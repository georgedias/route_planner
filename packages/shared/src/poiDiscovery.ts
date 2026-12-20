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
