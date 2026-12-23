/**
 * Verifies bounded time-dependent search against complete simulator witnesses,
 * independent duration arithmetic, nonmonotonic locked-speed examples, and
 * window-directed transfers. No live geographic or production qualification.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const modules=Promise.all([
  import('../apps/web/src/services/planning/scheduleInput.ts'),
  import('../apps/web/src/services/planning/preferenceObjective.ts'),
  import('../apps/web/src/services/planning/dynamicOptimization.ts'),
  import('../apps/web/src/services/planning/dynamicDurationBounds.ts'),
  import('../apps/web/src/services/planning/routeSnapshot.ts'),
  import('../apps/web/src/services/planning/autoComputeEngine.ts'),
  import('../apps/web/src/services/planning/windowRestRedistribution.ts'),
  import('../apps/web/src/services/planning/durationBounds.ts')
])
const fixture=()=>({
  id:'r',name:'Dynamic fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],
  distanceKm:99,targetDistanceKm:3,timeLimitMinutes:60,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',
  startDate:'2026-06-21',startTime:'06:00',
  checkpoints:[{id:'f',name:'Finish',type:'finish',distanceKm:3,restDurationMinutes:5},{id:'c',name:'Rest',type:'rest',distanceKm:1,averageSpeedKmh:20,restDurationMinutes:2}],
  planning:{schemaVersion:1,strategy:'balanced',desiredBufferSec:30,startZoneId:'America/Chicago',
    speedBoundsKmh:{min:10,preferred:24,max:40},restBoundsSec:{min:0,preferred:120,max:600},
    speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
})
const provider={dataVersion:'fixture',license:'fixture',loadedBytes:0,loadedZones:1,lookup:()=>['America/Chicago'],
  inspectGeodesicSegment:()=>({status:'constant',zoneId:'America/Chicago'})}
const night=()=>({mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12})
const time=(localTime,zoneId='America/Chicago')=>({localDate:'2026-06-21',localTime,zoneId})
const terrain=()=>({enabled:true,uphillFactor:.8,flatFactor:1,downhillFactor:1.2,uphillGrade:.02,downhillGrade:-.02,minimumCoverage:.9})
async function context(r=fixture()){
  const [n,p]=await modules,a=n.normalizeScheduleInput(r,'w',true)
  assert.equal(a.status,'ready',JSON.stringify(a));const b=p.createPreferenceContext(a.input)
  assert.equal(b.status,'ready',JSON.stringify(b));return b.context
}
async function overrides(r,legs={},rests={}){
  const s=(await modules)[4].capturePlanningSnapshot(r,'w',true)
  for(const [j,v] of Object.entries(legs)){const l=s.legs[j];r.planning.speedOverridesByLegId[l.id]={occurrenceKey:l.occurrenceKey,...v}}
  for(const [id,v] of Object.entries(rests)){const c=s.checkpoints.find(c=>c.id===id);r.planning.restOverridesByCheckpointId[id]={occurrenceKey:c.occurrenceKey,...v}}
  return r
}
const solve=async(ctx,opts={})=>(await modules)[2].optimizeDynamicSchedule(ctx,opts)
const verify=async(ctx,c,opts={})=>(await modules)[5].evaluateOptimizationCandidate(ctx,c,opts)
const transfer=async(ctx,c,id,code,f=1,signal)=>(await modules)[6].redistributeWindowRest(ctx,c,id,code,f,signal)
const near=(a,b,t=1e-7)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`)
const good=a=>{assert.equal(a.status,'best-verified',JSON.stringify(a.diagnostics));assert.equal(a.best.status,'verified');assert(a.best.schedule.targetMet&&a.best.schedule.desiredBufferMet);assert.equal(a.applicable,false);return a.best}
const parts=b=>b.schedule.legs.flatMap(l=>l.sublegs)
const first=ctx=>ctx.input.snapshot.legs[0].id
const second=ctx=>ctx.input.snapshot.legs[1].id
const extraRest=r=>r.checkpoints.push({id:'d',type:'rest',name:'Later rest',distanceKm:1.6,restDurationMinutes:4})
test('DY-001 preferred candidate retained if all constraints and buffer met, zero objective',async()=>{
  const r=fixture();r.planning.night=night()
  const ctx=await context(r),a=await solve(ctx,{provider})
  assert.deepEqual(good(a).candidate,ctx.preferred);assert.equal(a.preferenceStatus,'zero-deviation');assert.equal(a.bestOrigin.kind,'preferred')
  assert.equal(a.attempted,2);assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
})
test('DY-002 automatic solar classification changes after mandatory waiting',async()=>{
  const r=fixture();r.startTime='17:50';r.planning.startZoneId='Etc/UTC';r.planning.night={mode:'automatic',maxKmh:12}
  await overrides(r,{}, {c:{window:{departureNotBefore:time('18:15','Etc/UTC')}}})
  const b=good(await solve(await context(r)))
  assert(b.schedule.legs[0].sublegs.every(x=>x.daylight==='day'));assert(b.schedule.legs[1].sublegs.every(x=>x.daylight==='night'&&x.speedKmh===12))
  assert(b.schedule.waitSec>0);near(b.schedule.elapsedSec,b.schedule.movingSec+b.schedule.restSec+b.schedule.waitSec)
})
test('DY-003 automatic moving solar sunset crossing respects night cap',async()=>{
  const r=fixture();r.planning.startZoneId='Etc/UTC';r.startTime='18:00';r.coordinates=[[0,0],[.1,0]];r.elevations=[0,0];r.checkpoints=[r.checkpoints[0]]
  r.planning.night={mode:'automatic',maxKmh:12};r.timeLimitMinutes=120
  const b=good(await solve(await context(r)));assert(b.schedule.daylight.dayKm>0&&b.schedule.daylight.nightKm>0)
  assert(parts(b).filter(x=>x.daylight!=='day').every(x=>x.speedKmh<=12))
})
test('DY-004 fixed-local night cap during actual traversal, not nominal speed replacement',async()=>{
  const r=fixture();r.startTime='20:05';r.planning.night=night()
  const b=good(await solve(await context(r),{provider}))
  assert(parts(b).every(x=>x.daylight==='night'&&x.speedKmh<=12))
  assert(b.schedule.legs.every(x=>x.nominalKmh===24))
})
test('DY-005 terrain-adjusted preferences and hard uphill cap are both respected',async()=>{
  const r=fixture();r.elevations=[0,100,200];r.planning.terrain={...terrain(),uphillMaxKmh:18}
  const b=good(await solve(await context(r)))
  assert(b.schedule.legs.every(x=>Math.abs(x.nominalKmh-19.2)<1e-9));assert(parts(b).every(x=>x.speedKmh<=18))
})
test('DY-006 dynamic locked-speed counterexample: faster prefix violates, slower reaches sunrise',async()=>{
  const r=fixture();r.startTime='05:54';r.planning.night=night();r.planning.strategy='speed-only';r.checkpoints[1].restDurationMinutes=0;r.checkpoints[1].distanceKm=1.02
  await overrides(r,{1:{lockedValue:24}})
  const ctx=await context(r),ext=(await modules)[7].minimumCandidate(ctx.input)
  assert.equal((await verify(ctx,ext,{provider})).status,'violated')
  const a=await solve(ctx,{provider}),b=good(a)
  assert(b.candidate.nominalSpeedsKmh[first(ctx)]<12);assert.equal(b.candidate.nominalSpeedsKmh[second(ctx)],24)
  assert.equal(b.candidate.restDurationsSec.c,0);assert.equal(b.schedule.legs[1].sublegs[0].daylight,'day')
  assert.equal(a.bounds.minimumStatus,'bounded');assert(a.bounds.gapSec>0)
})
test('DY-007 rest-only extends preceding rest to delay fixed speed until after sunrise',async()=>{
  const r=fixture();r.startTime='05:50';r.planning.night=night();r.planning.strategy='rest-only';r.speedMode='split'
  r.checkpoints[1].averageSpeedKmh=12;r.checkpoints[0].averageSpeedKmh=24
  const ctx=await context(r);assert.equal((await verify(ctx,ctx.preferred,{provider})).status,'violated')
  const b=good(await solve(ctx,{provider}))
  assert.deepEqual(b.candidate.nominalSpeedsKmh,ctx.preferred.nominalSpeedsKmh)
  assert(b.candidate.restDurationsSec.c>=300);assert.equal(b.schedule.legs[1].sublegs[0].daylight,'day')
})
test('DY-008 later-departure requirement at an ineligible checkpoint can guide slower nominal speed',async()=>{
  const r=fixture();r.checkpoints[1].type='split';r.checkpoints[1].restDurationMinutes=0;r.planning.strategy='speed-only'
  await overrides(r,{}, {c:{window:{departureNotBefore:time('06:05')}}})
  const ctx=await context(r),b=good(await solve(ctx))
  assert(b.candidate.nominalSpeedsKmh[first(ctx)]<=12.00001);assert.equal(b.schedule.waitSec,0)
  assert(b.schedule.checkpoints[0].departureMs>=ctx.input.windows[0].departureNotBeforeMs)
})
test('DY-009 arrival deadline guides speed increase before constrained checkpoint',async()=>{
  const r=fixture();await overrides(r,{}, {c:{window:{arrivalNotAfter:time('06:02')}}})
  const ctx=await context(r),b=good(await solve(ctx))
  assert(b.candidate.nominalSpeedsKmh[first(ctx)]>=30-1e-5)
  assert(b.schedule.checkpoints[0].arrivalMs<=ctx.input.windows[0].arrivalNotAfterMs)
})
test('DY-010 exact locked rest plus eligible waiting preserved',async()=>{
  const r=fixture();await overrides(r,{}, {c:{lockedValue:60,window:{departureNotBefore:time('06:10')}}})
  const b=good(await solve(await context(r)));assert.equal(b.candidate.restDurationsSec.c,60);near(b.schedule.waitSec,390)
})
test('DY-011 earliest departure improves conservative minimum bound independently of requested target',async()=>{
  const r=fixture();await overrides(r,{}, {c:{window:{departureNotBefore:time('06:10')}}})
  const ctx=await context(r),a=await solve(ctx),l=ctx.input.snapshot.legs[1].lengthKm
  const expected=600+l*3600/40+300
  assert(a.bounds.lowerSec<=expected);near(a.bounds.lowerSec,expected,.00051)
  near(a.bounds.upperSec,expected);assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
})
test('DY-012 restricted time-dependent fixture certifies 540 seconds by attained witness',async()=>{
  const r=fixture();r.planning.night={mode:'automatic',maxKmh:12};r.checkpoints[0].restDurationMinutes=0
  const s=(await modules)[4].capturePlanningSnapshot(r,'w',true)
  await overrides(r,{1:{bounds:{min:10,preferred:15,max:s.legs[1].lengthKm*15}}},{c:{window:{departureNotBefore:time('06:05')}}})
  const a=await solve(await context(r),{provider});near(a.bounds.upperSec,540);near(a.bounds.lowerSec,540,.00051)
  assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
})
test('DY-013 proof distinguishes absolute target contradiction with mandatory departure',async()=>{
  const r=fixture();r.timeLimitMinutes=10;r.planning.desiredBufferSec=0;await overrides(r,{}, {c:{window:{departureNotBefore:time('06:10')}}})
  const a=await solve(await context(r))
  assert.equal(a.status,'infeasible');assert.equal(a.proof,'absolute-target');assert.equal(a.best,null);assert.equal(a.fastest.status,'target-missed')
})
test('DY-014 desired-buffer-only contradiction retains hard-valid diagnostic witness',async()=>{
  const r=fixture();r.timeLimitMinutes=20;r.planning.desiredBufferSec=300
  await overrides(r,{}, {c:{window:{departureNotBefore:time('06:10')}}})
  const a=await solve(await context(r))
  assert.equal(a.status,'infeasible');assert.equal(a.proof,'desired-buffer');assert.equal(a.fastest.status,'buffer-missed')
  assert.equal(a.fastest.schedule.targetMet,true)
})
test('DY-015 no false proof when hard cap invalidates all sampled candidates',async()=>{
  const r=fixture();r.planning.night=night();r.planning.night.maxKmh=9;r.startTime='20:05'
  const a=await solve(await context(r),{provider,maxCandidates:12})
  assert.equal(a.status,'unknown');assert.equal(a.proof,null);assert.equal(a.best,null);assert(a.violated>0)
  assert.equal(a.bounds.minimumStatus,'lower-bound-only')
})
test('DY-016 missing zone provider is unresolved evidence, not proven infeasibility',async()=>{
  const r=fixture();r.planning.night=night()
  const a=await solve(await context(r),{maxCandidates:4})
  assert.equal(a.status,'unknown');assert.equal(a.fastest,null);assert(a.unresolved>0);assert.equal(a.proof,null)
})
test('DY-017 candidate budget retains verified incumbent and precise reservation count',async()=>{
  const r=fixture();r.timeLimitMinutes=12;r.planning.night=night()
  const a=await solve(await context(r),{provider,maxCandidates:2,maxWork:10000})
  good(a);assert(a.exhausted);assert.equal(a.attempted,2);assert.equal(a.movingWorkReserved,20000)
})
test('DY-018 aggregate simulator reservation prevents extra evaluation',async()=>{
  const r=fixture();r.timeLimitMinutes=12
  const a=await solve(await context(r),{maxWork:10000,maxTotalMovingWork:10001})
  assert.equal(a.attempted,2);assert.equal(a.movingWorkReserved,10001);assert.equal(a.status,'unknown');assert(a.exhausted);assert(a.unresolved>0)
})
test('DY-019 exhausted generation budget starts no simulator',async()=>{
  const a=await solve(await context(),{maxSearchWork:1})
  assert.equal(a.attempted,0);assert.equal(a.status,'unknown');assert(a.exhausted);assert.equal(a.movingWorkReserved,0)
})
test('DY-020 assess-only evaluates fixed original values once even under dynamic conditions',async()=>{
  const r=fixture();r.planning.strategy='assess-only';r.planning.night=night()
  const ctx=await context(r),a=await solve(ctx,{provider})
  assert.equal(a.status,'assessment');assert.equal(a.attempted,1);assert.deepEqual(a.best.candidate,ctx.preferred);assert.equal(a.applicable,false)
})
test('DY-021 cancellation during next candidate discards existing incumbent and certificate',async()=>{
  const r=fixture();r.planning.night=night();const ctx=await context(r),ac=new AbortController();let checks=0
  // Measure the bounded one-candidate execution. Cancellation is injected at a
  // signal polling point, independently of geographic cache hits or misses.
  const one=await solve(ctx,{maxCandidates:1,provider:{...provider},signal:{get aborted(){checks++;return false}}})
  assert.equal(one.verified,1)
  let remaining=checks
  const a=await solve(ctx,{provider:{...provider},signal:{get aborted(){if(remaining--<=0)ac.abort();return ac.signal.aborted}}})
  assert.equal(a.status,'cancelled');assert.equal(a.verified,1);assert.equal(a.best,null);assert.equal(a.fastest,null);assert.equal(a.bounds,null)
})
test('DY-022 cancellation before start and invalid budget/context fail closed',async()=>{
  const ctx=await context(),ac=new AbortController();ac.abort()
  assert.equal((await solve(ctx,{signal:ac.signal})).status,'cancelled')
  for(const opts of [{maxCandidates:0},{maxCandidates:129},{maxTotalMovingWork:0},{maxSearchWork:NaN},{maxWork:2000001}])assert.equal((await solve(ctx,opts)).status,'unresolved')
  assert.equal((await solve(structuredClone(ctx))).status,'unresolved')
})
test('DY-023 prefix transfer for departure latest preserves total, caps and Finish dwell',async()=>{
  const r=fixture();extraRest(r);await overrides(r,{}, {c:{window:{departureNotAfter:time('06:03')}}})
  const ctx=await context(r),a=await transfer(ctx,ctx.preferred,'c','departure-latest')
  assert(a);assert.equal(a.transferredSec,120);assert.deepEqual(a.candidate.restDurationsSec,{c:0,d:240,f:300})
  assert.equal((await verify(ctx,a.candidate)).status,'verified')
})
test('DY-024 arrival-deadline transfer excludes rest at arrival checkpoint from donor prefix',async()=>{
  const r=fixture();extraRest(r);await overrides(r,{}, {d:{window:{arrivalNotAfter:time('06:04')}}})
  const ctx=await context(r),a=await transfer(ctx,ctx.preferred,'d','arrival-deadline')
  assert(a);assert.equal(a.candidate.restDurationsSec.c,0);assert.equal(a.candidate.restDurationsSec.d,240);assert.equal(a.direction,'earlier')
})
test('DY-025 ineligible wait transfer from suffix to earlier eligible stop',async()=>{
  const r=fixture();extraRest(r);r.checkpoints.push({id:'s',type:'split',name:'Split',distanceKm:1.3,restDurationMinutes:0})
  await overrides(r,{}, {s:{window:{departureNotBefore:time('06:06')}}})
  const ctx=await context(r),a=await transfer(ctx,ctx.preferred,'s','waiting-ineligible')
  assert(a);assert.equal(a.direction,'later');assert.equal(a.candidate.restDurationsSec.c,240);assert.equal(a.candidate.restDurationsSec.d,0);assert.equal(a.candidate.restDurationsSec.s,0)
  assert.equal((await verify(ctx,a.candidate)).status,'verified')
})
test('DY-026 weighted recipients respect zero weights and redistribution caps',async()=>{
  const r=fixture();extraRest(r);r.checkpoints.push({id:'e',type:'rest',name:'Third',distanceKm:1.9,restDurationMinutes:2})
  r.planning.restAllocation='explicit-weights'
  await overrides(r,{}, {c:{window:{departureNotAfter:time('06:03')}},d:{allocationWeight:1,bounds:{min:0,preferred:120,max:150}},e:{allocationWeight:0}})
  const ctx=await context(r),a=await transfer(ctx,ctx.preferred,'c','departure-latest')
  assert(a);assert.equal(a.transferredSec,30);assert.equal(a.candidate.restDurationsSec.c,90);assert.equal(a.candidate.restDurationsSec.d,150);assert.equal(a.candidate.restDurationsSec.e,120)
})
test('DY-027 locked and frozen values cannot be transferred',async()=>{
  const r=fixture();extraRest(r);await overrides(r,{}, {c:{lockedValue:120,window:{departureNotAfter:time('06:03')}}})
  const ctx=await context(r);assert.equal(await transfer(ctx,ctx.preferred,'c','departure-latest'),null)
  const r2=fixture();extraRest(r2);r2.planning.strategy='speed-only';await overrides(r2,{}, {c:{window:{departureNotAfter:time('06:03')}}})
  const ctx2=await context(r2);assert.equal(await transfer(ctx2,ctx2.preferred,'c','departure-latest'),null)
})
test('DY-028 directed transfer generation is deterministic immutable and cannot bypass verification',async()=>{
  const r=fixture();extraRest(r);await overrides(r,{}, {c:{window:{departureNotAfter:time('06:01')}}})
  const ctx=await context(r),a=await transfer(ctx,ctx.preferred,'c','departure-latest'),b=await transfer(ctx,ctx.preferred,'c','departure-latest')
  assert.deepEqual(a,b);assert(Object.isFrozen(a.candidate.restDurationsSec));assert.equal(ctx.preferred.restDurationsSec.c,120)
  assert.equal((await verify(ctx,a.candidate)).status,'violated')
})
test('DY-029 window-directed search finds transferred rest and records its provenance',async()=>{
  const r=fixture();extraRest(r);r.planning.strategy='rest-only'
  await overrides(r,{}, {c:{window:{departureNotAfter:time('06:03')}},d:{bounds:{min:0,preferred:240,max:600}}})
  const ctx=await context(r),a=await solve(ctx),b=good(a)
  assert.equal(a.bestOrigin.kind,'window-redistribution');assert.equal(a.bestOrigin.checkpointId,'c')
  assert(b.schedule.restSec>300);assert(b.candidate.restDurationsSec.c<=30.00001);assert.equal(b.candidate.restDurationsSec.f,300)
})
test('DY-030 independent finite-domain counterexample verifies slower first leg can be only witness',async()=>{
  const r=fixture();r.startTime='05:54';r.planning.night=night();r.planning.strategy='speed-only';r.checkpoints[1].restDurationMinutes=0;r.checkpoints[1].distanceKm=1.02
  await overrides(r,{1:{lockedValue:24}})
  const ctx=await context(r),valid=[]
  for(const v of [10,12,24,40]){
    const c=structuredClone(ctx.preferred);c.nominalSpeedsKmh[first(ctx)]=v
    const a=await verify(ctx,c,{provider});if(a.status==='verified')valid.push(v)
  }
  assert.deepEqual(valid,[10]);good(await solve(ctx,{provider}))
})
test('DY-031 bounded search deterministic, immutable, independently re-verifiable',async()=>{
  const r=fixture();r.timeLimitMinutes=12;r.planning.terrain=terrain()
  const before=JSON.stringify(r),ctx=await context(r),a=await solve(ctx),b=await solve(ctx)
  assert.deepEqual(a,b);assert.equal(JSON.stringify(r),before);assert(Object.isFrozen(a));assert(Object.isFrozen(a.bounds))
  const w=good(a);assert.deepEqual(await verify(ctx,w.candidate),w)
})
test('DY-032 mandatory departure proof accounts for millisecond rounding and actual geometry',async()=>{
  const r=fixture();await overrides(r,{}, {c:{window:{departureNotBefore:time('06:10')}}})
  const ctx=await context(r),lower=(await modules)[3].dynamicDurationLowerBound(ctx.input),expected=600+ctx.input.snapshot.legs[1].lengthKm*90+300
  assert(lower<expected);near(lower,expected,.00051);assert.notEqual(ctx.input.snapshot.targetDistanceKm,ctx.input.snapshot.geometry.lengthKm)
})
test('DY-033 no fabricated minimum when night cap makes relaxed speed bound unattainable',async()=>{
  const r=fixture();r.startTime='20:05';r.planning.night=night()
  const a=await solve(await context(r),{provider});good(a)
  assert.equal(a.bounds.minimumStatus,'bounded');assert(a.bounds.gapSec>100)
})
test('DY-034 restored direct static-style schedule also supported without pending constraints',async()=>{
  const r=fixture();r.timeLimitMinutes=12
  const a=await solve(await context(r));good(a);assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
})
test('DY-035 actual nighttime cap fixture independently attains the 540-second relaxed minimum',async()=>{
  const r=fixture();r.planning.night={mode:'automatic',maxKmh:12};r.planning.startZoneId='Etc/UTC';r.startTime='00:00'
  r.coordinates=[[0,0],[1.8/111.1950802335,0]];r.elevations=[0,0];r.checkpoints=[r.checkpoints[0]];r.checkpoints[0].restDurationMinutes=0
  r.planning.speedBoundsKmh={min:8,preferred:10,max:12}
  const a=await solve(await context(r));good(a)
  near(a.bounds.upperSec,540,.00001);near(a.bounds.lowerSec,540,.00001)
  assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
  assert(parts(a.fastest).every(x=>x.daylight==='night'&&x.speedKmh===12))
})
test('DY-036 window transfer rejects missing matching constraint, malformed direction and cancellation',async()=>{
  const r=fixture();extraRest(r);await overrides(r,{}, {c:{window:{departureNotAfter:time('06:03')}}})
  const ctx=await context(r),ac=new AbortController();ac.abort()
  assert.equal(await transfer(ctx,ctx.preferred,'c','arrival-deadline'),null)
  assert.equal(await transfer(ctx,ctx.preferred,'c','invalid'),null)
  assert.equal(await transfer(ctx,ctx.preferred,'c','departure-latest',1,ac.signal),null)
  assert.equal(await transfer(ctx,ctx.preferred,'c','departure-latest',NaN),null)
})
test('DY-037 bound alone cannot declare infeasibility at the earliest valid completion boundary',async()=>{
  const r=fixture();r.planning.desiredBufferSec=0
  await overrides(r,{}, {c:{window:{departureNotBefore:time('06:10')}}})
  let ctx=await context(r)
  r.timeLimitMinutes=(600+ctx.input.snapshot.legs[1].lengthKm*90+300)/60
  ctx=await context(r);const a=await solve(ctx)
  assert.notEqual(a.status,'infeasible');assert.equal(a.proof,null)
})
test('DY-038 total generation and candidate evaluation counters stay within configured ceilings',async()=>{
  const r=fixture();r.startTime='20:05';r.planning.night=night();r.planning.night.maxKmh=9
  const a=await solve(await context(r),{provider,maxCandidates:7,maxWork:1000,maxTotalMovingWork:6500,maxSearchWork:150})
  assert(a.attempted<=7);assert(a.searchWorkUsed<=150);assert(a.movingWorkReserved<=6500)
  assert.equal(a.attempted,a.verified+a.violated+a.unresolved);assert.equal(a.status,'unknown')
})
