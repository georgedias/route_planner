/**
 * Verifies the Auto Compute candidate foundation against independent arithmetic.
 * Covers bounded proportional rest allocation, normalized preference ranks,
 * exact constraints, deterministic verified-only selection and cancellation.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const input=import('../apps/web/src/services/planning/scheduleInput.ts')
const snap=import('../apps/web/src/services/planning/routeSnapshot.ts')
const allocation=import('../apps/web/src/services/planning/restAllocation.ts')
const preference=import('../apps/web/src/services/planning/preferenceObjective.ts')
const engine=import('../apps/web/src/services/planning/autoComputeEngine.ts')
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`)
const fixture=()=>({
  id:'r',name:'Optimization fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],
  distanceKm:99,targetDistanceKm:3,timeLimitMinutes:120,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',
  startDate:'2026-06-21',startTime:'06:00',
  checkpoints:[{id:'f',name:'Finish',type:'finish',distanceKm:3,restDurationMinutes:5},{id:'c',name:'Rest',type:'rest',distanceKm:1,averageSpeedKmh:20,restDurationMinutes:2}],
  planning:{schemaVersion:1,strategy:'balanced',desiredBufferSec:600,startZoneId:'America/Chicago',
    speedBoundsKmh:{min:10,preferred:24,max:40},restBoundsSec:{min:0,preferred:120,max:3600},
    speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
})
async function ready(r=fixture()){
  const n=(await input).normalizeScheduleInput(r,'w',true)
  assert.equal(n.status,'ready',JSON.stringify(n));return n.input
}
async function context(r=fixture()){
  const n=(await preference).createPreferenceContext(await ready(r))
  assert.equal(n.status,'ready',JSON.stringify(n));return n.context
}
async function restFixture(fields){
  const r=fixture()
  r.checkpoints=[r.checkpoints[0],...fields.map((f,j)=>({id:'r'+j,type:'rest',name:'Rest '+j,distanceKm:1,restDurationMinutes:2}))]
  const s=(await snap).capturePlanningSnapshot(r,'w',true)
  for(let j=0;j<fields.length;j++)r.planning.restOverridesByCheckpointId['r'+j]={occurrenceKey:s.checkpoints[j].occurrenceKey,...fields[j]}
  return r
}
const bounds=(min,preferred,max)=>({bounds:{min,preferred,max}})
async function allocate(r,total,options){
  return (await allocation).allocateRestDurations(await ready(r),total,options)
}
async function allocated(r,total,options){
  const a=await allocate(r,total,options);assert.equal(a.status,'allocated',JSON.stringify(a));near(a.totalRestSec,total);return a.restDurationsSec
}
const rank=async(ctx,c)=>{const a=(await preference).rankCandidate(ctx,c);assert(a);return a}
const candidate=ctx=>structuredClone(ctx.preferred)
const firstLeg=ctx=>ctx.input.snapshot.legs[0].id
const makeSpeed=(ctx,v)=>{const c=candidate(ctx);c.nominalSpeedsKmh[firstLeg(ctx)]=v;return c}
const verify=async(ctx,c,opts)=>(await engine).evaluateOptimizationCandidate(ctx,c,opts)
const select=async(ctx,cs,opts)=>(await engine).evaluateCandidateSet(ctx,cs,opts)
test('OC-001 preferred 10/20/30 minute weights distribute 30 minute adjustable budget',async()=>{
  const r=await restFixture([bounds(0,600,3600),bounds(0,1200,3600),bounds(0,1800,3600)])
  assert.deepEqual(await allocated(r,2100),{r0:300,r1:600,r2:900,f:300})
})
test('OC-002 fixed rests and minima removed before proportional distribution',async()=>{
  const r=await restFixture([bounds(60,600,3600),bounds(120,1200,3600),{...bounds(0,1800,3600),lockedValue:240}])
  const a=await allocated(r,900);near(a.r0,120);near(a.r1,240);assert.equal(a.r2,240);assert.equal(a.f,300)
})
test('OC-003 capped stops redistribute their remaining weighted allocation',async()=>{
  const r=await restFixture([bounds(0,100,100),bounds(0,100,1000),bounds(0,200,1000)])
  const a=await allocated(r,1000);near(a.r0,100);near(a.r1,200);near(a.r2,400)
})
test('OC-004 explicit zero weight receives only minimum, unset falls back to preference',async()=>{
  const r=await restFixture([{...bounds(10,100,1000),allocationWeight:0},{...bounds(20,200,1000),allocationWeight:100},bounds(30,300,1000)])
  r.planning.restAllocation='explicit-weights'
  const a=await allocated(r,760);near(a.r0,10);near(a.r1,120);near(a.r2,330)
})
test('OC-005 preferred allocation ignores explicit weights when not selected',async()=>{
  const r=await restFixture([{...bounds(0,100,1000),allocationWeight:0},{...bounds(0,100,1000),allocationWeight:10}])
  const a=await allocated(r,500);near(a.r0,100);near(a.r1,100)
})
test('OC-006 all-zero weights accept exactly minima but reject positive residual',async()=>{
  const r=await restFixture([{...bounds(10,100,1000),allocationWeight:0},{...bounds(20,100,1000),allocationWeight:0}])
  r.planning.restAllocation='explicit-weights'
  assert.deepEqual(await allocated(r,330),{r0:10,r1:20,f:300})
  const a=await allocate(r,331);assert.equal(a.status,'conflict');assert.equal(a.code,'insufficient-positive-weight-capacity')
})
test('OC-007 requests below fixed-plus-minima or above positive capacity are conflicts',async()=>{
  const r=await restFixture([bounds(10,20,30)])
  assert.equal((await allocate(r,309)).code,'below-fixed-plus-minima')
  assert.equal((await allocate(r,331)).code,'insufficient-positive-weight-capacity')
  assert.equal((await allocated(r,330)).r0,30)
})
test('OC-008 speed-only and assess-only preserve fixed stop durations',async()=>{
  for(const strategy of ['speed-only','assess-only']){
    const r=fixture();r.planning.strategy=strategy
    assert.deepEqual(await allocated(r,420),{c:120,f:300})
    assert.equal((await allocate(r,421)).status,'conflict')
  }
})
test('OC-009 split dwell and nonadjustable Finish included in total',async()=>{
  const r=fixture();r.checkpoints[1].type='split'
  assert.deepEqual(await allocated(r,420),{c:120,f:300})
})
test('OC-010 allocation rejects invalid total and unissued context, cancellation',async()=>{
  const r=fixture(),i=await ready(r),a=await allocation
  for(const v of [NaN,Infinity,-1,14*86400+1])assert.equal(a.allocateRestDurations(i,v).status,'unresolved')
  assert.equal(a.allocateRestDurations(structuredClone(i),420).status,'unresolved')
  const ac=new AbortController();ac.abort();assert.equal(a.allocateRestDurations(i,420,{signal:ac.signal}).status,'cancelled')
})
test('OC-011 fractional allocations respect bounds and reconcile without display rounding',async()=>{
  const r=await restFixture([bounds(.1,1.4,10),bounds(.2,2.8,10),bounds(.3,4.2,10)])
  const a=await allocated(r,301.6)
  near(a.r0,.1+1/6);near(a.r1,.2+1/3);near(a.r2,.3+.5)
})
test('OC-012 dominant saturated weight does not erase smaller weights',async()=>{
  const r=await restFixture([{...bounds(0,1,1),allocationWeight:1e20},{...bounds(0,10,100),allocationWeight:1}])
  r.planning.restAllocation='explicit-weights'
  const a=await allocated(r,351);near(a.r0,1);near(a.r1,50)
})
test('OC-013 extreme weight underflow fails closed instead of silently becoming zero',async()=>{
  const r=await restFixture([{...bounds(0,1,1),allocationWeight:Number.MAX_VALUE},{...bounds(0,10,100),allocationWeight:Number.MIN_VALUE}])
  r.planning.restAllocation='explicit-weights'
  assert.equal((await allocate(r,351)).status,'unresolved')
})
test('OC-014 bounded water-fill agrees with independently bisected scalar multiplier',async()=>{
  const fields=Array.from({length:40},(_,j)=>({...bounds(j%3,j%3+2,10+j%8),allocationWeight:1+j%7}))
  const r=await restFixture(fields);r.planning.restAllocation='explicit-weights'
  for(const total of [350,420,600]){
    const a=await allocated(r,total);let lo=0,hi=100
    const sum=lambda=>fields.reduce((n,f)=>n+Math.min(f.bounds.max,f.bounds.min+lambda*f.allocationWeight),300)
    for(let j=0;j<100;j++){const mid=(lo+hi)/2;if(sum(mid)<total)lo=mid;else hi=mid}
    fields.forEach((f,j)=>near(a['r'+j],Math.min(f.bounds.max,f.bounds.min+hi*f.allocationWeight),1e-7))
  }
})
test('OC-015 allocation with 1000 stops is bounded and reconciled',async()=>{
  const r=fixture();r.checkpoints=[r.checkpoints[0],...Array.from({length:1000},(_,j)=>({id:'r'+j,type:'rest',name:'Rest',distanceKm:1,restDurationMinutes:0}))]
  const a=await allocated(r,12300);assert.equal(Object.keys(a).length,1001);near(a.r999,12);assert.equal(a.f,300)
})
test('OC-016 context produces exact preferred rank zero and immutable input',async()=>{
  const c=await context(),r=await rank(c,c.preferred)
  assert.equal(r.score,0);assert.equal(r.speedError,0);assert.equal(r.restError,0);assert(Object.isFrozen(c.preferred.nominalSpeedsKmh));assert(Object.isFrozen(r.vector))
})
test('OC-017 group normalization uses distance weighting and equal group weights',async()=>{
  const c=await context(),v=makeSpeed(c,30);v.restDurationsSec.c=240
  const r=await rank(c,v),d=c.input.snapshot.legs[0].lengthKm/c.input.snapshot.geometry.lengthKm
  near(r.speedError,d*(6/30)**2);near(r.restError,(120/3600)**2)
  near(r.score,(r.speedError+r.restError)/2);near(r.absoluteDeviation,126)
})
test('OC-018 speed-only/rest-only group terms use weight one',async()=>{
  let r=fixture();r.planning.strategy='speed-only';let c=await context(r)
  let s=await rank(c,makeSpeed(c,30));assert.equal(s.restError,null);near(s.score,s.speedError)
  r=fixture();r.planning.strategy='rest-only';c=await context(r)
  const v=candidate(c);v.restDurationsSec.c=240;s=await rank(c,v);assert.equal(s.speedError,null);near(s.score,s.restError)
})
test('OC-019 locked speed and rest excluded from objective; reject changes',async()=>{
  const r=fixture(),s=(await snap).capturePlanningSnapshot(r,'w',true)
  r.planning.speedOverridesByLegId[s.legs[0].id]={occurrenceKey:s.legs[0].occurrenceKey,lockedValue:20}
  const c=s.checkpoints[0];r.planning.restOverridesByCheckpointId.c={occurrenceKey:c.occurrenceKey,lockedValue:60}
  const ctx=await context(r),p=await preference
  assert.equal((await rank(ctx,ctx.preferred)).restError,null)
  assert.equal(p.rankCandidate(ctx,makeSpeed(ctx,21)),null)
  const v=candidate(ctx);v.restDurationsSec.c=61;assert.equal(p.rankCandidate(ctx,v),null)
})
test('OC-020 terrain-adjusted preference is objective reference, not nominal raw bound preferred',async()=>{
  const r=fixture();r.elevations=[0,100,200]
  r.planning.terrain={enabled:true,uphillFactor:.8,flatFactor:1,downhillFactor:1.2,uphillGrade:.02,downhillGrade:-.02,minimumCoverage:.9}
  const ctx=await context(r);near(ctx.preferred.nominalSpeedsKmh[firstLeg(ctx)],19.2);assert.equal((await rank(ctx,ctx.preferred)).score,0)
  assert((await rank(ctx,makeSpeed(ctx,24))).score>0)
})
test('OC-021 zero-distance speed excluded; zero adjustable rest groups score without division by zero',async()=>{
  const r=fixture();r.checkpoints[1].distanceKm=0;r.planning.strategy='assess-only'
  const ctx=await context(r),a=await rank(ctx,ctx.preferred)
  assert.equal(a.speedError,null);assert.equal(a.restError,null);assert.equal(a.score,0)
})
test('OC-022 lexicographic tie-break stable across candidate order, equal objective/deviation',async()=>{
  const ctx=await context(),p=await preference
  const low=makeSpeed(ctx,20),high=makeSpeed(ctx,28),a=await rank(ctx,low),b=await rank(ctx,high)
  assert.equal(a.score,b.score);assert.equal(a.absoluteDeviation,b.absoluteDeviation)
  assert.equal(p.comparePreference(a,b),-1);assert.equal(p.comparePreference(b,a),1)
  assert.deepEqual((await select(ctx,[high,low])).best.candidate,low)
})
test('OC-023 malformed identity, nonfinite values and forged context cannot rank',async()=>{
  const ctx=await context(),p=await preference
  for(const mutate of [v=>delete v.restDurationsSec.c,v=>v.restDurationsSec.other=0,v=>v.nominalSpeedsKmh[firstLeg(ctx)]=NaN,v=>v.restDurationsSec.c=3601]){
    const v=candidate(ctx);mutate(v);assert.equal(p.rankCandidate(ctx,v),null)
  }
  assert.equal(p.rankCandidate(structuredClone(ctx),ctx.preferred),null)
})
test('OC-024 allocation creates immutable candidate with caller speed choices',async()=>{
  const ctx=await context(),e=await engine,v=makeSpeed(ctx,30)
  const a=e.createAllocatedCandidate(ctx,600,{nominalSpeedsKmh:v.nominalSpeedsKmh})
  assert.equal(a.status,'ready');assert.equal(a.candidate.restDurationsSec.c,300);assert.equal(a.candidate.nominalSpeedsKmh[firstLeg(ctx)],30)
  assert(Object.isFrozen(a.candidate));assert(!Object.isFrozen(v.nominalSpeedsKmh))
  assert.equal(e.createAllocatedCandidate(ctx,299).status,'conflict')
})
test('OC-025 complete verification retains preferred feasible candidate and does not reward speed',async()=>{
  const ctx=await context(),fast=makeSpeed(ctx,40)
  const a=await select(ctx,[fast,ctx.preferred])
  assert.equal(a.status,'best-verified');assert.equal(a.verified,2);assert.deepEqual(a.best.candidate,ctx.preferred);assert.equal(a.best.rank.score,0);assert.equal(a.applicable,false)
})
test('OC-026 buffer miss cannot win even when objective is zero',async()=>{
  const r=fixture();r.timeLimitMinutes=13;r.planning.desiredBufferSec=60
  const ctx=await context(r),e=await engine
  assert.equal((await verify(ctx,ctx.preferred)).status,'buffer-missed')
  const a=e.createAllocatedCandidate(ctx,300)
  assert.equal(a.status,'ready');const b=await select(ctx,[ctx.preferred,a.candidate])
  assert.equal(b.status,'best-verified');assert.deepEqual(b.best.candidate,a.candidate);assert.equal(b.verified,1)
})
test('OC-027 absolute target miss separate from desired buffer miss',async()=>{
  const r=fixture();r.timeLimitMinutes=10;r.planning.desiredBufferSec=0
  const ctx=await context(r),v=await verify(ctx,ctx.preferred)
  assert.equal(v.status,'target-missed');assert(v.schedule.targetOverrunSec>0);assert.equal(v.applicable,false)
})
test('OC-028 window-invalid candidate cannot become incumbent',async()=>{
  const r=fixture(),s=(await snap).capturePlanningSnapshot(r,'w',true)
  r.planning.restOverridesByCheckpointId.c={occurrenceKey:s.checkpoints[0].occurrenceKey,window:{arrivalNotAfter:{localDate:'2026-06-21',localTime:'06:02',zoneId:'America/Chicago'}}}
  const ctx=await context(r);assert.equal((await verify(ctx,ctx.preferred)).status,'violated')
  const a=await select(ctx,[ctx.preferred,makeSpeed(ctx,40)])
  assert.equal(a.status,'best-verified');assert.equal(a.verified,1);assert.equal(a.best.candidate.nominalSpeedsKmh[firstLeg(ctx)],40)
})
test('OC-029 no valid witness never claims infeasibility',async()=>{
  const r=fixture();r.timeLimitMinutes=1;r.planning.desiredBufferSec=0
  const ctx=await context(r),a=await select(ctx,[ctx.preferred])
  assert.equal(a.status,'no-verified-candidate');assert.equal(a.best,null);assert(a.diagnostics.some(x=>x.code==='no-verified-candidate'))
})
test('OC-030 truncated set returns best verified prefix without claiming optimum',async()=>{
  const ctx=await context(),fast=makeSpeed(ctx,40)
  const a=await select(ctx,[fast,ctx.preferred],{maxCandidates:1})
  assert.equal(a.status,'best-verified');assert(a.exhausted);assert.equal(a.attempted,1);assert.deepEqual(a.best.candidate,fast)
})
test('OC-031 zero witness from budget or unresolved moving evidence remains unknown',async()=>{
  const ctx=await context(),a=await select(ctx,[ctx.preferred],{maxWork:1})
  assert.equal(a.status,'no-verified-candidate');assert.equal(a.best,null);assert.equal(a.applicable,false)
})
test('OC-032 assessment uses original fixed values and is never applicable',async()=>{
  const r=fixture();r.planning.strategy='assess-only'
  const ctx=await context(r),a=await select(ctx,[makeSpeed(ctx,40)])
  assert.equal(a.status,'assessment');assert.equal(a.verified,0);assert.equal(a.best.status,'assessment');assert.equal(a.best.candidate.nominalSpeedsKmh[firstLeg(ctx)],24);assert.equal(a.applicable,false)
})
test('OC-033 cancellation and malformed set bounds fail closed',async()=>{
  const ctx=await context(),ac=new AbortController();ac.abort()
  assert.equal((await select(ctx,[ctx.preferred],{signal:ac.signal})).status,'cancelled')
  assert.equal((await select(ctx,[ctx.preferred],{maxCandidates:0})).status,'unresolved')
  assert.equal((await select(ctx,Array(257).fill(ctx.preferred))).status,'unresolved')
})
test('OC-034 captured output is immutable and repeating full scan deterministic',async()=>{
  const ctx=await context(),v=makeSpeed(ctx,30),before=JSON.stringify(v)
  const a=await select(ctx,[v,ctx.preferred]),b=await select(ctx,[v,ctx.preferred])
  assert.deepEqual(a,b);assert.equal(JSON.stringify(v),before);assert(Object.isFrozen(a.best.candidate.restDurationsSec));assert(Object.isFrozen(a.best.schedule.legs))
})
test('OC-035 preference construction enforces work bounds and cancellation',async()=>{
  const p=await preference,i=await ready(),ac=new AbortController();ac.abort()
  assert.equal(p.createPreferenceContext(i,{signal:ac.signal}).status,'cancelled')
  assert.equal(p.createPreferenceContext(i,{maxWork:1}).status,'unresolved')
})
test('OC-036 allocation is not a window feasibility guarantee; independent verification required',async()=>{
  const r=fixture(),s=(await snap).capturePlanningSnapshot(r,'w',true)
  r.planning.restOverridesByCheckpointId.c={occurrenceKey:s.checkpoints[0].occurrenceKey,window:{departureNotAfter:{localDate:'2026-06-21',localTime:'06:03',zoneId:'America/Chicago'}}}
  const ctx=await context(r),e=await engine,a=e.createAllocatedCandidate(ctx,600)
  assert.equal(a.status,'ready');assert.equal((await verify(ctx,a.candidate)).status,'violated')
})
test('OC-037 provider callback cannot mutate verified candidate snapshot',async()=>{
  const r=fixture();r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const ctx=await context(r),v=candidate(ctx),id=firstLeg(ctx)
  const provider={dataVersion:'fixture',license:'fixture',loadedBytes:0,loadedZones:1,lookup:()=>['America/Chicago'],
    inspectGeodesicSegment:()=>{v.nominalSpeedsKmh[id]=40;return {status:'constant',zoneId:'America/Chicago'}}}
  const a=await verify(ctx,v,{provider})
  assert.equal(a.status,'verified');assert.equal(a.candidate.nominalSpeedsKmh[id],24);assert.equal(v.nominalSpeedsKmh[id],40)
  assert.equal(a.schedule.legs[0].nominalKmh,24)
})
test('OC-038 cancellation after verified incumbent invalidates result',async()=>{
  const r=fixture();r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const ctx=await context(r),ac=new AbortController()
  const baseline=await verify(ctx,ctx.preferred,{provider:{dataVersion:'fixture',license:'fixture',loadedBytes:0,loadedZones:1,lookup:()=>['America/Chicago'],inspectGeodesicSegment:()=>({status:'constant',zoneId:'America/Chicago'})}})
  assert.equal(baseline.status,'verified')
  const cs=[ctx.preferred,ctx.preferred]
  // Abort on accessing the second candidate, after the first completed.
  Object.defineProperty(cs,1,{get(){ac.abort();return ctx.preferred}})
  const provider={dataVersion:'fixture',license:'fixture',loadedBytes:0,loadedZones:1,lookup:()=>['America/Chicago'],inspectGeodesicSegment:()=>({status:'constant',zoneId:'America/Chicago'})}
  const a=await select(ctx,cs,{signal:ac.signal,provider})
  assert.equal(a.status,'cancelled');assert.equal(a.verified,1);assert.equal(a.best,null)
})
test('OC-039 malformed nested candidate values rejected without freezing caller-owned object',async()=>{
  const ctx=await context(),v=candidate(ctx),bad={value:24}
  v.nominalSpeedsKmh[firstLeg(ctx)]=bad
  assert.equal((await verify(ctx,v)).status,'unresolved')
  assert(!Object.isFrozen(bad));assert(!Object.isFrozen(v))
})
