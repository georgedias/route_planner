import type { RoutePlan } from '@endurance-route-planner/shared'
import type { RouteRepository } from './routeRepository'

const DATABASE_NAME = 'endurance-route-planner'
const DATABASE_VERSION = 2
const STORE_NAME = 'workspace'
const ACTIVE_ROUTE_KEY = 'active-route'
const LOCAL_STORAGE_KEY = 'endurance-route-planner:active-route'
const PENDING_KEY = 'endurance-route-planner:active-route:pending'
const SAVED_ROUTES_KEY = 'saved-routes'
const SAVED_ROUTES_STORAGE_KEY = 'endurance-route-planner:saved-routes:v1'

export interface SavedLocalRoute {
  id: string
  route: RoutePlan
  savedAt: string
  updatedAt: string
}

export class LocalRouteRepository implements RouteRepository {
  constructor(private readonly accountId?: string) {
    if (accountId !== undefined && !/^[1-9][0-9]*$/.test(accountId)) throw new Error('Invalid workspace account.')
  }
  private scoped(key: string): string { return this.accountId ? `${key}:rwgps:${this.accountId}` : key }
  private databasePromise?: Promise<IDBDatabase>

  async loadActiveRoute(): Promise<RoutePlan | null> {
    // A pending synchronous snapshot is newer than the last committed IDB value.
    const pending = this.loadFallback(PENDING_KEY)
    if (pending) return pending
    try {
      if (typeof indexedDB === 'undefined') return this.loadFallback()
      const database = await this.openDatabase()
      const savedRoute = await new Promise<RoutePlan | null>((resolve, reject) => {
        const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(ACTIVE_ROUTE_KEY)
        request.onsuccess = () => resolve((request.result as RoutePlan | undefined) ?? null)
        request.onerror = () => reject(request.error)
      })
      return savedRoute ?? this.loadFallback()
    } catch (error) {
      console.warn('IndexedDB could not load the saved route; trying browser storage.', error)
      return this.loadFallback()
    }
  }

  async listSavedRoutes(): Promise<SavedLocalRoute[]> {
    try {
      if (typeof indexedDB === 'undefined') return this.loadSavedRoutesFallback()
      const database = await this.openDatabase()
      const saved = await new Promise<SavedLocalRoute[] | null>((resolve, reject) => {
        const request = database.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(SAVED_ROUTES_KEY)
        request.onsuccess = () => resolve((request.result as SavedLocalRoute[] | undefined) ?? null)
        request.onerror = () => reject(request.error)
      })
      return saved ?? this.loadSavedRoutesFallback()
    } catch (error) {
      console.warn('IndexedDB could not load saved routes; trying browser storage.', error)
      return this.loadSavedRoutesFallback()
    }
  }

  async saveToLibrary(route: RoutePlan, existingId?: string): Promise<SavedLocalRoute> {
    const snapshot = JSON.parse(JSON.stringify(route)) as RoutePlan
    const routes = await this.listSavedRoutes()
    const now = new Date().toISOString()
    const existing = existingId ? routes.find((item) => item.id === existingId) : undefined
    const entry: SavedLocalRoute = {
      id: existing?.id ?? this.createId(), route: snapshot,
      savedAt: existing?.savedAt ?? now, updatedAt: now,
    }
    const next = existing ? routes.map((item) => (item.id === entry.id ? entry : item)) : [entry, ...routes]
    await this.writeSavedRoutes(next)
    return entry
  }

  async deleteSavedRoute(id: string): Promise<void> {
    await this.writeSavedRoutes((await this.listSavedRoutes()).filter((item) => item.id !== id))
  }

  private async writeSavedRoutes(routes: SavedLocalRoute[]): Promise<void> {
    try {
      if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is unavailable.')
      const database = await this.openDatabase()
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, 'readwrite')
        transaction.objectStore(STORE_NAME).put(routes, SAVED_ROUTES_KEY)
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
    } catch (error) {
      console.warn('IndexedDB could not save the route library; trying browser storage.', error)
      try { localStorage.setItem(this.scoped(SAVED_ROUTES_STORAGE_KEY), JSON.stringify(routes)) }
      catch { throw new Error('Unable to save routes in this browser. Browser storage may be full.') }
    }
  }

  private loadSavedRoutesFallback(): SavedLocalRoute[] {
    try {
      const value = localStorage.getItem(this.scoped(SAVED_ROUTES_STORAGE_KEY))
      const parsed: unknown = value ? JSON.parse(value) : []
      return Array.isArray(parsed) ? (parsed as SavedLocalRoute[]) : []
    } catch (error) {
      console.warn('Unable to read saved routes from browser storage.', error)
      return []
    }
  }

  private createId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
    return `route-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }

  stageActiveRoute(route: RoutePlan): void {
    try { localStorage.setItem(this.scoped(PENDING_KEY), JSON.stringify(route)) } catch { /* best effort */ }
  }

  async saveActiveRoute(route: RoutePlan): Promise<void> {
    const serialized = JSON.stringify(route)
    const snapshot = JSON.parse(serialized) as RoutePlan
    // Best effort synchronous recovery snapshot, including during pagehide.
    // Large tracks may exceed localStorage; IndexedDB remains the primary store.
    let journaled = false
    try { localStorage.setItem(this.scoped(PENDING_KEY), serialized); journaled = true } catch { /* IDB may still succeed */ }
    try {
      if (typeof indexedDB === 'undefined') throw new Error('IndexedDB is unavailable.')
      const database = await this.openDatabase()
      await new Promise<void>((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, 'readwrite')
        transaction.objectStore(STORE_NAME).put(snapshot, ACTIVE_ROUTE_KEY)
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
      })
      try {
        // Do not clear a newer recovery snapshot written by another save.
        if (localStorage.getItem(this.scoped(PENDING_KEY)) === serialized) localStorage.removeItem(this.scoped(PENDING_KEY))
        localStorage.removeItem(this.scoped(LOCAL_STORAGE_KEY))
      } catch { /* storage may be unavailable */ }
    } catch (error) {
      console.warn('IndexedDB could not save the route; trying browser storage.', error)
      if (journaled) return
      try { localStorage.setItem(this.scoped(PENDING_KEY), serialized) }
      catch { throw new Error('Unable to persist the active route in this browser.') }
    }
  }

  private loadFallback(key = LOCAL_STORAGE_KEY): RoutePlan | null {
    try {
      const value = localStorage.getItem(this.scoped(key))
      return value ? (JSON.parse(value) as RoutePlan) : null
    } catch (error) {
      console.warn('Unable to read the browser-storage route backup.', error)
      return null
    }
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise
    this.databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(this.scoped(DATABASE_NAME), DATABASE_VERSION)
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(STORE_NAME)) database.createObjectStore(STORE_NAME)
      }
      request.onsuccess = () => {
        const database = request.result
        database.onversionchange = () => { database.close(); this.databasePromise = undefined }
        resolve(database)
      }
      request.onerror = () => { this.databasePromise = undefined; reject(request.error) }
      request.onblocked = () => { this.databasePromise = undefined; reject(new Error('The local route database is blocked by another tab.')) }
    })
    return this.databasePromise
  }
}
