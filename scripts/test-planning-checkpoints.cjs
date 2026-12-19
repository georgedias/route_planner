/**
 * Verifies complete candidate schedule evaluation: UTC checkpoint windows,
 * rest preservation, eligible waiting, and downstream moving constraints.
 * Independent arithmetic checks elapsed = moving + rest + wait and exact UTC boundaries.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const input=import('../apps/web/src/services/planning/scheduleInput.ts')
const sim=import('../apps/web/src/services/planning/scheduleSimulator.ts')
const snap=import('../apps/web/src/services/planning/routeSnapshot.ts')
const windowEvaluator=import('../apps/web/src/services/planning/checkpointWindow.ts')
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`)
const fixture=()=>({
  id:'r',name:'Window fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],
  distanceKm:99,targetDistanceKm:3,timeLimitMinutes:60,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',
  startDate:'2026-06-21',startTime:'06:00',
  checkpoints:[{id:'f',name:'Finish',type:'finish',distanceKm:3,restDurationMinutes:5},{id:'c',name:'Rest',type:'rest',distanceKm:1,averageSpeedKmh:20,restDurationMinutes:2}],
  planning:{schemaVersion:1,strategy:'balanced',desiredBufferSec:600,startZoneId:'America/Chicago',
    speedBoundsKmh:{min:10,preferred:24,max:40},restBoundsSec:{min:0,preferred:120,max:1800},
    speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
})
const time=(localTime,zoneId='America/Chicago',localDate='2026-06-21',fold)=>({localDate,localTime,zoneId,...(fold?{fold}:{})})
const provider={dataVersion:'fixture',license:'fixture',loadedBytes:0,loadedZones:1,lookup:()=>['America/Chicago'],
  inspectGeodesicSegment:()=>({status:'constant',zoneId:'America/Chicago'})}
const norm=async r=>(await input).normalizeScheduleInput(r,'w',true)
const ready=async r=>{const n=await norm(r);assert.equal(n.status,'ready',JSON.stringify(n));return n.input}
async function override(r,id,fields){
  const s=(await snap).capturePlanningSnapshot(r,'w',true)
  const ck=s.checkpoints.find(x=>x.id===id)
  r.planning.restOverridesByCheckpointId[id]={occurrenceKey:ck.occurrenceKey,...fields}
  return r
}
async function run(r=fixture(),options={},makeCandidate){
  const i=await ready(r),m=await sim,c=makeCandidate?makeCandidate(m,i):m.createPreferredCandidate(i)
  return m.evaluateCompleteSchedule(i,c,options)
}
async function good(...args){
  const a=await run(...args);assert.equal(a.status,'evaluated',JSON.stringify(a));assert.equal(a.applicable,false);assert.deepEqual(a.pendingConstraints,[])
  check(a.schedule);return a.schedule
}
function check(s){
  near(s.elapsedSec,s.movingSec+s.restSec+s.waitSec,1e-7)
  near(s.stoppedSec,s.restSec+s.waitSec,1e-7)
  near(s.daylight.dayMovingSec+s.daylight.nightMovingSec+s.daylight.unknownMovingSec,s.movingSec,1e-7)
  near(s.daylight.dayKm+s.daylight.nightKm+s.daylight.unknownKm,s.actualDistanceKm,1e-7)
  near(s.checkpoints.reduce((sum,c)=>sum+c.waitSec,0),s.waitSec,1e-7)
  near(s.checkpoints.reduce((sum,c)=>sum+c.restSec,0),s.restSec,1e-7)
  near((s.completionMs-s.startMs)/1000,s.elapsedSec,.00051)
  for(let j=0;j<s.legs.length;j++){
    const c=s.checkpoints[j],l=s.legs[j]
    assert.equal(l.endsMs,c.arrivalMs)
    near((c.departureMs-c.arrivalMs)/1000,c.restSec+c.waitSec,.00101)
    if(j>0)assert.equal(l.beginsMs,s.checkpoints[j-1].departureMs)
  }
  assert.equal(s.checkpoints.at(-1).arrivalMs,s.finishArrivalMs)
  assert.equal(s.checkpoints.at(-1).departureMs,s.completionMs)
}
function violation(a,code,id='c'){
  assert.equal(a.status,'violated',JSON.stringify(a));assert.equal(a.applicable,false);assert.equal(a.schedule,undefined)
  assert.equal(a.diagnostics[0].code,code);assert.equal(a.diagnostics[0].checkpointId,id)
}
test('CW-001 complete evaluator preserves moving-only arithmetic when no windows',async()=>{
  const r=fixture(),i=await ready(r),m=await sim,c=m.createPreferredCandidate(i)
  const a=m.evaluateCompleteSchedule(i,c),b=m.evaluateConstrainedSchedule(i,c)
  assert.equal(a.status,'evaluated');assert.equal(b.status,'evaluated')
  assert.equal(a.schedule.algorithmVersion,'schedule-complete-v3')
  assert.deepEqual({...a.schedule,algorithmVersion:b.schedule.algorithmVersion},b.schedule)
  check(a.schedule)
})
test('CW-002 exact arrival deadline and departure window boundaries are inclusive',async()=>{
  const r=fixture();r.checkpoints[1].distanceKm=0
  await override(r,'c',{window:{arrivalNotAfter:time('06:00'),departureNotBefore:time('06:02'),departureNotAfter:time('06:02')}})
  const s=await good(r);assert.equal(s.checkpoints[0].arrivalMs,s.startMs);assert.equal(s.checkpoints[0].departureMs,s.startMs+120000);assert.equal(s.waitSec,0)
})
test('CW-003 late arrival rejects candidate even when latest departure is later',async()=>{
  const r=await override(fixture(),'c',{window:{arrivalNotAfter:time('06:02'),departureNotAfter:time('06:30')}})
  violation(await run(r),'arrival-deadline')
})
test('CW-004 earliest departure waits after rest, not instead of rest',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotBefore:time('06:05')}})
  const s=await good(r);assert.equal(s.checkpoints[0].restSec,120);near(s.checkpoints[0].waitSec,30)
  assert.equal(s.checkpoints[0].departureMs,s.startMs+300000);assert.equal(s.legs[1].beginsMs,s.startMs+300000)
})
test('CW-005 already sufficient rest requires no additional waiting',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotBefore:time('06:04')}})
  const s=await good(r);assert.equal(s.waitSec,0);assert.equal(s.checkpoints[0].departureMs,s.startMs+270000)
})
test('CW-006 departure latest includes full rest duration',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotAfter:time('06:04')}})
  violation(await run(r),'departure-latest')
})
test('CW-007 earliest/latest exact same time with waiting is legal',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotBefore:time('06:05'),departureNotAfter:time('06:05')}})
  const s=await good(r);near(s.waitSec,30);assert.equal(s.checkpoints[0].departureMs,s.startMs+300000)
})
test('CW-008 conflicting earliest and latest are rejected during normalization',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotBefore:time('06:06'),departureNotAfter:time('06:05')}})
  const a=await norm(r);assert.equal(a.status,'unresolved');assert.equal(a.diagnostics[0].code,'checkpoint-clock')
})
test('CW-009 split checkpoint can enforce a deadline but cannot add waiting',async()=>{
  const r=fixture();r.checkpoints[1].type='split'
  await override(r,'c',{window:{departureNotBefore:time('06:05')}})
  violation(await run(r),'waiting-ineligible')
  await override(r,'c',{window:{arrivalNotAfter:time('06:03'),departureNotBefore:time('06:04')}})
  assert.equal((await good(r)).waitSec,0)
})
test('CW-010 aid station eligible for required waiting',async()=>{
  const r=fixture();r.checkpoints[1].type='aid_station'
  await override(r,'c',{window:{departureNotBefore:time('06:05')}})
  near((await good(r)).waitSec,30)
})
test('CW-011 locked rest exact with extra wait even above rest maximum',async()=>{
  const r=await override(fixture(),'c',{lockedValue:60,bounds:{min:0,preferred:60,max:120},window:{departureNotBefore:time('06:10')}})
  const s=await good(r);assert.equal(s.checkpoints[0].restLocked,true);assert.equal(s.checkpoints[0].restSec,60);near(s.waitSec,390)
})
test('CW-012 zero-distance checkpoint retains rest and wait; Finish dwell unchanged',async()=>{
  const r=fixture();r.checkpoints[1].distanceKm=0
  await override(r,'c',{window:{departureNotBefore:time('06:10')}})
  const s=await good(r);assert.equal(s.legs[0].movingSec,0);assert.equal(s.legs[0].effectiveKmh,null);near(s.waitSec,480)
  assert.equal(s.checkpoints.at(-1).restSec,300);assert.equal(s.checkpoints.at(-1).waitSec,0)
  assert.equal(s.completionMs-s.finishArrivalMs,300000)
})
test('CW-013 earliest departure at different zone compares absolute time',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotBefore:time('05:05','America/Denver')}})
  near((await good(r)).waitSec,30)
})
test('CW-014 midnight rollover resolves next-date window without wrapping',async()=>{
  const r=fixture();r.startTime='23:55'
  await override(r,'c',{window:{departureNotBefore:time('00:05','America/Chicago','2026-06-22')}})
  const s=await good(r);near(s.waitSec,330);assert.equal(s.checkpoints[0].departureMs,s.startMs+600000)
})
test('CW-015 fall-back fold choice uses UTC elapsed time',async()=>{
  const r=fixture();r.startDate='2026-11-01';r.startTime='01:15';r.planning.startFold='earlier';r.checkpoints[1].distanceKm=0
  await override(r,'c',{window:{departureNotBefore:time('01:15','America/Chicago','2026-11-01','later')}})
  const s=await good(r);near(s.waitSec,3480);assert.equal(s.checkpoints[0].departureMs-s.startMs,3600000)
})
test('CW-016 nonexistent spring-forward window and unresolved fold rejected',async()=>{
  const r=fixture()
  for(const t of [time('02:30','America/Chicago','2026-03-08'),time('01:30','America/Chicago','2026-11-01')]){
    await override(r,'c',{window:{departureNotBefore:t}})
    const a=await norm(r);assert.equal(a.status,'unresolved');assert.equal(a.diagnostics[0].code,'checkpoint-clock')
  }
})
test('CW-017 fixed-local night begins during wait and slows subsequent traversal',async()=>{
  const r=fixture();r.startTime='19:50';r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  await override(r,'c',{window:{departureNotBefore:time('20:05')}})
  const s=await good(r,{provider})
  assert(s.legs[0].sublegs.every(x=>x.daylight==='day'&&x.speedKmh===24))
  assert(s.legs[1].sublegs.every(x=>x.daylight==='night'&&x.speedKmh===12))
  near(s.waitSec,630)
})
test('CW-018 sunrise during waiting restores daytime speed',async()=>{
  const r=fixture();r.startTime='05:50';r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  await override(r,'c',{window:{departureNotBefore:time('06:05')}})
  const s=await good(r,{provider})
  assert(s.legs[0].sublegs.every(x=>x.daylight==='night'&&x.speedKmh===12))
  assert(s.legs[1].sublegs.every(x=>x.daylight==='day'&&x.speedKmh===24))
  near(s.waitSec,480)
})
test('CW-019 automatic solar sunset during wait affects subsequent moving cap',async()=>{
  const r=fixture();r.startTime='17:50';r.planning.startZoneId='Etc/UTC';r.planning.night={mode:'automatic',maxKmh:12}
  await override(r,'c',{window:{departureNotBefore:time('18:15','Etc/UTC')}})
  const s=await good(r)
  assert(s.legs[0].sublegs.every(x=>x.daylight==='day'&&x.speedKmh===24))
  assert(s.legs[1].sublegs.every(x=>x.daylight==='night'&&x.speedKmh===12))
})
test('CW-020 post-wait locked speed conflict fails the candidate; no automatic reduction',async()=>{
  const r=fixture();r.startTime='19:50';r.planning.strategy='rest-only';r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  await override(r,'c',{window:{departureNotBefore:time('20:05')}})
  const a=await run(r,{provider});assert.equal(a.status,'violated');assert.equal(a.diagnostics[0].code,'night-cap');assert.equal(a.schedule,undefined)
})
test('CW-021 downstream arrival deadline accounts for prior waiting',async()=>{
  const r=fixture();r.checkpoints.push({id:'d',name:'Second',type:'split',distanceKm:1.8,restDurationMinutes:0})
  await override(r,'c',{window:{departureNotBefore:time('06:10')}})
  await override(r,'d',{window:{arrivalNotAfter:time('06:11')}})
  violation(await run(r),'arrival-deadline','d')
})
test('CW-022 distinct checkpoints at identical occurrence account for waiting in order',async()=>{
  const r=fixture();r.checkpoints.push({id:'d',name:'Second rest',type:'rest',distanceKm:1,restDurationMinutes:2})
  await override(r,'c',{window:{departureNotBefore:time('06:05')}})
  await override(r,'d',{window:{departureNotBefore:time('06:10')}})
  const s=await good(r);assert.equal(s.legs[1].movingSec,0);near(s.waitSec,210);assert.equal(s.checkpoints[1].departureMs,s.startMs+600000)
})
test('CW-023 target and desired-buffer deficits include waiting and Finish dwell',async()=>{
  const r=fixture();r.timeLimitMinutes=20;r.planning.desiredBufferSec=600
  await override(r,'c',{window:{departureNotBefore:time('06:10')}})
  let s=await good(r);assert(s.targetMet);assert(!s.desiredBufferMet);near(s.bufferShortfallSec,600-s.remainingSec)
  r.timeLimitMinutes=12;r.planning.desiredBufferSec=0
  s=await good(r);assert(!s.targetMet);near(s.targetOverrunSec,-s.remainingSec)
})
test('CW-024 wait exceeding bounded schedule horizon fails closed',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotBefore:time('06:00','America/Chicago','2026-07-06')}})
  const a=await run(r);assert.equal(a.status,'unresolved');assert.equal(a.diagnostics[0].code,'horizon');assert.equal(a.schedule,undefined)
})
test('CW-025 assess-only and speed-only preserve original rests; waiting is separate',async()=>{
  for(const strategy of ['assess-only','speed-only']){
    const r=fixture();r.planning.strategy=strategy
    await override(r,'c',{window:{departureNotBefore:time('06:10')}})
    const s=await good(r);assert.equal(s.checkpoints[0].restSec,120);near(s.waitSec,330)
  }
})
test('CW-026 fractional elapsed waiting avoids millisecond rounding accumulation',async()=>{
  const r=fixture();r.planning.restBoundsSec.preferred=120.0004
  await override(r,'c',{window:{departureNotBefore:time('06:05')}})
  const s=await good(r);near(s.waitSec,29.9996,1e-9);assert.equal(s.checkpoints[0].departureMs,s.startMs+300000)
})
test('CW-027 deadline equality and one millisecond violation verified directly in UTC',async()=>{
  const {evaluateCheckpointWindow:e}=await windowEvaluator
  const start=1782039600000
  const deadline=start+1000
  assert.equal(e({arrivalNotAfterMs:deadline},true,start,deadline,deadline,1).status,'evaluated')
  assert.equal(e({arrivalNotAfterMs:deadline},true,start,deadline+1,deadline+1,1.001).code,'arrival-deadline')
  assert.equal(e({departureNotAfterMs:deadline},true,start,start,deadline+1,1.001).code,'departure-latest')
  near(e({departureNotBeforeMs:deadline},true,start,start,deadline-1,.999).waitSec,.001,1e-12)
})
test('CW-028 invalid timestamps, bounds, or fabricated schedules fail closed',async()=>{
  const {evaluateCheckpointWindow:e}=await windowEvaluator
  assert.equal(e(null,true,1000,1000,1002,.001).status,'unresolved')
  assert.equal(e({departureNotAfterMs:NaN},true,1000,1000,1000,0).status,'unresolved')
  const r=fixture(),i=await ready(r),m=await sim,c=m.createPreferredCandidate(i)
  assert.equal(m.evaluateCompleteSchedule(structuredClone(i),c).status,'unresolved')
  const bad=structuredClone(c);bad.restDurationsSec.c=-1
  assert.equal(m.evaluateCompleteSchedule(i,bad).status,'unresolved')
})
test('CW-029 immutable and deterministic; cancellation and budget fail closed',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotBefore:time('06:05')}})
  const i=await ready(r),m=await sim,c=m.createPreferredCandidate(i),original=JSON.stringify([r,c])
  const a=m.evaluateCompleteSchedule(i,c)
  assert.equal(a.status,'evaluated');assert(Object.isFrozen(a.schedule.checkpoints[0]));assert.deepEqual(a,m.evaluateCompleteSchedule(i,c))
  assert.equal(JSON.stringify([r,c]),original)
  const ac=new AbortController();ac.abort()
  assert.equal(m.evaluateCompleteSchedule(i,c,{signal:ac.signal}).status,'cancelled')
  assert.equal(m.evaluateCompleteSchedule(i,c,{maxWork:1}).status,'unresolved')
})
test('CW-030 Finish override remains prohibited; moving and nominal diagnostics remain partial',async()=>{
  const r=await override(fixture(),'c',{window:{departureNotBefore:time('06:05')}})
  const i=await ready(r),m=await sim,c=m.createPreferredCandidate(i)
  assert.deepEqual(m.evaluateSchedule(i,c).pendingConstraints,['checkpoint-windows'])
  assert.deepEqual(m.evaluateConstrainedSchedule(i,c).pendingConstraints,['checkpoint-windows'])
  await override(r,'f',{window:{departureNotBefore:time('06:20')}})
  assert.equal((await norm(r)).status,'unresolved')
})
test('CW-031 multi-day waiting within horizon retains calendar duration and produces target overrun',async()=>{
  const r=fixture();r.checkpoints[1].distanceKm=0
  await override(r,'c',{window:{departureNotBefore:time('06:00','America/Chicago','2026-06-23')}})
  const s=await good(r);near(s.waitSec,172800-120);assert.equal(s.checkpoints[0].departureMs,s.startMs+172800000)
  assert(!s.targetMet);assert(s.targetOverrunSec>0)
})
test('CW-032 repeated zero-distance checkpoints consume shared work budget',async()=>{
  const r=fixture();r.checkpoints[1].distanceKm=0
  r.checkpoints.push({id:'d',name:'Second',type:'rest',distanceKm:0,restDurationMinutes:0})
  const a=await run(r,{maxWork:1})
  assert.equal(a.status,'unresolved');assert.equal(a.diagnostics[0].code,'checkpoint-budget');assert.equal(a.diagnostics[0].checkpointId,'d')
})
