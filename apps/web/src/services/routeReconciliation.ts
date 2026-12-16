import type { Position, RoutePlan } from '../types/route'
import type { CalculationResult } from './routeCalculation'
import type { ModificationDraft } from './routeModificationDraft'
import { validateModificationDraft } from './routeModificationDraft'
import { selectAnchorCandidates, validateAnchorSelection } from './routeAnchors'
import { elevationStats } from '../utils/elevationUnits'
import { distanceKm } from './routeUpdateService'

const EPS = 1e-6
const copy = (p: Position): Position => [p[0], p[1]]
const valid = (p: Position) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1]
const cumulative = (points: Position[]) => points.reduce<number[]>((out, p, i) => { out.push(i ? out[i-1] + distanceKm(points[i-1], p) : 0); return out }, [])
const validElevations = (e: (number | null)[], n: number) => Array.isArray(e) && e.length === n && e.every(v => v === null || Number.isFinite(v))
export interface ReconciledRoute {
  before: string
  candidate: RoutePlan
  providerKind: CalculationResult['providerKind']
  checkpointId: string
  destinationIndex: number
  deltaKm: number
  targetSynchronized: boolean
  elevationSummary: ReturnType<typeof elevationStats>
  missingElevationPoints: number
}

// Pure candidate construction. No store, persistence, or apply operation.
export function reconcileRouteModification(route: RoutePlan, draft: ModificationDraft, result: CalculationResult): ReconciledRoute {
  const before = JSON.stringify(route)
  if (before !== result.routeSnapshot || JSON.stringify(draft) !== result.draftSnapshot) throw new Error('Route or draft changed; recalculate.')
  const error = validateModificationDraft(route, draft)
  if (error) throw new Error(error)
  const { startIndex: a, endIndex: b, coordinates: p, elevations: e } = result.segment
  const d = result.destinationIndex
  const anchors = selectAnchorCandidates(route, draft.checkpointId, draft.mode)
  const anchorError = validateAnchorSelection(anchors, draft.mode, a, b)
  if (anchorError) throw new Error(anchorError)
  if (!Array.isArray(p) || p.length < 3 || p.length > 50000 || !p.every(valid) || !Number.isInteger(d) || d <= 0 || d >= p.length-1 || !same(p[0], route.coordinates[a]) || !same(p[p.length-1], route.coordinates[b]) || !same(p[d], [draft.destination!.longitude, draft.destination!.latitude])) throw new Error('Invalid replacement geometry or destination.')
  if (!validElevations(e, p.length) || !validElevations(route.elevations, route.coordinates.length)) throw new Error('Invalid elevation data.')
  if (result.providerKind !== 'test' && result.providerKind !== 'production') throw new Error('Invalid routing provider.')
  const old = cumulative(route.coordinates), replacement = cumulative(p)
  const oldTotal = old[old.length-1], replacementKm = replacement[replacement.length-1], originalKm = old[b]-old[a], deltaKm = replacementKm-originalKm
  if (replacement[d] <= 0 || replacementKm <= replacement[d] || ![result.originalKm-originalKm, result.replacementKm-replacementKm, result.deltaKm-deltaKm].every(v => Number.isFinite(v) && Math.abs(v) <= EPS)) throw new Error('Invalid calculation distances.')
  if (!Number.isFinite(route.targetDistanceKm) || route.targetDistanceKm <= 0 || new Set(route.checkpoints.map(c => c.id)).size !== route.checkpoints.length || route.checkpoints.filter(c => c.type === 'finish').length !== 1) throw new Error('Invalid route target or checkpoint identities.')
  const candidate: RoutePlan = JSON.parse(before)
  candidate.coordinates = [...route.coordinates.slice(0,a), ...p, ...route.coordinates.slice(b+1)].map(copy)
  const insertedElevations = [...e]
  insertedElevations[0] = route.elevations[a] ?? e[0]
  insertedElevations[e.length-1] = route.elevations[b] ?? e[e.length-1]
  candidate.elevations = [...route.elevations.slice(0,a), ...insertedElevations, ...route.elevations.slice(b+1)]
  const next = cumulative(candidate.coordinates)
  candidate.distanceKm = next[next.length-1]
  const targetSynchronized = Math.abs(route.targetDistanceKm-oldTotal) <= EPS
  candidate.targetDistanceKm = targetSynchronized ? candidate.distanceKm : route.targetDistanceKm
  const destinationIndex = a+d
  candidate.checkpoints = candidate.checkpoints.map(cp => {
    if (cp.type === 'finish') {
      // Finish is a planning target, not necessarily the geometry endpoint.
      const { coordinates: _oldCoordinates, ...finish } = cp
      return { ...finish, distanceKm: candidate.targetDistanceKm, ...(targetSynchronized && cp.coordinates ? { coordinates: copy(candidate.coordinates[candidate.coordinates.length-1]) } : {}) }
    }
    if (cp.id === draft.checkpointId) return { ...cp, coordinates: copy(p[d]), distanceKm: next[destinationIndex] }
    if (cp.distanceKm >= old[a] && cp.distanceKm <= old[b]) throw new Error('Replacement overlaps another checkpoint.')
    return { ...cp, distanceKm: cp.distanceKm > old[b] ? cp.distanceKm + deltaKm : cp.distanceKm }
  }).sort((x,y) => x.distanceKm-y.distanceKm)
  if (!Number.isFinite(candidate.distanceKm) || candidate.distanceKm <= 0 || candidate.checkpoints.some(cp => cp.type !== 'finish' && (!Number.isFinite(cp.distanceKm) || cp.distanceKm < 0 || cp.distanceKm > candidate.distanceKm + EPS || cp.distanceKm >= candidate.targetDistanceKm))) throw new Error('Checkpoint would exceed course or target boundary.')
  return { before, candidate, providerKind: result.providerKind, checkpointId: draft.checkpointId, destinationIndex, deltaKm, targetSynchronized, elevationSummary: elevationStats(candidate.elevations), missingElevationPoints: candidate.elevations.filter(e => e === null).length }
}
