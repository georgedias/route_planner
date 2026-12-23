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
let PoiSearchService,configuredPoiEndpoint,configuredFallback,configuredProviderRegistry,eligiblePoiProviders,eligiblePoiPartProviders,compilePoiQueries,OverpassBudget,sharedOverpassBudget,PoiSearchController,RestStopDiscoveryService,RestStopDiscoveryController,createApiRateLimiter
try {
 require.extensions['.ts']=(mod,file)=>mod._compile(ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,experimentalDecorators:true,emitDecoratorMetadata:true}}).outputText,file)
 const load=x=>apiRequire('./src/rest-stop-discovery/'+x+'.ts')
 ;({PoiSearchService,configuredPoiEndpoint}=load('poi-search.service'))
 ;({OverpassBudget,sharedOverpassBudget}=load('overpass-budget'))
 ;({configuredFallback,configuredProviderRegistry,eligiblePoiProviders,eligiblePoiPartProviders}=load('poiProviderCoverage'))
 ;({compilePoiQueries}=load('poiOsmQuery'))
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
test('POIP-026 response failures are distinguished without leaking provider bodies',async()=>{
 const cases=[
  [()=>new Response('<html>SECRET_BODY</html>',{headers:{'content-type':'text/html'}}),'provider-html-response'],
  [()=>new Response('SECRET_BODY',{headers:{'content-type':'application/json'}}),'provider-invalid-json'],
  [()=>new Response(JSON.stringify({remark:'SECRET_BODY'})),'provider-invalid-schema'],
  [()=>new Response(null),'provider-missing-body'],
  [()=>new Response(Uint8Array.of(255)),'provider-invalid-encoding'],
  [()=>new Response('SECRET_BODY',{headers:{'content-length':'4194305'}}),'provider-response-too-large'],
  [()=>new Response(new ReadableStream({start(c){c.error(Error('SECRET_BODY'))}})),'provider-body-error'],
 ]
 for(const [handler,code] of cases){
  const traces=[],{service,calls}=setup(handler,{trace:r=>traces.push(r)})
  const r=await service.search(req())
  assert.equal(r.status,'failed');assert.deepEqual(r.diagnostics,[code]);assert.equal(calls.length,1)
  assert.equal(traces.length,1);assert.equal(traces[0].outcome,code);assert.equal(traces[0].httpStatus,200)
  assert(!JSON.stringify([r,traces]).includes('SECRET_BODY'));assert(!JSON.stringify(traces).includes('fixture.invalid'))
 }
})
test('POIP-027 transport, DNS, TLS and deadline failures are distinct',async()=>{
 for(const [cause,code] of [['ENOTFOUND','provider-dns-error'],['CERT_HAS_EXPIRED','provider-tls-error'],['UND_ERR_CONNECT_TIMEOUT','provider-timeout'],['ECONNRESET','provider-transport-error']]){
  const {service}=setup(()=>{throw new Error('SECRET',{cause:{code:cause}})})
  const r=await service.search(req());assert.deepEqual(r.diagnostics,[code]);assert(!JSON.stringify(r).includes('SECRET'))
 }
 const {service}=setup(async()=>{await new Promise(r=>setTimeout(r,20));return payload()},{attemptMs:5})
 assert.deepEqual((await service.search(req())).diagnostics,['provider-timeout'])
})
test('POIP-028 traces report bounded metadata, timestamps, and HTTP outcomes',async()=>{
 const traces=[]
 const {service}=setup(n=>n===1?new Response('SECRET',{status:503}):payload([node(1)]),{trace:r=>traces.push(r)})
 assert.equal((await service.search(req())).status,'complete')
 assert.equal(traces.length,2);assert.equal(traces[0].httpStatus,503);assert.equal(traces[0].outcome,'provider-http-error')
 assert.equal(traces[1].outcome,'ok');assert.equal(traces[1].partition,1);assert.equal(traces[1].plannedPartitions,1)
 assert.equal(traces[1].osmTimestamp,'2026-12-01T00:00:00.000Z');assert.equal(traces[1].elements,1)
 assert(traces[1].queryBytes>0);assert(traces[1].responseBytes>0);assert(traces[1].elapsedMs>=0)
 assert(!JSON.stringify(traces).includes('SECRET'));assert(!JSON.stringify(traces).includes('around:'))
 const b=setup(()=>payload(),{trace:()=>{throw Error('logging unavailable')}})
 assert.equal((await b.service.search(req())).status,'complete')
})
const databaseError=()=>new Response('<html><head><title>OSM3S Response</title></head><body><p>Error: runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base Unix_Socket::7 </p></body></html>',{headers:{'content-type':'text/html'}})
const alternate={endpoint:'https://alternate.invalid/api/interpreter',coverage:[-103,36,-94,41]}
const kansas=[[-96.1,38.1],[-96.2,38.2]]
test('POIP-029 fallback qualification is opt-in, HTTPS and explicit coverage',()=>{
 assert.equal(configuredFallback({}),undefined)
 const env={ERP_POI_OVERPASS_FALLBACK_URL:alternate.endpoint,ERP_POI_OVERPASS_FALLBACK_COVERAGE:'bbox',ERP_POI_OVERPASS_FALLBACK_BBOX:'-103,36,-94,41'}
 assert.deepEqual(configuredFallback(env),alternate)
 assert.equal(configuredFallback({...env,ERP_POI_OVERPASS_FALLBACK_COVERAGE:'global'}).coverage,'global')
 for(const change of [{ERP_POI_OVERPASS_FALLBACK_COVERAGE:''},{ERP_POI_OVERPASS_FALLBACK_BBOX:'-94,36,-103,41'},{ERP_POI_OVERPASS_FALLBACK_BBOX:'-103,,0,41'},{ERP_POI_OVERPASS_FALLBACK_URL:'http://insecure.invalid'}])assert.throws(()=>configuredFallback({...env,...change}))
 assert.throws(()=>new PoiSearchService({endpoint:alternate.endpoint,fallback:alternate}))
})
test('POIP-030 dispatcher database error is classified and same partition retried on qualified alternate',async()=>{
 const traces=[],{service,calls}=setup(n=>n===1?databaseError():payload(),{fallback:alternate,trace:r=>traces.push(r)})
 const r=await service.search(req(kansas))
 assert.equal(r.status,'complete');assert.equal(r.coverage.completedPartitions,2)
 assert.deepEqual(r.diagnostics,['provider-database-unavailable','provider-failover'])
 assert.deepEqual(calls.map(c=>c.url),['https://fixture.invalid/api/interpreter',alternate.endpoint,alternate.endpoint])
 assert.equal(calls[0].init.body.get('data'),calls[1].init.body.get('data'))
 assert.deepEqual(traces.map(t=>t.provider),['primary','fallback','fallback'])
 assert(!JSON.stringify([r,traces]).includes('/opt/osm'))
})
test('POIP-031 alternate outside a section or near buffered boundary is not called',async()=>{
 for(const centers of [[[-103,38]],[[-102.999,38]],[[0,0]]]){
  const {service,calls}=setup(()=>databaseError(),{fallback:alternate})
  const r=await service.search(req(centers));assert.equal(r.status,'failed');assert(r.diagnostics.includes('provider-database-unavailable'));assert(calls.every(c=>c.url==='https://fixture.invalid/api/interpreter'))
 }
 const {service,calls}=setup(()=>databaseError(),{fallback:alternate})
 const r=await service.search(req(undefined,{shape:{kind:'corridor',coordinates:[[-102.98,38],[-102.98,39]]}}))
 assert.equal(r.status,'failed');assert(calls.every(c=>c.url==='https://fixture.invalid/api/interpreter'))
})
test('POIP-032 primary cooldown reuses alternate without bypassing coverage',async()=>{
 let now=0
 const {service,calls}=setup(n=>n===1?databaseError():payload(),{fallback:alternate,now:()=>now,budget:new OverpassBudget(()=>now)})
 assert.equal((await service.search(req([kansas[0]]))).status,'complete')
 assert.equal((await service.search(req([kansas[1]]))).status,'complete')
 assert.equal(calls[2].url,alternate.endpoint)
 assert.equal((await service.search(req([[0,0]]))).status,'complete');assert.equal(calls[3].url,'https://fixture.invalid/api/interpreter')
 now=60001
 assert.equal((await service.search(req([[-96,38]]))).status,'complete');assert.equal(calls[4].url,'https://fixture.invalid/api/interpreter')
})
test('POIP-033 rate limit, generic HTML and invalid queries never trigger alternate',async()=>{
 for(const response of [()=>new Response('',{status:429}),()=>new Response('<html>unknown</html>',{headers:{'content-type':'text/html'}}),()=>new Response('syntax error',{status:400})]){
  const {service,calls}=setup(response,{fallback:alternate})
  await service.search(req([kansas[0]]))
  assert.equal(calls.length,1);assert.equal(calls[0].url,'https://fixture.invalid/api/interpreter')
 }
})
test('POIP-034 alternate remains within total attempt budget and reports omitted partitions',async()=>{
 const {service,calls}=setup(n=>n===1?databaseError():payload(),{fallback:alternate})
 const r=await service.search(req(Array.from({length:5},()=>kansas[0])))
 assert.equal(calls.length,4);assert.equal(r.status,'partial');assert.equal(r.coverage.completedPartitions,3)
 assert(r.diagnostics.includes('attempt-limit'));assert(r.coverage.truncated)
})
test('POIP-035 optional freshness policy fails over stale primary and rejects stale or missing alternate data',async()=>{
 const now=Date.parse('2026-12-20T00:00:00Z'),fresh=()=>payload([], {osm3s:{timestamp_osm_base:'2026-12-19T00:00:00Z'}})
 const a=setup(n=>n===1?payload([node(1)]):fresh(),{fallback:alternate,maxDataAgeHours:168,now:()=>now})
 const r=await a.service.search(req([kansas[0]]));assert.equal(r.status,'complete');assert.equal(r.candidates.length,0)
 assert.deepEqual(r.diagnostics,['provider-data-stale','provider-failover']);assert.equal(r.osmTimestamp,'2026-12-19T00:00:00.000Z')
 const b=setup(n=>n===1?payload():payload([],{osm3s:{}}),{fallback:alternate,maxDataAgeHours:168,now:()=>now})
 const failed=await b.service.search(req([kansas[0]]));assert.equal(failed.status,'failed');assert(failed.diagnostics.includes('provider-timestamp-unverified'))
 assert.throws(()=>new PoiSearchService({endpoint:'https://fixture.invalid',maxDataAgeHours:0}))
})
test('POIP-036 cached data expires when freshness threshold passes even before cache TTL',async()=>{
 let now=Date.parse('2026-12-01T00:59:59Z')
 const {service,calls}=setup(()=>payload(),{maxDataAgeHours:1,now:()=>now})
 assert.equal((await service.search(req())).status,'complete');now+=2000
 const r=await service.search(req());assert.equal(r.status,'failed');assert.equal(r.fromCache,false);assert.equal(calls.length,2)
})

