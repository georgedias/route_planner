import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  Logger,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
} from '@nestjs/common'
import { createHash } from 'node:crypto'
import { readBoundedResponse } from './bounded-response'
import { sharedOverpassBudget } from './overpass-budget'

type RestStopCategory = 'convenience' | 'fuel' | 'food' | 'restrooms' | 'water'
type Coordinate = [number, number]

export interface RestStopSearchRequest {
  coordinates: Coordinate[]
  radiusMeters: number
  categories: RestStopCategory[]
}

export interface RestStopSearchResult {
  id: string
  name: string | null
  category: RestStopCategory
  longitude: number
  latitude: number
  tags: Record<string, string>
}

interface OverpassElement {
  type?: string
  id?: number
  lat?: number
  lon?: number
  center?: { lat?: number; lon?: number }
  tags?: Record<string, string>
}

interface OverpassResponse {
  elements?: OverpassElement[]
  osm3s?: { timestamp_osm_base?: string }
}

interface CacheEntry {
  expiresAt: number
  value: { results: RestStopSearchResult[]; osmTimestamp: string | null }
}

interface EndpointHealth {
  consecutiveFailures: number
  cooldownUntil: number
  probeInProgress: boolean
}

const DEFAULT_OVERPASS_ENDPOINTS = [
  'https://ovp.dresel.systems/api-na/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]
const TRANSIENT_OVERPASS_STATUSES = new Set([408, 429, 500, 502, 503, 504])
const OVERPASS_TIMEOUT_MS = 30_000
const FAILOVER_DELAY_MS = 500
const ENDPOINT_FAILURE_THRESHOLD = 2
const ENDPOINT_COOLDOWN_MS = 60_000

const ALLOWED_RADII = new Set([500, 1000, 2000, 5000])
const ALLOWED_CATEGORIES = new Set<RestStopCategory>([
  'convenience',
  'fuel',
  'food',
  'restrooms',
  'water',
])
const CATEGORY_LABELS: Record<RestStopCategory, string> = {
  convenience: 'Convenience store',
  fuel: 'Gas station',
  food: 'Café or restaurant',
  restrooms: 'Public restroom',
  water: 'Drinking water',
}

@Injectable()
export class RestStopDiscoveryService {
  private readonly logger = new Logger(RestStopDiscoveryService.name)
  private readonly cache = new Map<string, CacheEntry>()
  private readonly endpoints = this.resolveEndpoints()
  private readonly endpointHealth = new Map<string, EndpointHealth>()
  private nextEndpointIndex = 0
  private readonly userAgent =
    process.env.OVERPASS_USER_AGENT ||
    'EnduranceRoutePlanner/0.2 (+https://github.com/georgedias/route_planner)'

  async search(input: RestStopSearchRequest) {
    const request = this.validate(input)
    const cacheKey = createHash('sha256').update(JSON.stringify(request)).digest('hex')
    const cached = this.cache.get(cacheKey)
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.value, cached: true }
    }
    if (cached) this.cache.delete(cacheKey)

    const query = this.buildQuery(request)
    const deadline = AbortSignal.timeout(65_000)
    let payload: OverpassResponse
    try {
      payload = await sharedOverpassBudget.run(deadline, () => this.fetchOverpass(query, deadline))
    } catch (error) {
      if (error instanceof HttpException) throw error
      throw new ServiceUnavailableException('Place discovery is temporarily unavailable. Please try again later.')
    }

    const results = this.toResults(payload.elements ?? [])
    const value = {
      results,
      osmTimestamp: payload.osm3s?.timestamp_osm_base ?? null,
    }
    this.cache.set(cacheKey, { value, expiresAt: Date.now() + 5 * 60_000 })
    while (this.cache.size > 100) {
      const oldestKey = this.cache.keys().next().value
      if (oldestKey === undefined) break
      this.cache.delete(oldestKey)
    }
    return { ...value, cached: false }
  }

  /**
   * Prefer the new comma-separated endpoint list. The legacy single-endpoint
   * setting remains supported and is followed by the built-in public fallbacks.
   */
  private resolveEndpoints(): string[] {
    const configured = (process.env.OVERPASS_API_URLS || '')
      .split(',')
      .map((endpoint) => endpoint.trim())
      .filter(Boolean)

    const legacyEndpoint = process.env.OVERPASS_API_URL?.trim()
    const candidates = configured.length
      ? configured
      : legacyEndpoint
        ? [legacyEndpoint, ...DEFAULT_OVERPASS_ENDPOINTS]
        : DEFAULT_OVERPASS_ENDPOINTS

    for (const endpoint of candidates) {
      try {
        const url = new URL(endpoint)
        if (url.protocol !== 'https:' || url.username || url.password || url.hash || url.search) throw new Error()
      } catch { throw new Error('Overpass endpoints must be HTTPS URLs without credentials, query or fragment.') }
    }
    return [...new Set(candidates)]
  }

  /**
   * Try each eligible endpoint at most once per search. Failed endpoints are
   * temporarily cooled down so repeated user searches do not keep hitting an
   * overloaded public instance. A single half-open probe tests recovery.
   */
  private async fetchOverpass(query: string, deadline: AbortSignal): Promise<OverpassResponse> {
    const endpoints = this.getEligibleEndpoints()
    if (endpoints.length === 0) {
      this.logger.warn('All Overpass endpoints are cooling down or already being probed.')
      throw new ServiceUnavailableException(
        'OpenStreetMap place search is temporarily unavailable. Please try again shortly.',
      )
    }

    let lastFailure = 'unknown upstream error'
    let attempts = 0

    for (const candidate of endpoints) {
      if (attempts > 0) {
        const jitter = Math.floor(Math.random() * 250)
        await new Promise((resolve) => setTimeout(resolve, FAILOVER_DELAY_MS + jitter))
      }

      const { endpoint, isRecoveryProbe } = candidate
      const endpointState = this.getEndpointHealth(endpoint)
      if (isRecoveryProbe) {
        // Another concurrent search may have claimed this half-open probe.
        if (endpointState.probeInProgress) continue
        endpointState.probeInProgress = true
      }
      const startedAt = Date.now()

      try {
        if (deadline.aborted) throw new ServiceUnavailableException('Place discovery deadline reached.')
        this.enforceUpstreamLimit()
        attempts += 1
        const response = await fetch(endpoint, {
          method: 'POST',
          redirect: 'error',
          headers: {
            accept: 'application/json',
            'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'user-agent': this.userAgent,
          },
          body: new URLSearchParams({ data: query }),
          signal: AbortSignal.any([deadline, AbortSignal.timeout(OVERPASS_TIMEOUT_MS)]),
        })
        const elapsedMs = Date.now() - startedAt

        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined)
          if (response.status === 429) {
            sharedOverpassBudget.coolDown(response.headers.get('retry-after'))
            throw new HttpException('Place discovery is being used frequently. Please wait and try again.', HttpStatus.TOO_MANY_REQUESTS)
          }
          lastFailure = `HTTP ${response.status}`
          this.logger.warn(
            `Overpass endpoint ${endpoint} returned ${lastFailure} after ${elapsedMs} ms`,
          )

          if (!TRANSIENT_OVERPASS_STATUSES.has(response.status)) {
            throw new BadGatewayException(
              'The OpenStreetMap place search service returned an error.',
            )
          }
          this.recordEndpointFailure(endpoint, isRecoveryProbe)
          continue
        }

        const responseBody = await readBoundedResponse(response)
        let payload: OverpassResponse
        try {
          payload = JSON.parse(responseBody) as OverpassResponse
        } catch {
          throw new Error('Overpass returned invalid JSON.')
        }
        if (!payload || !Array.isArray(payload.elements)) {
          throw new Error('Overpass returned a response without an elements array.')
        }

        this.recordEndpointSuccess(endpoint)
        this.logger.debug(`Overpass search succeeded via ${endpoint} in ${elapsedMs} ms.`)
        return payload
      } catch (error) {
        if (error instanceof HttpException) throw error
        lastFailure = error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name) ? 'timeout' : 'upstream response or transport failure'
        this.recordEndpointFailure(endpoint, isRecoveryProbe)
        this.logger.warn(
          `Overpass endpoint ${endpoint} failed after ${Date.now() - startedAt} ms: ${lastFailure}`,
        )
      } finally {
        if (isRecoveryProbe) {
          const state = this.endpointHealth.get(endpoint)
          if (state) state.probeInProgress = false
        }
      }
    }

    this.logger.warn(
      `All eligible Overpass endpoints failed (${attempts} attempts). Last failure: ${lastFailure}`,
    )
    throw new ServiceUnavailableException(
      'OpenStreetMap place search is temporarily unavailable. Please try again later.',
    )
  }

  /** Select healthy endpoints in rotating order and reserve half-open probes. */
  private getEligibleEndpoints(): Array<{ endpoint: string; isRecoveryProbe: boolean }> {
    const now = Date.now()
    const eligible: Array<{ endpoint: string; isRecoveryProbe: boolean }> = []
    const endpointCount = this.endpoints.length
    if (endpointCount === 0) return eligible

    const startIndex = this.nextEndpointIndex % endpointCount
    this.nextEndpointIndex = (startIndex + 1) % endpointCount

    for (let offset = 0; offset < endpointCount; offset += 1) {
      const endpoint = this.endpoints[(startIndex + offset) % endpointCount]
      const state = this.getEndpointHealth(endpoint)
      if (state.cooldownUntil > now || state.probeInProgress) continue

      const isRecoveryProbe = state.cooldownUntil > 0
      eligible.push({ endpoint, isRecoveryProbe })
    }

    return eligible
  }

  private getEndpointHealth(endpoint: string): EndpointHealth {
    let state = this.endpointHealth.get(endpoint)
    if (!state) {
      state = { consecutiveFailures: 0, cooldownUntil: 0, probeInProgress: false }
      this.endpointHealth.set(endpoint, state)
    }
    return state
  }

  private recordEndpointFailure(endpoint: string, wasRecoveryProbe: boolean) {
    const state = this.getEndpointHealth(endpoint)
    state.consecutiveFailures += 1
    if (wasRecoveryProbe || state.consecutiveFailures >= ENDPOINT_FAILURE_THRESHOLD) {
      state.cooldownUntil = Date.now() + ENDPOINT_COOLDOWN_MS
      this.logger.warn(
        `Overpass endpoint ${endpoint} placed in cooldown for ${ENDPOINT_COOLDOWN_MS} ms after ${state.consecutiveFailures} consecutive failure(s).`,
      )
    }
  }

  private recordEndpointSuccess(endpoint: string) {
    const state = this.getEndpointHealth(endpoint)
    state.consecutiveFailures = 0
    state.cooldownUntil = 0
    state.probeInProgress = false
  }

  private validate(input: RestStopSearchRequest): RestStopSearchRequest {
    if (!input || !Array.isArray(input.coordinates) || input.coordinates.length < 2) {
      throw new BadRequestException('Import a route with at least two points before searching.')
    }
    if (input.coordinates.length > 20_000) {
      throw new BadRequestException('The route contains too many geometry points to search.')
    }
    const coordinates = input.coordinates.map((point) => {
      if (
        !Array.isArray(point) ||
        point.length < 2 ||
        !Number.isFinite(point[0]) ||
        !Number.isFinite(point[1]) ||
        Math.abs(point[0]) > 180 ||
        Math.abs(point[1]) > 90
      ) {
        throw new BadRequestException('The route contains invalid longitude/latitude coordinates.')
      }
      return [Number(point[0]), Number(point[1])] as Coordinate
    })
    const radiusMeters = Number(input.radiusMeters)
    if (!ALLOWED_RADII.has(radiusMeters)) {
      throw new BadRequestException('Choose a supported search radius: 500 m, 1 km, 2 km, or 5 km.')
    }
    if (!Array.isArray(input.categories)) {
      throw new BadRequestException('Select at least one place category.')
    }
    const categories = [...new Set(input.categories)]
    if (
      categories.length === 0 ||
      categories.some((category) => !ALLOWED_CATEGORIES.has(category))
    ) {
      throw new BadRequestException('Select at least one supported place category.')
    }
    return { coordinates, radiusMeters, categories }
  }

  private enforceUpstreamLimit() {
    if (!sharedOverpassBudget.take()) {
      throw new HttpException(
        'Place discovery is being used frequently. Please wait up to a minute and try again.',
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }
  }

  private buildQuery(request: RestStopSearchRequest) {
    const path = this.sampleRoute(request.coordinates)
      .map(([longitude, latitude]) => `${latitude.toFixed(6)},${longitude.toFixed(6)}`)
      .join(',')
    const clauses: string[] = []
    if (request.categories.includes('convenience')) {
      clauses.push(
        `nwr[shop~"^(convenience|supermarket)$"](around:${request.radiusMeters},${path});`,
      )
    }
    const amenities: string[] = []
    if (request.categories.includes('fuel')) amenities.push('fuel')
    if (request.categories.includes('food')) amenities.push('cafe', 'restaurant', 'fast_food')
    if (request.categories.includes('restrooms')) amenities.push('toilets')
    if (request.categories.includes('water')) amenities.push('drinking_water')
    if (amenities.length) {
      clauses.push(
        `nwr[amenity~"^(${[...new Set(amenities)].join('|')})$"](around:${request.radiusMeters},${path});`,
      )
    }
    return `[out:json][timeout:25];(${clauses.join('')});out center;`
  }

  /**
   * Build a compact linestring for Overpass. A 0.5 km minimum sampling interval
   * preserves useful detail for the smallest supported search radius while
   * capping very long imported tracks at 250 query coordinates.
   */
  private sampleRoute(coordinates: Coordinate[]): Coordinate[] {
    const cumulative = [0]
    for (let index = 1; index < coordinates.length; index += 1) {
      cumulative.push(
        cumulative[index - 1] + this.distanceKm(coordinates[index - 1], coordinates[index]),
      )
    }
    const totalKm = cumulative[cumulative.length - 1]
    if (!Number.isFinite(totalKm) || totalKm <= 0) {
      throw new BadRequestException('The route geometry does not contain a usable distance.')
    }
    if (totalKm > 5000) {
      throw new BadRequestException('Rest stop discovery supports routes up to 5,000 km.')
    }
    const intervalKm = Math.max(0.5, totalKm / 249)
    const sampled: Coordinate[] = [coordinates[0]]
    let nextDistance = intervalKm
    let segment = 1
    while (nextDistance < totalKm && sampled.length < 249) {
      while (segment < cumulative.length - 1 && cumulative[segment] < nextDistance) segment += 1
      const segmentStart = cumulative[segment - 1]
      const segmentLength = cumulative[segment] - segmentStart
      const fraction = segmentLength > 0 ? (nextDistance - segmentStart) / segmentLength : 0
      const [lon1, lat1] = coordinates[segment - 1]
      const [lon2, lat2] = coordinates[segment]
      sampled.push([lon1 + (lon2 - lon1) * fraction, lat1 + (lat2 - lat1) * fraction])
      nextDistance += intervalKm
    }
    const last = coordinates[coordinates.length - 1]
    if (sampled.length < 250) sampled.push(last)
    return sampled
  }

  private distanceKm(a: Coordinate, b: Coordinate) {
    const radians = (degrees: number) => (degrees * Math.PI) / 180
    const [lon1, lat1] = a.map(radians)
    const [lon2, lat2] = b.map(radians)
    const dLat = lat2 - lat1
    const dLon = lon2 - lon1
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2
    return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
  }

  private toResults(elements: OverpassElement[]): RestStopSearchResult[] {
    const seen = new Set<string>()
    const results: RestStopSearchResult[] = []
    for (const element of elements) {
      if (!element.type || !element.id) continue
      const id = `${element.type}/${element.id}`
      if (seen.has(id)) continue
      seen.add(id)
      const longitude = element.lon ?? element.center?.lon
      const latitude = element.lat ?? element.center?.lat
      if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) continue
      const tags = element.tags ?? {}
      const category = this.classify(tags)
      if (!category) continue
      const usefulTags: Record<string, string> = {}
      for (const key of [
        'brand',
        'operator',
        'opening_hours',
        'phone',
        'website',
        'access',
        'fee',
        'drinking_water',
        'toilets',
        'wheelchair',
        'cuisine',
        'shop',
        'amenity',
      ]) {
        if (tags[key]) usefulTags[key] = tags[key]
      }
      results.push({
        id,
        name: tags.name || tags.brand || null,
        category,
        longitude: Number(longitude),
        latitude: Number(latitude),
        tags: usefulTags,
      })
      if (results.length >= 500) break
    }
    return results
  }

  private classify(tags: Record<string, string>): RestStopCategory | null {
    if (tags.shop === 'convenience' || tags.shop === 'supermarket') return 'convenience'
    if (tags.amenity === 'fuel') return 'fuel'
    if (['cafe', 'restaurant', 'fast_food'].includes(tags.amenity)) return 'food'
    if (tags.amenity === 'toilets') return 'restrooms'
    if (tags.amenity === 'drinking_water') return 'water'
    return null
  }
}
