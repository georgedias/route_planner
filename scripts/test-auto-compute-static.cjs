/**
 * Verifies the static search with analytic duration bounds, independent finite
 * candidate oracles, exact locks, strategy isolation and bounded failure paths.
 * No dynamic or production performance qualification is inferred.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const modules=Promise.all([
  import('../apps/web/src/services/planning/scheduleInput.ts'),
  import('../apps/web/src/services/planning/preferenceObjective.ts'),
  import('../apps/web/src/services/planning/staticOptimization.ts'),
  import('../apps/web/src/services/planning/durationBounds.ts'),
  import('../apps/web/src/services/planning/routeSnapshot.ts'),
  import('../apps/web/src/services/planning/autoComputeEngine.ts')
])
const fixture=()=>({
  id:'r',name:'Static fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],
  distanceKm:99,targetDistanceKm:3,timeLimitMinutes:12,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',
  startDate:'2026-06-21',startTime:'06:00',
  checkpoints:[{id:'f',name:'Finish',type:'finish',distanceKm:3,restDurationMinutes:5},{id:'c',name:'Rest',type:'rest',distanceKm:1,averageSpeedKmh:20,restDurationMinutes:2}],
  planning:{schemaVersion:1,strategy:'balanced',desiredBufferSec:30,startZoneId:'America/Chicago',
    speedBoundsKmh:{min:10,preferred:24,max:40},restBoundsSec:{min:0,preferred:120,max:3600},
    speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
})
async function context(r=fixture()){
  const [n,p]=await modules,a=n.normalizeScheduleInput(r,'w',true)
  assert.equal(a.status,'ready',JSON.stringify(a));const b=p.createPreferenceContext(a.input)
  assert.equal(b.status,'ready',JSON.stringify(b));return b.context
}
const solve=async(ctx,opts)=>(await modules)[2].optimizeStaticSchedule(ctx,opts)
const near=(a,b,t=1e-6)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`)
const verified=a=>{assert.equal(a.status,'best-verified',JSON.stringify(a.diagnostics));assert.equal(a.best.status,'verified');assert(a.best.schedule.targetMet);assert(a.best.schedule.desiredBufferMet);assert.equal(a.applicable,false);return a.best}
const first=ctx=>ctx.input.snapshot.legs[0].id
async function overrides(r,legs={},rests={}){
  const s=(await modules)[4].capturePlanningSnapshot(r,'w',true)
  for(const [j,v] of Object.entries(legs)){const l=s.legs[j];r.planning.speedOverridesByLegId[l.id]={occurrenceKey:l.occurrenceKey,...v}}
  for(const [id,v] of Object.entries(rests)){const c=s.checkpoints.find(c=>c.id===id);r.planning.restOverridesByCheckpointId[id]={occurrenceKey:c.occurrenceKey,...v}}
  return r
}
test('ST-001 feasible preferences retained exactly, while fastest witness establishes duration bound',async()=>{
  const r=fixture();r.timeLimitMinutes=120
  const ctx=await context(r),a=await solve(ctx),b=verified(a)
  assert.deepEqual(b.candidate,ctx.preferred);assert.equal(b.rank.score,0);assert.equal(a.preferenceStatus,'zero-deviation')
  assert.equal(a.attempted,2);assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
})
test('ST-002 analytic minimum uses actual geometry not independently set target distance',async()=>{
  const ctx=await context(),a=await solve(ctx)
  const expected=ctx.input.snapshot.geometry.lengthKm/40*3600+300
  assert(a.bounds.lowerSec<=expected);near(a.bounds.lowerSec,expected)
  near(a.bounds.upperSec,expected);assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
  assert.equal(a.fastest.schedule.targetDistanceKm,3);assert.notEqual(a.fastest.schedule.actualDistanceKm,3)
})
test('ST-003 known analytic 770-second static fixture, two 360-second legs and 50-second dwell',async()=>{
  const r=fixture();r.timeLimitMinutes=60;r.planning.speedBoundsKmh={min:1,preferred:5,max:20}
  r.checkpoints[0].restDurationMinutes=50/60
  const s=(await modules)[4].capturePlanningSnapshot(r,'w',true)
  await overrides(r,{0:{bounds:{min:1,preferred:5,max:s.legs[0].lengthKm*10}},1:{bounds:{min:1,preferred:5,max:s.legs[1].lengthKm*10}}})
  const a=await solve(await context(r))
  near(a.bounds.upperSec,770);near(a.bounds.lowerSec,770);assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
})
test('ST-004 speed-only refinement preserves all current stop durations',async()=>{
  const r=fixture();r.planning.strategy='speed-only';r.timeLimitMinutes=12.5
  const ctx=await context(r),a=await solve(ctx),b=verified(a)
  assert.deepEqual(b.candidate.restDurationsSec,ctx.preferred.restDurationsSec)
  assert(b.candidate.nominalSpeedsKmh[first(ctx)]>24);assert(b.rank.score<a.fastest.rank.score)
  near(b.schedule.elapsedSec,720,.002)
})
test('ST-005 rest-only preserves original segment speeds and uses proportional rest budget',async()=>{
  const r=fixture();r.planning.strategy='rest-only';r.timeLimitMinutes=13
  const ctx=await context(r),b=verified(await solve(ctx))
  assert.deepEqual(b.candidate.nominalSpeedsKmh,ctx.preferred.nominalSpeedsKmh)
  assert(b.candidate.restDurationsSec.c<120);assert.equal(b.candidate.restDurationsSec.f,300)
  near(b.schedule.elapsedSec,750,.002)
})
test('ST-006 balanced search improves over fastest extreme without changing locks',async()=>{
  const r=fixture();await overrides(r,{0:{lockedValue:20}})
  r.timeLimitMinutes=13.5
  const ctx=await context(r),a=await solve(ctx),b=verified(a)
  assert.equal(b.candidate.nominalSpeedsKmh[first(ctx)],20)
  assert(b.rank.score<a.fastest.rank.score);assert.equal(a.preferenceStatus,'best-verified')
})
test('ST-007 locked rest and Finish dwell remain exact',async()=>{
  const r=fixture();r.timeLimitMinutes=15;await overrides(r,{}, {c:{lockedValue:71.125}})
  const a=await solve(await context(r));assert.equal(verified(a).candidate.restDurationsSec.c,71.125)
  assert.equal(a.fastest.candidate.restDurationsSec.c,71.125);assert.equal(a.fastest.candidate.restDurationsSec.f,300)
})
test('ST-008 actual time limit contradiction proven independently of candidate fitness',async()=>{
  const r=fixture();r.timeLimitMinutes=7;r.planning.desiredBufferSec=0
  const a=await solve(await context(r))
  assert.equal(a.status,'infeasible');assert.equal(a.proof,'absolute-target');assert.equal(a.best,null)
  assert.equal(a.fastest.status,'target-missed');assert(a.bounds.lowerSec>420)
})
test('ST-009 desired buffer contradiction distinct from absolute target',async()=>{
  const r=fixture();r.timeLimitMinutes=10;r.planning.desiredBufferSec=130
  const a=await solve(await context(r))
  assert.equal(a.status,'infeasible');assert.equal(a.proof,'desired-buffer')
  assert.equal(a.fastest.status,'buffer-missed');assert(a.fastest.schedule.targetMet)
})
test('ST-010 insufficient candidate budget with preferred miss is unknown rather than infeasible',async()=>{
  const a=await solve(await context(),{maxCandidates:1})
  assert.equal(a.status,'unknown');assert.equal(a.attempted,1);assert(a.exhausted);assert.equal(a.proof,null)
  assert.equal(a.best,null);assert.equal(a.fastest.status,'target-missed')
})
test('ST-011 budget-limited feasible incumbent retained without global preference claim',async()=>{
  const a=await solve(await context(),{maxCandidates:2})
  verified(a);assert(a.exhausted);assert.equal(a.preferenceStatus,'best-verified');assert.equal(a.attempted,2)
})
test('ST-012 exhausted simulator work without witness remains unknown',async()=>{
  const a=await solve(await context(),{maxWork:1})
  assert.equal(a.status,'unknown');assert.equal(a.fastest,null);assert.equal(a.bounds.upperSec,null)
  assert.equal(a.bounds.minimumStatus,'lower-bound-only');assert(a.exhausted)
})
test('ST-013 provable lower-bound contradiction survives evaluator exhaustion, no fabricated minimum',async()=>{
  const r=fixture();r.timeLimitMinutes=1;r.planning.desiredBufferSec=0
  const a=await solve(await context(r),{maxWork:1})
  assert.equal(a.status,'infeasible');assert.equal(a.proof,'absolute-target');assert.equal(a.bounds.minimumStatus,'lower-bound-only')
})
test('ST-014 search-generation work is independently bounded',async()=>{
  const a=await solve(await context(),{maxSearchWork:1})
  assert.equal(a.attempted,0);assert.equal(a.status,'unknown');assert(a.exhausted)
})
test('ST-015 assessment returns only fixed current schedule and never proposes changes',async()=>{
  const r=fixture();r.planning.strategy='assess-only'
  const ctx=await context(r),a=await solve(ctx)
  assert.equal(a.status,'assessment');assert.equal(a.attempted,1);assert.equal(a.verified,0);assert.deepEqual(a.best.candidate,ctx.preferred);assert.equal(a.applicable,false)
})
test('ST-016 dynamic nighttime refuses static monotonic search',async()=>{
  const r=fixture();r.planning.night={mode:'automatic',maxKmh:15}
  const a=await solve(await context(r));assert.equal(a.status,'unsupported');assert.equal(a.attempted,0);assert.equal(a.proof,null)
})
test('ST-017 fixed local nighttime also refuses static search',async()=>{
  const r=fixture();r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  assert.equal((await solve(await context(r))).status,'unsupported')
})
test('ST-018 terrain-enabled search deferred rather than assuming nominal speed',async()=>{
  const r=fixture();r.planning.terrain={enabled:true,uphillFactor:.8,flatFactor:1,downhillFactor:1.2,uphillGrade:.02,downhillGrade:-.02,minimumCoverage:.9}
  assert.equal((await solve(await context(r))).status,'unsupported')
})
test('ST-019 intermediate window refuses static no-window search',async()=>{
  const r=fixture();await overrides(r,{}, {c:{window:{arrivalNotAfter:{localDate:'2026-06-21',localTime:'06:02',zoneId:'America/Chicago'}}}})
  assert.equal((await solve(await context(r))).status,'unsupported')
})
test('ST-020 forged context and invalid budgets rejected',async()=>{
  const ctx=await context()
  assert.equal((await solve(structuredClone(ctx))).status,'unresolved')
  for(const opts of [{maxCandidates:0},{maxCandidates:65},{maxCandidates:1.5},{maxSearchWork:Infinity},{maxWork:0}])assert.equal((await solve(ctx,opts)).status,'unresolved')
})
test('ST-021 pre-aborted computation publishes no witness or proof',async()=>{
  const ac=new AbortController();ac.abort()
  const a=await solve(await context(),{signal:ac.signal});assert.equal(a.status,'cancelled');assert.equal(a.best,null);assert.equal(a.bounds,null);assert.equal(a.proof,null)
})
test('ST-022 deterministic repeat and immutable results/input',async()=>{
  const r=fixture(),before=JSON.stringify(r),ctx=await context(r)
  const a=await solve(ctx),b=await solve(ctx);assert.deepEqual(a,b);assert.equal(JSON.stringify(r),before)
  assert(Object.isFrozen(a));assert(Object.isFrozen(a.best.candidate.nominalSpeedsKmh));assert(Object.isFrozen(a.bounds))
})
test('ST-023 zero-length leg keeps exact original speed',async()=>{
  const r=fixture();r.checkpoints[1].distanceKm=0;r.timeLimitMinutes=20
  const ctx=await context(r),a=await solve(ctx)
  assert.equal(a.fastest.candidate.nominalSpeedsKmh[first(ctx)],ctx.input.snapshot.legs[0].originalKmh);assert.equal(a.fastest.schedule.legs[0].movingSec,0)
})
test('ST-024 multi-stop proportional allocation and fixed minimums retained',async()=>{
  const r=fixture();r.planning.strategy='rest-only';r.timeLimitMinutes=16
  r.checkpoints.splice(1,0,{id:'b',type:'rest',name:'Second rest',distanceKm:1.5,restDurationMinutes:2})
  await overrides(r,{}, {c:{bounds:{min:10,preferred:100,max:300}},b:{bounds:{min:20,preferred:200,max:500}}})
  const a=await solve(await context(r)),b=verified(a),v=b.candidate.restDurationsSec
  near(v.b-20,2*(v.c-10));assert.equal(v.f,300)
})
test('ST-025 explicit zero weight receives only minimum when rest budget adjusted',async()=>{
  const r=fixture();r.planning.strategy='rest-only';r.timeLimitMinutes=13;r.planning.restAllocation='explicit-weights'
  await overrides(r,{}, {c:{allocationWeight:0,bounds:{min:15,preferred:120,max:300}}})
  const a=await solve(await context(r));assert.equal(verified(a).candidate.restDurationsSec.c,15)
})
test('ST-026 independent finite-grid fastest oracle agrees with analytic bound and verified witness',async()=>{
  const ctx=await context(),a=await solve(ctx),legs=ctx.input.snapshot.legs
  let min=Infinity
  for(const x of [10,24,40])for(const y of [10,24,40])for(const r of [0,60,120]){
    min=Math.min(min,legs[0].lengthKm*3600/x+legs[1].lengthKm*3600/y+r+300)
  }
  near(a.bounds.upperSec,min);assert(a.bounds.lowerSec<=min);assert.equal(a.bounds.minimumStatus,'certified-within-tolerance')
})
test('ST-027 lower bound ignores dynamic cap and windows, not a dynamic certificate',async()=>{
  const r=fixture();r.planning.night={mode:'automatic',maxKmh:12}
  const ctx=await context(r),bounds=(await modules)[3]
  const l=bounds.relaxedDurationLowerBound(ctx.input)
  near(l,ctx.input.snapshot.geometry.lengthKm*3600/40+300)
  assert.equal((await solve(ctx)).bounds,null)
})
test('ST-028 no strict contradiction from a bound equal to the exact objective boundary',async()=>{
  const r=fixture(),ctx=await context(r),min=ctx.input.snapshot.geometry.lengthKm/40*3600+300
  r.timeLimitMinutes=min/60;r.planning.desiredBufferSec=0
  const a=await solve(await context(r));assert.notEqual(a.status,'infeasible');assert.equal(a.proof,null)
})
test('ST-029 preferred-rest speed fit never increases rest or modifies a frozen speed',async()=>{
  const r=fixture();r.planning.strategy='speed-only';r.timeLimitMinutes=14;await overrides(r,{0:{lockedValue:22}})
  const ctx=await context(r),b=verified(await solve(ctx));assert.equal(b.candidate.nominalSpeedsKmh[first(ctx)],22)
  assert.deepEqual(b.candidate.restDurationsSec,ctx.preferred.restDurationsSec)
})
test('ST-030 selected candidate re-verifies independently using complete simulator',async()=>{
  const ctx=await context(),a=await solve(ctx),b=verified(a),e=(await modules)[5]
  const checked=e.evaluateOptimizationCandidate(ctx,b.candidate)
  assert.deepEqual(checked,b)
})