const registry=[
 {id:'central',endpoint:'https://central.invalid/api',coverage:[-103,36,-94,41]},
 {id:'southeast',endpoint:'https://southeast.invalid/api',coverage:[-89,33,-84,37]},
 {id:'world',endpoint:'https://world.invalid/api',coverage:'global'},
]
const coldwater=[[-86.64,34.95],[-86.63,35.06]]
test('POIP-037 registry priority, immutable coverage and legacy configuration compatibility',()=>{
 const env={ERP_POI_OVERPASS_URL:'https://legacy.invalid/api',ERP_POI_OVERPASS_COVERAGE:'global',ERP_POI_OVERPASS_FALLBACK_URL:alternate.endpoint,ERP_POI_OVERPASS_FALLBACK_COVERAGE:'bbox',ERP_POI_OVERPASS_FALLBACK_BBOX:'-103,36,-94,41'}
 assert.deepEqual(configuredProviderRegistry(env).map(p=>p.id),['primary','fallback'])
 const parsed=configuredProviderRegistry({...env,ERP_POI_OVERPASS_PROVIDERS:JSON.stringify(registry)})
 assert.deepEqual(parsed,registry);assert(Object.isFrozen(parsed));assert(Object.isFrozen(parsed[0]));assert(Object.isFrozen(parsed[0].coverage))
 assert.deepEqual(configuredProviderRegistry({...env,ERP_POI_OVERPASS_PROVIDERS:'[]'}),[])
 assert.deepEqual(configuredProviderRegistry({}),[])
})
test('POIP-038 invalid or ambiguous provider configuration is rejected without legacy fallback',()=>{
 const invalid=['{','null','{}',JSON.stringify(Array(9).fill(registry[0])),JSON.stringify([registry[0],registry[0]]),JSON.stringify([registry[0],{...registry[0],id:'different'}])]
 for(const patch of [{id:'bad id'},{endpoint:'http://insecure.invalid'},{endpoint:'https://a:b@x.invalid'},{endpoint:'https://x.invalid/?key=secret'},{coverage:'north-america'},{coverage:[-103,36,-94,'41']},{coverage:[-103,36,-94,90]},{coverage:[-94,36,-103,41]},{priority:1}])invalid.push(JSON.stringify([{...registry[0],...patch}]))
 for(const raw of invalid)assert.throws(()=>configuredProviderRegistry({ERP_POI_OVERPASS_PROVIDERS:raw,ERP_POI_OVERPASS_URL:'https://legacy.invalid',ERP_POI_OVERPASS_COVERAGE:'global'}))
})
test('POIP-039 central, southeast and worldwide selection follows buffered geometry, not user location',()=>{
 const parsed=configuredProviderRegistry({ERP_POI_OVERPASS_PROVIDERS:JSON.stringify(registry)})
 const ids=r=>eligiblePoiProviders(parsed,compilePoiQueries(r)).map(p=>p.id)
 assert.deepEqual(ids(req(kansas)),['central','world'])
 assert.deepEqual(ids(req(coldwater)),['southeast','world'])
 assert.deepEqual(ids(req([[2.35,48.85]])),['world'])
 assert.deepEqual(ids(req([kansas[0],coldwater[0]])),['world'])
 assert.deepEqual(ids(req([[-102.999,38]])),['world'])
 assert.deepEqual(ids(req(undefined,{shape:{kind:'corridor',coordinates:[[-102.98,38],[-102.98,39]]}})),['world'])
 assert.deepEqual(ids(req([[179.99999,0]])),[])
})
function registrySetup(handler,providers=registry,opts={}){
 const calls=[],traces=[]
 const service=new PoiSearchService({providers,budget:new OverpassBudget(),retryDelayMs:0,trace:t=>traces.push(t),fetcher:async(url,init)=>{calls.push({url,init});return handler(calls.length)},...opts})
 return {service,calls,traces}
}
test('POIP-040 selected regional endpoint used directly; geographic selection is not failover',async()=>{
 const {service,calls,traces}=registrySetup(()=>payload())
 for(const centers of [[kansas[0]],[coldwater[0]],[[2.35,48.85]]]){
  const r=await service.search(req(centers));assert.equal(r.status,'complete');assert(!r.diagnostics.includes('provider-failover'))
 }
 assert.deepEqual(calls.map(c=>c.url),registry.map(p=>p.endpoint))
 assert.deepEqual(traces.map(t=>t.provider),registry.map(p=>p.id))
 assert(!JSON.stringify(traces).includes('.invalid'))
})
test('POIP-041 regional-only registry rejects entirely uncovered scope without network requests',async()=>{
 const {service,calls}=registrySetup(()=>payload(),registry.slice(0,2))
 for(const centers of [[[2.35,48.85]],[[-102.999,38]]]){
  const r=await service.search(req(centers));assert.equal(r.status,'unavailable');assert.deepEqual(r.diagnostics,['provider-coverage-unavailable']);assert.equal(r.coverage.completedPartitions,0)
 }
 assert.equal(calls.length,0)
 assert.equal((await service.search(req([kansas[0]]))).status,'complete');assert.equal(calls.length,1)
})
test('POIP-042 failover and cooldown apply by provider ID without affecting an unrelated region',async()=>{
 let now=0
 const {service,calls}=registrySetup(n=>n===1?databaseError():payload(),registry,{now:()=>now,budget:new OverpassBudget(()=>now)})
 const r=await service.search(req([kansas[0]]));assert.equal(r.status,'complete');assert(r.diagnostics.includes('provider-failover'))
 assert.equal((await service.search(req([kansas[1]]))).status,'complete')
 assert.equal((await service.search(req([coldwater[0]]))).status,'complete')
 now=60001
 assert.equal((await service.search(req([[-96,38]]))).status,'complete')
 assert.deepEqual(calls.map(c=>c.url),[registry[0].endpoint,registry[2].endpoint,registry[2].endpoint,registry[1].endpoint,registry[0].endpoint])
})
test('POIP-043 geographic auto-selection keeps global attempt and shared rate budgets',async()=>{
 const {service,calls}=registrySetup(n=>n===1?databaseError():payload())
 const r=await service.search(req(Array.from({length:5},()=>kansas[0])))
 assert.equal(r.status,'partial');assert.equal(r.coverage.completedPartitions,3);assert.equal(calls.length,4)
 assert.deepEqual(calls.map(c=>c.url),[registry[0].endpoint,...Array(3).fill(registry[2].endpoint)])
})
test('POIP-044 radius and selected scope determine eligibility; no client provider override',async()=>{
 const parsed=configuredProviderRegistry({ERP_POI_OVERPASS_PROVIDERS:JSON.stringify(registry)})
 const near=[[-102.98,38]]
 assert.deepEqual(eligiblePoiProviders(parsed,compilePoiQueries(req(near))).map(p=>p.id),['central','world'])
 assert.deepEqual(eligiblePoiProviders(parsed,compilePoiQueries(req(near,{radiusId:'mi-500'}))).map(p=>p.id),['world'])
 const {service,calls}=registrySetup(()=>payload())
 await assert.rejects(service.search({...req(kansas),provider:'southeast'}));assert.equal(calls.length,0)
})

