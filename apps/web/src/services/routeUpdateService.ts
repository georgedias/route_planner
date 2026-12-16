import type { Position, RoutePlan } from '../types/route'

// Pure geometry transaction. No network, credentials or provider activation.
export function distanceKm(a: Position, b: Position): number {
  const rad = Math.PI / 180
  const h = Math.sin((b[1]-a[1])*rad/2)**2 + Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin((b[0]-a[0])*rad/2)**2
  return 12742.0176 * Math.asin(Math.sqrt(Math.min(1, Math.max(0,h))))
}
const valid = (p: Position) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
const cumulative = (points: Position[]) => points.reduce<number[]>((out,p,i) => { out.push(i ? out[i-1] + distanceKm(points[i-1],p) : 0); return out }, [])
export interface SegmentProposal {
  startIndex: number
  endIndex: number
  coordinates: Position[]
  elevations: (number | null)[]
}
export interface RouteUpdate { before: string; after: RoutePlan; deltaKm: number }
export function proposeSegment(route: RoutePlan, segment: SegmentProposal): RouteUpdate {
  const {startIndex:a,endIndex:b,coordinates:p,elevations:e} = segment
  const original = route.coordinates
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a || b >= original.length || original.length < 2 || !original.every(valid) || route.elevations.length !== original.length || !Array.isArray(p) || p.length < 2 || p.length > 50000 || !p.every(valid) || e.length !== p.length || e.some(x=>x !== null && !Number.isFinite(x))) throw new Error('Invalid segment geometry.')
  if (distanceKm(original[a],p[0]) > .025 || distanceKm(original[b],p[p.length-1]) > .025) throw new Error('Segment anchor mismatch.')
  const old = cumulative(original), last = old[old.length-1]
  if (route.checkpoints.some(c=>c.type !== 'finish' && c.distanceKm >= old[a] && c.distanceKm <= old[b])) throw new Error('Segment overlaps an existing checkpoint.')
  const coords = [...original.slice(0,a+1), ...p, ...original.slice(b)]
  const elevations = [...route.elevations.slice(0,a+1), ...e, ...route.elevations.slice(b)]
  const next = cumulative(coords), total = next[next.length-1], delta = total-last
  if (!Number.isFinite(total) || total <= 0) throw new Error('Invalid route distance.')
  const after: RoutePlan = JSON.parse(JSON.stringify(route))
  after.coordinates = coords.map(x=>[...x] as Position)
  after.elevations = elevations
  after.distanceKm = total
  after.checkpoints = after.checkpoints.map(c=>c.type === 'finish' ? c : {...c,distanceKm:c.distanceKm > old[b] ? c.distanceKm+delta : c.distanceKm})
  if (after.checkpoints.some(c=>c.type !== 'finish' && (c.distanceKm >= after.targetDistanceKm || c.distanceKm > total || c.distanceKm < 0))) throw new Error('Checkpoint would exceed course or target boundary.')
  return {before:JSON.stringify(route),after,deltaKm:delta}
}
export function applySegment(current: RoutePlan, proposal: RouteUpdate): RoutePlan {
  if (JSON.stringify(current) !== proposal.before) throw new Error('Route changed; regenerate proposal.')
  return JSON.parse(JSON.stringify(proposal.after))
}
