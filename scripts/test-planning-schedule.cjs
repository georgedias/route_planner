const {test}=require('node:test')
const assert=require('node:assert/strict')
const input=import('../apps/web/src/services/planning/scheduleInput.ts')
const sim=import('../apps/web/src/services/planning/scheduleSimulator.ts')
const snap=import('../apps/web/src/services/planning/routeSnapshot.ts')
const near=(a,b,t=1e-8)=>assert.ok(Math.abs(a-b)<=t,`${a} vs ${b}`)
const fixture=()=>({
  id:'r',name:'Schedule fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],
  distanceKm:99,targetDistanceKm:3,timeLimitMinutes:60,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',
  startDate:'2026-06-21',startTime:'06:00',
  checkpoints:[{id:'f',name:'Finish',type:'finish',distanceKm:3,restDurationMinutes:5},{id:'c',name:'Rest',type:'rest',distanceKm:1,averageSpeedKmh:20,restDurationMinutes:2}],
  planning:{schemaVersion:1,strategy:'balanced',desiredBufferSec:600,startZoneId:'America/Chicago',
    speedBoundsKmh:{min:10,preferred:24,max:40},restBoundsSec:{min:0,preferred:120,max:1800},
    speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
})
const norm=async(r=fixture(),ack=true,opts={})=>(await input).normalizeScheduleInput(r,'w',ack,opts)
const ready=async(r=fixture(),opts={})=>{const n=await norm(r,true,opts);assert.equal(n.status,'ready',JSON.stringify(n));return n.input}
const evaluate=async(i,c)=>{const m=await sim;return m.evaluateSchedule(i,c??m.createPreferredCandidate(i))}
const schedule=async(r=fixture())=>{const out=await evaluate(await ready(r));assert.equal(out.status,'evaluated',JSON.stringify(out));assert.equal(out.applicable,false);return out.schedule}
test('SC-001 normalize captured actual geometry, target mismatch acknowledgement and UTC clock',async()=>{
  const r=fixture(),n=await norm(r,false);assert.equal(n.status,'unresolved');assert.equal(n.diagnostics[0].code,'distance-mismatch')
  const i=await ready(r);near(i.snapshot.geometry.lengthKm,2.2239016047,1e-8);assert.equal(i.snapshot.targetDistanceKm,3)
  assert.equal(new Date(i.startMs).toISOString(),'2026-06-21T11:00:00.000Z');assert.equal(i.absoluteTargetMs-i.startMs,3600000);assert.equal(i.desiredFinishMs-i.startMs,3000000)
})
test('SC-002 input and candidate deeply immutable; source untouched and later route edits isolated',async()=>{
  const r=fixture(),before=JSON.stringify(r),i=await ready(r),m=await sim,c=m.createPreferredCandidate(i)
  assert(Object.isFrozen(i.snapshot.config.speedBoundsKmh));assert(Object.isFrozen(i.windows));assert(Object.isFrozen(c.nominalSpeedsKmh));assert.equal(JSON.stringify(r),before)
  const a=await evaluate(i,c);r.coordinates[0][0]=.1;r.planning.desiredBufferSec=0;assert.deepEqual(await evaluate(i,c),a)
  assert(Object.isFrozen(a.schedule.legs[0]));assert(Object.isFrozen(a.schedule.checkpoints))
})
test('SC-003 invalid, absent and unacknowledged inputs fail closed',async()=>{
  for(const mutate of [r=>delete r.planning,r=>r.coordinates[0]=[181,0],r=>r.planning.desiredBufferSec=3601,r=>r.timeLimitMinutes=20161,r=>r.checkpoints.shift()]){
    const r=fixture();mutate(r);const n=await norm(r);assert.equal(n.status,'unresolved')
  }
})
test('SC-004 explicit zone overrides geographic lookup; geographic fallback unique only',async()=>{
  const r=fixture(),lookup={dataVersion:'fixture',license:'fixture',lookup:()=>['America/Denver']}
  assert.equal((await ready(r,{lookup})).startZoneId,'America/Chicago');delete r.planning.startZoneId
  assert.equal((await ready(r,{lookup})).startZoneId,'America/Denver')
  assert.equal((await norm(r)).diagnostics[0].code,'start-zone')
  assert.equal((await norm(r,true,{lookup:{...lookup,lookup:()=>['America/Denver','America/Chicago']}})).status,'unresolved')
})
test('SC-005 DST nonexistent and ambiguous start rejected; fold selection exact',async()=>{
  const r=fixture();r.startDate='2026-03-08';r.startTime='02:30';assert.equal((await norm(r)).diagnostics[0].code,'start-clock')
  r.startDate='2026-11-01';r.startTime='01:30';assert.equal((await norm(r)).status,'unresolved')
  r.planning.startFold='earlier';const a=await ready(r);r.planning.startFold='later';const b=await ready(r);assert.equal(b.startMs-a.startMs,3600000)
})
test('SC-006 static schedule arithmetic uses distance not target, includes Finish dwell',async()=>{
  const r=fixture(),s=await schedule(r)
  near(s.movingSec,s.actualDistanceKm/24*3600);assert.equal(s.restSec,420);assert.equal(s.waitSec,0);assert.equal(s.stoppedSec,420)
  near(s.elapsedSec,s.movingSec+420);near(s.remainingSec,3600-s.elapsedSec);assert.equal(s.completionMs-s.finishArrivalMs,300000)
  assert.equal(s.checkpoints[0].checkpointId,'c');assert.equal(s.checkpoints[1].checkpointId,'f')
  assert.equal(s.legs[1].beginsMs,s.checkpoints[0].departureMs);assert.equal(s.legs[1].endsMs,s.finishArrivalMs)
  assert.equal(s.daylight.unknownKm,s.actualDistanceKm);assert.equal(s.daylight.unknownMovingSec,s.movingSec)
  assert.equal(s.daylight.dayMovingSec,0)
})
test('SC-007 split mode and assess-only preserve original nominal values and dwell',async()=>{
  const r=fixture();r.planning.strategy='assess-only';r.speedMode='split';const i=await ready(r),c=(await sim).createPreferredCandidate(i)
  assert.deepEqual(Object.values(c.nominalSpeedsKmh),[20,24]);assert.deepEqual(Object.values(c.restDurationsSec),[120,300])
  const s=(await evaluate(i,c)).schedule;near(s.movingSec,3600/20+(s.actualDistanceKm-1)*3600/24)
})
test('SC-008 speed-only/rest-only strategy-fixed values never silently changed',async()=>{
  for(const strategy of ['speed-only','rest-only']){
    const r=fixture();r.planning.strategy=strategy;const i=await ready(r),m=await sim,c=structuredClone(m.createPreferredCandidate(i))
    if(strategy==='speed-only')c.restDurationsSec.c=60;else c.nominalSpeedsKmh[i.snapshot.legs[0].id]=25
    assert.equal((await evaluate(i,c)).status,'violated')
  }
})
test('SC-009 user locks and nonadjustable Finish cannot be changed',async()=>{
  const r=fixture(),s=(await snap).capturePlanningSnapshot(r,'w',true)
  r.planning.speedOverridesByLegId[s.legs[0].id]={occurrenceKey:s.legs[0].occurrenceKey,lockedValue:22}
  r.planning.restOverridesByCheckpointId.c={occurrenceKey:s.checkpoints[0].occurrenceKey,lockedValue:0}
  const i=await ready(r),m=await sim,base=m.createPreferredCandidate(i)
  assert.equal(base.nominalSpeedsKmh[i.snapshot.legs[0].id],22);assert.equal(base.restDurationsSec.c,0)
  for(const change of [c=>c.nominalSpeedsKmh[i.snapshot.legs[0].id]=23,c=>c.restDurationsSec.c=1,c=>c.restDurationsSec.f=299]){
    const c=structuredClone(base);change(c);assert.equal((await evaluate(i,c)).status,'violated')
  }
})
test('SC-010 invalid numerical candidate and missing/extra identity rejected',async()=>{
  const i=await ready(),m=await sim,base=m.createPreferredCandidate(i),id=i.snapshot.legs[0].id
  for(const change of [c=>delete c.restDurationsSec.c,c=>c.restDurationsSec.extra=0,c=>c.nominalSpeedsKmh[id]=NaN,c=>c.nominalSpeedsKmh[id]=0,c=>c.restDurationsSec.c=-1,c=>c.extra=true,c=>c.restDurationsSec.f=Infinity]){
    const c=structuredClone(base);change(c);const out=await evaluate(i,c);assert.equal(out.status,'unresolved');assert.equal(out.applicable,false);assert.equal(out.schedule,undefined)
  }
})
test('SC-011 finite bound violations do not clamp',async()=>{
  const i=await ready(),m=await sim,base=m.createPreferredCandidate(i)
  for(const change of [c=>c.nominalSpeedsKmh[i.snapshot.legs[0].id]=41,c=>c.restDurationsSec.c=1801]){
    const c=structuredClone(base);change(c);const before=JSON.stringify(c);assert.equal((await evaluate(i,c)).status,'violated');assert.equal(JSON.stringify(c),before)
  }
})
test('SC-012 zero-distance legs preserve dwell without fabricated moving speed',async()=>{
  const r=fixture();r.checkpoints.push({...r.checkpoints[1],id:'second',name:'Second'})
  const s=await schedule(r);assert.equal(s.legs[1].lengthKm,0);assert.equal(s.legs[1].effectiveKmh,null);assert.equal(s.legs[1].movingSec,0)
  assert.equal(s.checkpoints[1].arrivalMs,s.checkpoints[0].departureMs);assert.equal(s.checkpoints[1].restSec,120)
})
test('SC-013 target and buffer are separate; signed remaining time and overrun',async()=>{
  const r=fixture();r.timeLimitMinutes=15;r.planning.desiredBufferSec=300
  let s=await schedule(r);assert(s.targetMet);assert(!s.desiredBufferMet);assert(s.bufferShortfallSec>0);assert.equal(s.targetOverrunSec,0)
  r.timeLimitMinutes=10;r.planning.desiredBufferSec=0;s=await schedule(r);assert(!s.targetMet);assert(s.remainingSec<0);near(s.targetOverrunSec,-s.remainingSec)
})
test('SC-014 exact target and buffer arithmetic including nonzero Finish dwell',async()=>{
  const r=fixture(),a=await schedule(r);r.timeLimitMinutes=(a.elapsedSec+60)/60;r.planning.desiredBufferSec=60
  const b=await schedule(r);near(b.remainingSec,60);near(b.bufferShortfallSec,0,1e-9)
})
test('SC-015 UTC timeline independent of DST spring-forward and fall-back',async()=>{
  const r=fixture();r.startDate='2026-03-08';r.startTime='01:55'
  const a=await schedule(r);near((a.completionMs-a.startMs)/1000,a.elapsedSec,.001)
  r.startDate='2026-11-01';r.startTime='01:55';r.planning.startFold='earlier';const b=await schedule(r)
  near((b.completionMs-b.startMs)/1000,b.elapsedSec,.001);near(a.elapsedSec,b.elapsedSec)
})
test('SC-016 valid checkpoint windows normalized to UTC but explicitly pending; gap rejected',async()=>{
  const r=fixture(),s=(await snap).capturePlanningSnapshot(r,'w',true)
  r.planning.restOverridesByCheckpointId.c={occurrenceKey:s.checkpoints[0].occurrenceKey,window:{arrivalNotAfter:{localDate:'2026-06-21',localTime:'07:00',zoneId:'America/Denver'}}}
  const i=await ready(r);assert.equal(new Date(i.windows[0].arrivalNotAfterMs).toISOString(),'2026-06-21T13:00:00.000Z')
  assert.deepEqual((await evaluate(i)).pendingConstraints,['checkpoint-windows'])
  r.planning.restOverridesByCheckpointId.c.window.arrivalNotAfter={localDate:'2026-03-08',localTime:'02:30',zoneId:'America/Chicago'}
  assert.equal((await norm(r)).diagnostics[0].code,'checkpoint-clock')
})
test('SC-017 night and elevation controls cannot silently qualify nominal schedule',async()=>{
  const r=fixture();r.planning.night={mode:'automatic',maxKmh:15};r.planning.terrain={enabled:true,uphillFactor:.8,flatFactor:1,downhillFactor:1.2,uphillGrade:.02,downhillGrade:-.02,minimumCoverage:.9}
  const a=await evaluate(await ready(r));assert.equal(a.status,'evaluated');assert.equal(a.applicable,false);assert.deepEqual(a.pendingConstraints,['nighttime','terrain']);assert.equal(a.diagnostics[0].code,'pending-constraints')
})
test('SC-018 cancellation and forged/unissued normalization cannot produce a schedule',async()=>{
  const ac=new AbortController();ac.abort();assert.equal((await norm(fixture(),true,{signal:ac.signal})).status,'cancelled')
  const i=await ready(),m=await sim,c=m.createPreferredCandidate(i)
  assert.equal(m.evaluateSchedule(i,c,{signal:ac.signal}).status,'cancelled')
  assert.equal(m.evaluateSchedule(structuredClone(i),c).status,'unresolved')
})
test('SC-019 excessive duration and sub-millisecond positive leg fail closed',async()=>{
  const r=fixture();r.planning.speedBoundsKmh={min:.00001,preferred:.00001,max:40}
  assert.equal((await evaluate(await ready(r))).diagnostics[0].code,'horizon')
  r.planning.speedBoundsKmh={min:10,preferred:1e12,max:1e12};assert.equal((await evaluate(await ready(r))).diagnostics[0].code,'time-resolution')
})
test('SC-020 cumulative timestamps retain precision across hundreds of fractional legs and rests',async()=>{
  const r=fixture();r.timeLimitMinutes=120;r.planning.restBoundsSec.preferred=.0014
  r.checkpoints=[...Array.from({length:500},(_,i)=>({id:'c'+i,name:'Checkpoint',type:'rest',distanceKm:(i+1)*.003,restDurationMinutes:0})),r.checkpoints[0]]
  const s=await schedule(r);near(s.restSec,300+.0014*500,1e-9);near(s.elapsedSec,s.movingSec+s.restSec,1e-9)
  near((s.completionMs-s.startMs)/1000,s.elapsedSec,.00051)
  near(s.legs.reduce((n,l)=>n+l.lengthKm,0),s.actualDistanceKm,1e-9)
})
test('SC-021 deterministic schedules across display preferences and key ordering',async()=>{
  const r=fixture(),i=await ready(r),a=await evaluate(i);r.distanceUnit='km';r.clockFormat='24h'
  const j=await ready(r),m=await sim,c=m.createPreferredCandidate(j)
  const reverse=o=>Object.fromEntries(Object.entries(o).reverse())
  assert.deepEqual(await evaluate(j,{nominalSpeedsKmh:reverse(c.nominalSpeedsKmh),restDurationsSec:reverse(c.restDurationsSec)}),a)
})
test('SC-022 UI delegates computation to the worker, not the nominal evaluator, and Apply is guarded',()=>{
  const fs=require('node:fs'),d=fs.readFileSync('apps/web/src/components/AutoComputeDialog.vue','utf8')
  assert.match(d,/client\.run\(captured,/);assert.doesNotMatch(d,/evaluateNominalSchedule|evaluateCompleteSchedule|optimizeStaticSchedule|optimizeDynamicSchedule/);assert.match(d,/:disabled="!canApply" @click="applyPlan"/)
})
