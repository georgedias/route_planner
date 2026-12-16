import type { RoutePlan } from '../../types/route'

export interface ActiveRouteStorage {
  stageActiveRoute?(route: RoutePlan): void
  loadActiveRoute(): Promise<RoutePlan | null>
  saveActiveRoute(route: RoutePlan): Promise<void>
}
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const nonnegative = (v: unknown) => finite(v) && v >= 0
const position = (v: unknown) => Array.isArray(v) && v.length === 2 && finite(v[0]) && finite(v[1]) && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90
const string = (v: unknown) => typeof v === 'string'
export function isActiveRoute(v: unknown): v is RoutePlan {
  if (!record(v) || !string(v.id) || !string(v.name) || !['demo','gpx','tcx','ridewithgps'].includes(String(v.source))) return false
  if (!Array.isArray(v.coordinates) || v.coordinates.length < 2 || !v.coordinates.every(position)) return false
  if (!Array.isArray(v.elevations) || v.elevations.length !== v.coordinates.length || !v.elevations.every(e => e === null || finite(e))) return false
  if (![v.distanceKm,v.targetDistanceKm,v.timeLimitMinutes,v.averageSpeedKmh].every(nonnegative)) return false
  if (!['overall','split'].includes(String(v.speedMode)) || !['mi','km'].includes(String(v.distanceUnit)) || !['12h','24h'].includes(String(v.clockFormat)) || !string(v.startDate) || !string(v.startTime)) return false
  return Array.isArray(v.checkpoints) && v.checkpoints.every(c => record(c) && string(c.id) && string(c.name) && ['split','rest','aid_station','finish'].includes(String(c.type)) && nonnegative(c.distanceKm) && nonnegative(c.restDurationMinutes) && (c.averageSpeedKmh === undefined || nonnegative(c.averageSpeedKmh)) && (c.coordinates === undefined || position(c.coordinates)))
}

// Restore before subscribing or mounting; never merge a saved route into demo arrays.
export async function restoreActiveRoute(storage: ActiveRouteStorage, replace: (route: RoutePlan) => void, warn: (message: string) => void) {
  try {
    const route = await storage.loadActiveRoute()
    if (route === null) return
    if (!isActiveRoute(route)) { warn('Stored active route is invalid. Demo route loaded.'); return }
    replace(route)
  } catch { warn('Unable to restore the active route. Demo route loaded.') }
}

// Serialize writes; coalesce changes while a write is in progress. Capture at
// flush time so imports and checkpoint edits are saved as complete snapshots.
export function createActiveRouteAutosave(storage: ActiveRouteStorage, current: () => RoutePlan, warn: (message: string) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let dirty = false
  let exclusive = false
  let running: Promise<void> | undefined
  function flush(): Promise<void> {
    if (exclusive) return Promise.resolve()
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (running) {
      if (dirty) storage.stageActiveRoute?.(current())
      return running
    }
    if (!dirty) return Promise.resolve()
    running = (async () => {
      while (dirty && !exclusive) {
        dirty = false
        try { await storage.saveActiveRoute(JSON.parse(JSON.stringify(current())) as RoutePlan) }
        catch { warn('Unable to autosave the active route. Export GPX or save to My Routes to protect your work.'); break }
      }
    })().finally(() => { running = undefined; if (dirty) schedule() })
    return running
  }
  function schedule() {
    if (exclusive) return
    dirty = true
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => { void flush() }, 200)
  }
  async function commit(before: string, next: RoutePlan, publish: () => void) {
    if (exclusive) throw new Error('Another route transaction is running.')
    exclusive = true
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    let durable: string | undefined
    try {
      await running
      if (JSON.stringify(current()) !== before) throw new Error('Active route changed; recalculate.')
      await storage.saveActiveRoute(JSON.parse(before) as RoutePlan)
      durable = before
      dirty = false
      if (JSON.stringify(current()) !== before) throw new Error('Active route changed during save; modification cancelled.')
      const replacement = JSON.stringify(next)
      if (replacement !== before) {
        await storage.saveActiveRoute(JSON.parse(replacement) as RoutePlan)
        durable = replacement
      }
      if (JSON.stringify(current()) !== before) {
        const recovery = JSON.stringify(current())
        try {
          await storage.saveActiveRoute(JSON.parse(recovery) as RoutePlan)
          durable = recovery
        } catch {
          dirty = true
          warn('Unable to recover the active route after a concurrent edit. Autosave will retry; export GPX to protect your work.')
          throw new Error('Active route changed during save; recovery failed. Export GPX to protect your work.')
        }
        throw new Error('Active route changed during save; modification cancelled.')
      }
      publish()
    } finally {
      // A synchronous watcher is suppressed during the transaction, including
      // publication. Compare against the last successful write instead of
      // blindly discarding changes that occurred during an awaited operation.
      if (JSON.stringify(current()) !== (durable ?? before)) dirty = true
      exclusive = false
      if (dirty) schedule()
    }
  }
  async function persistCurrent() {
    const before = JSON.stringify(current())
    await commit(before, JSON.parse(before) as RoutePlan, () => {})
  }
  return { schedule, flush, commit, persistCurrent }
}
