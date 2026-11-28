import {
  Injectable,
  BadRequestException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto'

const RWGPS_ORIGIN = 'https://ridewithgps.com'
const RWGPS_API = `${RWGPS_ORIGIN}/api/v1`
const STATE_COOKIE = 'erp_rwgps_state'
const SESSION_COOKIE = 'erp_rwgps_session'
const SESSION_MAX_AGE = 60 * 60 * 24 * 30

type TokenResponse = { access_token?: string; user_id?: number; created_at?: number }
type RouteSummary = Record<string, unknown> & { id: number; name: string }

@Injectable()
export class RideWithGpsService {
  constructor(private readonly config: ConfigService) {}

  private required(name: string): string {
    const value = this.config.get<string>(name)
    if (!value) throw new ServiceUnavailableException(`Ride with GPS is not configured (${name}).`)
    return value
  }

  private get apiKey() {
    return this.required('RWGPS_API_KEY')
  }
  private get clientId() {
    return this.required('RWGPS_CLIENT_ID')
  }
  private get clientSecret() {
    return this.required('RWGPS_CLIENT_SECRET')
  }
  private get redirectUri() {
    return this.required('RWGPS_REDIRECT_URI')
  }
  private get encryptionKey(): Buffer {
    const raw = this.required('RWGPS_SESSION_ENCRYPTION_KEY')
    const key = Buffer.from(raw, 'base64')
    if (key.length !== 32)
      throw new ServiceUnavailableException(
        'RWGPS_SESSION_ENCRYPTION_KEY must be a base64-encoded 32-byte key.',
      )
    return key
  }
  private get stateKey(): string {
    return this.required('RWGPS_STATE_SECRET')
  }
  private get returnUrl(): string {
    return this.required('RWGPS_RETURN_URL')
  }

  createState(): { state: string; cookie: string; authorizationUrl: string } {
    const nonce = randomBytes(32).toString('base64url')
    const signature = createHmac('sha256', this.stateKey).update(nonce).digest('base64url')
    const state = `${nonce}.${signature}`
    const authorization = new URL('/oauth/authorize', RWGPS_ORIGIN)
    authorization.searchParams.set('client_id', this.clientId)
    authorization.searchParams.set('redirect_uri', this.redirectUri)
    authorization.searchParams.set('response_type', 'code')
    authorization.searchParams.set('state', state)
    return {
      state,
      cookie: this.cookie(STATE_COOKIE, state, 600, 'Lax'),
      authorizationUrl: authorization.toString(),
    }
  }

  verifyState(state: string, cookieState: string): boolean {
    if (!state || !cookieState || state !== cookieState) return false
    const [nonce, signature] = state.split('.')
    if (!nonce || !signature) return false
    const expected = createHmac('sha256', this.stateKey).update(nonce).digest()
    let actual: Buffer
    try {
      actual = Buffer.from(signature, 'base64url')
    } catch {
      return false
    }
    return actual.length === expected.length && timingSafeEqual(actual, expected)
  }

  async exchangeCode(code: string): Promise<{ cookie: string }> {
    const response = await fetch(`${RWGPS_ORIGIN}/oauth/token.json`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        client_id: this.clientId,
        client_secret: this.clientSecret,
        redirect_uri: this.redirectUri,
      }),
    })
    const data = (await response.json()) as TokenResponse
    if (!response.ok || !data.access_token)
      throw new UnauthorizedException('Ride with GPS authorization could not be completed.')
    const encrypted = this.encrypt(
      JSON.stringify({ token: data.access_token, userId: data.user_id, connectedAt: Date.now() }),
    )
    return { cookie: this.cookie(SESSION_COOKIE, encrypted, SESSION_MAX_AGE, 'Lax') }
  }

  async revoke(cookieHeader: string | undefined): Promise<void> {
    const session = this.readSession(cookieHeader)
    if (!session) return
    try {
      await fetch(`${RWGPS_ORIGIN}/oauth/revoke.json`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          client_id: this.clientId,
          client_secret: this.clientSecret,
          token: session.token,
        }),
      })
    } catch {
      /* Clearing the local session remains the important disconnect action. */
    }
  }

  isConnected(cookieHeader?: string): boolean {
    return this.readSession(cookieHeader) !== null
  }

  async listRoutes(cookieHeader: string | undefined, page: number, search: string) {
    const session = this.readSession(cookieHeader)
    if (!session) throw new UnauthorizedException('Connect your Ride with GPS account first.')
    const url = new URL(`${RWGPS_API}/routes.json`)
    url.searchParams.set('page', String(page))
    url.searchParams.set('page_size', '100')
    if (search.trim()) url.searchParams.set('name', search.trim())
    const response = await fetch(url, {
      headers: {
        'x-rwgps-api-key': this.apiKey,
        authorization: `Bearer ${session.token}`,
        accept: 'application/json',
      },
    })
    const body = (await response.json()) as {
      routes?: RouteSummary[]
      meta?: unknown
      errors?: string[]
    }
    if (!response.ok)
      throw new UnauthorizedException(
        body.errors?.join(', ') || 'Unable to retrieve Ride with GPS routes.',
      )
    return { routes: body.routes ?? [], meta: body.meta ?? null }
  }

  async getRoute(cookieHeader: string | undefined, routeId: number) {
    const session = this.readSession(cookieHeader)
    if (!session) throw new UnauthorizedException('Connect your Ride with GPS account first.')
    if (!Number.isSafeInteger(routeId) || routeId <= 0)
      throw new BadRequestException('Invalid Ride with GPS route ID.')
    const response = await fetch(`${RWGPS_API}/routes/${routeId}.json`, {
      headers: {
        'x-rwgps-api-key': this.apiKey,
        authorization: `Bearer ${session.token}`,
        accept: 'application/json',
      },
    })
    const body = (await response.json()) as { route?: Record<string, unknown>; errors?: string[] }
    if (!response.ok || !body.route)
      throw new BadRequestException(
        body.errors?.join(', ') || 'Unable to retrieve that Ride with GPS route.',
      )
    return body.route
  }

  private readSession(cookieHeader?: string): { token: string; userId?: number } | null {
    const value = this.readCookie(cookieHeader, SESSION_COOKIE)
    if (!value) return null
    try {
      const session = JSON.parse(this.decrypt(value)) as { token?: string; userId?: number }
      return session.token ? { token: session.token, userId: session.userId } : null
    } catch {
      return null
    }
  }

  private encrypt(value: string): string {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv)
    const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url')
  }
  private decrypt(value: string): string {
    const payload = Buffer.from(value, 'base64url')
    if (payload.length < 29) throw new Error('Invalid session')
    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, payload.subarray(0, 12))
    decipher.setAuthTag(payload.subarray(12, 28))
    return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString('utf8')
  }
  private cookie(name: string, value: string, maxAge: number, sameSite: 'Lax' | 'None'): string {
    const production = this.config.get<string>('NODE_ENV') === 'production'
    const secure = production ? '; Secure' : ''
    const cookieSite = production ? sameSite : 'Lax'
    return `${name}=${encodeURIComponent(value)}; Path=/api/v1/integrations/ridewithgps; HttpOnly; SameSite=${cookieSite}; Max-Age=${maxAge}${secure}`
  }
  clearSessionCookie(): string {
    const production = this.config.get<string>('NODE_ENV') === 'production'
    return `${SESSION_COOKIE}=; Path=/api/v1/integrations/ridewithgps; HttpOnly; SameSite=Lax; Max-Age=0${production ? '; Secure' : ''}`
  }
  clearStateCookie(): string {
    const production = this.config.get<string>('NODE_ENV') === 'production'
    return `${STATE_COOKIE}=; Path=/api/v1/integrations/ridewithgps; HttpOnly; SameSite=Lax; Max-Age=0${production ? '; Secure' : ''}`
  }
  private readCookie(header: string | undefined, name: string): string | null {
    const part = header
      ?.split(';')
      .map((item) => item.trim())
      .find((item) => item.startsWith(`${name}=`))
    if (!part) return null
    try {
      return decodeURIComponent(part.slice(name.length + 1))
    } catch {
      return null
    }
  }
  getStateCookie(header?: string): string {
    return this.readCookie(header, STATE_COOKIE) ?? ''
  }
  getReturnUrl(): string {
    return this.returnUrl
  }
  assertTrustedOrigin(origin?: string): void {
    if (!origin) return
    const allowed = (this.config.get<string>('WEB_ORIGIN') || '')
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
    if (!allowed.includes(origin)) throw new UnauthorizedException('Request origin is not allowed.')
  }
}
