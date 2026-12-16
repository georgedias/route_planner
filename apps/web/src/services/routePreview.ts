import type { Position, RoutePlan } from '../types/route'
import type { CalculationResult } from './routeCalculation'

export interface PreviewVisibility { candidate: boolean; affected: boolean; markers: boolean }
const copy = (p: Position): Position => [p[0], p[1]]
const valid = (p: Position) => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
const same = (a: Position, b: Position) => a[0] === b[0] && a[1] === b[1]
export function buildRoutePreview(route: RoutePlan, result: CalculationResult, visibility: PreviewVisibility = { candidate: true, affected: true, markers: true }) {
  const { startIndex: a, endIndex: b, coordinates } = result.segment
  const d = result.destinationIndex
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < a || b >= route.coordinates.length || !Number.isInteger(d) || d <= 0 || d >= coordinates.length - 1 || !coordinates.every(valid) || !valid(route.coordinates[a]) || !valid(route.coordinates[b]) || !same(coordinates[0], route.coordinates[a]) || !same(coordinates[coordinates.length - 1], route.coordinates[b])) throw new Error('Invalid preview geometry or anchors.')
  const affected = route.coordinates.slice(a, b + 1).map(copy)
  if (!affected.every(valid)) throw new Error('Invalid original preview geometry.')
  const line = (role: string, points: Position[]) => ({ type: 'Feature' as const, properties: { role }, geometry: { type: 'LineString' as const, coordinates: points.map(copy) } })
  const point = (role: string, label: string, p: Position) => ({ type: 'Feature' as const, properties: { role, label }, geometry: { type: 'Point' as const, coordinates: copy(p) } })
  const features: (ReturnType<typeof line> | ReturnType<typeof point>)[] = []
  if (visibility.affected && a !== b) features.push(line('affected', affected))
  if (visibility.candidate) features.push(line('candidate', coordinates))
  if (visibility.markers) {
    features.push(point('anchor', a === b ? 'Departure / return' : 'Departure', route.coordinates[a]))
    if (a !== b) features.push(point('anchor', 'Rejoin', route.coordinates[b]))
    features.push(point('destination', 'Proposed checkpoint', coordinates[d]))
  }
  return { geojson: { type: 'FeatureCollection' as const, features }, fitPoints: [...affected, ...coordinates.map(copy)] }
}
