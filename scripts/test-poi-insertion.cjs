// New-stop insertion contracts: projection, geometry, checkpoint preservation and transactions.
const {test}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path')
const {loadTs}=require('./rwgps-ts-loader.cjs')
const load=p=>loadTs(path.resolve(__dirname,'../apps/web/src/services',p))
const {poiInsertionOccurrences,calculatePoiInsertion,reconcilePoiInsertion,preparePoiInsertionApplication}=load('poi/poiStopInsertion.ts')
const {distanceKm}=load('routeUpdateService.ts')
const {deterministicTestProvider}=load('routeCalculation.ts')
const {prepareRouteUndo}=load('routeTransaction.ts')
const {buildRoutePreview}=load('routePreview.ts')
const length=p=>p.reduce((s,v,i)=>s+(i?distanceKm(p[i-1],v):0),0)
const route=(coordinates=[[0,0],[.02,0],[.04,0]])=>{
  const km=length(coordinates)
  return {id:'ride',name:'Ride',source:'gpx',coordinates,elevations:coordinates.map((_,i)=>i*20),distanceKm:km,targetDistanceKm:km,timeLimitMinutes:300,averageSpeedKmh:20,speedMode:'split',distanceUnit:'mi',startDate:'2027-04-30',startTime:'15:00',clockFormat:'12h',checkpoints:[{id:'finish',name:'Finish',type:'finish',distanceKm:km,restDurationMinutes:0,averageSpeedKmh:25}]}
}
const draft=(r,destination=[.01,.005],mode='out-and-back',occurrenceIndex=0)=>({destination,mode,occurrence:poiInsertionOccurrences(r,destination)[occurrenceIndex].occurrence,stop:{id:'new-stop',name:'New POI',type:'rest',restDurationMinutes:30}})
const provider={kind:'production',async route(a,b){return {coordinates:[a,b],elevations:[null,null]}}}
const calc=(r,d,p=provider,signal=new AbortController().signal)=>calculatePoiInsertion(r,d,p,signal)
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`)
test('PI-001 nearest fractional anchor without existing checkpoint',()=>{const r=route(),m=poiInsertionOccurrences(r,[.01,.005]);assert.equal(m.length,1);near(m[0].occurrence.fraction,.5);near(m[0].occurrence.distanceKm,length([[0,0],[.01,0]]));near(m[0].geometricDistanceKm,distanceKm([.01,0],[.01,.005]))})
test('PI-002 repeated traversal requires distinct occurrences',()=>{const r=route([[0,0],[.02,0],[0,0]]),m=poiInsertionOccurrences(r,[.01,.005]);assert.equal(m.length,2);assert.ok(m[1].occurrence.distanceKm>m[0].occurrence.distanceKm);assert.equal(m[1].occurrence.edgeIndex,1)})
test('PI-003 fractional detour preserves original points and adds correct distance',async()=>{const r=route(),d=draft(r),before=JSON.stringify([r,d]),v=await calc(r,d),p=reconcilePoiInsertion(r,d,v);near(p.deltaKm,2*distanceKm([.01,0],d.destination));near(p.candidate.distanceKm,r.distanceKm+p.deltaKm);near(p.candidate.targetDistanceKm,p.candidate.distanceKm);assert.equal(p.candidate.coordinates.length,6);assert.deepEqual(p.candidate.coordinates.filter((_,i)=>[0,4,5].includes(i)),r.coordinates);assert.deepEqual(p.checkpoint.coordinates,d.destination);assert.equal(p.checkpoint.averageSpeedKmh,25);assert.equal(JSON.stringify([r,d]),before);near(p.candidate.elevations[1],10);assert.equal(p.candidate.elevations[2],null)})
test('PI-004 existing checkpoint at anchor remains before detour; downstream shifts',async()=>{const r=route(),d=draft(r),chain=d.occurrence.distanceKm;r.checkpoints.unshift({id:'at',name:'At',type:'split',distanceKm:chain,restDurationMinutes:0},{id:'later',name:'Later',type:'aid_station',distanceKm:chain+.3,restDurationMinutes:17,averageSpeedKmh:22});const v=await calc(r,d),p=reconcilePoiInsertion(r,d,v);assert.deepEqual(p.candidate.checkpoints[0],r.checkpoints[0]);near(p.candidate.checkpoints.find(c=>c.id==='later').distanceKm,chain+.3+p.deltaKm);assert.equal(p.checkpoint.averageSpeedKmh,22);assert.equal(p.candidate.checkpoints.find(c=>c.id==='later').restDurationMinutes,17)})
test('PI-005 second occurrence is used rather than identical first position',async()=>{const r=route([[0,0],[.02,0],[0,0]]),d=draft(r,[.01,.005],'out-and-back',1),p=reconcilePoiInsertion(r,d,await calc(r,d));assert.deepEqual(p.candidate.coordinates.slice(0,2),r.coordinates.slice(0,2));assert.ok(p.checkpoint.distanceKm>d.occurrence.distanceKm)})
test('PI-006 independent target preserved; too-short target rejects candidate',async()=>{const r=route(),d=draft(r);r.targetDistanceKm=r.checkpoints.at(-1).distanceKm=10;let p=reconcilePoiInsertion(r,d,await calc(r,d));assert.equal(p.candidate.targetDistanceKm,10);r.targetDistanceKm=r.checkpoints.at(-1).distanceKm=1.2;await assert.rejects(calc(r,d),/boundary/)})
test('PI-007 direct insertion does not call provider or change geometry',async()=>{const r=route(),d=draft(r,[.01,0],'direct'),v=await calc(r,d,{kind:'test',async route(){assert.fail('unexpected routing')}}),p=preparePoiInsertionApplication(r,d,v);assert.equal(v.calculation,null);assert.deepEqual(p.route.coordinates,r.coordinates);assert.deepEqual(p.route.elevations,r.elevations);assert.equal(p.route.distanceKm,r.distanceKm);near(p.route.checkpoints[0].distanceKm,d.occurrence.distanceKm);assert.deepEqual(prepareRouteUndo(p.route,p.undo),r)})
test('PI-008 reject inappropriate direct and zero-distance detour modes',async()=>{const r=route();await assert.rejects(calc(r,draft(r,[.01,.005],'direct')),/off the route/);await assert.rejects(calc(r,draft(r,[.01,0])),/already on/);await assert.rejects(calc(r,draft(r,[.04,0],'direct')),/finish/)})
test('PI-009 duplicate stop id and direct checkpoint chainage rejected',async()=>{const r=route(),d=draft(r,[.01,0],'direct');await assert.rejects(calc(r,{...d,stop:{...d.stop,id:'finish'}}),/duplicate/);r.checkpoints.unshift({...d.stop,id:'existing',distanceKm:d.occurrence.distanceKm});await assert.rejects(calc(r,d),/already occupies/)})
test('PI-010 stale route, draft or occurrence fail closed',async()=>{const r=route(),d=draft(r),v=await calc(r,d);assert.throws(()=>reconcilePoiInsertion({...r,name:'changed'},d,v),/changed/);assert.throws(()=>reconcilePoiInsertion(r,{...d,stop:{...d.stop,name:'changed'}},v),/changed/);await assert.rejects(calc(r,{...d,occurrence:{...d.occurrence,edgeIndex:1}}),/occurrence/)})
test('PI-011 test preview allowed; test routing cannot apply',async()=>{const r=route(),d=draft(r),v=await calc(r,d,deterministicTestProvider),p=reconcilePoiInsertion(r,d,v);const preview=buildRoutePreview(p.working,v.calculation);assert.equal(preview.geojson.features.at(-1).properties.role,'destination');assert.throws(()=>preparePoiInsertionApplication(r,d,v),/Production/)})
test('PI-012 production fixture apply and exact undo; original unchanged',async()=>{const r=route(),d=draft(r),before=JSON.stringify(r),p=preparePoiInsertionApplication(r,d,await calc(r,d));assert.equal(JSON.stringify(r),before);assert.deepEqual(prepareRouteUndo(p.route,p.undo),r);p.route.name='edit';assert.throws(()=>prepareRouteUndo(p.route,p.undo),/changed/)})
test('PI-013 cancellation and concurrent changes reject result',async()=>{const r=route(),d=draft(r),c=new AbortController();let calls=0;await assert.rejects(calc(r,d,{kind:'production',async route(a,b){calls++;c.abort();return {coordinates:[a,b],elevations:[null,null]}}},c.signal),/cancelled/);assert.equal(calls,1);await assert.rejects(calc(r,d,{kind:'production',async route(a,b){r.name='edited';return {coordinates:[a,b],elevations:[null,null]}}}),/changed/)})
test('PI-014 missing elevation is not interpolated',async()=>{const r=route();r.elevations[0]=null;const d=draft(r),p=reconcilePoiInsertion(r,d,await calc(r,d));assert.equal(p.working.elevations[1],null);assert.equal(p.candidate.elevations[1],null)})
test('PI-015 malformed calculation geometry and distance are rejected',async()=>{const r=route(),d=draft(r),v=await calc(r,d);assert.throws(()=>reconcilePoiInsertion(r,d,{...v,calculation:{...v.calculation,deltaKm:99}}),/distance/i);assert.throws(()=>reconcilePoiInsertion(r,d,{...v,calculation:{...v.calculation,segment:{...v.calculation.segment,startIndex:0}}}),/anchor/)})
test('PI-016 date line projection follows short arc',()=>{const r=route([[179.98,0],[-179.98,0]]),m=poiInsertionOccurrences(r,[180,.005]);assert.equal(m.length,1);near(m[0].occurrence.fraction,.5);near(Math.abs(m[0].occurrence.position[0]),180)})
test('PI-017 on-route direct insertion with metre-scale snap',async()=>{const r=route(),d=draft(r,[.01,.000004],'direct'),p=reconcilePoiInsertion(r,d,await calc(r,d));near(p.checkpoint.coordinates[1],0);assert.equal(p.deltaKm,0)})
test('PI-018 detour from finish occurrence returns to original endpoint',async()=>{const r=route(),d=draft(r,[.045,0]),p=reconcilePoiInsertion(r,d,await calc(r,d));assert.deepEqual(p.candidate.coordinates.at(-1),r.coordinates.at(-1));assert.ok(p.checkpoint.distanceKm<p.candidate.targetDistanceKm)})

const {capturePoiInsertionSelection,canInsertAtPoi,insertionOptions,recommendedInsertionIndex,insertionDraftError}=load('poi/poiInsertionPresentation.ts')
const place=(longitude=.01,latitude=.005)=>({id:'osm:node:1',name:'New POI',longitude,latitude,poi:{types:'Fuel station',occurrenceDistancesKm:[],warnings:['Mapped center']}})
test('PI-019 captured discovery destination owns exact coordinates and warnings',()=>{
 const p=place(),s=capturePoiInsertionSelection(p);assert.deepEqual(s.destination,[.01,.005]);assert.equal(s.category,'Fuel station');p.poi.warnings.push('changed');assert.deepEqual(s.warnings,['Mapped center']);assert.equal(capturePoiInsertionSelection(place(Infinity)),null)
})
test('PI-020 insertion available with only Finish; relocation not required',()=>{
 const r=route();assert.equal(canInsertAtPoi(r,place()),true);assert.equal(canInsertAtPoi({...r,coordinates:[]},place()),false);assert.equal(canInsertAtPoi(r,place(181)),false)
})
test('PI-021 single route occurrence recommended; repeated passage never auto-selected',()=>{
 const r=route();assert.equal(recommendedInsertionIndex(insertionOptions(r,capturePoiInsertionSelection(place()))),0)
 assert.equal(recommendedInsertionIndex(insertionOptions(route([[0,0],[.02,0],[0,0]]),capturePoiInsertionSelection(place()))),-1)
 assert.equal(recommendedInsertionIndex([]),-1)
})
test('PI-022 occurrence mode distinguishes direct on-route and riding detour',()=>{
 const r=route();assert.equal(insertionOptions(r,capturePoiInsertionSelection(place(.01,0)))[0].mode,'direct');assert.equal(insertionOptions(r,capturePoiInsertionSelection(place()))[0].mode,'out-and-back')
})
test('PI-023 draft validation blocks missing occurrence, blank name, invalid duration and duplicate direct checkpoint',()=>{
 const r=route(),o=insertionOptions(r,capturePoiInsertionSelection(place(.01,0)))[0]
 assert.match(insertionDraftError(r,undefined,'Stop',30),/occurrence/);assert.match(insertionDraftError(r,o,' ',30),/name/);for(const n of ['',NaN,-1,Infinity])assert.match(insertionDraftError(r,o,'Stop',n),/duration/);assert.equal(insertionDraftError(r,o,'Stop',0),'')
 r.checkpoints.unshift({id:'existing',name:'Existing',type:'split',distanceKm:o.occurrence.distanceKm,restDurationMinutes:0})
 assert.match(insertionDraftError(r,o,'Stop',30),/already occupies/)
})

const {buildPoiInsertionPreview}=load('poi/poiInsertionPreview.ts')
test('PI-024 preview uses fractional working anchor, retains original geometry and never mutates route',async()=>{
 const r=route(),d=draft(r),v=await calc(r,d),before=JSON.stringify([r,d,v]),p=buildPoiInsertionPreview(r,{draft:d,result:v})
 assert.deepEqual(p.geojson.features.map(f=>f.properties.role),['candidate','anchor','destination'])
 near(p.geojson.features[1].geometry.coordinates[0],.01);assert.deepEqual(p.geojson.features[2].geometry.coordinates,d.destination)
 assert.equal(JSON.stringify([r,d,v]),before);assert.equal(r.coordinates.length,3)
})
test('PI-025 direct checkpoint marker only; no route geometry or routing request',async()=>{
 const r=route(),d=draft(r,[.01,0],'direct'),v=await calc(r,d),p=buildPoiInsertionPreview(r,{draft:d,result:v})
 assert.equal(p.geojson.features.length,1);assert.equal(p.geojson.features[0].properties.role,'destination')
 near(p.geojson.features[0].geometry.coordinates[0],.01)
 const hidden=buildPoiInsertionPreview(r,{draft:d,result:v},{candidate:true,affected:false,markers:false})
 assert.equal(hidden.geojson.features.length,0);assert.deepEqual(hidden.fitPoints,p.fitPoints)
})
test('PI-026 preview visibility changes only displayed features, not the candidate or fit extent',async()=>{
 const r=route(),d=draft(r),v=await calc(r,d),payload={draft:d,result:v}
 const p=buildPoiInsertionPreview(r,payload),hidden=buildPoiInsertionPreview(r,payload,{candidate:false,affected:false,markers:true})
 assert.deepEqual(hidden.geojson.features.map(f=>f.properties.role),['anchor','destination']);assert.deepEqual(hidden.fitPoints,p.fitPoints)
})
test('PI-027 stale route and tampered preview geometry are rejected',async()=>{
 const r=route(),d=draft(r),v=await calc(r,d)
 assert.throws(()=>buildPoiInsertionPreview({...r,name:'Changed'},{draft:d,result:v}),/changed/)
 assert.throws(()=>buildPoiInsertionPreview(r,{draft:d,result:{...v,calculation:{...v.calculation,destinationIndex:0}}}),/Invalid/)
})

// Cross-feature verification: actual runner/client and authorized application,
// using a deterministic in-memory cycling provider, not a live routing service.
const integration=Promise.all([
 import('../apps/web/src/services/planning/autoComputeDraft.ts'),
 import('../apps/web/src/services/planning/routeSnapshot.ts'),
 import('../apps/web/src/services/planning/autoComputeClient.ts'),
 import('../apps/web/src/services/planning/autoComputeRunner.ts'),
 import('../apps/web/src/services/planning/planningApplication.ts')
])
function configuredRide(){
 const r=route()
 r.checkpoints.unshift({id:'existing',name:'Existing rest',type:'rest',distanceKm:3,restDurationMinutes:10,averageSpeedKmh:20})
 r.planning={schemaVersion:1,strategy:'speed-only',desiredBufferSec:120,startZoneId:'UTC',
  speedBoundsKmh:{min:10,preferred:20,max:40},restBoundsSec:{min:0,preferred:600,max:3600},speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
 return r
}
async function computeInserted(r,config=r.planning){
 const [,,{AutoComputeClient},{runComputationRequest}]=await integration
 const input={route:{...r,planning:config},workspaceKey:'guest',acknowledgeMismatch:true}
 const client=new AutoComputeClient(()=>({onmessage:null,onerror:null,onmessageerror:null,terminate(){},postMessage(req){void runComputationRequest(req,m=>this.onmessage?.({data:m}))}}))
 const outcome=await client.run(input)
 return {client,outcome,input}
}
async function acceptedPlan(r,config=r.planning){
 const [,,,,app]=await integration
 const p=await computeInserted(r,config)
 assert(p.outcome.previewEligible,JSON.stringify(p.outcome.report))
 const application=app.preparePlanningApplication(p.client,p.outcome,p.input,r,true)
 return app.consumePlanningApplication(application,r,'guest')
}
test('PI-028 direct rest, aid station and split insertions participate in a real verified pacing plan',async()=>{
 const [drafts,snapshot,,,app]=await integration
 for(const type of ['rest','aid_station','split']){
  const r=configuredRide(),d=draft(r,[.01,0],'direct');d.stop.type=type;d.stop.restDurationMinutes=15
  const inserted=preparePoiInsertionApplication(r,d,await calc(r,d)).route
  const snap=snapshot.capturePlanningSnapshot(inserted,'guest',true)
  assert.equal(snap.checkpoints.find(c=>c.id===d.stop.id).restEligible,type!=='split')
  const config=drafts.draftPlanningConfig(drafts.createAutoComputeDraft(inserted),inserted)
  const paced=await acceptedPlan(inserted,config),timeline=app.currentAppliedSchedule(paced)
  assert(timeline);assert.deepEqual(timeline.rows.map(row=>row.checkpointId),[d.stop.id,'existing','finish'])
  assert.equal(timeline.rows[0].restSec,900);near(timeline.actualDistanceKm,r.distanceKm)
  assert.deepEqual(paced.coordinates,r.coordinates);assert.equal(paced.checkpoints.find(c=>c.id==='existing').restDurationMinutes,10)
 }
})
test('PI-029 detour recalculates actual distance, includes the new stop and preserves total time accounting',async()=>{
 const [,,,,app]=await integration
 const original=configuredRide(),paced=await acceptedPlan(original),d=draft(paced)
 d.stop.restDurationMinutes=15
 const inserted=preparePoiInsertionApplication(paced,d,await calc(paced,d))
 assert.equal(app.currentAppliedSchedule(inserted.route),null)
 const updated=await acceptedPlan(inserted.route),s=app.currentAppliedSchedule(updated)
 assert(s);assert(updated.distanceKm>original.distanceKm);near(s.actualDistanceKm,updated.distanceKm)
 near(s.rows.reduce((sum,row)=>sum+row.lengthKm,0),updated.distanceKm)
 near(s.elapsedSec,s.movingSec+s.restSec+s.waitSec)
 assert.equal(s.rows.find(row=>row.checkpointId===d.stop.id).restSec,900)
 assert.deepEqual(prepareRouteUndo(inserted.route,inserted.undo),paced)
 assert(app.currentAppliedSchedule(prepareRouteUndo(inserted.route,inserted.undo)))
})
test('PI-030 pre-insertion worker result cannot authorize Apply against changed checkpoint order',async()=>{
 const [,,,,app]=await integration
 const r=configuredRide(),p=await computeInserted(r);assert(p.outcome.previewEligible)
 const old=app.preparePlanningApplication(p.client,p.outcome,p.input,r,true)
 const d=draft(r,[.01,0],'direct'),inserted=preparePoiInsertionApplication(r,d,await calc(r,d)).route
 assert.throws(()=>app.consumePlanningApplication(old,inserted,'guest'),/changed/)
 assert.throws(()=>app.preparePlanningApplication(p.client,p.outcome,p.input,inserted,true),/current verified/)
})
test('PI-031 direct insertion only removes orphaned leg reference; unchanged rest and downstream leg locks survive review',async()=>{
 const [drafts,snap]=await integration
 const r=configuredRide(),s=snap.capturePlanningSnapshot(r,'guest',true)
 r.planning.speedOverridesByLegId[s.legs[0].id]={occurrenceKey:s.legs[0].occurrenceKey,lockedValue:20}
 r.planning.speedOverridesByLegId[s.legs[1].id]={occurrenceKey:s.legs[1].occurrenceKey,lockedValue:20}
 r.planning.restOverridesByCheckpointId.existing={occurrenceKey:s.checkpoints[0].occurrenceKey,lockedValue:600}
 const d=draft(r,[.01,0],'direct');d.stop.restDurationMinutes=15
 const inserted=preparePoiInsertionApplication(r,d,await calc(r,d)).route,before=JSON.stringify(inserted)
 const ui=drafts.createAutoComputeDraft(inserted),current=snap.capturePlanningSnapshot({...inserted,planning:undefined},'guest')
 assert.deepEqual(drafts.stalePlanningReferences(ui,current).map(v=>v.id),[s.legs[0].id])
 assert.throws(()=>drafts.validateAutoComputeDraft(inserted,ui),/Orphaned/)
 drafts.removeStalePlanningReferences(ui,current)
 assert.deepEqual(Object.keys(ui.speedOverrides),[s.legs[1].id]);assert.equal(ui.restOverrides.existing.lockedValue,600)
 assert.deepEqual(drafts.stalePlanningReferences(ui,current),[]);assert.equal(JSON.stringify(inserted),before)
 const paced=await acceptedPlan(inserted,drafts.draftPlanningConfig(ui,inserted));assert.equal(paced.checkpoints.find(c=>c.id==='existing').restDurationMinutes,10)
})
test('PI-032 detour requires explicit review of changed occurrences; replacement locks can be applied',async()=>{
 const [drafts,snap,,,app]=await integration
 const r=configuredRide(),s=snap.capturePlanningSnapshot(r,'guest',true)
 r.planning.restOverridesByCheckpointId.existing={occurrenceKey:s.checkpoints[0].occurrenceKey,lockedValue:600}
 const d=draft(r),inserted=preparePoiInsertionApplication(r,d,await calc(r,d)).route,before=JSON.stringify(inserted)
 const ui=drafts.createAutoComputeDraft(inserted),current=snap.capturePlanningSnapshot({...inserted,planning:undefined},'guest')
 assert.deepEqual(drafts.stalePlanningReferences(ui,current).map(v=>v.kind),['rest'])
 assert.throws(()=>drafts.validateAutoComputeDraft(inserted,ui),/Stale override/)
 drafts.removeStalePlanningReferences(ui,current)
 assert.equal(JSON.stringify(inserted),before)
 ui.restOverrides.existing={occurrenceKey:current.checkpoints.find(c=>c.id==='existing').occurrenceKey,lockedValue:600}
 const paced=await acceptedPlan(inserted,drafts.draftPlanningConfig(ui,inserted));assert(app.currentAppliedSchedule(paced))
 assert.equal(paced.planning.restOverridesByCheckpointId.existing.lockedValue,600)
})
