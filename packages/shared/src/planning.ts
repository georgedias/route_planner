// Canonical planning boundary: km, km/h, seconds; date/time remains unresolved until the geographic clock adapter.
export type PlanningPosition = readonly [longitude: number, latitude: number]
export type Strategy = 'speed-only' | 'rest-only' | 'balanced' | 'assess-only'
export type Bounds = Readonly<{ min: number; preferred: number; max: number }>
export type PartialBounds = Readonly<Partial<Bounds>>
export type StartClock = Readonly<{ localDate: string; localTime: string; zoneId: string; fold?: 'earlier' | 'later' }>
export type LocalWindow = Readonly<{ arrivalNotAfter?: StartClock; departureNotBefore?: StartClock; departureNotAfter?: StartClock }>
// Bind overrides to captured traversal positions so an edit cannot silently reassign a lock.
export type PreferenceOverride = Readonly<{ occurrenceKey: string; bounds?: PartialBounds; lockedValue?: number }>
export type RestOverride = Readonly<PreferenceOverride & { allocationWeight?: number; window?: LocalWindow }>
export type NightConstraint = Readonly<{ mode: 'disabled' } | { mode: 'automatic'; maxKmh: number } | { mode: 'fixed-local'; maxKmh: number; startsAt: string; endsAt: string }>
export type TerrainConfig = Readonly<{ enabled: false } | {
  enabled: true; uphillFactor: number; flatFactor: number; downhillFactor: number
  uphillGrade: number; downhillGrade: number; minimumCoverage: number
  uphillMaxKmh?: number; flatMaxKmh?: number; downhillMaxKmh?: number
}>
export type CategoryId = 'food-hydration' | 'medical-emergency' | 'accommodation-rest' | 'cycling-services' | 'public-transportation' | 'general-services'
export type EntityId = 'restaurant' | 'cafe' | 'fast-food' | 'convenience' | 'supermarket' | 'drinking-water' | 'bakery' | 'variety-store' | 'general-store' | 'grocery-store'
  | 'hospital' | 'clinic' | 'urgent-care' | 'pharmacy' | 'police' | 'fire-station'
  | 'campground' | 'hotel-motel' | 'hostel' | 'shelter' | 'picnic-area' | 'public-restroom'
  | 'bicycle-shop' | 'bicycle-repair-station' | 'bicycle-rental' | 'bicycle-parking'
  | 'bus-stop' | 'bus-station' | 'train-station' | 'ferry-terminal' | 'transit-station'
  | 'fuel' | 'atm' | 'public-park' | 'visitor-center' | 'public-charging'
export type RadiusId = 'mi-025' | 'mi-050' | 'mi-100' | 'mi-200' | 'mi-500' | 'legacy-1000m'
export type PresetId = 'traditional' | 'endurance' | 'bikepacking' | 'emergency-safety' | 'public-transportation' | 'all-entities' | 'custom'
export type PoiPreferencesV1 = Readonly<{ schemaVersion: 1; preset: PresetId; entityIds: readonly EntityId[]; radiusId: RadiusId; showLabels: boolean }>
export type RouteOccurrence = Readonly<{ geometryRevision: string; edgeIndex: number; fraction: number; distanceKm: number; position: PlanningPosition }>
export type ProviderKey = Readonly<{ provider: 'osm'; elementType: 'node' | 'way' | 'relation'; elementId: string }>
export type PoiLink = Readonly<{
  providerKey: ProviderKey; entityIds: readonly EntityId[]; displayName?: string; facilityPosition: PlanningPosition
  occurrence: RouteOccurrence; association: 'on-route-confirmed' | 'reroute-confirmed' | 'nearby-reference'
  planned: boolean; reconciliation: 'valid' | 'needs-review'
}>
export type RoutePlanningConfigV1 = Readonly<{
  schemaVersion: 1; strategy: Strategy; desiredBufferSec: number
  startZoneId?: string; startFold?: 'earlier' | 'later'
  speedBoundsKmh: Bounds; restBoundsSec: Bounds
  speedOverridesByLegId: Readonly<Record<string, PreferenceOverride>>
  restOverridesByCheckpointId: Readonly<Record<string, RestOverride>>
  restAllocation: 'preferred' | 'explicit-weights'; night: NightConstraint; terrain: TerrainConfig
  poiLinksByCheckpointId: Readonly<Record<string, PoiLink>>
}>
export type GeometrySnapshot = Readonly<{
  points: readonly PlanningPosition[]; elevationsM: readonly (number | null)[]
  cumulativeKm: readonly number[]; lengthKm: number; revision: string
}>
export type NormalizedCheckpoint = Readonly<{
  id: string; type: 'split' | 'rest' | 'aid_station' | 'finish'; name: string
  occurrence: RouteOccurrence; occurrenceKey: string; originalDistanceKm: number; originalRestSec: number; originalPosition?: PlanningPosition
  restEligible: boolean; restBoundsSec: Bounds | null; fixedRestSec?: number; allocationWeight?: number
  window?: LocalWindow; poiLink?: PoiLink
}>
export type NormalizedLeg = Readonly<{
  id: string; occurrenceKey: string; from: RouteOccurrence; to: RouteOccurrence
  fromCheckpointId: string | null; toCheckpointId: string; lengthKm: number; originalKmh: number
  speedBoundsKmh: Bounds | null; fixedKmh?: number
}>
export type ScopeIdentity = Readonly<{ workspaceKey: string; routeId: string; geometryRevision: string }>
export type PlanningSnapshot = Readonly<{
  contractVersion: 1; identity: ScopeIdentity; inputRevision: string
  // Exact canonical input used with the fingerprint; never authorize Apply by hash alone.
  inputKey: string; geometry: GeometrySnapshot; checkpoints: readonly NormalizedCheckpoint[]; legs: readonly NormalizedLeg[]
  config: RoutePlanningConfigV1 | null; start: Readonly<{ localDate: string; localTime: string; zoneId?: string; fold?: 'earlier' | 'later' }>
  targetDistanceKm: number; targetDurationSec: number; distanceMismatch: boolean; distanceMismatchAcknowledged: boolean
  originalSpeedMode: 'overall' | 'split'
}>

// Durable, compact verified timeline; nominal checkpoint fields remain editable.
// Times are UTC epoch milliseconds; elapsed components retain exact seconds.
export type AppliedScheduleV1 = Readonly<{
  schemaVersion: 1; algorithmVersion: string; engineVersion: string
  routeRevision: string; clockRulesVersion: string; zoneDataVersion: string; startZoneId: string
  startMs: number; completionMs: number; actualDistanceKm: number
  elapsedSec: number; movingSec: number; restSec: number; waitSec: number
  rows: readonly Readonly<{
    checkpointId: string; lengthKm: number; nominalKmh: number; effectiveKmh: number | null
    movingSec: number; restSec: number; waitSec: number; arrivalMs: number; departureMs: number
  }>[]
}>
