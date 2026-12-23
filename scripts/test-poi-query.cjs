/**
 * Offline query-contract verification: canonical IDs, physical-radius parity,
 * conservative partition coverage and spherical proximity; no live provider calls.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {loadTs}=require('./rwgps-ts-loader.cjs')
const g=loadTs('../apps/api/src/rest-stop-discovery/poiSearchGeometry.ts')
const {compilePoiQueries:compile}=loadTs('../apps/api/src/rest-stop-discovery/poiOsmQuery.ts')
const shared=loadTs('../packages/shared/src/index.ts')
const request=(kind='line',coords=[[-96,38],[-95.99,38]],extras={})=>({contractVersion:1,catalogVersion:1,entityIds:['fuel','hospital'],radiusId:'mi-100',shape:kind==='line'?{kind:'corridor',coordinates:coords}:{kind,centers:coords},...extras})
test('POIQ-001 radius IDs and physical meters match shared catalog exactly',()=>assert.deepEqual(g.SEARCH_RADIUS_METERS,shared.POI_RADIUS_METERS))
test('POIQ-002 canonical request detached, immutable and deduplicated',()=>{
 const input=request('points',[[-96,38]],{entityIds:['hospital','fuel','hospital']})
 const p=g.validatePoiSearch(input);assert.deepEqual(p.entityIds,['fuel','hospital'])
 input.shape.centers[0][0]=0;input.entityIds.length=0
 assert.deepEqual(p.shape.centers,[[-96,38]]);assert(Object.isFrozen(p.shape.centers[0]));assert(Object.isFrozen(p.entityIds))
})
test('POIQ-003 malformed request fields and unapproved versions rejected',()=>{
 for(const v of [null,[],request('points',[[0,0]],{contractVersion:2}),request('points',[[0,0]],{catalogVersion:2}),request('points',[[0,0]],{provider:'evil'}),request('points',[[0,0]],{query:'nwr;'}),request('points',[[0,0]],{distanceUnit:'mi'}),request('points',[[0,0]],{shape:{kind:'points',centers:[[0,0]],routeId:'private'}})])assert.throws(()=>g.validatePoiSearch(v))
})
test('POIQ-004 unknown and injected entities, radii and empty selection rejected',()=>{
 for(const extras of [{entityIds:[]},{entityIds:['__proto__']},{entityIds:['fuel"];out;']},{entityIds:Array(37).fill('fuel')},{radiusId:'constructor'},{radiusId:1609.344}])assert.throws(()=>compile(request('points',[[0,0]],extras)))
})
test('POIQ-005 malformed, excessive, zero-length and excessive-length scopes rejected',()=>{
 for(const [kind,coords] of [['line',[[0,0]]],['line',[[0,0],[0,0]]],['line',[[0,0],[100,0]]],['points',[[181,0]]],['points',[[0,91]]],['points',[[0,NaN]]],['points',[['0',0]]],['points',Array(20001).fill([0,0])],['points',Array(1)],['area',[[0,0]]]])assert.throws(()=>compile(request(kind,coords)))
})
test('POIQ-006 separate checkpoint queries never form connecting corridor',()=>{
 const plan=compile(request('points',[[0,0],[1,1],[2,2],[3,3],[4,4]]))
 assert.equal(plan.totalPartitions,5);assert.equal(plan.omittedPartitions,1);assert.equal(plan.queries.length,4)
 for(const x of plan.queries)assert.equal(x.part.coords.length,1)
 const exact=g.poiProximity([0.5,0.5],plan.request.shape);assert(exact.meters>70000)
})
test('POIQ-007 curated OR/AND predicates with correct lat-long order and result sentinel',()=>{
 const p=compile(request('points',[[-96,38]],{entityIds:['urgent-care','hospital','fuel']}))
 const q=p.queries[0].query
 assert(q.includes('nwr["amenity"="hospital"]'));assert(q.includes('nwr["healthcare"="hospital"]'))
 assert(q.includes('nwr["amenity"="clinic"]["urgent_care"="yes"]'))
 assert(q.includes('(around:1610.344,38.000000,-96.000000)'))
 assert(q.endsWith('out center 501;'))
})
test('POIQ-008 all five standard radii plus legacy produce explicit physical radius',()=>{
 for(const [id,m] of Object.entries(shared.POI_RADIUS_METERS)){
  assert(compile(request('points',[[0,0]],{radiusId:id})).queries[0].query.includes('(around:'+(m+1).toFixed(3)+','))
 }
})
test('POIQ-009 unsupported polar/dateline geometry makes no queries',()=>{
 for(const [kind,coords] of [['line',[[179,0],[-179,0]]],['points',[[0,80]]],['points',[[179.99999,0]]],['line',[[0,79],[40,79]]]]){
  const p=compile(request(kind,coords));assert.equal(p.status,'unsupported');assert.equal(p.queries.length,0);assert(p.reason)
 }
})
test('POIQ-010 straight 360-mile 10001-point fixture simplifies with bounded halo',()=>{
 const line=Array.from({length:10001},(_,i)=>[-100+i/10000*5.21034,0])
 const p=compile(request('line',line));assert.equal(p.status,'ready');assert.equal(p.totalPartitions,1);assert.equal(p.parts[0].coords.length,2);assert.equal(p.parts[0].haloMeters,51)
})
test('POIQ-011 sinuous route partitions retain overlap and report omitted coverage',()=>{
 const coords=Array.from({length:1501},(_,i)=>[-100+i*.001,i%2*.001])
 const p=compile(request('line',coords,{radiusId:'mi-025',entityIds:shared.POI_ENTITY_IDS}))
 assert(p.totalPartitions>4);assert.equal(p.omittedPartitions,p.totalPartitions-4)
 for(let i=0;i<p.parts.length;i++){
   assert(p.parts[i].coords.length<=250);assert(Buffer.byteLength(p.queries[i].query)<=g.POI_SEARCH_LIMITS.maxQueryBytes)
   if(i)assert.equal(p.parts[i-1].to,p.parts[i].from)
 }
})
test('POIQ-012 exact radius excludes halo-only candidate on original line',()=>{
 const p=g.validatePoiSearch(request('line',[[0,0],[.1,0]],{radiusId:'mi-025'}))
 const outside=g.poiProximity([.05,.0038],p.shape);assert(outside.meters>402.336&&outside.meters<443.57)
 assert(g.poiProximity([.05,.0035],p.shape).meters<402.336)
})
test('POIQ-013 repeated traversal retains separate occurrences, shared vertex coalesces',()=>{
 let p=g.validatePoiSearch(request('line',[[0,0],[.1,0],[0,0]]))
 let hit=g.poiProximity([.05,0],p.shape);assert.equal(hit.occurrences.length,2);assert(hit.occurrences[1].chainageMeters-hit.occurrences[0].chainageMeters>10000)
 hit=g.poiProximity([.1,0],p.shape);assert.equal(hit.occurrences.length,1)
})
test('POIQ-014 deterministic query from reordered duplicate selections',()=>{
 const a=compile(request('points',[[0,0]],{entityIds:['fuel','hospital','fuel']}))
 const b=compile(request('points',[[0,0]],{entityIds:['hospital','fuel']}))
 assert.deepEqual(a,b);assert(Object.isFrozen(a.queries[0].part.coords))
})
test('POIQ-015 prepared radius filter agrees with exact original-scope projection',()=>{
 for(const input of [request('line',[[0,0],[.1,.1],[.1,0],[0,0]]),request('points',[[0,0],[.1,.1]])]){
  const p=g.validatePoiSearch(input),radius=g.SEARCH_RADIUS_METERS[p.radiusId],filter=g.createPoiRadiusFilter(p.shape,radius)
  for(let i=0;i<100;i++){const point=[(i%10)*.015-.02,Math.floor(i/10)*.015-.02];assert.equal(filter(point),g.poiProximity(point,p.shape).meters<=radius+.001)}
 }
})

test('POIQ-016 all 36 types compile, with explicit new shop predicates',()=>{
 const p=compile(request('points',[[-86.7135615,35.0198338]],{entityIds:shared.POI_ENTITY_IDS}))
 assert.equal(p.request.entityIds.length,36)
 for(const tag of ['variety_store','general','grocery'])assert(p.queries[0].query.includes('nwr["shop"="'+tag+'"]'))
 assert(Buffer.byteLength(p.queries[0].query)<=g.POI_SEARCH_LIMITS.maxQueryBytes)
})
test('POIQ-017 Coldwater diagnostic facility normalizes as a variety store only when selected',()=>{
 const {normalizePoi}=loadTs('../apps/api/src/rest-stop-discovery/poiNormalization.ts')
 const fixture={type:'way',id:1221243179,center:{lat:35.0198338,lon:-86.7135615},tags:{name:'Dollar General',brand:'Dollar General',shop:'variety_store'}}
 assert.equal(normalizePoi(fixture,['fuel','convenience','supermarket','drinking-water']).facility,undefined)
 const item=normalizePoi(fixture,shared.poiPreset('traditional').entityIds).facility
 assert.equal(item.name,'Dollar General');assert.deepEqual(item.entityIds,['variety-store']);assert.equal(item.positionKind,'representative-center')
 assert.deepEqual(item.position,[-86.7135615,35.0198338])
})
