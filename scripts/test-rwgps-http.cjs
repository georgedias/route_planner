'use strict'
const { test, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { createRequire } = require('node:module')
const apiRequire = createRequire(path.resolve(__dirname, '../apps/api/package.json'))
apiRequire('reflect-metadata')
const ts = apiRequire('typescript')
const { Module, ValidationPipe } = apiRequire('@nestjs/common')
const { NestFactory } = apiRequire('@nestjs/core')
const { ConfigService } = apiRequire('@nestjs/config')
const oldLoader = require.extensions['.ts']
let Service, Controller, HealthModule
try {
  require.extensions['.ts'] = (mod, file) =>
    mod._compile(
      ts.transpileModule(fs.readFileSync(file, 'utf8'), {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2022,
          experimentalDecorators: true,
          emitDecoratorMetadata: true,
        },
      }).outputText,
      file,
    )
  ;({ RideWithGpsService: Service } = apiRequire('./src/ride-with-gps/ride-with-gps.service.ts'))
  ;({ RideWithGpsController: Controller } = apiRequire(
    './src/ride-with-gps/ride-with-gps.controller.ts',
  ))
  ;({ HealthModule } = apiRequire('./src/health/health.module.ts'))
} finally {
  if (oldLoader) require.extensions['.ts'] = oldLoader
  else delete require.extensions['.ts']
}
const origin = 'http://localhost:5173',
  prefix = '/api/v1/integrations/ridewithgps'
const config = {
  NODE_ENV: 'production',
  WEB_ORIGIN: origin,
  RWGPS_API_KEY: 'test-api',
  RWGPS_CLIENT_ID: 'test-client',
  RWGPS_CLIENT_SECRET: 'test-secret',
  RWGPS_STATE_SECRET: Buffer.alloc(32, 1).toString('base64'),
  RWGPS_SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64'),
  RWGPS_RETURN_URL: origin + '/',
  RWGPS_REDIRECT_URI: 'http://localhost:3000' + prefix + '/callback',
}
class TestModule {}
Module({
  imports: [HealthModule],
  controllers: [Controller],
  providers: [Service, { provide: ConfigService, useValue: { get: (k) => config[k] } }],
})(TestModule)
let app, port, calls, handler
const realFetch = global.fetch
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const row = { id: 42, name: 'Synthetic route', visibility: 'members_only' }
const cookies = (r) => r.headers['set-cookie'] || []
const pair = (c) => c.split(';')[0]
const clear = (r, name) =>
  assert.ok(
    cookies(r).some((c) => c.startsWith(name + '=;') && c.includes('Max-Age=0')),
    'Expected cleared ' + name,
  )
