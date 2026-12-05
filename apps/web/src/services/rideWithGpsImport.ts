import { convertRwgpsRoute, isRwgpsRouteId } from './rideWithGps'

interface ImportDependencies {
  fetchRoute(id: number): Promise<unknown>
  importGpx(gpx: string, filename: string): Promise<void>
  onSuccess(): Promise<void>
  setLoading(id: number | null): void
  setError(message: string): void
}
/** One import at a time. Validate before invoking the existing route-store pipeline. */
export function createRwgpsImporter(deps: ImportDependencies) {
  let busy = false
  return async function importRoute(id: number): Promise<void> {
    if (busy) return
    if (!isRwgpsRouteId(id)) { deps.setError('Invalid route ID.'); return }
    busy = true
    try {
      deps.setLoading(id)
      deps.setError('')
      const { gpx, filename } = convertRwgpsRoute(await deps.fetchRoute(id))
      await deps.importGpx(gpx, filename)
      await deps.onSuccess()
    } catch (error) {
      deps.setError(error instanceof Error ? error.message : 'Unable to import this Ride with GPS route.')
    } finally {
      busy = false
      deps.setLoading(null)
    }
  }
}
