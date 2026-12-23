/**
 * Exercises the actual Pinia transaction and durable autosave boundary using
 * a worker-issued schedule; no test-only geometry or fabricated feasibility.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {createPinia,setActivePinia}=require('pinia')
const {loadTs}=require('./rwgps-ts-loader.cjs')
const {useRouteStore}=loadTs('../apps/web/src/stores/routeStore.ts')
const {preparePlanningApplication,currentAppliedSchedule}=loadTs('../apps/web/src/services/planning/planningApplication.ts')
const {createActiveRouteAutosave,restoreActiveRoute}=loadTs('../apps/web/src/services/persistence/activeRoutePersistence.ts')
const {capturePlanningSnapshot}=loadTs('../apps/web/src/services/planning/routeSnapshot.ts')
const clone=v=>JSON.parse(JSON.stringify(v))
const fixture=()=>({id:'r',name:'Apply fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],distanceKm:2.22,targetDistanceKm:3,timeLimitMinutes:60,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',startDate:'2027-04-30',startTime:'06:00',
  checkpoints:[{id:'f',type:'finish',name:'Finish',distanceKm:3,restDurationMinutes:5},{id:'c',type:'rest',name:'Rest',distanceKm:1,restDurationMinutes:2,averageSpeedKmh:20}]})
async function proposal(original,opts={}){
  const {AutoComputeClient}=await import('../apps/web/src/services/planning/autoComputeClient.ts')
  const {runComputationRequest}=await import('../apps/web/src/services/planning/autoComputeRunner.ts')
  const config={schemaVersion:1,strategy:opts.wait?'speed-only':'balanced',desiredBufferSec:120,startZoneId:'America/Chicago',
    speedBoundsKmh:{min:10,preferred:24,max:40},restBoundsSec:{min:0,preferred:120,max:600},speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
  if(opts.wait){
    const c=capturePlanningSnapshot(original,'guest').checkpoints[0]
    config.restOverridesByCheckpointId.c={occurrenceKey:c.occurrenceKey,window:{departureNotBefore:{localDate:'2027-04-30',localTime:'06:20',zoneId:'America/Chicago'}}}
  }
  const input={route:{...clone(original),planning:config},workspaceKey:'guest',acknowledgeMismatch:true}
  const client=new AutoComputeClient(()=>({onmessage:null,onerror:null,onmessageerror:null,terminate(){},postMessage(req){void runComputationRequest(req,m=>this.onmessage?.({data:m}))}}))
  const outcome=await client.run(input);assert(outcome.previewEligible,JSON.stringify(outcome.report))
  return {client,outcome,input,make:()=>preparePlanningApplication(client,outcome,input,original,true)}
}
function harness(){
  setActivePinia(createPinia());const store=useRouteStore();store.route=fixture()
  let durable=clone(store.route),fail=false
  const storage={async saveActiveRoute(route){if(fail&&route.appliedSchedule)throw Error('Injected save failure');durable=clone(route)},async loadActiveRoute(){return clone(durable)}}
  const auto=createActiveRouteAutosave(storage,()=>store.route,()=>{})
  store.configureTransaction(auto.commit,'guest')
  return {store,storage,auto,fail:()=>{fail=true}}
}
test('PA-001 durable Apply and exact Undo; waiting stays separate; reload retains timeline but not Undo',async()=>{
  const h=harness(),before=clone(h.store.route),p=await proposal(before,{wait:true}),a=p.make()
  assert.throws(()=>preparePlanningApplication(p.client,p.outcome,p.input,before,false),/Confirm/)
  await h.store.applyAutoCompute(a)
  const applied=clone(h.store.route),s=applied.appliedSchedule
  assert(s.waitSec>0);assert.equal(applied.checkpoints[1].restDurationMinutes,2)
  assert.equal(h.store.rideMinutes,s.movingSec/60);assert.equal(h.store.restMinutes,(s.restSec+s.waitSec)/60)
  assert(Math.abs(h.store.totalMinutes-s.elapsedSec/60)<1e-9);assert.equal(h.store.segmentRows.at(-1).checkpoint.id,'f')
  assert.equal(h.store.undoKind,'planning');assert(h.store.canUndoModification)
  assert.deepEqual(await h.storage.loadActiveRoute(),applied)
  setActivePinia(createPinia());const restored=useRouteStore()
  await restoreActiveRoute(h.storage,r=>restored.route=r,assert.fail)
  assert(restored.appliedSchedule);assert(!restored.canUndoModification)
  restored.route={...clone(restored.route),id:"saved-copy",name:"Saved copy"};assert(restored.appliedSchedule)
  await h.store.undoRouteModification();assert.deepEqual(clone(h.store.route),before)
  assert.deepEqual(await h.storage.loadActiveRoute(),before);assert(!h.store.canUndoModification)
})
test('PA-002 failed storage, wrong workspace, stale and forged applications cannot publish',async()=>{
  const h=harness(),before=clone(h.store.route),p=await proposal(before)
  await assert.rejects(h.store.applyAutoCompute({...p.make()}),/changed/)
  h.store.configureTransaction(h.auto.commit,'rwgps:42')
  await assert.rejects(h.store.applyAutoCompute(p.make()),/changed/)
  h.store.configureTransaction(h.auto.commit,'guest')
  h.store.route.name='Changed';await assert.rejects(h.store.applyAutoCompute(p.make()),/changed/)
  h.store.route=clone(before);h.fail()
  await assert.rejects(h.store.applyAutoCompute(p.make()),/Injected save failure/)
  assert.deepEqual(clone(h.store.route),before);assert.deepEqual(await h.storage.loadActiveRoute(),before)
  assert(!h.store.transactionBusy);assert(!h.store.canUndoModification)
})
test('PA-003 latest-only Undo; subsequent pacing edit invalidates timeline and Undo',async()=>{
  const h=harness(),p=await proposal(clone(h.store.route));await h.store.applyAutoCompute(p.make())
  const first=clone(h.store.route),second=await proposal(first,{wait:true})
  await h.store.applyAutoCompute(second.make());await h.store.undoRouteModification()
  assert.deepEqual(clone(h.store.route),first);assert(h.store.appliedSchedule);assert(!h.store.canUndoModification)
  const third=await proposal(first);await h.store.applyAutoCompute(third.make())
  h.store.route.startTime='07:00';assert.equal(h.store.appliedSchedule,null);assert(!h.store.canUndoModification)
})
test('PA-004 persisted timeline fails closed on changed geometry, malformed totals, and unknown versions',async()=>{
  const p=await proposal(fixture()),a=p.make(),r=clone(a.route)
  for(const edit of [v=>v.coordinates[1][0]+=.001,v=>v.appliedSchedule.rows[0].waitSec+=1,v=>v.appliedSchedule.schemaVersion=2,v=>v.appliedSchedule.clockRulesVersion='old',v=>v.checkpoints[0].averageSpeedKmh+=1]){
    const v=clone(r);edit(v);assert.equal(currentAppliedSchedule(v),null)
  }
})
test('PA-005 geometry and pacing share one latest-only Undo slot in both directions',async()=>{
  const {calculateRouteModification}=loadTs('../apps/web/src/services/routeCalculation.ts')
  const {selectAnchorCandidates}=loadTs('../apps/web/src/services/routeAnchors.ts')
  // In-memory fixture emulates a production response for transaction testing only.
  const provider={kind:'production',async route(a,b){return {coordinates:[a,b],elevations:[10,20]}}}
  async function geometry(h){
    const r=clone(h.store.route),draft={mode:'out-and-back',checkpointId:'c',destination:{longitude:.0101,latitude:.0001}}
    const anchor=selectAnchorCandidates(r,'c','out-and-back').recommendedDeparture
    const result=await calculateRouteModification(r,draft,anchor,anchor,provider,new AbortController().signal)
    await h.store.applyRouteModification(draft,result)
  }
  const h=harness(),p=await proposal(clone(h.store.route))
  await h.store.applyAutoCompute(p.make());const paced=clone(h.store.route)
  await geometry(h);assert.equal(h.store.undoKind,'geometry');assert.equal(h.store.appliedSchedule,null)
  await h.store.undoRouteModification();assert.deepEqual(clone(h.store.route),paced);assert(h.store.appliedSchedule);assert(!h.store.canUndoModification)
  const reverse=harness();await geometry(reverse);const modified=clone(reverse.store.route)
  const next=await proposal(modified);await reverse.store.applyAutoCompute(next.make())
  assert.equal(reverse.store.undoKind,'planning');await reverse.store.undoRouteModification()
  assert.deepEqual(clone(reverse.store.route),modified);assert(!reverse.store.canUndoModification)
})

const {poiInsertionOccurrences,calculatePoiInsertion}=loadTs('../apps/web/src/services/poi/poiStopInsertion.ts')
const {deterministicTestProvider}=loadTs('../apps/web/src/services/routeCalculation.ts')
const poiProvider={kind:'production',async route(a,b){return {coordinates:[a,b],elevations:[10,20]}}}
function insertionHarness(){
  setActivePinia(createPinia());const store=useRouteStore();store.route=fixture()
  let durable=clone(store.route),fail=false
  const storage={async saveActiveRoute(route){if(fail&&route.checkpoints.some(c=>c.id==='new'))throw Error('Injected POI save failure');durable=clone(route)},async loadActiveRoute(){return clone(durable)}}
  const auto=createActiveRouteAutosave(storage,()=>store.route,()=>{})
  store.configureTransaction(auto.commit,'guest')
  return {store,storage,auto,fail:()=>{fail=true}}
}
async function insertion(h,mode='out-and-back',provider=poiProvider){
  const r=clone(h.store.route),destination=mode==='direct'?[.005,0]:[.005,.001]
  const draft={destination,mode,occurrence:poiInsertionOccurrences(r,destination)[0].occurrence,stop:{id:'new',name:'POI',type:'rest',restDurationMinutes:15}}
  return {draft,result:await calculatePoiInsertion(r,draft,provider,new AbortController().signal)}
}
test('PA-006 new POI detour persists geometry/checkpoint atomically; Undo restores exact original and reload preserves applied route',async()=>{
  const h=insertionHarness(),before=clone(h.store.route),v=await insertion(h)
  await h.store.applyPoiInsertion(v.draft,v.result,'guest');const after=clone(h.store.route)
  assert(after.distanceKm>before.distanceKm);assert.equal(after.checkpoints.length,before.checkpoints.length+1);assert(h.store.canUndoModification);assert.equal(h.store.undoKind,'geometry')
  assert.deepEqual(await h.storage.loadActiveRoute(),after)
  setActivePinia(createPinia());const restored=useRouteStore();await restoreActiveRoute(h.storage,r=>restored.route=r,assert.fail);assert.deepEqual(clone(restored.route),after);assert(!restored.canUndoModification)
  await h.store.undoRouteModification();assert.deepEqual(clone(h.store.route),before);assert.deepEqual(await h.storage.loadActiveRoute(),before);assert(!h.store.canUndoModification)
})
test('PA-007 direct insertion needs no routing, retains geometry and distance, durable Undo restores original',async()=>{
  const h=insertionHarness(),before=clone(h.store.route),v=await insertion(h,'direct',{kind:'test',async route(){assert.fail('unexpected routing')}})
  await h.store.applyPoiInsertion(v.draft,v.result,'guest');assert.deepEqual(clone(h.store.route.coordinates),before.coordinates);assert.equal(h.store.route.distanceKm,before.distanceKm);assert(h.store.canUndoModification)
  await h.store.undoRouteModification();assert.deepEqual(clone(h.store.route),before)
})
test('PA-008 stale route, wrong workspace, test geometry and failed persistence cannot publish',async()=>{
  const h=insertionHarness(),before=clone(h.store.route),v=await insertion(h)
  await assert.rejects(h.store.applyPoiInsertion(v.draft,v.result,'rwgps:42'),/Workspace changed/)
  h.store.route.name='Edited';await assert.rejects(h.store.applyPoiInsertion(v.draft,v.result,'guest'),/changed/);h.store.route=clone(before)
  const test=await insertion(h,'out-and-back',deterministicTestProvider);await assert.rejects(h.store.applyPoiInsertion(test.draft,test.result,'guest'),/Production/)
  h.fail();await assert.rejects(h.store.applyPoiInsertion(v.draft,v.result,'guest'),/Injected POI save failure/)
  assert.deepEqual(clone(h.store.route),before);assert.deepEqual(await h.storage.loadActiveRoute(),before);assert(!h.store.transactionBusy);assert(!h.store.canUndoModification)
})
test('PA-009 direct insertion invalidates prior verified Auto Compute schedule; Undo restores it',async()=>{
  const h=insertionHarness(),p=await proposal(clone(h.store.route));await h.store.applyAutoCompute(p.make());const paced=clone(h.store.route);assert(h.store.appliedSchedule)
  const v=await insertion(h,'direct');await h.store.applyPoiInsertion(v.draft,v.result,'guest');assert.equal(h.store.appliedSchedule,null);assert.equal(h.store.undoKind,'geometry')
  await h.store.undoRouteModification();assert.deepEqual(clone(h.store.route),paced);assert(h.store.appliedSchedule)
})
