/**
 * Runtime validation for route planning configurations.
 * Enforces bounds and override constraints, local checkpoint clocks, nighttime
 * and terrain settings, and POI link structure used by planning workflows.
 */
import { validPinnedZone } from './pinnedZoneData.ts'
import type { Bounds, PartialBounds, PreferenceOverride, RestOverride, RoutePlanningConfigV1, StartClock } from '../../types/route'

const fail = (message: string): never => { throw new Error(message) }
export const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export const nonnegative = (v: unknown): v is number => finite(v) && v >= 0
export const positive = (v: unknown): v is number => finite(v) && v > 0
export const record = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v) && (Object.getPrototypeOf(v) === Object.prototype || Object.getPrototypeOf(v) === null)
export const validPosition = (v: unknown): v is [number, number] => Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]) && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const oneOf = (v: unknown, choices: readonly string[]) => typeof v === 'string' && choices.includes(v)
const keys = (v: Record<string, unknown>, allowed: string[]) => { if (Object.keys(v).some(k => !allowed.includes(k))) fail('Unknown planning field') }
const safeId = (v: string) => text(v) && !['__proto__','prototype','constructor'].includes(v)
export function assertBounds(v: unknown, speed: boolean): asserts v is Bounds {
  if (!record(v)) throw new Error('Invalid bounds')
  keys(v,['min','preferred','max'])
  const check = speed ? positive : nonnegative
  if (!check(v.min) || !check(v.preferred) || !check(v.max) || (v.min as number) > (v.preferred as number) || (v.preferred as number) > (v.max as number)) fail('Invalid bounds: min <= preferred <= max required')
}
export function effectiveBounds(global: Bounds, local: PartialBounds | undefined, speed: boolean): Bounds {
  assertBounds(global,speed)
  if (local === undefined) return { ...global }
  if (!record(local)) throw new Error('Invalid override bounds')
  keys(local,['min','preferred','max'])
  // Missing overrides inherit the global value; zero is not absence.
  const b = { min: local.min === undefined ? global.min : local.min, preferred: local.preferred === undefined ? global.preferred : local.preferred, max: local.max === undefined ? global.max : local.max }
  assertBounds(b,speed)
  if (b.min < global.min || b.max > global.max) fail('Override expands global bounds')
  return b
}
export function assertFixed(value: number, bounds: Bounds, label: string) {
  if (!finite(value) || value < bounds.min || value > bounds.max) fail(label + ' conflicts with bounds')
}
export function validLocalDate(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(v+'T00:00:00Z')
  return Number.isFinite(d.valueOf()) && d.toISOString().slice(0,10) === v && !v.startsWith('0000')
}
export const validLocalTime = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
export function validZone(v: unknown): v is string {
  return validPinnedZone(v)
}
function assertClock(v: unknown): asserts v is StartClock {
  if (!record(v)) throw new Error('Invalid local checkpoint window')
  keys(v,['localDate','localTime','zoneId','fold'])
  if (!validLocalDate(v.localDate) || !validLocalTime(v.localTime) || !validZone(v.zoneId) || v.fold !== undefined && !oneOf(v.fold,['earlier','later'])) fail('Invalid local checkpoint window')
  // Resolution, DST gap/fold and chronological comparison across zones belong to WP-03.
}
function assertOverride(v: unknown, global: Bounds, speed: boolean): asserts v is PreferenceOverride | RestOverride {
  if (!record(v)) throw new Error('Invalid constraint override')
  keys(v,speed?['occurrenceKey','bounds','lockedValue']:['occurrenceKey','bounds','lockedValue','allocationWeight','window'])
  if (!text(v.occurrenceKey)) fail('Override occurrence binding required')
  const b = effectiveBounds(global,v.bounds as PartialBounds | undefined,speed)
  if (v.lockedValue !== undefined) { if (!finite(v.lockedValue)) throw new Error('Invalid lock'); assertFixed(v.lockedValue,b,'Lock') }
  if (v.allocationWeight !== undefined && !nonnegative(v.allocationWeight)) fail('Invalid allocation weight')
  if (v.window !== undefined) {
    if (!record(v.window)) throw new Error('Invalid checkpoint window')
    keys(v.window,['arrivalNotAfter','departureNotBefore','departureNotAfter'])
    for (const x of Object.values(v.window)) assertClock(x)
  }
}
const entities = new Set('restaurant cafe fast-food convenience supermarket drinking-water bakery hospital clinic urgent-care pharmacy police fire-station campground hotel-motel hostel shelter picnic-area public-restroom bicycle-shop bicycle-repair-station bicycle-rental bicycle-parking bus-stop bus-station train-station ferry-terminal transit-station fuel atm public-park visitor-center public-charging'.split(' '))
function validateLink(v: unknown) {
  if (!record(v)) throw new Error('Invalid POI link')
  keys(v,['providerKey','entityIds','displayName','facilityPosition','occurrence','association','planned','reconciliation'])
  const p=v.providerKey, o=v.occurrence
  if (!record(p) || !record(o)) throw new Error('Invalid POI link identity')
  keys(p,['provider','elementType','elementId']); keys(o,['geometryRevision','edgeIndex','fraction','distanceKm','position'])
  if (p.provider !== 'osm' || !oneOf(p.elementType,['node','way','relation']) || typeof p.elementId !== 'string' || !/^[1-9]\d*$/.test(p.elementId)) fail('Invalid POI provider identity')
  if (!Array.isArray(v.entityIds) || !v.entityIds.length || v.entityIds.some(x => typeof x !== 'string' || !entities.has(x)) || new Set(v.entityIds).size !== v.entityIds.length) fail('Invalid POI entity IDs')
  if (!text(o.geometryRevision) || !nonnegative(o.edgeIndex) || !Number.isSafeInteger(o.edgeIndex) || !nonnegative(o.fraction) || o.fraction > 1 || !nonnegative(o.distanceKm) || !validPosition(o.position) || !validPosition(v.facilityPosition)) fail('Invalid POI occurrence')
  if (!oneOf(v.association,['on-route-confirmed','reroute-confirmed','nearby-reference']) || !oneOf(v.reconciliation,['valid','needs-review']) || typeof v.planned !== 'boolean' || v.displayName !== undefined && typeof v.displayName !== 'string') fail('Invalid POI association')
  if (v.planned && v.association === 'nearby-reference') fail('Nearby reference cannot be a planned stop')
}
export function assertPlanningConfig(v: unknown, targetDurationSec: number): asserts v is RoutePlanningConfigV1 {
  if (!record(v) || v.schemaVersion !== 1) throw new Error('Unsupported planning schema')
  keys(v,['schemaVersion','strategy','desiredBufferSec','startZoneId','startFold','speedBoundsKmh','restBoundsSec','speedOverridesByLegId','restOverridesByCheckpointId','restAllocation','night','terrain','poiLinksByCheckpointId'])
  if (!oneOf(v.strategy,['speed-only','rest-only','balanced','assess-only']) || !oneOf(v.restAllocation,['preferred','explicit-weights'])) fail('Invalid strategy or rest allocation')
  if (!nonnegative(v.desiredBufferSec) || !positive(targetDurationSec) || v.desiredBufferSec > targetDurationSec) fail('Invalid desired buffer')
  if (v.startZoneId !== undefined && !validZone(v.startZoneId) || v.startFold !== undefined && !oneOf(v.startFold,['earlier','later']) || v.startFold !== undefined && v.startZoneId === undefined) fail('Invalid start zone/fold')
  assertBounds(v.speedBoundsKmh,true); assertBounds(v.restBoundsSec,false)
  for (const [map,b,speed] of [[v.speedOverridesByLegId,v.speedBoundsKmh,true],[v.restOverridesByCheckpointId,v.restBoundsSec,false]] as const) {
    if (!record(map)) throw new Error('Invalid override map')
    for (const [id,o] of Object.entries(map)) { if (!safeId(id)) fail('Invalid override ID'); assertOverride(o,b,speed) }
  }
  const n=v.night, t=v.terrain
  if (!record(n) || !record(t)) throw new Error('Invalid night/terrain config')
  if (n.mode === 'disabled') keys(n,['mode'])
  else if (n.mode === 'automatic' || n.mode === 'fixed-local') {
    keys(n,n.mode==='automatic'?['mode','maxKmh']:['mode','maxKmh','startsAt','endsAt'])
    if (!positive(n.maxKmh)) fail('Invalid night speed cap')
    if (n.mode==='fixed-local' && (!validLocalTime(n.startsAt) || !validLocalTime(n.endsAt) || n.startsAt===n.endsAt)) fail('Invalid fixed nighttime interval')
  } else fail('Invalid nighttime mode')
  if (t.enabled === false) keys(t,['enabled'])
  else if (t.enabled === true) {
    keys(t,['enabled','uphillFactor','flatFactor','downhillFactor','uphillGrade','downhillGrade','minimumCoverage','uphillMaxKmh','flatMaxKmh','downhillMaxKmh'])
    if (![t.uphillFactor,t.flatFactor,t.downhillFactor].every(positive) || !positive(t.uphillGrade) || !finite(t.downhillGrade) || t.downhillGrade>=0 || !nonnegative(t.minimumCoverage) || t.minimumCoverage>1) fail('Invalid terrain parameters')
    for (const cap of [t.uphillMaxKmh,t.flatMaxKmh,t.downhillMaxKmh]) if (cap!==undefined && !positive(cap)) fail('Invalid terrain speed cap')
  } else fail('Invalid terrain mode')
  if (!record(v.poiLinksByCheckpointId)) throw new Error('Invalid POI link map')
  for (const [id,link] of Object.entries(v.poiLinksByCheckpointId)) { if (!safeId(id)) fail('Invalid POI checkpoint ID'); validateLink(link) }
}
