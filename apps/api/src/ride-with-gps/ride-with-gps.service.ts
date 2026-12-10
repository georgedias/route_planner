import { Injectable, BadRequestException, ServiceUnavailableException, UnauthorizedException, BadGatewayException, GatewayTimeoutException, HttpException } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

const ORIGIN = 'https://ridewithgps.com'
const PATH = '/api/v1/integrations/ridewithgps'
const STATE = 'erp_rwgps_state'
const SESSION = 'erp_rwgps_session'
const SESSION_AGE = 30 * 86400
const STATE_AGE = 600

type LibraryRoute = Record<string, unknown> & {id:number;name:string;sources:string[]}
type LibraryResult = {routes:LibraryRoute[];warnings:string[]}

@Injectable()
export class RideWithGpsService {
  constructor(private readonly config: ConfigService) {}
  private required(name: string): string {
    const value = this.config.get<string>(name)?.trim()
    if (!value || /^YOUR_/i.test(value)) throw new ServiceUnavailableException(`Ride with GPS is not configured (${name}).`)
    return value
  }
  private key(name: string): Buffer {
    const key = Buffer.from(this.required(name), 'base64')
    if (key.length !== 32) throw new ServiceUnavailableException(`${name} must be a base64-encoded 32-byte key.`)
    return key
  }
  private url(name: string): string {
    const raw = this.required(name)
    try {
      const u = new URL(raw)
      if (u.username || u.password || u.hash || (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)))) throw new Error()
      return u.toString()
    } catch { throw new ServiceUnavailableException(`Invalid ${name}. Use HTTPS or loopback HTTP.`) }
  }
  private origins(): string[] { return (this.config.get<string>('WEB_ORIGIN') || 'http://localhost:5173').split(',').map(s => s.trim()).filter(Boolean) }
  getReturnUrl(): string {
    const url = this.url('RWGPS_RETURN_URL')
    if (!this.origins().includes(new URL(url).origin)) throw new ServiceUnavailableException('Ride with GPS return origin is not allowed.')
    return url
  }
  private validateConfig() {
    for (const name of ['RWGPS_API_KEY','RWGPS_CLIENT_ID','RWGPS_CLIENT_SECRET']) this.required(name)
    this.url('RWGPS_REDIRECT_URI'); this.getReturnUrl()
    if (this.key('RWGPS_STATE_SECRET').equals(this.key('RWGPS_SESSION_ENCRYPTION_KEY'))) throw new ServiceUnavailableException('OAuth state and session keys must be different.')
  }
  private cookie(name: string, value: string, age: number): string {
    return `${name}=${encodeURIComponent(value)}; Path=${PATH}; HttpOnly; SameSite=Lax; Max-Age=${age}${this.config.get<string>('NODE_ENV') === 'production' ? '; Secure' : ''}`
  }
  clearStateCookie() { return this.cookie(STATE, '', 0) }
  clearSessionCookie() { return this.cookie(SESSION, '', 0) }
  private readCookie(header: string | undefined, name: string): string {
    try { return decodeURIComponent(header?.split(';').map(s => s.trim()).find(s => s.startsWith(`${name}=`))?.slice(name.length + 1) || '') } catch { return '' }
  }
  getStateCookie(header?: string) { return this.readCookie(header, STATE) }
  createState() {
    this.validateConfig()
    const payload = `${Date.now()}.${randomBytes(32).toString('base64url')}`
    const state = `${payload}.${createHmac('sha256', this.key('RWGPS_STATE_SECRET')).update(payload).digest('base64url')}`
    const url = new URL('/oauth/authorize', ORIGIN)
    url.search = new URLSearchParams({client_id:this.required('RWGPS_CLIENT_ID'),redirect_uri:this.url('RWGPS_REDIRECT_URI'),response_type:'code',state}).toString()
    return {state,cookie:this.cookie(STATE,state,STATE_AGE),authorizationUrl:url.toString()}
  }
  verifyState(state: string, cookie: string): boolean {
    if (typeof state !== 'string' || !state || state !== cookie || state.length > 256) return false
    const parts = state.split('.')
    if (parts.length !== 3) return false
    const [stamp,nonce,signature] = parts
    const age = Date.now() - Number(stamp)
    if (!/^\d+$/.test(stamp) || !nonce || !Number.isFinite(age) || age < 0 || age > STATE_AGE * 1000) return false
    const expected = createHmac('sha256',this.key('RWGPS_STATE_SECRET')).update(`${stamp}.${nonce}`).digest()
    const actual = Buffer.from(signature,'base64url')
    return actual.length === expected.length && timingSafeEqual(actual,expected)
  }
  private async upstream(url: string | URL, init: RequestInit = {}, json = true): Promise<Record<string, unknown>> {
    try {
      const response = await fetch(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)})
      if (response.status === 401) throw new UnauthorizedException('Ride with GPS authorization expired or was revoked. Reconnect your account.')
      if (response.status === 403) throw new HttpException('Ride with GPS denied access to this resource.',403)
      if (response.status === 429) throw new HttpException('Ride with GPS rate limit reached. Try again later.',429)
      if (response.status === 404) throw new HttpException('Ride with GPS resource not found.',404)
      if (!response.ok) throw new BadGatewayException('Ride with GPS rejected the upstream request.')
      if (!json) return {}
      const body: unknown = await response.json()
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadGatewayException('Invalid Ride with GPS response.')
      return body as Record<string,unknown>
    } catch (error) {
      if (error instanceof HttpException) throw error
      if (error instanceof Error && ['TimeoutError','AbortError'].includes(error.name)) throw new GatewayTimeoutException('Ride with GPS request timed out.')
      throw new BadGatewayException('Ride with GPS returned an unreadable response or is unavailable.')
    }
  }
  private post(path: string, body: Record<string,string>, json = true) { return this.upstream(`${ORIGIN}${path}`,{method:'POST',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(body)},json) }
  async exchangeCode(code: string) {
    this.validateConfig()
    const data = await this.post('/oauth/token.json',{grant_type:'authorization_code',code,client_id:this.required('RWGPS_CLIENT_ID'),client_secret:this.required('RWGPS_CLIENT_SECRET'),redirect_uri:this.url('RWGPS_REDIRECT_URI')})
    if (typeof data.access_token !== 'string' || !data.access_token.trim()) throw new UnauthorizedException('Ride with GPS authorization could not be completed.')
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm',this.key('RWGPS_SESSION_ENCRYPTION_KEY'),iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify({token:data.access_token,connectedAt:Date.now()}),'utf8'),cipher.final()])
    return {cookie:this.cookie(SESSION,Buffer.concat([iv,cipher.getAuthTag(),encrypted]).toString('base64url'),SESSION_AGE)}
  }
  private readSession(header?: string): {token:string} | null {
    try {
      const raw = this.readCookie(header,SESSION)
      if (!raw || raw.length > 8192) return null
      const payload = Buffer.from(raw,'base64url')
      if (payload.length < 29) return null
      const cipher = createDecipheriv('aes-256-gcm',this.key('RWGPS_SESSION_ENCRYPTION_KEY'),payload.subarray(0,12))
      cipher.setAuthTag(payload.subarray(12,28))
      const data = JSON.parse(Buffer.concat([cipher.update(payload.subarray(28)),cipher.final()]).toString('utf8'))
      const age = Date.now() - data.connectedAt
      return typeof data.token === 'string' && data.token.length > 0 && typeof data.connectedAt === 'number' && Number.isFinite(age) && age >= 0 && age <= SESSION_AGE * 1000 ? {token:data.token} : null
    } catch { return null }
  }
  isConnected(header?: string) { return this.readSession(header) !== null }
  private headers(header?: string) {
    const session = this.readSession(header)
    if (!session) throw new UnauthorizedException('Connect your Ride with GPS account first.')
    return {'x-rwgps-api-key':this.required('RWGPS_API_KEY'),authorization:`Bearer ${session.token}`,accept:'application/json'}
  }
  async accountIdentity(header?: string): Promise<{ id: string; name: string }> {
    const body = await this.upstream(`${ORIGIN}/api/v1/users/current.json`, {headers: this.headers(header)})
    const user = body.user as Record<string, unknown> | undefined
    if (!user || !Number.isSafeInteger(user.id) || Number(user.id) <= 0) throw new BadGatewayException('Invalid Ride with GPS account identity.')
    const name = [user.name, user.display_name, [user.first_name, user.last_name].filter(v => typeof v === 'string').join(' ')].find(v => typeof v === 'string' && v.trim())
    return {id: String(user.id), name: typeof name === 'string' ? name.trim().slice(0, 160) : `Ride with GPS #${user.id}`}
  }
  async assertWorkspace(header: string | undefined, expected: string | undefined) {
    if (expected === undefined) return // compatibility with existing API clients
    if ((await this.accountIdentity(header)).id !== expected) throw new UnauthorizedException('Account changed. Reload ERP to switch workspaces.')
  }
  private readonly snapshots = new Map<string, {expires:number; routes: Array<Record<string,unknown> & {id:number;name:string;sources:string[]}>}>()
  private readonly pending = new Map<string, {promise:Promise<LibraryResult>; invalidated:boolean}>()
  private snapshotKey(header: string | undefined) {
    const raw = this.readCookie(header, SESSION)
    return raw && this.readSession(header) ? createHmac('sha256',this.key('RWGPS_SESSION_ENCRYPTION_KEY')).update(raw).digest('hex') : ''
  }
  invalidateSnapshots(header?: string) {
    const key = this.snapshotKey(header)
    if (!key) return
    for (const k of this.snapshots.keys()) if (k.startsWith(key+':')) this.snapshots.delete(k)
    for (const [k,job] of this.pending) if (k.startsWith(key+':')) { job.invalidated = true; this.pending.delete(k) }
  }
  async listRoutes(header: string | undefined, page: number, search: string, source = 'all', visibility = 'all', pageSize = 100, refresh = false, cacheEnabled = false, expectedAccount?: string) {
    if (![10,25,50,100].includes(pageSize) || !Number.isSafeInteger(page) || page < 1 || typeof search !== 'string' || search.length > 200 || !['all','account','pinned'].includes(source) || typeof visibility !== 'string' || !/^[a-z_]{1,40}$/.test(visibility)) throw new BadRequestException('Invalid route library filters.')
    const headers = this.headers(header)
    type Route = Record<string, unknown> & {id: number; name: string; sources: string[]}
    let key = ''
    if (cacheEnabled) {
      try {
        const account = await this.accountIdentity(header)
        if (expectedAccount !== undefined && account.id !== expectedAccount) throw new UnauthorizedException('Account changed. Reload ERP to switch workspaces.')
        key = this.snapshotKey(header)+':'+account.id+':'+source
      } catch (error) { this.invalidateSnapshots(header); throw error }
    } else await this.assertWorkspace(header,expectedAccount)
    const cached = key && !refresh ? this.snapshots.get(key) : undefined
    const paginate = (all: Route[], warnings: string[]) => {
      const matching = all.filter(r => (visibility === 'all' || r.visibility === visibility) && r.name.toLowerCase().includes(search.trim().toLowerCase())).sort((a,b) => a.name.localeCompare(b.name) || a.id-b.id)
      return {routes:matching.slice((page-1)*pageSize,page*pageSize),meta:{pagination:{record_count:matching.length,page_count:Math.ceil(matching.length/pageSize),page_size:pageSize},warnings:[...new Set(warnings)],visibility_options:[...new Set(all.map(r=>r.visibility).filter((v): v is string => typeof v === 'string' && /^[a-z_]{1,40}$/.test(v)))]}}
    }
    if (cached && cached.expires > Date.now()) { this.snapshots.delete(key); this.snapshots.set(key,cached); return paginate(cached.routes,[]) }
    if (key) this.snapshots.delete(key)
    const existing = key ? this.pending.get(key) : undefined
    if (existing) {
      const result = await existing.promise
      if (existing.invalidated || !this.readSession(header)) throw new UnauthorizedException('Route library session changed.')
      return paginate(result.routes.map(r => this.normalizeRoute(r)),result.warnings)
    }
    if (key && this.pending.size >= 20) throw new HttpException('Route library is busy. Try again shortly.',429)
    const job = {promise:this.retrieveLibrary(header,headers,source),invalidated:false}
    if (key) this.pending.set(key,job)
    try {
      const {routes,warnings} = await job.promise
      const all = key ? routes.map(r => this.normalizeRoute(r)) : routes
      if (job.invalidated || !this.readSession(header)) throw new UnauthorizedException('Route library session changed.')
      if (key && !warnings.length && Buffer.byteLength(JSON.stringify(all)) <= 512*1024) {
        for (const [k,v] of this.snapshots) if (v.expires <= Date.now()) this.snapshots.delete(k)
        while (this.snapshots.size >= 20) this.snapshots.delete(this.snapshots.keys().next().value!)
        this.snapshots.set(key,{expires:Date.now()+60000,routes:all})
      }
      return paginate(all,warnings)
    } finally { if (key && this.pending.get(key) === job) this.pending.delete(key) }
  }
  private normalizeRoute(r: LibraryRoute): LibraryRoute {
    return {id:r.id,name:r.name,sources:r.sources,distance:typeof r.distance === "number" ? r.distance : undefined,elevation_gain:typeof r.elevation_gain === "number" ? r.elevation_gain : undefined,updated_at:typeof r.updated_at === "string" ? r.updated_at : undefined,visibility:typeof r.visibility === "string" ? r.visibility : undefined}
  }
  private async retrieveLibrary(header: string | undefined, headers: Record<string,string>, source: string): Promise<LibraryResult> {
    const merged = new Map<number, LibraryRoute>()
    const warnings: string[] = []
    const add = (rows: unknown, origin: string) => {
      if (!Array.isArray(rows)) throw new BadGatewayException('Invalid Ride with GPS route list.')
      for (const row of rows) {
        if (!row || !Number.isSafeInteger(row.id) || row.id <= 0 || typeof row.name !== 'string') { warnings.push('Some invalid route records were omitted.'); continue }
        const old = merged.get(row.id)
        merged.set(row.id, {...row, ...old, sources: [...new Set([...(old?.sources ?? []), origin])]})
      }
    }
    // Keep the existing OAuth Bearer authentication for both endpoints.
    const jobs: Array<{source: string; run: () => Promise<void>}> = []
    if (source !== 'pinned') jobs.push({source:'account', run: async () => {
      for (let n = 1; n <= 10; n++) {
        const url = new URL(`${ORIGIN}/api/v1/routes.json`)
        url.search = new URLSearchParams({page:String(n),page_size:'100'}).toString()
        const body = await this.upstream(url,{headers})
        add(body.routes,'account')
        const pagination = (body.meta as {pagination?: {page_count?: number}} | undefined)?.pagination
        if (!Number.isSafeInteger(pagination?.page_count) || Number(pagination?.page_count) < 0) throw new BadGatewayException('Invalid account pagination metadata.')
        if (n >= Number(pagination?.page_count)) return
      }
      warnings.push('Account library exceeds the 1,000-route retrieval limit; results are incomplete.')
    }})
    if (source !== 'account') jobs.push({source:'pinned', run: async () => {
      const body = await this.upstream(`${ORIGIN}/api/v1/collections/pinned.json`,{headers})
      add((body.collection as {routes?: unknown} | undefined)?.routes,'pinned')
    }})
    const outcomes = await Promise.allSettled(jobs.map(j => j.run()))
    let successes = 0
    for (let i = 0; i < outcomes.length; i++) {
      const outcome = outcomes[i]
      if (outcome.status === 'fulfilled') { successes++; continue }
      if (outcome.reason instanceof UnauthorizedException || (outcome.reason instanceof HttpException && outcome.reason.getStatus() === 403)) { this.invalidateSnapshots(header); throw outcome.reason }
      warnings.push(`Unable to fully retrieve ${jobs[i].source} routes (${outcome.reason instanceof HttpException ? outcome.reason.getStatus() : 'upstream error'}).`)
    }
    if (!successes && !merged.size) { const failure = outcomes.find(o => o.status === 'rejected'); if (failure?.status === 'rejected') throw failure.reason }
    return {routes:[...merged.values()],warnings}
  }
  async getRoute(header: string | undefined,id: number) {
    if (!Number.isSafeInteger(id) || id <= 0) throw new BadRequestException('Invalid Ride with GPS route ID.')
    const body = await this.upstream(`${ORIGIN}/api/v1/routes/${id}.json`,{headers:this.headers(header)})
    if (!body.route || typeof body.route !== 'object' || Array.isArray(body.route)) throw new BadGatewayException('Invalid Ride with GPS route response.')
    return body.route
  }
  async revoke(header?: string): Promise<boolean> {
    const session = this.readSession(header)
    if (!session) return false
    try { await this.post('/oauth/revoke.json',{client_id:this.required('RWGPS_CLIENT_ID'),client_secret:this.required('RWGPS_CLIENT_SECRET'),token:session.token},false); return true } catch { return false }
  }
  assertTrustedOrigin(origin?: string, marker?: string) {
    if (marker !== '1' || !origin || !this.origins().includes(origin)) throw new UnauthorizedException('Request origin or marker is not allowed.')
  }
}
