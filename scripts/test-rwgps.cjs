// Run from any directory using node --test. Uses installed workspace dependencies.
const { test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { createRequire } = require('node:module')
const root = path.resolve(__dirname, '..')
const apiRequire = createRequire(path.join(root, 'apps/api/package.json'))
const ts = apiRequire('typescript')
// Compile actual source in memory, preserving Nest decorators. No production files written.
const oldLoader = require.extensions['.ts']
require.extensions['.ts'] = (mod, filename) =>
  mod._compile(
    ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        experimentalDecorators: true,
        emitDecoratorMetadata: true,
      },
    }).outputText,
    filename,
  )
apiRequire('reflect-metadata')
const { RideWithGpsService: S } = apiRequire('./src/ride-with-gps/ride-with-gps.service.ts')
const { RideWithGpsController: C } = apiRequire('./src/ride-with-gps/ride-with-gps.controller.ts')
if (oldLoader) require.extensions['.ts'] = oldLoader
else delete require.extensions['.ts']
const config = {
  RWGPS_API_KEY: 'test-api',
  RWGPS_CLIENT_ID: 'test-client',
  RWGPS_CLIENT_SECRET: 'test-secret',
  RWGPS_STATE_SECRET: Buffer.alloc(32, 1).toString('base64'),
  RWGPS_SESSION_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64'),
  RWGPS_REDIRECT_URI: 'http://localhost:3000/api/v1/integrations/ridewithgps/callback',
  RWGPS_RETURN_URL: 'http://localhost:5173/',
  WEB_ORIGIN: 'http://localhost:5173',
  NODE_ENV: 'production',
}
let s, c, calls, now, handler
const realFetch = global.fetch,
  realNow = Date.now
const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const status = (n) => (e) => e?.getStatus?.() === n
const cookie = (x) => x.split(';')[0]
const req = (header) => ({ headers: { cookie: header } })
const res = () => ({
  headers: {},
  append(k, v) {
    this.headers[k] = v
  },
  setHeader(k, v) {
    this.headers[k] = v
  },
  redirect(v) {
    return v
  },
  json(v) {
    return v
  },
})
const account = (routes, page_count = 1) => ({ routes, meta: { pagination: { page_count } } })
const row = (id, name, visibility = 'public') => ({ id, name, visibility })
beforeEach(() => {
  now = 1700000000000
  Date.now = () => now
  calls = []
  s = new S({ get: (k) => config[k] })
  c = new C(s)
  handler = () => {
    throw Error('Unexpected upstream request')
  }
  global.fetch = async (u, o) => {
    calls.push([String(u), o])
    return handler(String(u), o)
  }
})
afterEach(() => {
  global.fetch = realFetch
  Date.now = realNow
})
async function session() {
  handler = () => json({ access_token: 'synthetic-token' })
  const r = await s.exchangeCode('test-code')
  calls.length = 0
  handler = () => {
    throw Error('Unexpected upstream request')
  }
  return cookie(r.cookie)
}
function library() {
  handler = (u) =>
    u.includes('/collections/')
      ? json({
          collection: {
            routes: [row(2, 'Beta', 'members_only'), row(3, 'Gamma')],
            trips: [row(9, 'Trip')],
          },
        })
      : json(account([row(1, 'Alpha'), row(2, 'Beta', 'members_only')]))
}
test('state: signed, unique, valid, secure cookie', () => {
  const a = s.createState(),
    b = s.createState()
  assert.notEqual(a.state, b.state)
  assert.equal(s.verifyState(a.state, a.state), true)
  assert.equal(new URL(a.authorizationUrl).searchParams.get('state'), a.state)
  assert.match(a.cookie, /HttpOnly; SameSite=Lax; Max-Age=600; Secure/)
})
test('state: missing, mismatch, tampered, expired and future', () => {
  const { state } = s.createState()
  assert.equal(s.verifyState('', state), false)
  assert.equal(s.verifyState(state, 'other'), false)
  const bad = state.replace(/\.[^.]+$/, '.' + Buffer.alloc(32).toString('base64url'))
  assert.equal(s.verifyState(bad, bad), false)
  now += 600001
  assert.equal(s.verifyState(state, state), false)
  now -= 600002
  assert.equal(s.verifyState(state, state), false)
})
for (const [key, value] of [
  ['RWGPS_API_KEY', 'YOUR_KEY'],
  ['RWGPS_CLIENT_SECRET', ''],
  ['RWGPS_STATE_SECRET', 'bad'],
  ['RWGPS_STATE_SECRET', config.RWGPS_SESSION_ENCRYPTION_KEY],
  ['RWGPS_RETURN_URL', 'https://evil.example/'],
  ['RWGPS_REDIRECT_URI', 'http://evil.example/'],
])
  test('config rejects ' + key + ' ' + value.slice(0, 12), () => {
    const x = new S({ get: (k) => (k === key ? value : config[k]) })
    assert.throws(() => x.createState(), status(503))
    assert.equal(calls.length, 0)
  })
