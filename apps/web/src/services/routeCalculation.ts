import type { Position, RoutePlan } from '../types/route'
import { distanceKm, type SegmentProposal } from './routeUpdateService'
import { validateModificationDraft, type ModificationDraft } from './routeModificationDraft'
import { selectAnchorCandidates, validateAnchorSelection } from './routeAnchors'

export interface RoutingWarning { code: number; message: string }
export interface RoutingLeg { warnings?: RoutingWarning[]; coordinates: Position[]; elevations: (number | null)[] }
export interface RoutingProvider {
  readonly kind: 'test' | 'production'
  route(from: Position, to: Position, signal: AbortSignal): Promise<RoutingLeg>
}
export interface CalculationResult {
  routeSnapshot: string
  draftSnapshot: string
  segment: SegmentProposal
  destinationIndex: number
  originalKm: number
  replacementKm: number
  deltaKm: number
  warnings?: RoutingWarning[]
  providerKind: RoutingProvider['kind']
}
const copy = (p: Position): Position => [p[0], p[1]]
const valid = (p: Position) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1]
const length = (p: Position[]) => p.reduce((sum, point, i) => sum + (i ? distanceKm(p[i-1], point) : 0), 0)
const checkAbort = (signal: AbortSignal) => { if (signal.aborted) throw new Error('Calculation cancelled.') }

// Straight-line fixture only; never a navigable cycling route.
export const deterministicTestProvider: RoutingProvider = {
  kind: 'test',
  async route(from, to, signal) {
    checkAbort(signal)
    return { coordinates: [copy(from), copy(to)], elevations: [null, null] }
  },
}

function validateLeg(leg: RoutingLeg, from: Position, to: Position): RoutingLeg {
  if (!leg || !Array.isArray(leg.coordinates) || leg.coordinates.length < 2 || leg.coordinates.length > 25000 || !leg.coordinates.every(valid) || !Array.isArray(leg.elevations) || leg.elevations.length !== leg.coordinates.length || leg.elevations.some(e => e !== null && !Number.isFinite(e))) throw new Error('Invalid routing response geometry or elevation.')
  if (!same(leg.coordinates[0], from) || !same(leg.coordinates[leg.coordinates.length-1], to)) throw new Error('Routing response endpoint mismatch.')
  return { coordinates: leg.coordinates.map(copy), elevations: [...leg.elevations], warnings: leg.warnings }
}

export async function calculateRouteModification(route: RoutePlan, draft: ModificationDraft, departureIndex: number, rejoinIndex: number, provider: RoutingProvider, signal: AbortSignal): Promise<CalculationResult> {
  checkAbort(signal)
  const before = JSON.stringify(route)
  const draftBefore = JSON.stringify(draft)
  const snapshot: RoutePlan = JSON.parse(before)
  const request: ModificationDraft = JSON.parse(draftBefore)
  const error = validateModificationDraft(snapshot, request)
  if (error) throw new Error(error)
  const candidates = selectAnchorCandidates(snapshot, request.checkpointId, request.mode)
  const anchorError = validateAnchorSelection(candidates, request.mode, departureIndex, rejoinIndex)
  if (anchorError) throw new Error(anchorError)
  const a = snapshot.coordinates[departureIndex], b = snapshot.coordinates[rejoinIndex]
  const destination: Position = [request.destination!.longitude, request.destination!.latitude]
  if (same(a, destination) || same(b, destination)) throw new Error('Destination must differ from both anchors.')
  if (snapshot.elevations.length !== snapshot.coordinates.length || snapshot.elevations.some(e => e !== null && !Number.isFinite(e))) throw new Error('Invalid original elevation data.')
  const ensureCurrent = () => {
    checkAbort(signal)
    if (JSON.stringify(route) !== before || JSON.stringify(draft) !== draftBefore) throw new Error('Route or draft changed; recalculate.')
  }
  const outbound = validateLeg(await provider.route(copy(a), copy(destination), signal), a, destination)
  ensureCurrent()
  const inbound = validateLeg(await provider.route(copy(destination), copy(b), signal), destination, b)
  ensureCurrent()
  const coordinates = [...outbound.coordinates, ...inbound.coordinates.slice(1)]
  const elevations = [...outbound.elevations, ...inbound.elevations.slice(1)]
  const destinationIndex = outbound.coordinates.length - 1
  elevations[destinationIndex] = outbound.elevations[destinationIndex] ?? inbound.elevations[0]
  elevations[0] = snapshot.elevations[departureIndex] ?? elevations[0]
  elevations[elevations.length-1] = snapshot.elevations[rejoinIndex] ?? elevations[elevations.length-1]
  const originalKm = length(snapshot.coordinates.slice(departureIndex, rejoinIndex+1))
  const replacementKm = length(coordinates)
  if (!Number.isFinite(replacementKm) || replacementKm <= 0) throw new Error('Invalid replacement distance.')
  return { routeSnapshot: before, draftSnapshot: draftBefore, segment: { startIndex: departureIndex, endIndex: rejoinIndex, coordinates, elevations }, destinationIndex, originalKm, replacementKm, deltaKm: replacementKm-originalKm, providerKind: provider.kind, warnings: [...new Map([...(outbound.warnings ?? []), ...(inbound.warnings ?? [])].map(w => [w.code, w])).values()] }
}
