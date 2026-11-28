import type { RoutePlan } from '@endurance-route-planner/shared'
import type { RouteRepository } from './routeRepository'

const DATABASE_NAME = 'endurance-route-planner'
const DATABASE_VERSION = 2
const STORE_NAME = 'workspace'
const ACTIVE_ROUTE_KEY = 'active-route'
const LOCAL_STORAGE_KEY = 'endurance-route-planner:active-route'
const SAVED_ROUTES_KEY = 'saved-routes'
const SAVED_ROUTES_STORAGE_KEY = 'endurance-route-planner:saved-routes:v1'

export interface SavedLocalRoute {
  id: string
  route: RoutePlan
  savedAt: string
  updatedAt: string
}

/**
 * Browser-only persistence for standalone mode. IndexedDB is used for route
 * geometry because imported GPX/TCX tracks can exceed localStorage's small
 * synchronous quota. localStorage remains a fallback for restricted browsers.
 */
export class LocalRouteRepository implements RouteRepository {
  private databasePromise?: Promise<IDBDatabase>

  async loadActiveRoute(): Promise<RoutePlan | null> {
    try {
      if (typeof indexedDB === 'undefined') return this.loadFallback()
      const database = await this.openDatabase()
      const savedRoute = await new Promise<RoutePlan | null>((resolve, reject) => {
        const request = database
          .transaction(STORE_NAME, 'readonly')
          .objectStore(STORE_NAME)
          .get(ACTIVE_ROUTE_KEY)
        request.onsuccess = () => resolve((request.result as RoutePlan | undefined) ?? null)
        request.onerror = () => reject(request.error)
      })
      // A previous browser session may have needed the localStorage fallback.
      // Check it when IndexedDB is available but has no active-route record.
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
        const request = database
          .transaction(STORE_NAME, 'readonly')
          .objectStore(STORE_NAME)
          .get(SAVED_ROUTES_KEY)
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
      id: existing?.id ?? this.createId(),
      route: snapshot,
      savedAt: existing?.savedAt ?? now,
      updatedAt: now,
    }
    const next = existing
      ? routes.map((item) => (item.id === entry.id ? entry : item))
      : [entry, ...routes]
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
      try {
        localStorage.setItem(SAVED_ROUTES_STORAGE_KEY, JSON.stringify(routes))
      } catch {
        throw new Error('Unable to save routes in this browser. Browser storage may be full.')
      }
    }
  }

  private loadSavedRoutesFallback(): SavedLocalRoute[] {
    try {
      const value = localStorage.getItem(SAVED_ROUTES_STORAGE_KEY)
      const parsed: unknown = value ? JSON.parse(value) : []
      return Array.isArray(parsed) ? (parsed as SavedLocalRoute[]) : []
    } catch (error) {
      console.warn('Unable to read saved routes from browser storage.', error)
      return []
    }
  }

  private createId(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function')
      return crypto.randomUUID()
    return `route-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }

  async saveActiveRoute(route: RoutePlan): Promise<void> {
    // JSON serialization removes Vue's reactive proxies before structured storage.
    const snapshot = JSON.parse(JSON.stringify(route)) as RoutePlan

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
    } catch (error) {
      console.warn('IndexedDB could not save the route; trying browser storage.', error)
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(snapshot))
      } catch (fallbackError) {
        console.error('Unable to persist the local route in this browser.', fallbackError)
      }
    }
  }

  private loadFallback(): RoutePlan | null {
    try {
      const value = localStorage.getItem(LOCAL_STORAGE_KEY)
      return value ? (JSON.parse(value) as RoutePlan) : null
    } catch (error) {
      console.warn('Unable to read the browser-storage route backup.', error)
      return null
    }
  }

  private openDatabase(): Promise<IDBDatabase> {
    if (this.databasePromise) return this.databasePromise

    this.databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION)
      request.onupgradeneeded = () => {
        const database = request.result
        if (!database.objectStoreNames.contains(STORE_NAME)) {
          database.createObjectStore(STORE_NAME)
        }
      }
      request.onsuccess = () => {
        const database = request.result
        database.onversionchange = () => {
          database.close()
          this.databasePromise = undefined
        }
        resolve(database)
      }
      request.onerror = () => {
        this.databasePromise = undefined
        reject(request.error)
      }
      request.onblocked = () => {
        this.databasePromise = undefined
        reject(new Error('The local route database is blocked by another tab.'))
      }
    })

    return this.databasePromise
  }
}