test('POIP-045 independent checkpoint sections use different qualified regional providers without a global provider',async()=>{
 const {service,calls,traces}=registrySetup(n=>payload([node(n,...(n===1?kansas[0]:coldwater[0]))]),registry.slice(0,2))
 const request=req([kansas[0],coldwater[0]])
 const r=await service.search(request)
 assert.equal(r.status,'complete');assert.equal(r.coverage.completedPartitions,2);assert.deepEqual(r.coverage.gaps,[]);assert.equal(r.candidates.length,2)
 assert(!r.diagnostics.includes('provider-failover'))
 assert.deepEqual(calls.map(c=>c.url),registry.slice(0,2).map(p=>p.endpoint))
 assert.deepEqual(traces.map(t=>[t.provider,t.partition]),[['central',1],['southeast',2]])
 assert.equal((await service.search(request)).fromCache,true);assert.equal(calls.length,2)
})
test('POIP-046 regional-only mixed uncovered scope retains both earlier and later completed sections',async()=>{
 const {service,calls,traces}=registrySetup(n=>payload([node(n,...(n===1?kansas[0]:coldwater[0]))]),registry.slice(0,2))
 const request=req([kansas[0],[2.35,48.85],coldwater[0]])
 const r=await service.search(request)
 assert.equal(r.status,'partial');assert.equal(r.coverage.plannedPartitions,3);assert.equal(r.coverage.completedPartitions,2);assert.deepEqual(r.coverage.gaps,['partition-2']);assert.equal(r.candidates.length,2)
 assert(r.diagnostics.includes('provider-coverage-unavailable'));assert.deepEqual(traces.map(t=>t.partition),[1,3])
 const again=await service.search(request);assert(!again.fromCache);assert.equal(calls.length,4)
})
test('POIP-047 corridor sections independently qualify original and simplified geometry; shared boundary deduplicated',async()=>{
 const providers=[{id:'west',endpoint:'https://west.invalid/api',coverage:[-101,-1,-99.48,1]},{id:'east',endpoint:'https://east.invalid/api',coverage:[-99.52,-1,-98,1]}]
 const coords=Array.from({length:499},(_,i)=>[-100+i*.002,0])
 const request=req(undefined,{shape:{kind:'corridor',coordinates:coords}})
 const plan=compilePoiQueries(request)
 assert.equal(plan.totalPartitions,2)
 assert.equal(plan.parts[0].to,plan.parts[1].from)
 assert.deepEqual(eligiblePoiProviders(providers,plan),[])
 assert.deepEqual(plan.parts.map(p=>eligiblePoiPartProviders(providers,plan,p).map(x=>x.id)),[['west'],['east']])
 const boundary=coords[plan.parts[0].to]
 const {service,calls}=registrySetup(()=>payload([node(9,...boundary)]),providers)
 const r=await service.search(request);assert.equal(r.status,'complete');assert.equal(r.coverage.completedPartitions,2);assert.equal(r.candidates.length,1)
 assert.deepEqual(calls.map(c=>c.url),providers.map(p=>p.endpoint))
})
test('POIP-048 a section crossing provider rectangles is never sent to a partially covering provider',async()=>{
 const providers=[{id:'west',endpoint:'https://west.invalid/api',coverage:[-101,-1,-99.5,1]},{id:'east',endpoint:'https://east.invalid/api',coverage:[-99.5,-1,-98,1]}]
 const request=req(undefined,{shape:{kind:'corridor',coordinates:[[-99.6,0],[-99.4,0]]}})
 const a=registrySetup(()=>payload(),providers)
 const r=await a.service.search(request);assert.equal(r.status,'unavailable');assert.deepEqual(r.coverage.gaps,['partition-1']);assert.equal(a.calls.length,0)
 const b=registrySetup(()=>payload(),[...providers,registry[2]])
 assert.equal((await b.service.search(request)).status,'complete');assert.deepEqual(b.calls.map(c=>c.url),[registry[2].endpoint])
})
test('POIP-049 buffered boundary qualification applies separately to each section and selected radius',async()=>{
 const near=[-102.98,38]
 const b=registrySetup(()=>payload())
 const r=await b.service.search(req([near,coldwater[0]],{radiusId:'mi-500'}))
 assert.equal(r.status,'complete');assert.deepEqual(b.calls.map(c=>c.url),[registry[2].endpoint,registry[1].endpoint])
})
test('POIP-050 regional outage retries identical section on global, then selects next region independently',async()=>{
 const b=registrySetup(n=>n===1?databaseError():payload())
 const r=await b.service.search(req([kansas[0],coldwater[0]]))
 assert.equal(r.status,'complete');assert.equal(r.coverage.completedPartitions,2);assert(r.diagnostics.includes('provider-failover'))
 assert.deepEqual(b.calls.map(c=>c.url),[registry[0].endpoint,registry[2].endpoint,registry[1].endpoint])
 assert.equal(b.calls[0].init.body.get('data'),b.calls[1].init.body.get('data'));assert.notEqual(b.calls[1].init.body.get('data'),b.calls[2].init.body.get('data'))
 assert.deepEqual(b.traces.map(t=>t.partition),[1,1,2])
})
test('POIP-051 failed region without a qualified alternate does not suppress unrelated regions',async()=>{
 const b=registrySetup(n=>n===1?databaseError():payload([node(2,...coldwater[0])]),registry.slice(0,2))
 const r=await b.service.search(req([kansas[0],coldwater[0]]))
 assert.equal(r.status,'partial');assert.equal(r.coverage.completedPartitions,1);assert.deepEqual(r.coverage.gaps,['partition-1']);assert.equal(r.candidates.length,1);assert(!r.diagnostics.includes('provider-failover'))
 assert.deepEqual(b.calls.map(c=>c.url),registry.slice(0,2).map(p=>p.endpoint))
})
test('POIP-052 recognized outage without an alternate cools provider for next section that has an alternate',async()=>{
 const primary={id:'world',endpoint:registry[2].endpoint,coverage:'global'}
 const b=registrySetup(n=>n===1?databaseError():payload(),[primary,registry[0]])
 const r=await b.service.search(req([[2.35,48.85],kansas[0]]))
 assert.equal(r.status,'partial');assert.equal(r.coverage.completedPartitions,1)
 assert.deepEqual(b.calls.map(c=>c.url),[primary.endpoint,registry[0].endpoint])
 assert(r.diagnostics.includes('provider-failover'))
})
test('POIP-053 a result outside the section that returned it cannot enter via another section geometry',async()=>{
 const b=registrySetup(n=>n===1?payload([node(99,...coldwater[0]),node(1,...kansas[0])]):databaseError(),registry.slice(0,2))
 const r=await b.service.search(req([kansas[0],coldwater[0]]))
 assert.equal(r.status,'partial');assert.deepEqual(r.candidates.map(x=>x.key.elementId),['1']);assert.deepEqual(r.coverage.gaps,['partition-2'])
})
test('POIP-054 freshness across providers rejects stale results and retains oldest accepted timestamp',async()=>{
 const stamp=day=>({osm3s:{timestamp_osm_base:'2026-12-'+day+'T00:00:00Z'}})
 const b=registrySetup(n=>n===1?payload([node(99,...kansas[0])],stamp('01')):n===2?payload([node(1,...kansas[0])],stamp('18')):payload([node(2,...coldwater[0])],stamp('19')),registry,{now:()=>Date.parse('2026-12-20T00:00:00Z'),maxDataAgeHours:168})
 const r=await b.service.search(req([kansas[0],coldwater[0]]))
 assert.equal(r.status,'complete');assert.equal(r.osmTimestamp,'2026-12-18T00:00:00.000Z');assert.deepEqual(r.candidates.map(x=>x.key.elementId),['1','2']);assert(r.diagnostics.includes('provider-data-stale'))
})
test('POIP-055 shared 429 cooldown stops subsequent sections including different providers; retains prior results',async()=>{
 const b=registrySetup(n=>n===1?payload([node(1,...kansas[0])]):new Response('',{status:429}),registry)
 const r=await b.service.search(req([kansas[0],coldwater[0],[2.35,48.85]]))
 assert.equal(r.status,'partial');assert.equal(r.coverage.completedPartitions,1);assert.equal(r.candidates.length,1);assert.equal(b.calls.length,2);assert.deepEqual(r.coverage.gaps,['partition-2','partition-3'])
 assert(r.diagnostics.includes('provider-rate-limit'))
})
test('POIP-056 deadline during retry delay retains prior section; external cancel still discards previous data',async()=>{
 const b=registrySetup(n=>n===1?payload([node(1,...kansas[0])]):databaseError(),registry,{deadlineMs:200,retryDelayMs:1000})
 const r=await b.service.search(req([kansas[0],coldwater[0]]))
 assert.equal(r.status,'partial');assert.equal(r.coverage.completedPartitions,1);assert.equal(r.candidates.length,1);assert.deepEqual(r.coverage.gaps,['partition-2']);assert.equal(b.calls.length,2);assert(r.diagnostics.includes('cancelled-or-deadline'))
 const ac=new AbortController()
 const c=registrySetup(n=>{if(n===1)return payload([node(1,...kansas[0])]);ac.abort();return databaseError()},registry)
 const cancelled=await c.service.search(req([kansas[0],coldwater[0]]),ac.signal)
 assert.equal(cancelled.status,'unavailable');assert.equal(cancelled.candidates.length,0);assert.equal(c.calls.length,2)
})
test('POIP-057 all uncovered attempted sections return honest gaps including omitted sections',async()=>{
 const b=registrySetup(()=>{throw Error('unexpected')},registry.slice(0,2))
 const r=await b.service.search(req(Array.from({length:5},()=>[2.35,48.85])))
 assert.equal(r.status,'unavailable');assert.equal(r.coverage.plannedPartitions,5);assert.equal(r.coverage.completedPartitions,0);assert.equal(r.coverage.truncated,true)
 assert.deepEqual(r.coverage.gaps,['partition-1','partition-2','partition-3','partition-4','partitions-omitted:1']);assert.equal(b.calls.length,0)
 assert(r.diagnostics.includes('partition-limit'));assert(r.diagnostics.includes('provider-coverage-unavailable'))
})