test('session: encrypted, valid, expires, tampering rejected', async () => {
  const h = await session()
  assert.ok(!h.includes('synthetic-token'))
  assert.equal(s.isConnected(h), true)
  const raw = Buffer.from(h.split('=')[1], 'base64url')
  raw[15] ^= 1
  assert.equal(s.isConnected('erp_rwgps_session=' + raw.toString('base64url')), false)
  assert.equal(s.isConnected('erp_rwgps_session=%ZZ'), false)
  assert.equal(s.isConnected(), false)
  now += 30 * 86400000 + 1
  assert.equal(s.isConnected(h), false)
})
test('session cookie attributes and clearing', async () => {
  handler = () => json({ access_token: 'synthetic-token' })
  const r = await s.exchangeCode('code')
  assert.match(r.cookie, /HttpOnly; SameSite=Lax; Max-Age=2592000; Secure/)
  assert.match(s.clearSessionCookie(), /Max-Age=0; Secure/)
  assert.match(s.clearStateCookie(), /Max-Age=0; Secure/)
})
test('unauthenticated routes never call upstream', async () => {
  await assert.rejects(s.listRoutes(undefined, 1, ''), status(401))
  await assert.rejects(s.getRoute(undefined, 1), status(401))
  assert.equal(calls.length, 0)
})
test('CSRF requires exact trusted origin and marker', () => {
  s.assertTrustedOrigin(config.WEB_ORIGIN, '1')
  for (const [o, m] of [
    [undefined, '1'],
    ['https://evil.example', '1'],
    [config.WEB_ORIGIN, undefined],
    [config.WEB_ORIGIN, '0'],
    [config.WEB_ORIGIN + '.evil', '1'],
  ])
    assert.throws(() => s.assertTrustedOrigin(o, m), status(401))
})
test('callback invalid state clears cookie without token exchange', async () => {
  const r = res()
  const url = await c.callback('code', 'bad', undefined, req(''), r)
  assert.equal(new URL(url).searchParams.get('rwgps'), 'failed')
  assert.match(r.headers['Set-Cookie'], /Max-Age=0/)
  assert.equal(calls.length, 0)
})
test('callback valid state and token exchange', async () => {
  const a = s.createState(),
    r = res()
  handler = () => json({ access_token: 'synthetic-token' })
  const url = await c.callback('code', a.state, undefined, req(cookie(a.cookie)), r)
  assert.equal(new URL(url).searchParams.get('rwgps'), 'connected')
  assert.equal(s.isConnected(cookie(r.headers['Set-Cookie'][0])), true)
  assert.match(r.headers['Set-Cookie'][1], /Max-Age=0/)
})
test('callback denial clears state without token exchange', async () => {
  const a = s.createState(),
    r = res()
  assert.equal(
    new URL(
      await c.callback(undefined, a.state, 'access_denied', req(cookie(a.cookie)), r),
    ).searchParams.get('rwgps'),
    'denied',
  )
  assert.equal(calls.length, 0)
})
test('missing access token rejected', async () => {
  handler = () => json({})
  await assert.rejects(s.exchangeCode('code'), status(401))
})
for (const [up, expected] of [
  [401, 401],
  [403, 403],
  [404, 404],
  [429, 429],
  [500, 502],
  [503, 502],
])
  test('upstream HTTP ' + up, async () => {
    const h = await session()
    handler = () => json({}, up)
    await assert.rejects(s.getRoute(h, 1), status(expected))
    assert.equal(calls.length, 1)
  })