const secure = (c, age) => {
  assert.match(c, /HttpOnly/)
  assert.match(c, /SameSite=Lax/)
  assert.match(c, /; Secure(?:;|$)/)
  assert.ok(c.includes('Path=' + prefix))
  assert.ok(c.includes('Max-Age=' + age))
}
function request(url, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: url, method, headers, timeout: 5000 },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (c) => (body += c))
        res.on('end', () => {
          let data
          try {
            data = JSON.parse(body)
          } catch {}
          resolve({ status: res.statusCode, headers: res.headers, body, data })
        })
        res.on('error', reject)
      },
    )
    req.on('timeout', () => req.destroy(new Error('Local HTTP timeout')))
    req.on('error', reject)
    req.end()
  })
}
const get = (p, headers) => request(prefix + p, { headers })
const post = (headers) => request(prefix + '/disconnect', { method: 'POST', headers })
function library() {
  handler = (u) =>
    u.includes('/collections/')
      ? json({ collection: { routes: [row], trips: [] } })
      : json({ routes: [row], meta: { pagination: { page_count: 1 } } })
}
async function state() {
  const r = await get('/connect')
  assert.equal(r.status, 200)
  return {
    state: new URL(r.data.authorizationUrl).searchParams.get('state'),
    cookie: pair(cookies(r)[0]),
  }
}
async function callback(s, query) {
  return get('/callback?' + new URLSearchParams(query), { Cookie: s.cookie })
}
async function session() {
  const s = await state()
  handler = () => json({ access_token: 'synthetic-token' })
  const r = await callback(s, { state: s.state, code: 'test-code' })
  assert.equal(r.status, 302)
  assert.equal(new URL(r.headers.location).searchParams.get('rwgps'), 'connected')
  const c = cookies(r).find((c) => c.startsWith('erp_rwgps_session='))
  assert.ok(c)
  calls.length = 0
  handler = () => {
    throw Error('Unexpected upstream request')
  }
  return pair(c)
}
before(async () => {
  global.fetch = async (u, o) => {
    const url = String(u)
    calls.push([url, o])
    assert.equal(new URL(url).origin, 'https://ridewithgps.com')
    return handler(url, o)
  }
  try {
    app = await NestFactory.create(TestModule, { logger: false, abortOnError: false })
    app.setGlobalPrefix('api/v1')
    app.enableCors({
      origin: config.WEB_ORIGIN.split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      credentials: true,
    })
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))
    await app.listen(0, '127.0.0.1')
    port = app.getHttpServer().address().port
  } catch (e) {
    global.fetch = realFetch
    if (app) await app.close()
    throw e
  }
})
after(async () => {
  try {
    if (app) await app.close()
  } finally {
    global.fetch = realFetch
  }
})
beforeEach(() => {
  calls = []
  handler = () => {
    throw Error('Unexpected upstream request')
  }
})
test('HTTP-001 health endpoint', async () => {
  const r = await request('/api/v1/health')
  assert.equal(r.status, 200)
  assert.equal(r.data.status, 'ok')
  assert.equal(r.data.database, 'not_configured')
})
test('HTTP-002 global prefix required', async () => {
  assert.equal((await request('/integrations/ridewithgps/status')).status, 404)
})
test('HTTP-003 connect returns provider authorization URL', async () => {
  const r = await get('/connect')
  assert.equal(r.status, 200)
  const u = new URL(r.data.authorizationUrl)
  assert.equal(u.origin, 'https://ridewithgps.com')
  assert.equal(u.pathname, '/oauth/authorize')
  assert.equal(u.searchParams.get('client_id'), config.RWGPS_CLIENT_ID)
  assert.ok(u.searchParams.get('state'))
  assert.equal(calls.length, 0)
})
test('HTTP-004 disconnected status clears cookie', async () => {
  const r = await get('/status')
  assert.equal(r.status, 200)
  assert.deepEqual(r.data, { connected: false })
  clear(r, 'erp_rwgps_session')
})
test('HTTP-005 authenticated status', async () => {
  const r = await get('/status', { Cookie: await session() })
  assert.deepEqual(r.data, { connected: true })
  assert.equal(calls.length, 0)
})
test('HTTP-006 unauthenticated list', async () => {
  const r = await get('/routes')
  assert.equal(r.status, 401)
  clear(r, 'erp_rwgps_session')
  assert.equal(calls.length, 0)
})
test('HTTP-007 unauthenticated detail', async () => {
  const r = await get('/routes/42')
  assert.equal(r.status, 401)
  clear(r, 'erp_rwgps_session')
  assert.equal(calls.length, 0)
})
test('HTTP-008 authenticated list', async () => {
  const c = await session()
  library()
  const r = await get('/routes?visibility=members_only', { Cookie: c })
  assert.equal(r.status, 200)
  assert.equal(r.data.meta.pagination.record_count, 1)
  assert.equal(r.data.routes[0].id, 42)
  assert.deepEqual([...r.data.routes[0].sources].sort(), ['account', 'pinned'])
  assert.equal(calls.length, 2)
})
test('HTTP-009 authenticated detail', async () => {
  const c = await session()
  handler = () => json({ route: row })
  const r = await get('/routes/42', { Cookie: c })
  assert.equal(r.status, 200)
  assert.deepEqual(r.data, row)
  assert.equal(calls[0][1].headers.authorization, 'Bearer synthetic-token')
})
test('HTTP-010 invalid route ID', async () => {
  const c = await session()
  for (const id of ['0', '-1', 'abc', '1.5', '9007199254740992'])
    assert.equal((await get('/routes/' + id, { Cookie: c })).status, 400)
  assert.equal(calls.length, 0)
})
test('HTTP-011 invalid query parameters', async () => {
  const c = await session()
  for (const q of [
    'page=0',
    'page=1.5',
    'page=abc',
    'page=1&page=2',
    'source=invalid',
    'visibility=INVALID',
    'search=' + 'x'.repeat(201),
  ])
    assert.equal((await get('/routes?' + q, { Cookie: c })).status, 400, q)
  assert.equal(calls.length, 0)
})
test('HTTP-012 successful callback redirect', async () => {
  const s = await state()
  handler = () => json({ access_token: 'synthetic-token' })
  const r = await callback(s, { state: s.state, code: 'code' })
  assert.equal(r.status, 302)
  const u = new URL(r.headers.location)
  assert.equal(u.origin, origin)
  assert.equal(u.searchParams.get('rwgps'), 'connected')
  assert.equal(calls.length, 1)
  assert.equal(cookies(r).length, 2)
  clear(r, 'erp_rwgps_state')
  assert.ok(!r.body.includes('synthetic-token'))
})
test('HTTP-013 invalid callback state', async () => {
  const s = await state()
  const r = await callback(s, { state: 'bad', code: 'code' })
  assert.equal(r.status, 302)
  assert.equal(new URL(r.headers.location).searchParams.get('rwgps'), 'failed')
  clear(r, 'erp_rwgps_state')
  assert.equal(calls.length, 0)
})
test('HTTP-014 authorization denial', async () => {
  const s = await state()
  const r = await callback(s, { state: s.state, error: 'access_denied' })
  assert.equal(r.status, 302)
  assert.equal(new URL(r.headers.location).searchParams.get('rwgps'), 'denied')
  clear(r, 'erp_rwgps_state')
  assert.equal(calls.length, 0)
})
test('HTTP-015 actual cookie headers', async () => {
  const r = await get('/connect')
  secure(cookies(r)[0], 600)
  const s = await state()
  handler = () => json({ access_token: 'synthetic-token' })
  const cb = await callback(s, { state: s.state, code: 'code' })
  secure(
    cookies(cb).find((c) => c.startsWith('erp_rwgps_session=')),
    2592000,
  )
  secure(
    cookies(cb).find((c) => c.startsWith('erp_rwgps_state=')),
    0,
  )
})
test('HTTP-016 trusted CORS origin', async () => {
  const r = await get('/status', { Origin: origin })
  assert.equal(r.headers['access-control-allow-origin'], origin)
  assert.match(r.headers.vary, /Origin/i)
})
test('HTTP-017 untrusted origin not granted CORS', async () => {
  for (const o of ['https://evil.example', origin + '.evil', 'null']) {
    const r = await get('/status', { Origin: o })
    assert.equal(r.headers['access-control-allow-origin'], undefined)
  }
})
test('HTTP-018 CORS preflight', async () => {
  const r = await request(prefix + '/disconnect', {
    method: 'OPTIONS',
    headers: {
      Origin: origin,
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'x-erp-request',
    },
  })
  assert.equal(r.status, 204)
  assert.equal(r.headers['access-control-allow-origin'], origin)
  assert.match(r.headers['access-control-allow-methods'], /POST/)
  assert.match(r.headers['access-control-allow-headers'], /x-erp-request/i)
  assert.equal(calls.length, 0)
})
test('HTTP-019 credentialed CORS', async () => {
  const r = await get('/status', { Origin: origin, Cookie: await session() })
  assert.equal(r.headers['access-control-allow-credentials'], 'true')
  assert.equal(r.headers['access-control-allow-origin'], origin)
  assert.equal(r.data.connected, true)
})
test('HTTP-020 disconnect missing or invalid marker', async () => {
  const c = await session()
  for (const h of [
    { Origin: origin, Cookie: c },
    { Origin: origin, Cookie: c, 'x-erp-request': '0' },
  ])
    assert.equal((await post(h)).status, 401)
  assert.equal(calls.length, 0)
})
test('HTTP-021 disconnect untrusted or missing origin', async () => {
  const c = await session()
  for (const h of [
    { Cookie: c, 'x-erp-request': '1' },
    { Origin: 'https://evil.example', Cookie: c, 'x-erp-request': '1' },
  ])
    assert.equal((await post(h)).status, 401)
  assert.equal(calls.length, 0)
})
test('HTTP-022 authorized disconnect', async () => {
  const c = await session()
  handler = () => json({})
  const r = await post({ Origin: origin, Cookie: c, 'x-erp-request': '1' })
  assert.equal(r.status, 200)
  assert.deepEqual(r.data, { connected: false, revoked: true })
  assert.equal(calls.length, 1)
  assert.match(calls[0][0], /\/oauth\/revoke\.json$/)
  clear(r, 'erp_rwgps_session')
})
test('HTTP-023 clearing on failed revocation', async () => {
  const c = await session()
  handler = () => json({}, 503)
  const r = await post({ Origin: origin, Cookie: c, 'x-erp-request': '1' })
  assert.equal(r.status, 200)
  assert.deepEqual(r.data, { connected: false, revoked: false })
  clear(r, 'erp_rwgps_session')
  secure(cookies(r)[0], 0)
})
test('HTTP-024 upstream 401 clears session on list and detail', async () => {
  const c = await session()
  handler = () => json({}, 401)
  for (const p of ['/routes', '/routes/42']) {
    const r = await get(p, { Cookie: c })
    assert.equal(r.status, 401)
    clear(r, 'erp_rwgps_session')
  }
})
test('HTTP-025 no-store on sensitive responses', async () => {
  const c = await session()
  library()
  for (const p of ['/connect', '/status', '/routes']) {
    const r = await get(p, { Cookie: c })
    assert.equal(r.status, 200)
    assert.equal(r.headers['cache-control'], 'no-store')
  }
  handler = () => json({ route: row })
  assert.equal((await get('/routes/42', { Cookie: c })).headers['cache-control'], 'no-store')
  const s = await state()
  assert.equal(
    (await callback(s, { state: s.state, error: 'access_denied' })).headers['cache-control'],
    'no-store',
  )
  handler = () => json({})
  assert.equal(
    (await post({ Origin: origin, Cookie: c, 'x-erp-request': '1' })).headers['cache-control'],
    'no-store',
  )
})
