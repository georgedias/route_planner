const { test, beforeEach, afterEach } = require('node:test')
const assert = require('node:assert/strict')
const { loadTs } = require('./rwgps-ts-loader.cjs')
const { restoreActiveRoute, createActiveRouteAutosave, isActiveRoute } = loadTs('../apps/web/src/services/persistence/activeRoutePersistence.ts')
const { LocalRouteRepository } = loadTs('../apps/web/src/services/persistence/localRouteRepository.ts')
const fixture = () => ({id:'route',name:'Working route',source:'gpx',coordinates:[[-97,30],[-96.99,30]],elevations:[0,null],distanceKm:1,targetDistanceKm:1.2,timeLimitMinutes:60,averageSpeedKmh:20,speedMode:'split',distanceUnit:'mi',startTime:'07:00',startDate:'2026-12-05',clockFormat:'24h',checkpoints:[{id:'finish',name:'Finish',type:'finish',distanceKm:1.2,restDurationMinutes:0}]})
let values, descriptors, oldWarn
beforeEach(()=>{
  values = new Map(); descriptors = ['localStorage','indexedDB'].map(k=>Object.getOwnPropertyDescriptor(globalThis,k))
  Object.defineProperty(globalThis,'indexedDB',{value:undefined,configurable:true,writable:true})
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)},configurable:true,writable:true})
  oldWarn=console.warn; console.warn=()=>{}
})
afterEach(()=>{console.warn=oldWarn; ['localStorage','indexedDB'].forEach((k,i)=>descriptors[i]?Object.defineProperty(globalThis,k,descriptors[i]):delete globalThis[k])})
const noWarning = msg=>assert.fail(msg)
test('AP-001 empty storage leaves demo unchanged',async()=>{await restoreActiveRoute(new LocalRouteRepository(),()=>assert.fail('unexpected restore'),noWarning)})
for(const source of ['gpx','tcx','ridewithgps','demo']) test(`AP restore complete ${source} snapshot`,async()=>{const r={...fixture(),source};await new LocalRouteRepository().saveActiveRoute(r);let actual;await restoreActiveRoute(new LocalRouteRepository(),v=>actual=v,noWarning);assert.deepEqual(actual,r)})
test('AP-006 invalid stored route does not replace demo',async()=>{values.set('endurance-route-planner:active-route',JSON.stringify({coordinates:[]}));let warnings=[];await restoreActiveRoute(new LocalRouteRepository(),()=>assert.fail('invalid restore'),v=>warnings.push(v));assert.equal(warnings.length,1)})
test('AP-007 malformed JSON falls back safely',async()=>{values.set('endurance-route-planner:active-route','{');await restoreActiveRoute(new LocalRouteRepository(),()=>assert.fail('invalid restore'),noWarning)})
test('AP-008 autosave captures final nested edits and independent library snapshot',async()=>{const r=fixture(),repo=new LocalRouteRepository();await repo.saveToLibrary(r);const auto=createActiveRouteAutosave(repo,()=>r,noWarning);r.targetDistanceKm=2;auto.schedule();r.checkpoints[0].distanceKm=2;auto.schedule();await auto.flush();assert.deepEqual(await new LocalRouteRepository().loadActiveRoute(),r);assert.equal((await repo.listSavedRoutes())[0].route.targetDistanceKm,1.2)})
test('AP-009 no startup or idle writes',async()=>{let writes=0;const auto=createActiveRouteAutosave({saveActiveRoute:async()=>{writes++}},fixture,noWarning);await auto.flush();assert.equal(writes,0)})
test('AP-010 serialized saves preserve newest edit',async()=>{let release;const first=new Promise(r=>release=r), writes=[];const r=fixture();const auto=createActiveRouteAutosave({saveActiveRoute:async v=>{writes.push(v);if(writes.length===1)await first}},()=>r,noWarning);auto.schedule();const pending=auto.flush();r.name='Latest';auto.schedule();release();await pending;assert.equal(writes.length,2);assert.equal(writes[1].name,'Latest')})
test('AP-011 unavailable storage surfaces warning',async()=>{globalThis.localStorage.setItem=()=>{throw Error('quota')};const warnings=[];const auto=createActiveRouteAutosave(new LocalRouteRepository(),fixture,v=>warnings.push(v));auto.schedule();await auto.flush();assert.equal(warnings.length,1)})
test('AP-012 recovery snapshot takes precedence over legacy fallback',async()=>{values.set('endurance-route-planner:active-route',JSON.stringify({...fixture(),name:'Old'}));await new LocalRouteRepository().saveActiveRoute(fixture());assert.equal((await new LocalRouteRepository().loadActiveRoute()).name,'Working route')})
test('AP-013 invalid coordinate and checkpoint values rejected',()=>{assert.equal(isActiveRoute({...fixture(),coordinates:[[999,0],[0,0]]}),false);assert.equal(isActiveRoute({...fixture(),checkpoints:[{...fixture().checkpoints[0],distanceKm:-1}]}),false)})
test('AP-014 debounce saves without explicit flush',async()=>{const repo=new LocalRouteRepository(),r=fixture();const auto=createActiveRouteAutosave(repo,()=>r,noWarning);auto.schedule();await new Promise(resolve=>setTimeout(resolve,300));assert.deepEqual(await repo.loadActiveRoute(),r)})