for (const [name, fn, expected] of [
  [
    'timeout',
    () => {
      throw new DOMException('timeout', 'TimeoutError')
    },
    504,
  ],
  [
    'network',
    () => {
      throw new TypeError('network')
    },
    502,
  ],
  ['malformed JSON', () => new Response('not json'), 502],
  ['array response', () => json([]), 502],
  ['missing route', () => json({}), 502],
])
  test('upstream ' + name, async () => {
    const h = await session()
    handler = fn
    await assert.rejects(s.getRoute(h, 1), status(expected))
  })
test('route request uses fixed origin, Bearer, no redirects and abort signal', async () => {
  const h = await session()
  handler = () => json({ route: { id: 7 } })
  assert.deepEqual(await s.getRoute(h, 7), { id: 7 })
  const [u, o] = calls[0]
  assert.equal(u, 'https://ridewithgps.com/api/v1/routes/7.json')
  assert.equal(o.headers.authorization, 'Bearer synthetic-token')
  assert.equal(o.headers['x-rwgps-api-key'], 'test-api')
  assert.equal(o.redirect, 'error')
  assert.ok(o.signal instanceof AbortSignal)
})
test('invalid route IDs and filters rejected before fetch', async () => {
  const h = await session()
  for (const id of [0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
    await assert.rejects(s.getRoute(h, id), status(400))
  for (const p of [0, -1, 1.5, NaN, Infinity])
    await assert.rejects(s.listRoutes(h, p, ''), status(400))
  await assert.rejects(s.listRoutes(h, 1, 'x'.repeat(201)), status(400))
  await assert.rejects(s.listRoutes(h, 1, '', 'invalid'), status(400))
  await assert.rejects(s.listRoutes(h, 1, '', 'all', 'bad!'), status(400))
  assert.equal(calls.length, 0)
})
test('aggregation deduplicates, excludes trips, preserves members and sources', async () => {
  const h = await session()
  library()
  const r = await s.listRoutes(h, 1, '')
  assert.deepEqual(
    r.routes.map((x) => x.id),
    [1, 2, 3],
  )
  assert.deepEqual(r.routes[1].sources.sort(), ['account', 'pinned'])
  assert.equal(r.meta.pagination.record_count, 3)
  assert.ok(r.meta.visibility_options.includes('members_only'))
})
test('source, visibility and search filters', async () => {
  const h = await session()
  library()
  assert.equal((await s.listRoutes(h, 1, '', 'account')).routes.length, 2)
  assert.equal((await s.listRoutes(h, 1, '', 'pinned')).routes.length, 2)
  assert.deepEqual(
    (await s.listRoutes(h, 1, ' BEt ', 'all', 'members_only')).routes.map((x) => x.id),
    [2],
  )
})
test('pagination across account pages', async () => {
  const h = await session()
  handler = (u) => {
    const p = Number(new URL(u).searchParams.get('page'))
    return json(
      account(
        Array.from({ length: p === 1 ? 100 : 1 }, (_, i) =>
          row((p - 1) * 100 + i + 1, String((p - 1) * 100 + i + 1).padStart(3, '0')),
        ),
        2,
      ),
    )
  }
  const r = await s.listRoutes(h, 2, '', 'account')
  assert.equal(r.meta.pagination.record_count, 101)
  assert.equal(r.meta.pagination.page_count, 2)
  assert.deepEqual(
    r.routes.map((x) => x.id),
    [101],
  )
})
test('partial failure warns; unauthorized fails entire request', async () => {
  const h = await session()
  handler = (u) => (u.includes('/collections/') ? json({}, 503) : json(account([row(1, 'Alpha')])))
  const r = await s.listRoutes(h, 1, '')
  assert.equal(r.routes.length, 1)
  assert.match(r.meta.warnings.join(' '), /pinned/)
  handler = (u) => (u.includes('/collections/') ? json({}, 401) : json(account([row(1, 'Alpha')])))
  await assert.rejects(s.listRoutes(h, 1, ''), status(401))
})
test('controller clears session on upstream 401', async () => {
  const h = await session(),
    r = res()
  handler = () => json({}, 401)
  await assert.rejects(c.route(req(h), r, '1'), status(401))
  assert.match(r.headers['Set-Cookie'], /Max-Age=0/)
})
test('disconnect rejects CSRF before upstream', async () => {
  const h = await session()
  await assert.rejects(c.disconnect(req(h), 'https://evil.example', '1', res()), status(401))
  assert.equal(calls.length, 0)
})
for (const ok of [true, false])
  test('disconnect local clearing, revocation ' + ok, async () => {
    const h = await session(),
      r = res()
    handler = () => json({}, ok ? 200 : 503)
    assert.deepEqual(await c.disconnect(req(h), config.WEB_ORIGIN, '1', r), {
      connected: false,
      revoked: ok,
    })
    assert.match(r.headers['Set-Cookie'], /Max-Age=0/)
  })

for (const code of [429, 502, 503, 504]) {
  test('disconnect clears local session when identity unavailable: ' + code, async () => {
    const h = await session(), r = res()
    handler = () => json({}, code)
    assert.deepEqual(await c.disconnect({headers:{cookie:h,'x-erp-account':'42'}}, config.WEB_ORIGIN, '1', r), {connected:false,revoked:false})
    assert.match(r.headers['Set-Cookie'], /Max-Age=0/)
    assert.equal(calls.length, 1)
  })
}
test('disconnect preserves account mismatch safeguard', async () => {
  const h = await session(), r = res()
  handler = () => json({user:{id:43,name:'Other'}})
  await assert.rejects(c.disconnect({headers:{cookie:h,'x-erp-account':'42'}}, config.WEB_ORIGIN, '1', r), status(401))
  assert.equal(r.headers['Set-Cookie'], undefined)
  assert.equal(calls.length, 1)
})

test('configurable page sizes and verified snapshot reuse', async () => {
  const h = await session()
  handler = u => u.includes('/users/current') ? json({user:{id:1,name:'Test'}}) : json(account(Array.from({length:26},(_,i)=>row(i+1,String(i+1).padStart(2,'0')))))
  const first = await s.listRoutes(h,1,'','account','all',10,false,true)
  assert.equal(first.routes.length,10)
  const second = await s.listRoutes(h,2,'','account','all',25,false,true)
  assert.equal(second.routes.length,1)
  assert.equal(calls.filter(([u])=>u.includes('/routes.json')).length,1)
  await s.listRoutes(h,1,'','account','all',25,true,true)
  assert.equal(calls.filter(([u])=>u.includes('/routes.json')).length,2)
  await assert.rejects(s.listRoutes(h,1,'','account','all',11),status(400))
})

test('snapshot coalesces concurrent pages and revalidates identity on hits', async () => {
  const h = await session()
  let release, started
  const ready = new Promise(resolve => { started = resolve })
  const gate = new Promise(resolve => { release = resolve })
  handler = async u => {
    if (u.includes('/users/current')) return json({user:{id:1}})
    started(); await gate; return json(account([row(1,'Alpha'),row(2,'Beta')]))
  }
  const a = s.listRoutes(h,1,'','account','all',10,false,true,'1')
  await ready
  const b = s.listRoutes(h,1,'Beta','account','all',25,false,true,'1')
  release()
  assert.equal((await a).routes.length,2)
  assert.equal((await b).routes.length,1)
  assert.equal(calls.filter(([u])=>u.includes('/routes.json')).length,1)
  await assert.rejects(s.listRoutes(h,1,'','account','all',25,false,true,'2'),status(401))
})
test('snapshot expiry, session isolation and disconnect invalidation', async () => {
  const h = await session(), other = await session()
  handler = u => u.includes('/users/current') ? json({user:{id:1}}) : json(account([row(1,'Alpha')]))
  const load = cookie => s.listRoutes(cookie,1,'','account','all',25,false,true,'1')
  await load(h); await load(other); await load(h)
  assert.equal(calls.filter(([u])=>u.includes('/routes.json')).length,2)
  now += 60001; await load(h)
  s.invalidateSnapshots(h); await load(h)
  assert.equal(calls.filter(([u])=>u.includes('/routes.json')).length,4)
  handler = () => json({},401)
  await assert.rejects(load(h),status(401))
})
test('in-flight invalidation prevents snapshot resurrection', async () => {
  const h = await session()
  let release, started
  const ready = new Promise(resolve => { started = resolve })
  const gate = new Promise(resolve => { release = resolve })
  handler = async u => { if (u.includes('/users/current')) return json({user:{id:1}}); started(); await gate; return json(account([row(1,'Alpha')])) }
  const pending = s.listRoutes(h,1,'','account','all',25,false,true,'1')
  await ready; s.invalidateSnapshots(h); release()
  await assert.rejects(pending,status(401))
  await s.listRoutes(h,1,'','account','all',25,false,true,'1')
  assert.equal(calls.filter(([u])=>u.includes('/routes.json')).length,2)
})
