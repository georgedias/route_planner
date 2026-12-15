import type { Position, RoutePlan } from '../types/route'
import { distanceKm } from './routeUpdateService'
import type { ModificationMode } from './routeModificationDraft'

export interface RouteAnchor { index: number; distanceKm: number; coordinates: Position }
export interface AnchorCandidates { departure: RouteAnchor[]; rejoin: RouteAnchor[]; recommendedDeparture: number; recommendedRejoin: number }

// Vertex indices identify traversal occurrences, even at identical coordinates.
export function selectAnchorCandidates(route: RoutePlan, checkpointId: string, mode: ModificationMode): AnchorCandidates {
  if (mode !== 'out-and-back' && mode !== 'reroute') throw new Error('Invalid modification mode.')
  const points = route.coordinates
  if (points.length < 2 || points.some(p => !Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90)) throw new Error('Invalid route geometry.')
  let km = 0
  const anchors = points.map((p, index): RouteAnchor => {
    if (index) km += distanceKm(points[index - 1], p)
    return { index, distanceKm: km, coordinates: [...p] as Position }
  })
  if (km <= 0) throw new Error('Invalid route distance.')
  const checkpoints = route.checkpoints.filter(c => c.type !== 'finish')
  const target = checkpoints.find(c => c.id === checkpointId)
  if (!target || checkpoints.filter(c => c.id === checkpointId).length !== 1) throw new Error('Select an existing checkpoint.')
  if (checkpoints.some(c => !Number.isFinite(c.distanceKm) || c.distanceKm < 0 || c.distanceKm > km + 0.000001)) throw new Error('Checkpoint outside route geometry.')
  const d = target.distanceKm
  const others = checkpoints.filter(c => c !== target)
  if (others.some(c => Math.abs(c.distanceKm - d) < 0.000001)) throw new Error('Another checkpoint shares this route position.')
  const lower = Math.max(-Infinity, ...others.filter(c => c.distanceKm < d).map(c => c.distanceKm))
  const upper = Math.min(Infinity, ...others.filter(c => c.distanceKm > d).map(c => c.distanceKm))
  const eligible = anchors.filter(a => a.distanceKm > lower && a.distanceKm < upper)
  if (!eligible.length) throw new Error('No anchors between neighboring checkpoints.')
  const nearest = (list: RouteAnchor[]) => list.reduce((best, a) => Math.abs(a.distanceKm - d) < Math.abs(best.distanceKm - d) ? a : best).index
  if (mode === 'out-and-back') {
    const index = nearest(eligible)
    return { departure: eligible, rejoin: eligible, recommendedDeparture: index, recommendedRejoin: index }
  }
  // Strictly bracket the checkpoint; a reroute must replace positive route distance.
  const departure = eligible.filter(a => a.distanceKm <= d)
  const rejoin = eligible.filter(a => a.distanceKm >= d)
  const pairsExist = departure.length && rejoin.length && departure[0].distanceKm < rejoin[rejoin.length - 1].distanceKm
  if (!pairsExist) throw new Error('No ordered reroute anchors between neighboring checkpoints.')
  const a = nearest(departure)
  const later = rejoin.filter(b => b.index > a && b.distanceKm > anchors[a].distanceKm)
  if (later.length) return { departure, rejoin, recommendedDeparture: a, recommendedRejoin: nearest(later) }
  const b = nearest(rejoin)
  return { departure, rejoin, recommendedDeparture: nearest(departure.filter(x => x.index < b && x.distanceKm < anchors[b].distanceKm)), recommendedRejoin: b }
}

export function validateAnchorSelection(candidates: AnchorCandidates, mode: ModificationMode, departureIndex: number, rejoinIndex: number): string | null {
  const a = candidates.departure.find(x => x.index === departureIndex)
  const b = candidates.rejoin.find(x => x.index === rejoinIndex)
  if (!a || !b) return 'Select valid route anchors.'
  if (mode === 'out-and-back') return a.index === b.index ? null : 'Return to the same route occurrence.'
  if (mode !== 'reroute' || b.index <= a.index || b.distanceKm <= a.distanceKm) return 'Rejoin must follow departure along the route.'
  return null
}