// FR-F001/002: deterministic interleavings, without timers or real network calls.
function deferred() { let release; const promise = new Promise(resolve => { release = resolve }); return {promise, release} }
test('FR-AP-001 edit during original save cancels replacement and persists edit', async () => {
  const r = fixture(), gate = deferred(), entered = deferred(), writes = []
  const auto = createActiveRouteAutosave({saveActiveRoute: async v => { writes.push(v.name); if (writes.length === 1) { entered.release(); await gate.promise } }}, () => r, noWarning)
  const tx = auto.commit(JSON.stringify(r), {...r,name:'Candidate'}, () => assert.fail('published'))
  await entered.promise; r.name = 'Concurrent edit'; auto.schedule(); gate.release()
  await assert.rejects(tx,/changed during save/); await auto.flush()
  assert.deepEqual(writes,['Working route','Concurrent edit'])
})
test('FR-AP-002 edit during failed replacement is not discarded', async () => {
  const r = fixture(), gate = deferred(), entered = deferred(), writes = []
  const auto = createActiveRouteAutosave({saveActiveRoute: async v => { writes.push(v.name); if(v.name==='Candidate') { entered.release(); await gate.promise; throw Error('write failed') } }}, () => r, noWarning)
  const tx = auto.commit(JSON.stringify(r), {...r,name:'Candidate'}, () => assert.fail('published'))
  await entered.promise; r.name='Concurrent edit'; auto.schedule(); gate.release()
  await assert.rejects(tx,/write failed/); await auto.flush()
  assert.deepEqual(writes,['Working route','Candidate','Concurrent edit'])
})
test('FR-AP-003 failed recovery warns and retries latest active route', async () => {
  const r = fixture(), gate = deferred(), entered = deferred(), writes = [], warnings = []
  const auto = createActiveRouteAutosave({saveActiveRoute: async v => { writes.push(v.name); if(writes.length===2) { entered.release(); await gate.promise } if(writes.length===3) throw Error('recovery failed') }}, () => r, v=>warnings.push(v))
  const tx = auto.commit(JSON.stringify(r), {...r,name:'Candidate'}, () => assert.fail('published'))
  await entered.promise; r.name='Concurrent edit'; auto.schedule(); gate.release()
  await assert.rejects(tx,/recovery failed/); await auto.flush()
  assert.deepEqual(writes,['Working route','Candidate','Concurrent edit','Concurrent edit']); assert.equal(warnings.length,1)
})
test('FR-AP-004 edit during recovery is persisted after recovery completes', async () => {
  const r = fixture(), candidate = deferred(), entered = deferred(), recovery = deferred(), recovering = deferred(), writes = []
  const auto = createActiveRouteAutosave({saveActiveRoute: async v => { writes.push(v.name); if(writes.length===2) { entered.release(); await candidate.promise } if(writes.length===3) { recovering.release(); await recovery.promise } }}, () => r, noWarning)
  const tx = auto.commit(JSON.stringify(r), {...r,name:'Candidate'}, () => assert.fail('published'))
  await entered.promise; r.name='Edit one'; auto.schedule(); candidate.release()
  await recovering.promise; r.name='Edit two'; auto.schedule(); recovery.release()
  await assert.rejects(tx,/changed during save/); await auto.flush()
  assert.deepEqual(writes,['Working route','Candidate','Edit one','Edit two'])
})
test('FR-AP-005 workspace save cannot overlap an exclusive transaction', async () => {
  let r = fixture(); const gate = deferred(), entered = deferred(), writes = []
  const auto = createActiveRouteAutosave({saveActiveRoute: async v => { writes.push(v.name); if(writes.length===1) { entered.release(); await gate.promise } }}, () => r, noWarning)
  const next = {...r,name:'Candidate'}; const tx = auto.commit(JSON.stringify(r),next,()=>{r=next;auto.schedule()})
  await entered.promise; await assert.rejects(auto.persistCurrent(),/Another route transaction/); gate.release(); await tx
  await auto.persistCurrent(); assert.deepEqual(writes,['Working route','Candidate','Candidate'])
})
test('FR-AP-006 workspace save propagates storage failure', async () => {
  const auto = createActiveRouteAutosave({saveActiveRoute:async()=>{throw Error('storage unavailable')}},fixture,noWarning)
  await assert.rejects(auto.persistCurrent(),/storage unavailable/)
})
test('FR-AP-007 workspace save waits for pending autosave and saves latest snapshot', async () => {
  const r=fixture(), gate=deferred(), writes=[]
  const auto=createActiveRouteAutosave({saveActiveRoute:async v=>{writes.push(v.name);if(writes.length===1)await gate.promise}},()=>r,noWarning)
  auto.schedule();const pending=auto.flush();r.name='Latest';auto.schedule();const save=auto.persistCurrent();gate.release();await pending;await save
  assert.deepEqual(writes,['Working route','Latest'])
})
