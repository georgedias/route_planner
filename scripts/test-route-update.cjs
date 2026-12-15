const {test}=require('node:test'); const assert=require('node:assert/strict'); const path=require('node:path');
const {distanceKm,proposeSegment,applySegment}=require('./rwgps-ts-loader.cjs').loadTs(path.resolve(__dirname,'../apps/web/src/services/routeUpdateService.ts'));
const route=()=>({coordinates:[[0,0],[.01,0],[.02,0]], elevations:[1,2,3], distanceKm:distanceKm([0,0],[.02,0]), targetDistanceKm:10, checkpoints:[{id:'f',type:'finish',distanceKm:10}]});
const segment=()=>({startIndex:1,endIndex:1,coordinates:[[.01,0],[.01,.01],[.01,0]],elevations:[2,null,2]});
test('out and back proposal preserves original, endpoints, target and elevation',()=>{const r=route(), before=JSON.stringify(r), p=proposeSegment(r,segment()); assert.equal(JSON.stringify(r),before); assert.ok(p.deltaKm>2); assert.deepEqual(p.after.coordinates[0],r.coordinates[0]); assert.deepEqual(p.after.coordinates.at(-1),r.coordinates.at(-1)); assert.equal(p.after.targetDistanceKm,10); assert.ok(p.after.elevations.includes(null)); assert.deepEqual(applySegment(r,p),p.after)});
test('stale proposal rejected',()=>{const r=route(),p=proposeSegment(r,segment()); r.targetDistanceKm=11; assert.throws(()=>applySegment(r,p),/changed/)});
test('bad anchor rejected',()=>{const s=segment();s.coordinates[0]=[1,1];assert.throws(()=>proposeSegment(route(),s),/anchor/)});
test('invalid elevation rejected',()=>{const s=segment();s.elevations[1]=Infinity;assert.throws(()=>proposeSegment(route(),s),/Invalid/)});
test('overlapping checkpoint rejected',()=>{const r=route();r.checkpoints.push({id:'x',type:'rest',distanceKm:distanceKm([0,0],[.01,0])});assert.throws(()=>proposeSegment(r,segment()),/overlaps/)});

const {validateModificationDraft,initializeModificationDraft}=require('./rwgps-ts-loader.cjs').loadTs(path.resolve(__dirname,'../apps/web/src/services/routeModificationDraft.ts'));
const editableRoute=()=>{const r=route();r.checkpoints.push({id:'x',type:'rest',distanceKm:1});return r};
const draft=()=>({mode:'out-and-back',checkpointId:'x',destination:{latitude:0,longitude:0}});
test('modification draft accepts both modes without changing route',()=>{const r=editableRoute(),before=JSON.stringify(r);for(const mode of ['out-and-back','reroute']) assert.equal(validateModificationDraft(r,{...draft(),mode}),null);assert.equal(JSON.stringify(r),before)});
test('modification draft rejects invalid mode',()=>assert.match(validateModificationDraft(editableRoute(),{...draft(),mode:'invalid'}),/mode/));
test('modification draft rejects finish and missing checkpoint',()=>{for(const checkpointId of ['f','missing','']) assert.match(validateModificationDraft(editableRoute(),{...draft(),checkpointId}),/checkpoint/)});
test('modification draft rejects missing destination',()=>assert.match(validateModificationDraft(editableRoute(),{...draft(),destination:null}),/destination/));
test('modification draft rejects invalid coordinates',()=>{for(const destination of [{latitude:91,longitude:0},{latitude:0,longitude:-181},{latitude:NaN,longitude:0},{latitude:0,longitude:Infinity}]) assert.match(validateModificationDraft(editableRoute(),{...draft(),destination}),/destination/)});
test('modification draft rejects route without geometry',()=>assert.match(validateModificationDraft({...editableRoute(),coordinates:[]},draft()),/Load a route/));

test('map selection initializes both modes and exact destination id',()=>{const places=[{id:'a'},{id:'b'}];for(const mode of ['out-and-back','reroute']) assert.deepEqual(initializeModificationDraft(places,{placeId:'b',mode}),{mode,source:'discovery',placeId:'b'})});
test('missing map selection falls back without selecting another place',()=>assert.deepEqual(initializeModificationDraft([{id:'a'}],{placeId:'gone',mode:'reroute'}),{mode:'out-and-back',source:'discovery',placeId:''}));
test('manual dialog initialization resets previous selection',()=>{assert.deepEqual(initializeModificationDraft([{id:'a'}]),{mode:'out-and-back',source:'discovery',placeId:''});assert.deepEqual(initializeModificationDraft([]),{mode:'out-and-back',source:'custom',placeId:''})});

const {selectAnchorCandidates,validateAnchorSelection}=require('./rwgps-ts-loader.cjs').loadTs(path.resolve(__dirname,'../apps/web/src/services/routeAnchors.ts'));
const loopRoute=()=>{const r=editableRoute();r.coordinates=[[0,0],[.01,0],[.02,0],[.01,0],[0,0]];r.checkpoints.find(c=>c.id==='x').distanceKm=3*distanceKm([0,0],[.01,0]);return r};
test('anchors distinguish repeated coordinates by traversal occurrence',()=>{const r=loopRoute(),before=JSON.stringify(r),c=selectAnchorCandidates(r,'x','out-and-back');assert.equal(c.recommendedDeparture,3);assert.equal(c.recommendedRejoin,3);assert.deepEqual(c.departure[1].coordinates,c.departure[3].coordinates);assert.equal(JSON.stringify(r),before);assert.match(validateAnchorSelection(c,'out-and-back',1,3),/same/)});
test('reroute brackets checkpoint and requires positive ordered distance',()=>{const c=selectAnchorCandidates(loopRoute(),'x','reroute');assert.equal(validateAnchorSelection(c,'reroute',c.recommendedDeparture,c.recommendedRejoin),null);assert.match(validateAnchorSelection(c,'reroute',3,3),/follow/)});
test('neighbor checkpoints bound eligible anchors',()=>{const r=loopRoute();r.checkpoints.push({id:'other',type:'rest',distanceKm:2*distanceKm([0,0],[.01,0])});const c=selectAnchorCandidates(r,'x','out-and-back');assert.deepEqual(c.departure.map(a=>a.index),[3,4]);assert.match(validateAnchorSelection(c,'out-and-back',2,2),/valid/)});
test('shared checkpoint position is rejected',()=>{const r=loopRoute();r.checkpoints.push({...r.checkpoints.find(c=>c.id==='x'),id:'other'});assert.throws(()=>selectAnchorCandidates(r,'x','reroute'),/shares/)});
test('degenerate geometry and invalid checkpoint rejected',()=>{assert.throws(()=>selectAnchorCandidates({...loopRoute(),coordinates:[[0,0],[0,0]]},'x','reroute'),/distance/);assert.throws(()=>selectAnchorCandidates(loopRoute(),'f','reroute'),/checkpoint/)});
test('duplicate consecutive vertices cannot form zero distance reroute',()=>{const r=loopRoute();r.coordinates.splice(3,0,[.01,0]);const c=selectAnchorCandidates(r,'x','reroute');assert.match(validateAnchorSelection(c,'reroute',3,4),/follow/);assert.equal(validateAnchorSelection(c,'reroute',c.recommendedDeparture,c.recommendedRejoin),null)});
