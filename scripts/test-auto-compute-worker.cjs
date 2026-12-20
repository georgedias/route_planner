/**
 * Auto Compute execution tests: canonical snapshots, actual Node worker-thread
 * execution of the shared runner, protocol validation and lifecycle fault
 * injection. Native browser bundling is verified separately; no live geography
 * or route data is fetched by these tests.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {Worker}=require('node:worker_threads')
const {pathToFileURL}=require('node:url')
const path=require('node:path')
const imports=Promise.all([
  import('../apps/web/src/services/planning/computationProtocol.ts'),
  import('../apps/web/src/services/planning/autoComputeRunner.ts'),
  import('../apps/web/src/services/planning/autoComputeClient.ts'),
  import('../apps/web/src/services/planning/routeSnapshot.ts')
])
const fixture=()=>({
  workspaceKey:'w',acknowledgeMismatch:true,route:{
    id:'r',name:'Worker fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],
    distanceKm:99,targetDistanceKm:3,timeLimitMinutes:60,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',
    startDate:'2026-06-21',startTime:'06:00',
    checkpoints:[{id:'f',name:'Finish',type:'finish',distanceKm:3,restDurationMinutes:5},{id:'c',name:'Rest',type:'rest',distanceKm:1,averageSpeedKmh:20,restDurationMinutes:2}],
    planning:{schemaVersion:1,strategy:'balanced',desiredBufferSec:30,startZoneId:'America/Chicago',
      speedBoundsKmh:{min:10,preferred:24,max:40},restBoundsSec:{min:0,preferred:120,max:600},speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',
      night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
  }
})
const delay=ms=>new Promise(r=>setTimeout(r,ms))
async function request(input=fixture(),id=1){
  const [p]=await imports,payload=p.captureComputationInput(input)
  return {type:'compute',protocol:p.COMPUTATION_PROTOCOL,id,revision:p.computationRevision(payload),payload}
}
async function direct(input=fixture(),options={}){
  const [,runner]=await imports,req=await request(input),messages=[]
  await runner.runComputationRequest(req,m=>messages.push(m),options)
  return messages
}
const result=messages=>messages.at(-1).report
async function client(factory){return new (await imports)[2].AutoComputeClient(factory)}
function fakeFactory(){
  const workers=[]
  return {workers,create:()=>{const w={onmessage:null,onerror:null,onmessageerror:null,request:null,terminated:0,
    postMessage(m){this.request=m},terminate(){this.terminated++},emit(m){this.onmessage?.({data:m})}}
    workers.push(w);return w}}
}
function msg(w,fields){return {protocol:1,id:w.request.id,revision:w.request.revision,...fields}}
async function respond(w,input=fixture(),transform=x=>x){
  const messages=await direct(input)
  for(const m of messages)w.emit({...transform(structuredClone(m)),id:w.request.id,revision:w.request.revision})
}
function nodeFactory(){
  const runner=pathToFileURL(path.resolve(__dirname,'../apps/web/src/services/planning/autoComputeRunner.ts')).href
  const w=new Worker(`const {parentPort}=require('node:worker_threads');parentPort.once('message',async m=>{
    const {runComputationRequest}=await import(${JSON.stringify(runner)});
    await runComputationRequest(m,x=>parentPort.postMessage(x));
  })`,{eval:true})
  const port={onmessage:null,onerror:null,onmessageerror:null,postMessage:m=>w.postMessage(m),terminate:()=>{void w.terminate()}}
  w.on('message',data=>port.onmessage?.({data}));w.on('error',e=>port.onerror?.({message:e.message}))
  w.on('messageerror',e=>port.onmessageerror?.({data:e}))
  return port
}
test('WC-001 canonical input handles reactive-like proxies and key ordering',async()=>{
  const [p]=await imports,i=fixture(),copy={acknowledgeMismatch:true,route:new Proxy(i.route,{}),workspaceKey:'w'}
  assert.equal(p.captureComputationInput(i),p.captureComputationInput(copy))
  const r=await request(i);assert.deepEqual(p.decodeComputationRequest(r).input,i)
})
test('WC-002 nonfinite, cyclic, sparse and oversized route data rejected',async()=>{
  const [p]=await imports
  for(const mutate of [i=>i.route.averageSpeedKmh=NaN,i=>i.route.self=i.route,i=>delete i.route.coordinates[0],i=>i.route.coordinates.length=100002]){
    const i=fixture();mutate(i);assert.throws(()=>p.captureComputationInput(i))
  }
})
test('WC-003 unknown protocol, mismatched revision and noncanonical payload rejected',async()=>{
  const [p]=await imports,r=await request()
  assert.throws(()=>p.decodeComputationRequest({...r,protocol:2}))
  assert.throws(()=>p.decodeComputationRequest({...r,revision:'00000000'}))
  const payload=' '+r.payload;assert.throws(()=>p.decodeComputationRequest({...r,payload,revision:p.computationRevision(payload)}))
})
test('WC-004 static engine dispatch and distinct progress stages',async()=>{
  const i=fixture(),m=await direct(i),r=result(m),[p]=await imports
  assert.deepEqual(m.slice(0,-1).map(x=>x.stage),['validating','normalizing','preferences','optimizing'])
  assert.equal(r.status,'computed');assert.equal(r.engine,'static');assert.equal(r.optimization.status,'best-verified');assert(p.validComputationReport(r,i));assert.equal(r.applicable,false)
})
test('WC-005 automatic nighttime dispatches dynamic without geographic asset reader',async()=>{
  const i=fixture();i.route.planning.night={mode:'automatic',maxKmh:12}
  const m=await direct(i),r=result(m),[p]=await imports
  assert.equal(r.engine,'dynamic');assert(p.validComputationReport(r,i));assert(!m.some(x=>x.stage==='geography'))
})
test('WC-006 terrain and checkpoint windows independently select dynamic engine',async()=>{
  const [p,,,snap]=await imports
  const i=fixture();i.route.planning.terrain={enabled:true,uphillFactor:.8,flatFactor:1,downhillFactor:1.2,uphillGrade:.02,downhillGrade:-.02,minimumCoverage:.9}
  let r=result(await direct(i));assert.equal(r.engine,'dynamic');assert(p.validComputationReport(r,i))
  const j=fixture(),s=snap.capturePlanningSnapshot(j.route,'w',true)
  j.route.planning.restOverridesByCheckpointId.c={occurrenceKey:s.checkpoints[0].occurrenceKey,window:{departureNotBefore:{localDate:'2026-06-21',localTime:'06:05',zoneId:'America/Chicago'}}}
  r=result(await direct(j));assert.equal(r.engine,'dynamic');assert(p.validComputationReport(r,j));assert(r.optimization.best.schedule.waitSec>0)
})
test('WC-007 fixed-local with explicit start still requires geography; fails closed without assets',async()=>{
  const i=fixture();i.route.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const m=await direct(i),r=result(m);assert(m.some(x=>x.stage==='geography'));assert.equal(r.status,'unresolved');assert.equal(r.diagnostics[0].code,'geography-unavailable')
})
test('WC-008 geographic automatic start invokes pinned reader and handles failure',async()=>{
  const i=fixture();delete i.route.planning.startZoneId;const files=[]
  const m=await direct(i,{reader:async file=>{files.push(file);throw Error('fixture failure')}})
  assert.deepEqual(files,['manifest.json']);assert.equal(result(m).diagnostics[0].code,'geography-unavailable')
})
test('WC-009 distance mismatch requires acknowledgement before geographic fetch',async()=>{
  const i=fixture();i.acknowledgeMismatch=false;delete i.route.planning.startZoneId;let reads=0
  const r=result(await direct(i,{reader:async()=>{reads++;throw Error('no')}}))
  assert.equal(reads,0);assert.equal(r.diagnostics[0].code,'distance-mismatch')
})
test('WC-010 assessment and infeasible diagnostic remain non-applicable',async()=>{
  const [p]=await imports,i=fixture();i.route.planning.strategy='assess-only'
  let r=result(await direct(i));assert.equal(r.optimization.status,'assessment');assert(p.validComputationReport(r,i))
  const j=fixture();j.route.timeLimitMinutes=1;j.route.planning.desiredBufferSec=0
  r=result(await direct(j));assert.equal(r.optimization.status,'infeasible');assert(p.validComputationReport(r,j));assert.equal(r.applicable,false)
})
test('WC-011 static aggregate reservation conservatively limits attempted candidates',async()=>{
  const i=fixture();i.route.timeLimitMinutes=12;i.limits={maxWork:1000,maxTotalMovingWork:1000}
  const r=result(await direct(i));assert.equal(r.optimization.attempted,1);assert.equal(r.optimization.status,'unknown')
})
test('WC-012 invalid route, preference budget and cancellation return diagnostics',async()=>{
  const i=fixture();i.route.startDate='invalid';assert.equal(result(await direct(i)).status,'unresolved')
  const j=fixture();j.limits={maxWork:1};assert.equal(result(await direct(j)).diagnostics[0].code,'preference-context')
  const a=new AbortController();a.abort();assert.equal(result(await direct(fixture(),{signal:a.signal})).status,'cancelled')
})
test('WC-013 actual Node worker returns reconciled static result and main thread heartbeat',async()=>{
  const c=await client(nodeFactory),stages=[];let ticks=0
  const timer=setInterval(()=>ticks++,5)
  try{const i=fixture(),a=await c.run(i,{onProgress:s=>stages.push(s)})
    assert.equal(a.status,'result',JSON.stringify(a));assert.equal(a.report.engine,'static');assert(a.previewEligible);assert(c.canPreview(a,i));assert(ticks>0)
    assert.deepEqual(stages,['validating','normalizing','preferences','optimizing']);assert(Object.isFrozen(a.report.optimization.best.schedule.legs))
  }finally{clearInterval(timer);c.dispose()}
})
test('WC-014 actual Node worker dynamic result agrees with direct runner',async()=>{
  const c=await client(nodeFactory),i=fixture();i.route.planning.night={mode:'automatic',maxKmh:12}
  try{const a=await c.run(i);assert.equal(a.status,'result',JSON.stringify(a));assert.deepEqual(a.report,result(await direct(i)))}finally{c.dispose()}
})
test('WC-015 captured input isolated from later edits and exact freshness rejected',async()=>{
  const f=fakeFactory(),c=await client(f.create),i=fixture(),original=structuredClone(i),pending=c.run(i)
  i.route.averageSpeedKmh=30;i.route.planning.desiredBufferSec=60
  assert.equal(JSON.parse(f.workers[0].request.payload).route.averageSpeedKmh,24)
  await respond(f.workers[0],original)
  const a=await pending;assert(a.previewEligible);assert(!c.canPreview(a,i));assert(c.canPreview(a,original))
  assert(!c.canPreview(structuredClone(a),original));assert.equal(f.workers[0].terminated,1)
})
test('WC-016 changed workspace, acknowledgment, locks or limits invalidate freshness',async()=>{
  const f=fakeFactory(),c=await client(f.create),i=fixture(),pending=c.run(i);await respond(f.workers[0],i);const a=await pending
  for(const mutate of [x=>x.workspaceKey='other',x=>x.acknowledgeMismatch=false,x=>x.route.planning.speedBoundsKmh.max=42,x=>x.limits={maxWork:1000}]){
    const j=structuredClone(i);mutate(j);assert(!c.canPreview(a,j))
  }
  c.invalidate();assert(!c.canPreview(a,i))
})
test('WC-017 cancellation settles synchronously with no eligible result and rejects late messages',async()=>{
  const f=fakeFactory(),c=await client(f.create),p=c.run(fixture()),w=f.workers[0],receive=w.onmessage
  c.cancel();const a=await p;assert.equal(a.status,'cancelled');assert.equal(a.report,null);assert.equal(w.terminated,1)
  for(const m of await direct())receive({data:msg(w,m)})
  assert(!c.canPreview(a,fixture()))
})
test('WC-018 AbortSignal cancellation before and during computation',async()=>{
  const f=fakeFactory(),c=await client(f.create),a=new AbortController();a.abort()
  assert.equal((await c.run(fixture(),{signal:a.signal})).status,'cancelled');assert.equal(f.workers.length,0)
  const b=new AbortController(),p=c.run(fixture(),{signal:b.signal});b.abort();assert.equal((await p).status,'cancelled');assert.equal(f.workers[0].terminated,1)
})
test('WC-019 timeout terminates silent worker; fresh calculation succeeds',async()=>{
  const f=fakeFactory(),c=await client(f.create)
  const a=await c.run(fixture(),{watchdogMs:20});assert.equal(a.status,'timeout');assert.equal(f.workers[0].terminated,1)
  const p=c.run(fixture());await respond(f.workers[1]);assert.equal((await p).status,'result')
})
test('WC-020 actual worker cancellation followed by fresh execution',async()=>{
  const c=await client(nodeFactory);try{const p=c.run(fixture());c.cancel();assert.equal((await p).status,'cancelled');assert.equal((await c.run(fixture())).status,'result')}finally{c.dispose()}
})
test('WC-021 superseding a request invalidates earlier job and rejects stale reply',async()=>{
  const f=fakeFactory(),c=await client(f.create),p=c.run(fixture()),w=f.workers[0],receive=w.onmessage
  const q=c.run(fixture());assert.equal((await p).status,'superseded');for(const m of await direct())receive({data:msg(w,m)})
  await respond(f.workers[1]);assert.equal((await q).status,'result');assert.equal(w.terminated,1)
})
test('WC-022 wrong request identity or revision ignored, correct messages still accepted',async()=>{
  const f=fakeFactory(),c=await client(f.create),p=c.run(fixture()),w=f.workers[0]
  w.emit(msg(w,{type:'result',id:999,report:null}));w.emit(msg(w,{type:'result',revision:'bad',report:null}))
  await respond(w);assert.equal((await p).status,'result')
})
test('WC-023 wrong protocol, invalid phase ordering and malformed report fail closed',async()=>{
  for(const invalid of [{type:'progress',stage:'validating',protocol:2},{type:'progress',stage:'optimizing'},{type:'result',report:null}]){
    const f=fakeFactory(),c=await client(f.create),p=c.run(fixture()),w=f.workers[0];w.emit(msg(w,invalid));assert.equal((await p).status,'protocol-error');assert.equal(w.terminated,1)
  }
})
test('WC-024 malformed witness and inconsistent objective cannot qualify for preview',async()=>{
  for(const mutate of [r=>r.optimization.best.schedule.elapsedSec+=60,r=>r.optimization.best.candidate.restDurationsSec.c=1,r=>r.optimization.best.schedule.inputRevision='bad',r=>r.optimization.best.schedule.desiredBufferMet=false,r=>r.optimization.best.schedule.daylight.unknownKm=999,r=>r.optimization.best.schedule.legs[0].effectiveKmh=999]){
    const f=fakeFactory(),c=await client(f.create),p=c.run(fixture())
    await respond(f.workers[0],fixture(),m=>{if(m.type==='result')mutate(m.report);return m})
    const a=await p;assert.equal(a.status,'protocol-error');assert(!a.previewEligible)
  }
})
test('WC-025 malformed duration proof cannot qualify',async()=>{
  const i=fixture();i.route.timeLimitMinutes=1;i.route.planning.desiredBufferSec=0
  const f=fakeFactory(),c=await client(f.create),p=c.run(i)
  await respond(f.workers[0],i,m=>{if(m.type==='result')m.report.optimization.bounds.lowerSec=0;return m})
  assert.equal((await p).status,'protocol-error')
})
test('WC-026 worker startup, postMessage and channel failures settle and recover',async()=>{
  let c=await client(()=>{throw Error('startup')});assert.equal((await c.run(fixture())).status,'worker-error')
  c=await client(()=>({postMessage(){throw Error('post')},terminate(){}}));assert.equal((await c.run(fixture())).status,'worker-error')
  const f=fakeFactory();c=await client(f.create);let p=c.run(fixture());f.workers[0].onerror({message:'injected'});assert.equal((await p).status,'worker-error')
  p=c.run(fixture());f.workers[1].onmessageerror({});assert.equal((await p).status,'protocol-error')
  p=c.run(fixture());await respond(f.workers[2]);assert.equal((await p).status,'result')
})
test('WC-027 progress callback exception and reentrant cancel settle safely',async()=>{
  const f=fakeFactory(),c=await client(f.create);let p=c.run(fixture(),{onProgress:()=>{throw Error('callback')}})
  f.workers[0].emit(msg(f.workers[0],{type:'progress',stage:'validating'}));assert.equal((await p).status,'client-error')
  p=c.run(fixture(),{onProgress:()=>c.cancel()});f.workers[1].emit(msg(f.workers[1],{type:'progress',stage:'validating'}));assert.equal((await p).status,'cancelled')
})
test('WC-028 duplicate terminal message cannot overwrite frozen result',async()=>{
  const f=fakeFactory(),c=await client(f.create),p=c.run(fixture()),w=f.workers[0],receive=w.onmessage
  await respond(w);const a=await p;receive({data:msg(w,{type:'result',report:null})});assert(c.canPreview(a,fixture()));assert(Object.isFrozen(a));assert.equal(w.terminated,1)
})
test('WC-029 assessment, infeasible and normalization error remain diagnostic only',async()=>{
  const f=fakeFactory(),c=await client(f.create)
  for(const mutate of [i=>i.route.planning.strategy='assess-only',i=>{i.route.timeLimitMinutes=1;i.route.planning.desiredBufferSec=0},i=>i.route.startDate='invalid']){
    const i=fixture();mutate(i);const p=c.run(i);await respond(f.workers.at(-1),i);const a=await p
    assert.equal(a.status,'result');assert(!a.previewEligible);assert(!c.canPreview(a,i));assert.equal(a.applicable,false)
  }
})
test('WC-030 dispose terminates active worker, clears freshness and blocks later runs',async()=>{
  const f=fakeFactory(),c=await client(f.create),p=c.run(fixture());c.dispose();assert.equal((await p).status,'disposed');assert.equal(f.workers[0].terminated,1)
  assert.equal((await c.run(fixture())).status,'disposed');assert.equal(f.workers.length,1)
})
test('WC-031 invalid input or invalid watchdog never starts a worker',async()=>{
  const f=fakeFactory(),c=await client(f.create),i=fixture();i.route.averageSpeedKmh=Infinity
  assert.equal((await c.run(i)).status,'invalid-input');assert.equal((await c.run(fixture(),{watchdogMs:15001})).status,'invalid-input')
  assert.equal(f.workers.length,0)
})
test('WC-032 over-deadline result cannot win even if watchdog callback was delayed',async()=>{
  const f=fakeFactory(),c=await client(f.create),p=c.run(fixture(),{watchdogMs:20}),w=f.workers[0]
  const until=performance.now()+30;while(performance.now()<until){}
  w.emit(msg(w,{type:'progress',stage:'validating'}));assert.equal((await p).status,'timeout')
})
test('WC-033 worker result with cyclic extra data rejected without leaving pending promise',async()=>{
  const f=fakeFactory(),c=await client(f.create),p=c.run(fixture())
  await respond(f.workers[0],fixture(),m=>{if(m.type==='result')m.report.extra=m.report;return m})
  assert.equal((await p).status,'protocol-error')
})
test('WC-034 termination exception does not prevent cancellation settlement',async()=>{
  const f=fakeFactory(),c=await client(f.create),p=c.run(fixture());f.workers[0].terminate=()=>{throw Error('termination')}
  c.cancel();assert.equal((await p).status,'cancelled')
})
test('WC-035 real worker accepts positive sub-millisecond checkpoint fragment',async()=>{
  const [p,,,snap]=await imports,i=fixture()
  const g=snap.createGeometrySnapshot(i.route)
  i.route.checkpoints[1].distanceKm=g.cumulativeKm[1]+1e-8
  const c=await client(nodeFactory)
  try{
    const a=await c.run(i)
    assert.equal(a.status,'result',JSON.stringify(a))
    assert(a.previewEligible)
    const parts=a.report.optimization.best.schedule.legs.flatMap(l=>l.sublegs)
    const tiny=parts.find(x=>x.beginsMs===x.endsMs)
    assert(tiny&&tiny.movingSec>0&&tiny.movingSec<=.001&&tiny.toKm>tiny.fromKm)
    assert(p.validComputationReport(a.report,i))
    for(const change of [x=>x.movingSec=0,x=>x.movingSec=.002,x=>x.toKm=x.fromKm]){
      const r=structuredClone(a.report)
      change(r.optimization.best.schedule.legs.flatMap(l=>l.sublegs).find(x=>x.beginsMs===x.endsMs))
      assert(!p.validComputationReport(r,i))
    }
  }finally{c.dispose()}
})
