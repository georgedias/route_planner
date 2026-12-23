/** Real scope/projection, generation-bound client and mounted Vue controls.
 * All HTTP responses are synthetic; no upstream provider or route mutations.
 */
const {test,before,after}=require('node:test')
const assert=require('node:assert/strict')
const path=require('node:path'),fs=require('node:fs')
const {loadTs}=require('./rwgps-ts-loader.cjs')
const p=loadTs('../packages/shared/src/index.ts')
const scope=loadTs('../apps/web/src/services/poi/discoveryScope.ts')
const projection=loadTs('../apps/web/src/services/poi/discoveryProjection.ts')
const client=loadTs('../apps/web/src/services/poi/discoveryClient.ts')
const route=()=>({id:'route',name:'Private route name',coordinates:[[0,0],[.1,0],[0,0]],elevations:[0,0,0],distanceKm:22.239,targetDistanceKm:100,distanceUnit:'mi',checkpoints:[{id:'a',name:'First passage',type:'rest',distanceKm:5,restDurationMinutes:30},{id:'b',name:'Return',type:'split',distanceKm:17,restDurationMinutes:0},{id:'f',name:'Finish',type:'finish',distanceKm:100,restDurationMinutes:0}]})
const prefs=()=>p.defaultPoiPreferences()
const capture=(shape={kind:'whole'},r=route(),settings=prefs())=>scope.captureDiscovery(r,settings,shape)
const facility=(id='1',position=[.05,0],entityIds=['fuel'])=>({key:{provider:'osm',elementType:'node',elementId:id},position,entityIds,positionKind:'mapped-point',mappingConfidence:'standard',name:'Fixture station'})
const response=(candidates=[],extra={})=>({contractVersion:1,catalogVersion:1,status:'complete',candidates,coverage:{plannedPartitions:1,completedPartitions:1,truncated:false,gaps:[]},fetchedAtMs:Date.now(),fromCache:false,attribution:'OSM',diagnostics:[],...extra})
const json=x=>new Response(JSON.stringify(x))
test('POICL-001 whole route exact detached geometry, no planning or account identifiers',()=>{
 const r=route(),i=capture({kind:'whole'},r);assert.deepEqual(i.request.shape.coordinates,r.coordinates)
 assert.equal(i.request.radiusId,'legacy-1000m');assert.equal(i.toKm,i.geometry.lengthKm);assert(i.toKm<23)
 assert.deepEqual(Object.keys(i.request).sort(),['catalogVersion','contractVersion','entityIds','radiusId','shape'])
 assert(!JSON.stringify(i.request).includes('Private route'));r.coordinates[0][0]=1;assert.equal(i.request.shape.coordinates[0][0],0);assert(Object.isFrozen(i.request.shape.coordinates[0]))
})
test('POICL-002 exact ordered interval clips both fractional endpoints',()=>{
 const i=capture({kind:'interval',from:'a',to:'b'})
 assert.equal(i.fromKm,5);assert.equal(i.toKm,17);assert.equal(i.request.shape.coordinates.length,3);assert.deepEqual(i.request.shape.coordinates[1],[.1,0])
 assert(i.request.shape.coordinates[0][0]>.04&&i.request.shape.coordinates[0][0]<.05)
 assert(i.request.shape.coordinates[2][0]>.04&&i.request.shape.coordinates[2][0]<.05)
})
test('POICL-003 reversed interval rejected and independent checkpoint centers',()=>{
 assert.throws(()=>capture({kind:'interval',from:'b',to:'a'}))
 const r=route();r.checkpoints[0].coordinates=[.01,.02]
 const i=capture({kind:'checkpoints',ids:['a','f']},r);assert.equal(i.request.shape.kind,'points')
 assert.deepEqual(i.request.shape.centers,[[.01,.02],[0,0]]);assert.equal(i.centers[1].name,'Finish')
 assert.throws(()=>capture({kind:'checkpoints',ids:['missing']}));assert.throws(()=>capture({kind:'checkpoints',ids:[]}))
})
test('POICL-004 full route projection retains repeated traversal occurrences',()=>{
 const f=projection.prepareDiscoveryProjection(capture())(facility());assert.equal(f.matches.length,2)
 assert(f.matches[1].occurrence.distanceKm-f.matches[0].occurrence.distanceKm>10);assert(f.scopeDistanceKm<1e-8)
 const vertex=projection.prepareDiscoveryProjection(capture())(facility('1',[.1,0]));assert.equal(vertex.matches.length,1)
})
test('POICL-005 interval restricts repeated projection by chainage, not coordinate equality',()=>{
 const f=projection.prepareDiscoveryProjection(capture({kind:'interval',from:scope.START,to:'a'}))(facility('1',[.02,0]))
 assert.equal(f.matches.length,1);assert(f.matches[0].occurrence.distanceKm<5)
})
test('POICL-006 exact radius rejects halo-only candidates and checkpoint corridor false positives',()=>{
 const settings=p.withPoiRadius(prefs(),'mi-025')
 const i=capture({kind:'whole'},route(),settings),proj=projection.prepareDiscoveryProjection(i)
 assert(proj(facility('1',[.05,.0035])));assert.equal(proj(facility('2',[.05,.0038])),null)
 const j=capture({kind:'checkpoints',ids:['a','f']},route(),settings)
 assert.equal(projection.prepareDiscoveryProjection(j)(facility('2',[.02,0])),null)
})
test('POICL-007 point result reports distances to selected centers, not riding distance',()=>{
 const r=route();r.checkpoints[0].coordinates=[.01,.02]
 const i=capture({kind:'checkpoints',ids:['a']},r)
 const f=projection.prepareDiscoveryProjection(i)(facility('1',[.01,.02]));assert(f);assert.equal(f.nearCenters[0].id,'a');assert.equal(f.scopeDistanceKm,0);assert(f.matches[0].geometricDistanceKm>2)
})
test('POICL-008 response boundary rejects malformed status, identities and coverage',()=>{
 const i=capture()
 for(const x of [null,response([],{status:'complete',coverage:{plannedPartitions:3,completedPartitions:1,truncated:false,gaps:[]}}),response([facility('bad')]),response([facility('1',[181,0])]),response([facility('1',[0,0],['hospital'])]),response([],{status:'partial',fromCache:true})])assert.throws(()=>client.decodeDiscovery(x,i))
})
test('POICL-009 stable provider identity deduplicates selected types; unsafe websites removed',()=>{
 const i=capture(),a=facility('1',[.05,0],['fuel']),b={...facility('1',[.05,0],['convenience']),website:'javascript:alert(1)'}
 const x=client.decodeDiscovery(response([a,b]),i);assert.equal(x.candidates.length,1);assert.deepEqual(x.candidates[0].entityIds,['convenience','fuel']);assert.equal(x.candidates[0].website,undefined)
})
test('POICL-010 HTTP body contains scope only, no implicit route changes',async()=>{
 const r=route(),before=JSON.stringify(r),i=capture({kind:'whole'},r);let calls=0
 const c=client.createDiscoveryClient('/api/v1',async(url,init)=>{calls++;assert.equal(url,'/api/v1/pois/search');assert.equal(init.method,'POST');assert.deepEqual(JSON.parse(init.body),i.request);return json(response([facility()]))})
 const result=await c.search(i);assert.equal(result.places.length,1);assert.equal(calls,1);assert.equal(JSON.stringify(r),before)
})
test('POICL-011 cancellation and supersession ignore late provider completion',async()=>{
 const deferred=[],c=client.createDiscoveryClient('/api/v1',(_url,init)=>new Promise(resolve=>deferred.push({resolve,signal:init.signal})))
 const a=c.search(capture());const b=c.search(capture());assert(deferred[0].signal.aborted)
 deferred[1].resolve(json(response([facility('2')])));assert.equal((await b).places[0].facility.key.elementId,'2')
 deferred[0].resolve(json(response([facility('1')])));assert.equal(await a,null)
 const d=c.search(capture());c.cancel();assert(deferred[2].signal.aborted);deferred[2].resolve(json(response()));assert.equal(await d,null)
})
test('POICL-012 partial and unavailable responses retained without silent completeness',async()=>{
 const partial=response([facility()],{status:'partial',coverage:{plannedPartitions:3,completedPartitions:1,truncated:true,gaps:['partition-2']},diagnostics:['partition-limit']})
 const c=client.createDiscoveryClient('/api/v1',async()=>json(partial));const r=await c.search(capture());assert.equal(r.response.status,'partial');assert.equal(r.response.coverage.truncated,true)
 const d=client.createDiscoveryClient('/api/v1',async()=>json(response([],{status:'unavailable',coverage:{plannedPartitions:1,completedPartitions:0,truncated:false,gaps:[]},diagnostics:['provider-not-qualified']})))
 assert.equal((await d.search(capture())).response.status,'unavailable')
})
test('POICL-013 empty selection and zero/oversized geometry fail before request',()=>{
 assert.throws(()=>capture({kind:'whole'},route(),p.withPoiSelection(prefs(),[])))
 const r=route();r.coordinates=[[0,0],[0,0]];assert.throws(()=>capture({kind:'whole'},r))
})
