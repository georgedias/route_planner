const { test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { createRequire } = require('node:module')
const path = require('node:path')
const { JSDOM } = require('jsdom')
const { loadTs } = require('./rwgps-ts-loader.cjs')
const webRequire = createRequire(path.resolve(__dirname, '../apps/web/package.json'))
const { createPinia, setActivePinia, disposePinia } = webRequire('pinia')
const { useRouteStore } = loadTs('../apps/web/src/stores/routeStore.ts')
const { LocalRouteRepository } = loadTs(
  '../apps/web/src/services/persistence/localRouteRepository.ts',
)
const { createRwgpsImporter } = loadTs('../apps/web/src/services/rideWithGpsImport.ts')
const { createRwgpsClient } = loadTs('../apps/web/src/services/rideWithGpsClient.ts')
const { makeGpx } = loadTs('../apps/web/src/services/routeFiles.ts')
const fixture = {
  name: 'Integration & ride',
  track_points: [
    { x: -97, y: 30, e: 0 },
    { x: -96.99, y: 30, e: -5 },
    { x: -96.98, y: 30 },
    { x: -96.97, y: 30, e: 100 },
  ],
  points_of_interest: [
    { x: -96.99, y: 30, name: 'Oak & Pine Cafe', type: 'rest' },
    { x: -96.98, y: 30, name: 'Original Water Supply', type: 'water' },
  ],
}
let dom, pinia, store
const snapshot = () => JSON.parse(JSON.stringify(store.route))
const globals = ['DOMParser', 'localStorage', 'indexedDB']
let descriptors
beforeEach(() => {
  descriptors = globals.map((k) => Object.getOwnPropertyDescriptor(globalThis, k))
  dom = new JSDOM('', { url: 'https://erp.test/' })
  for (const [k, v] of Object.entries({
    DOMParser: dom.window.DOMParser,
    localStorage: dom.window.localStorage,
    indexedDB: undefined,
  }))
    Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true })
  pinia = createPinia()
  setActivePinia(pinia)
  store = useRouteStore()
})
afterEach(() => {
  disposePinia(pinia)
  setActivePinia(undefined)
  dom.window.close()
  globals.forEach((k, i) =>
    descriptors[i] ? Object.defineProperty(globalThis, k, descriptors[i]) : delete globalThis[k],
  )
})
function workflow(
  fetchRoute = async () => fixture,
  fileFactory = (gpx, name) => new File([gpx], name, { type: 'application/gpx+xml' }),
) {
  const state = { error: '', loading: null, success: 0 }
  const run = createRwgpsImporter({
    fetchRoute,
    setLoading: (id) => {
      state.loading = id
    },
    setError: (e) => {
      state.error = e
    },
    importGpx: async (gpx, name) => {
      await store.importFile(fileFactory(gpx, name))
      if (store.error) throw new Error(store.error)
    },
    onSuccess: async () => {
      store.route.source = 'ridewithgps'
      state.success++
    },
  })
  return { run, state }
}
async function imported() {
  const w = workflow()
  await w.run(123)
  assert.equal(w.state.error, '')
  assert.equal(w.state.success, 1)
  assert.equal(w.state.loading, null)
  return w
}
test('INT-001 actual parser and Pinia import replaces demo', async () => {
  await imported()
  assert.equal(store.route.name, fixture.name)
  assert.equal(store.route.source, 'ridewithgps')
  assert.equal(store.route.checkpoints.length, 3)
  assert.equal(store.route.checkpoints.filter((c) => c.type === 'finish').length, 1)
  assert.equal(
    store.route.checkpoints.some((c) => c.id === 'cp-1'),
    false,
  )
})
test('INT-002 geometry distance and elevation', async () => {
  await imported()
  assert.deepEqual(
    snapshot().coordinates,
    fixture.track_points.map((p) => [p.x, p.y]),
  )
  assert.deepEqual(snapshot().elevations, [0, -5, null, 100])
  assert.ok(store.distanceKm > 2.8 && store.distanceKm < 3.0)
  assert.equal(store.route.targetDistanceKm, store.distanceKm)
  assert.equal(store.route.checkpoints.at(-1).distanceKm, store.distanceKm)
})
test('INT-003 original waypoint names survive XML parsing', async () => {
  await imported()
  assert.deepEqual(
    store.route.checkpoints.map((c) => c.name),
    ['Oak & Pine Cafe', 'Original Water Supply', 'Finish'],
  )
})
test('INT-004 checkpoint classifications and distances', async () => {
  await imported()
  const [rest, aid, finish] = store.route.checkpoints
  assert.equal(rest.type, 'rest')
  assert.equal(aid.type, 'aid_station')
  assert.equal(finish.type, 'finish')
  assert.ok(
    rest.distanceKm > 0 && rest.distanceKm < aid.distanceKm && aid.distanceKm < finish.distanceKm,
  )
  assert.equal(rest.restDurationMinutes, 15)
})
test('INT-005 failed provider and geometry preserve route', async () => {
  await imported()
  const before = snapshot()
  for (const fetchRoute of [
    async () => {
      throw new Error('network failure')
    },
    async () => ({ track_points: [] }),
  ]) {
    const w = workflow(fetchRoute)
    await w.run(123)
    assert.ok(w.state.error)
    assert.equal(w.state.success, 0)
    assert.equal(w.state.loading, null)
    assert.deepEqual(snapshot(), before)
  }
})
test('INT-006 actual repository fallback round trip and GPX restoration', async () => {
  await imported()
  const before = snapshot()
  const repo = new LocalRouteRepository()
  const warn = console.warn
  try {
    console.warn = () => {}
    await repo.saveActiveRoute(store.route)
  } finally {
    console.warn = warn
  }
  const restored = await new LocalRouteRepository().loadActiveRoute()
  assert.deepEqual(restored, before)
  const fresh = createPinia()
  try {
    const freshStore = useRouteStore(fresh)
    freshStore.route = restored
    assert.deepEqual(JSON.parse(JSON.stringify(freshStore.route)), before)
  } finally {
    disposePinia(fresh)
  }
  const gpx = makeGpx(
    before.name,
    before.coordinates,
    before.elevations,
    before.checkpoints,
    before,
  )
  await store.importFile(new File([gpx], 'restored.gpx'))
  assert.equal(store.error, '')
  assert.deepEqual(snapshot().coordinates, before.coordinates)
  assert.deepEqual(
    snapshot().checkpoints.map(({ name, type, distanceKm }) => ({ name, type, distanceKm })),
    before.checkpoints.map(({ name, type, distanceKm }) => ({ name, type, distanceKm })),
  )
})
test('INT-007 actual store read and parse failures preserve state', async () => {
  await imported()
  const before = snapshot()
  for (const factory of [
    () => ({
      name: 'broken.gpx',
      text: async () => {
        throw new Error('read failure')
      },
    }),
    () => new File(['<gpx><broken>'], 'broken.gpx'),
  ]) {
    const w = workflow(async () => fixture, factory)
    await w.run(123)
    assert.ok(store.error)
    assert.ok(w.state.error)
    assert.equal(w.state.success, 0)
    assert.equal(w.state.loading, null)
    assert.deepEqual(snapshot(), before)
  }
})
test('INT-008 actual timeout signal and caller cancellation', { timeout: 30000 }, async () => {
  const waitForAbort = (_url, { signal }) =>
    new Promise((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason)
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  const client = createRwgpsClient(
    'https://erp.test/api/v1',
    () => assert.fail('unexpected unauthorized'),
    waitForAbort,
  )
  const controller = new AbortController()
  const pending = client('/routes/123', { signal: controller.signal })
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  const keepAlive = setInterval(() => {}, 1000)
  try {
    await assert.rejects(client('/routes/123'), { name: 'TimeoutError' })
  } finally {
    clearInterval(keepAlive)
  }
})
