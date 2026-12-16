import type { RoutePlan } from '../types/route'
import type { ReconciledRoute } from './routeReconciliation'

interface DistanceRow { label: string; km: number; signed?: boolean }
interface DistanceGroup { title: string; rows: DistanceRow[] }

// Presentation only: retain full precision until the UI formats the values.
export function reconciliationDistanceSummary(original: RoutePlan, result: ReconciledRoute): DistanceGroup[] {
  const proposed = result.candidate
  const before = original.checkpoints.find(cp => cp.id === result.checkpointId)
  const after = proposed.checkpoints.find(cp => cp.id === result.checkpointId)
  if (!before || !after) return []
  const routeRows: DistanceRow[] = []
  if (!result.targetSynchronized) {
    routeRows.push({ label: 'Original route distance', km: original.distanceKm }, { label: 'Proposed route distance', km: proposed.distanceKm })
  }
  routeRows.push(
    { label: 'Original target distance', km: original.targetDistanceKm },
    { label: 'Proposed target distance', km: proposed.targetDistanceKm },
    { label: 'Target distance change', km: proposed.targetDistanceKm - original.targetDistanceKm, signed: true }
  )
  return [
    { title: 'Checkpoint reconciliation', rows: [
      { label: 'Original checkpoint distance', km: before.distanceKm },
      { label: 'Proposed checkpoint distance', km: after.distanceKm },
      { label: 'Checkpoint distance change', km: after.distanceKm - before.distanceKm, signed: true }
    ] },
    { title: 'Route reconciliation', rows: routeRows }
  ]
}
