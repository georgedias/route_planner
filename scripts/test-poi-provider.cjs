/** Isolated provider lifecycle and HTTP integration tests; all upstream responses are fixtures. */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {createRequire}=require('node:module')
const apiRequire=createRequire(path.resolve(__dirname,'../apps/api/package.json'))
apiRequire('reflect-metadata')
const ts=apiRequire('typescript')
const {Module,ValidationPipe}=apiRequire('@nestjs/common')
const {NestFactory}=apiRequire('@nestjs/core')
const oldLoader=require.extensions['.ts']
let PoiSearchService,configuredPoiEndpoint,OverpassBudget,sharedOverpassBudget,PoiSearchController,RestStopDiscoveryService,RestStopDiscoveryController,createApiRateLimiter
try {
 require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true,emitDecoratorMetadata:true}}).outputText,file)
 const load=x=>apiRequire('./src/rest-stop-discovery/'+x+'.ts')
 ;({PoiSearchService,configuredPoiEndpoint}=load('poi-search.service'))
 ;({OverpassBudget,sharedOverpassBudget}=load('overpass-budget'))
 ;({PoiSearchController}=load('poi-search.controller'))
 ;({RestStopDiscoveryService}=load('rest-stop-discovery.service'))
 ;({RestStopDiscoveryController}=load('rest-stop-discovery.controller'))
 ;({createApiRateLimiter}=apiRequire('./src/rate-limit.ts'))
}finally{if(oldLoader)require.extensions['.ts']=oldLoader;else delete require.extensions['.ts']}
const req=(centers=[[0,0]],extra={})=>({contractVersion:1,catalogVersion:1,entityIds:['fuel','hospital'],radiusId:'mi-025',shape:{kind:'points',centers},...extra})
const node=(id,lon=0,lat=0,tags={amenity:'fuel'})=>({type:'node',id,lon,lat,tags})
const payload=(elements=[],other={})=>new Response(JSON.stringify({elements,osm3s:{timestamp_osm_base:'2026-12-01T00:00:00Z'},...other}))
const setup=(handler,opts={})=>{
 let calls=[]
 const service=new PoiSearchService({endpoint:'https://fixture.invalid/api/interpreter',budget:new OverpassBudget(),retryDelayMs:0,fetcher:async(url,init)=>{calls.push({url,init});return handler(calls.length,init)},...opts})
 return {service,calls}
}
test('POIP-001 explicit approved global HTTPS provider configuration only',()=>{
 assert.equal(configuredPoiEndpoint({}),undefined)
 assert.equal(configuredPoiEndpoint({ERP_POI_OVERPASS_URL:'https://regional.invalid',ERP_POI_OVERPASS_COVERAGE:'regional'}),undefined)
 assert.equal(configuredPoiEndpoint({ERP_POI_OVERPASS_URL:'https://approved.invalid/api',ERP_POI_OVERPASS_COVERAGE:'global'}),'https://approved.invalid/api')
 for(const url of ['http://x.invalid','https://a:b@x.invalid','https://x.invalid/?key=secret','https://x.invalid/#frag'])assert.throws(()=>configuredPoiEndpoint({ERP_POI_OVERPASS_URL:url,ERP_POI_OVERPASS_COVERAGE:'global'}))
})
test('POIP-002 unconfigured and unsupported scope never contact provider',async()=>{
 const a=setup(()=>{throw Error('unexpected')},{endpoint:undefined})
 assert.equal((await a.service.search(req())).status,'unavailable')
 const b=setup(()=>{throw Error('unexpected')})
 assert.equal((await b.service.search(req([[179.99999,0]]))).status,'unavailable')
 assert.equal(a.calls.length+b.calls.length,0)
})
test('POIP-003 complete empty is distinct from failure and cached',async()=>{
 const {service,calls}=setup(()=>payload());const a=await service.search(req()),b=await service.search(req())
 assert.equal(a.status,'complete');assert.equal(a.candidates.length,0);assert.equal(a.coverage.completedPartitions,1);assert.equal(b.fromCache,true);assert.equal(calls.length,1)
 assert.equal(calls[0].init.redirect,'error');assert.equal(calls[0].init.method,'POST');assert(calls[0].init.body.get('data').includes('out center 501'))
 assert(!JSON.stringify(a).includes('fixture.invalid'))
})
test('POIP-004 normalized identity and original-radius filtering',async()=>{
 const {service}=setup(()=>payload([node(1),node(2,0,.004),{type:'way',id:1,center:{lon:0,lat:0},tags:{amenity:'hospital',name:' Test ',website:'javascript:alert(1)'}},node(3,0,0,{shop:'bicycle'})]))
 const r=await service.search(req());assert.equal(r.status,'complete');assert.equal(r.candidates.length,2)
 assert.deepEqual(r.candidates.map(x=>x.key.elementType),['node','way'])
 assert.equal(r.candidates[1].positionKind,'representative-center');assert.equal(r.candidates[1].website,undefined)
 assert.equal(r.candidates[1].name,'Test')
})
test('POIP-005 rules merge across partitions without duplicate provider identity',async()=>{
 const {service}=setup(n=>payload([node('12345678901234567890',0,0,n===1?{amenity:'fuel'}:{healthcare:'hospital',name:'Name'})]))
 const r=await service.search(req([[0,0],[0,0]]));assert.equal(r.candidates.length,1);assert.equal(r.candidates[0].key.elementId,'12345678901234567890');assert.deepEqual(r.candidates[0].entityIds,['fuel','hospital']);assert.equal(r.candidates[0].name,'Name')
})
test('POIP-006 provider remark is partial; never cached',async()=>{
 const {service,calls}=setup(()=>payload([node(1)],{remark:'runtime error: raw private details'}))
 for(let i=0;i<2;i++){const r=await service.search(req());assert.equal(r.status,'partial');assert.equal(r.coverage.completedPartitions,0);assert.equal(r.candidates.length,1);assert(!JSON.stringify(r).includes('private details'))}
 assert.equal(calls.length,2)
})
test('POIP-007 sentinel response enforces max 500 and reports truncation',async()=>{
 const {service}=setup(()=>payload(Array.from({length:501},(_,i)=>node(i+1))))
 const r=await service.search(req());assert.equal(r.status,'partial');assert.equal(r.candidates.length,500);assert.equal(r.coverage.truncated,true)
})
test('POIP-008 global 500 cap across multiple partitions',async()=>{
 const {service}=setup(n=>payload(Array.from({length:300},(_,i)=>node(i+1+300*(n-1)))))
 const r=await service.search(req([[0,0],[0,0]]));assert.equal(r.candidates.length,500);assert.equal(r.status,'partial');assert.equal(r.coverage.completedPartitions,1)
})
test('POIP-009 malformed JSON, invalid element and oversize are not complete',async()=>{
 for(const [response,status] of [[()=>new Response('not json'),'failed'],[()=>payload([{type:'node',id:9007199254740992,lat:0,lon:0,tags:{amenity:'fuel'}}]),'partial'],[()=>new Response('x',{headers:{'content-length':String(4194305)}}),'failed']]){
  const {service}=setup(response);const r=await service.search(req());assert.equal(r.status,status);assert.equal(r.candidates.length,0)
 }
})
test('POIP-010 retry once for transient HTTP; complete recovery',async()=>{
 const {service,calls}=setup(n=>n===1?new Response('',{status:503}):payload([node(1)]))
 const r=await service.search(req());assert.equal(r.status,'complete');assert.equal(calls.length,2)
})
test('POIP-011 rate limit response cooldown stops all later attempts',async()=>{
 let now=1000;const budget=new OverpassBudget(()=>now)
 const {service,calls}=setup(()=>new Response('',{status:429,headers:{'retry-after':'120'}}),{budget})
 const r=await service.search(req([[0,0],[0,0]]));assert.equal(r.status,'unavailable');assert.equal(calls.length,1);assert(!budget.take())
 now+=120000;assert(budget.take())
})
test('POIP-012 four total attempts including retries and missing coverage',async()=>{
 const {service,calls}=setup(n=>n%2===1?new Response('',{status:503}):payload())
 const r=await service.search(req([[0,0],[0,0],[0,0],[0,0],[0,0]]))
 assert.equal(calls.length,4);assert.equal(r.status,'partial');assert.equal(r.coverage.plannedPartitions,5);assert.equal(r.coverage.completedPartitions,2);assert(r.coverage.gaps.includes('partitions-omitted:1'))
})
test('POIP-013 shared process budget limits all services to six rolling attempts',async()=>{
 let now=0;const budget=new OverpassBudget(()=>now)
 const a=setup(()=>payload(),{budget}),b=setup(()=>payload(),{budget})
 await a.service.search(req([[0,0],[0,0],[0,0],[0,0]]))
 const r=await b.service.search(req([[0,0],[0,0],[0,0]]));assert.equal(a.calls.length+b.calls.length,6);assert.equal(r.status,'partial');assert(!budget.take());now=60000;assert(budget.take())
})
test('POIP-014 cache canonical selection, TTL and geometry sensitivity',async()=>{
 let now=0;const {service,calls}=setup(()=>payload(),{now:()=>now,budget:new OverpassBudget(()=>now)})
 await service.search(req());assert((await service.search(req([[0,0]],{entityIds:['hospital','fuel']}))).fromCache)
 assert(!(await service.search(req([[1,1]]))).fromCache)
 now=300000;assert(!(await service.search(req())).fromCache);assert.equal(calls.length,3)
})
test('POIP-015 concurrent identical searches serialize and reuse complete cache',async()=>{
 let active=0,max=0
 const {service,calls}=setup(async()=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,10));active--;return payload()})
 const r=await Promise.all([service.search(req()),service.search(req())]);assert.equal(max,1);assert.equal(calls.length,1);assert(r[1].fromCache)
})
test('POIP-016 cancellation before work and while queued cannot contact provider',async()=>{
 const budget=new OverpassBudget(),ac=new AbortController()
 let release;const hold=budget.run(new AbortController().signal,()=>new Promise(r=>{release=r}))
 await new Promise(r=>setImmediate(r))
 const {service,calls}=setup(()=>payload(),{budget})
 const pending=service.search(req(),ac.signal);ac.abort()
 assert.equal((await pending).status,'unavailable');assert.equal((await service.search(req(),ac.signal)).status,'unavailable');assert.equal(calls.length,0);release();await hold
})
test('POIP-017 cancellation during fetch discards late data and prevents cache',async()=>{
 const ac=new AbortController()
 const {service,calls}=setup(async n=>{if(n===1){ac.abort();await new Promise(r=>setImmediate(r))}return payload([node(1)])})
 const r=await service.search(req(),ac.signal);assert.equal(r.status,'unavailable');assert.equal(r.candidates.length,0);assert(!(await service.search(req())).fromCache);assert.equal(calls.length,2)
})
test('POIP-018 per-attempt deadline rejects late upstream completion',async()=>{
 const {service}=setup(async()=>{await new Promise(r=>setTimeout(r,20));return payload([node(1)])},{attemptMs:5})
 const r=await service.search(req());assert.equal(r.status,'failed');assert.equal(r.candidates.length,0)
})
test('POIP-019 queue deadline prevents queued provider requests',async()=>{
 const budget=new OverpassBudget();let release
 const hold=budget.run(new AbortController().signal,()=>new Promise(r=>{release=r}))
 await new Promise(r=>setImmediate(r))
 const {service,calls}=setup(()=>payload(),{budget,deadlineMs:10})
 const keep=setTimeout(()=>{},50)
 try{const r=await service.search(req());assert.equal(r.status,'unavailable');assert.equal(calls.length,0)}finally{clearTimeout(keep);release();await hold}
})
test('POIP-020 immutable cache and controlled safe website fields',async()=>{
 const {service}=setup(()=>payload([node(9,0,0,{amenity:'fuel',website:'https://example.invalid/',name:'x'.repeat(500),phone:'1\n2'})]))
 const a=await service.search(req());assert(Object.isFrozen(a.candidates[0].key));assert(Object.isFrozen(a.candidates[0].position));assert.equal(a.candidates[0].name.length,200);assert.equal(a.candidates[0].website,'https://example.invalid/');assert.equal(a.candidates[0].phone,'1 2')
})
test('POIP-021 API rate limiter shares legacy rest-stop client bucket',()=>{
 const middleware=createApiRateLimiter();const old=console.warn;console.warn=()=>{}
 try{function call(path){let status=200;const res={setHeader(){},status(v){status=v;return this},json(){}};middleware({method:'POST',path,ip:'192.0.2.42',socket:{}},res,()=>{});return status}
 for(let i=0;i<15;i++)assert.equal(call(i%2?'/api/v1/pois/search':'/api/v1/rest-stops/search'),200)
 assert.equal(call('/api/v1/pois/search'),429)
 }finally{console.warn=old}
})
test('POIP-022 actual Nest controller routes, no-store, validation and legacy schema',async()=>{
 const {service}=setup(()=>payload([node(1)]),{budget:sharedOverpassBudget})
 const original=global.fetch
 global.fetch=async()=>payload([node(2)])
 class TestModule{}
 Module({controllers:[PoiSearchController,RestStopDiscoveryController],providers:[{provide:PoiSearchService,useValue:service},RestStopDiscoveryService]})(TestModule)
 const app=await NestFactory.create(TestModule,{logger:false})
 try{
  app.setGlobalPrefix('api/v1');app.useGlobalPipes(new ValidationPipe({whitelist:true,transform:true}));await app.listen(0,'127.0.0.1')
  const root=await app.getUrl()
  const post=(route,body)=>original(root+'/api/v1/'+route+'/search',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})
  const r=await post('pois',req());assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).status,'complete')
  assert.equal((await post('pois',{...req(),provider:'forbidden'})).status,400)
  const old=await post('rest-stops',{coordinates:[[0,0],[.01,0]],radiusMeters:1000,categories:['fuel']});assert.equal(old.status,201);const json=await old.json();assert.equal(json.results[0].id,'node/2');assert.equal(json.results[0].category,'fuel');assert.equal(json.cached,false)
 }finally{await app.close();global.fetch=original}
})
test('POIP-023 cache capacity evicts oldest complete result at 100 entries',async()=>{
 // Use separate clock for admission so entries do not expire during capacity test.
 let clock=0
 const b=setup(()=>{clock+=60001;return payload()},{budget:new OverpassBudget(()=>clock),now:()=>0})
 for(let i=0;i<101;i++)assert.equal((await b.service.search(req([[i/100,0]]))).status,'complete')
 assert((await b.service.search(req([[1,0]]))).fromCache)
 assert(!(await b.service.search(req([[0,0]]))).fromCache)
 assert.equal(b.calls.length,102)
})
test('POIP-024 queue capacity is bounded and canceled queue entries release slots',async()=>{
 const budget=new OverpassBudget(),active=new AbortController();let release
 const hold=budget.run(active.signal,()=>new Promise(r=>{release=r}));await new Promise(r=>setImmediate(r))
 const signals=Array.from({length:15},()=>new AbortController())
 const queued=signals.map(a=>budget.run(a.signal,async()=>true))
 await assert.rejects(budget.run(active.signal,async()=>true),/queue-capacity/)
 const settled=Promise.allSettled(queued);signals.forEach(a=>a.abort());assert((await settled).every(r=>r.status==='rejected'))
 release();await hold;assert(await budget.run(active.signal,async()=>true))
})
test('POIP-025 original corridor long-route filtering yields without exceeding fixture deadline',async()=>{
 const points=Array.from({length:10001},(_,i)=>[-100+i/10000*5.21034,0])
 const {service}=setup(()=>payload(Array.from({length:500},(_,i)=>node(i+1,-100+(i/499)*5.21034,.05))))
 const start=performance.now()
 const r=await service.search(req(undefined,{shape:{kind:'corridor',coordinates:points}}))
 assert.equal(r.status,'complete');assert.equal(r.candidates.length,0);console.log('500 outside-radius candidates × 10,000 edges diagnostic ms:',(performance.now()-start).toFixed(1))
})