const {PLACES,requestFor,assess,run:runWorldwideProbe}=require('./probe-poi-worldwide.cjs')
const multipleAreas={id:'qualified-areas',endpoint:'https://qualified-areas.invalid/api',coverage:{rectangles:[[-103,36,-94,41],[-89,33,-84,37]]}}
test('POIP-058 multiple qualified areas are immutable and preserve legacy registry formats',()=>{
 const parsed=configuredProviderRegistry({ERP_POI_OVERPASS_PROVIDERS:JSON.stringify([multipleAreas,registry[0],registry[2]])})
 assert.deepEqual(parsed,[multipleAreas,registry[0],registry[2]])
 assert(Object.isFrozen(parsed[0].coverage));assert(Object.isFrozen(parsed[0].coverage.rectangles));assert(Object.isFrozen(parsed[0].coverage.rectangles[0]))
 assert.deepEqual(parsed[1].coverage,registry[0].coverage);assert.equal(parsed[2].coverage,'global')
})
test('POIP-059 malformed, unqualified, duplicate or oversized multi-area configuration fails closed',()=>{
 for(const coverage of [{rectangles:[]},{rectangles:[[-103,36,-94,41],[-103,36,-94,41]]},{rectangles:[[-103,36,-94,41]],global:true},{rectangles:[[-103,36,-94,90]]},{rectangles:[[-103,36,-94,'41']]},{rectangles:Array(33).fill([-103,36,-94,41])},{rectangles:'North America'},{name:'North America'},{rectangles:[{coordinates:[-103,36,-94,41]}]}]){
  assert.throws(()=>configuredProviderRegistry({ERP_POI_OVERPASS_PROVIDERS:JSON.stringify([{...multipleAreas,coverage}])}))
 }
 assert.throws(()=>new PoiSearchService({providers:[{...multipleAreas,coverage:{rectangles:Array(1)}}]}))
 assert.throws(()=>new PoiSearchService({providers:[{...multipleAreas,coverage:{rectangles:[Array(4)]}}]}))
})
test('POIP-060 disjoint areas support independent points, never their bounding-box gap',async()=>{
 const b=registrySetup(()=>payload(),[multipleAreas,registry[2]])
 const request=req([kansas[0],[-91,38],coldwater[0]])
 const r=await b.service.search(request)
 assert.equal(r.status,'complete');assert.equal(r.coverage.completedPartitions,3)
 assert.deepEqual(b.calls.map(c=>c.url),[multipleAreas.endpoint,registry[2].endpoint,multipleAreas.endpoint])
 assert(!r.diagnostics.includes('provider-failover'))
 const noGlobal=registrySetup(()=>payload(),[multipleAreas])
 const partial=await noGlobal.service.search(request);assert.equal(partial.status,'partial');assert.deepEqual(partial.coverage.gaps,['partition-2']);assert.equal(noGlobal.calls.length,2)
})
test('POIP-061 a corridor through a gap cannot use a provider whose disjoint areas cover only its endpoints',async()=>{
 const request=req(undefined,{shape:{kind:'corridor',coordinates:[kansas[0],coldwater[0]]}})
 const b=registrySetup(()=>payload(),[multipleAreas,registry[2]])
 assert.equal((await b.service.search(request)).status,'complete')
 assert.deepEqual(b.calls.map(c=>c.url),[registry[2].endpoint])
})
test('POIP-062 a connected section may span overlapping qualified rectangles if all buffered arcs fit',async()=>{
 const areas={id:'overlap',endpoint:'https://overlap.invalid/api',coverage:{rectangles:[[-101,-1,-99.4,1],[-99.6,-1,-98,1]]}}
 const points=Array.from({length:101},(_,i)=>[-100.5+i*.02,0])
 const request=req(undefined,{shape:{kind:'corridor',coordinates:points}})
 const b=registrySetup(()=>payload(),[areas,registry[2]])
 const r=await b.service.search(request)
 assert.equal(r.status,'complete');assert.deepEqual(b.calls.map(c=>c.url),[areas.endpoint])
 // A conservative buffer touching outside every rectangle stays ineligible.
 const near=req([[-101+.001,0]])
 const c=registrySetup(()=>payload(),[areas,registry[2]])
 assert.equal((await c.service.search(near)).status,'complete');assert.deepEqual(c.calls.map(x=>x.url),[registry[2].endpoint])
})
test('POIP-063 provider-wide cooldown applies across separately qualified areas on same endpoint',async()=>{
 const b=registrySetup(n=>n===1?databaseError():payload(),[multipleAreas,registry[2]])
 const r=await b.service.search(req([kansas[0],coldwater[0]]))
 assert.equal(r.status,'complete');assert.deepEqual(b.calls.map(c=>c.url),[multipleAreas.endpoint,registry[2].endpoint,registry[2].endpoint])
})
test('POIP-064 worldwide fixture selection across seven regions, without inferring continental coverage',async()=>{
 const samples=[
  ['kansas','north-america',[-98,38,-95,40]],
  ['london','europe',[-1,51,1,52]],
  ['tokyo','asia',[139,35,140,36]],
  ['sydney','oceania',[150,-35,152,-33]],
  ['sao-paulo','south-america',[-47,-24,-46,-23]],
  ['nairobi','africa',[36,-2,37,0]],
  ['guatemala-city','central-america',[-91,14,-90,15]],
 ]
 // Fixture rectangles only: no assertion about a real service's area.
 const worldRegistry=samples.map(([,id,coverage])=>({id,endpoint:'https://'+id+'.invalid/api',coverage})).concat([registry[2]])
 let clock=0
 const b=registrySetup(()=>payload(),worldRegistry,{now:()=>clock,budget:new OverpassBudget(()=>clock)})
 for(const [place,id] of samples){
  const r=await b.service.search(requestFor(place));assert.equal(r.status,'complete');assert.equal(b.traces.at(-1).provider,id);clock+=60001
 }
 // Outside all explicitly qualified test areas, use global only.
 const r=await b.service.search(requestFor('lisbon'))
 assert.equal(r.status,'complete');assert.equal(b.traces.at(-1).provider,'world');assert.equal(b.calls.length,8)
})
test('POIP-065 worldwide smoke probe issues one loopback request with synthetic geometry and rejects bad arguments',async()=>{
 const now=Date.parse('2026-12-20T00:00:00Z'),calls=[]
 const fetcher=async(url,init)=>{
  calls.push({url,init})
  return new Response(JSON.stringify({contractVersion:1,catalogVersion:1,status:'complete',candidates:[{key:{provider:'osm',elementType:'node',elementId:'1'},entityIds:['cafe'],position:PLACES.tokyo}],coverage:{plannedPartitions:1,completedPartitions:1,truncated:false,gaps:[]},osmTimestamp:'2026-12-19T00:00:00Z',fromCache:false}))
 }
 const r=await runWorldwideProbe('tokyo',{fetcher,now:()=>now})
 assert.equal(r.outcome,'PASS');assert.equal(r.ageHours,24);assert.equal(calls.length,1);assert.equal(calls[0].url,'http://127.0.0.1:3000/api/v1/pois/search');assert.equal(calls[0].init.redirect,'error')
 assert.deepEqual(JSON.parse(calls[0].init.body).shape.centers,[PLACES.tokyo]);assert(!JSON.stringify(calls[0]).includes('provider'))
 await assert.rejects(runWorldwideProbe('unknown',{fetcher}));await assert.rejects(runWorldwideProbe('tokyo',{fetcher,port:0}));await assert.rejects(runWorldwideProbe('tokyo',{fetcher,maxAgeHours:0}));assert.equal(calls.length,1)
})
test('POIP-066 smoke evidence must be fresh, complete, positive and uncached; errors are not passes',()=>{
 const now=Date.parse('2026-12-20T00:00:00Z')
 const full={contractVersion:1,catalogVersion:1,status:'complete',candidates:[{key:{provider:'osm',elementType:'node',elementId:'1'},entityIds:['cafe'],position:PLACES.tokyo}],coverage:{plannedPartitions:1,completedPartitions:1,truncated:false,gaps:[]},osmTimestamp:'2026-12-19T00:00:00Z',fromCache:false}
 assert.equal(assess(full,now).outcome,'PASS')
 for(const patch of [{status:'partial'},{candidates:[]},{osmTimestamp:'2026-12-01T00:00:00Z'},{osmTimestamp:'2026-12-21T00:00:00Z'},{osmTimestamp:null},{fromCache:true},{coverage:{...full.coverage,gaps:['partition-1']}}]){
  assert.equal(assess({...full,...patch},now).outcome,'INCONCLUSIVE')
 }
 assert.throws(()=>assess({...full,coverage:{...full.coverage,plannedPartitions:2}},now));assert.throws(()=>assess({...full,candidates:[{}]},now))
})
