/** Moving schedule verification: exact travel time = distance / speed × 3600,
 * nighttime/terrain caps, rounding, geographic certificate reuse and fail-closed
 * traversal boundaries. Uses injected geography, not production qualification. */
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
const terrain=()=>({enabled:true,uphillFactor:.8,flatFactor:1,downhillFactor:1.2,uphillGrade:.02,downhillGrade:-.02,minimumCoverage:.9})
const fixed=(zoneId='America/Chicago')=>({dataVersion:'fixture',license:'fixture',loadedBytes:0,loadedZones:1,
  lookup:()=>[zoneId],inspectGeodesicSegment:()=>({status:'constant',zoneId})})
const run=async(r=fixture(),options={},candidateFactory)=>{const i=await ready(r),m=await sim
  const c=candidateFactory?candidateFactory(m,i):m.createPreferredCandidate(i)
  return m.evaluateConstrainedSchedule(i,c,options)}
const good=async(...args)=>{const a=await run(...args);assert.equal(a.status,'evaluated',JSON.stringify(a));assert.equal(a.applicable,false);return a.schedule}
const parts=s=>s.legs.flatMap(l=>l.sublegs)
const check=s=>{
  near(s.daylight.dayKm+s.daylight.nightKm+s.daylight.unknownKm,s.actualDistanceKm,1e-8)
  near(s.daylight.dayMovingSec+s.daylight.nightMovingSec+s.daylight.unknownMovingSec,s.movingSec,1e-8)
  near(s.elapsedSec,s.movingSec+s.restSec,1e-8)
  near((s.completionMs-s.startMs)/1000,s.elapsedSec,.00051)
  for(const l of s.legs){
    near(l.sublegs.reduce((n,x)=>n+x.toKm-x.fromKm,0),l.lengthKm,1e-8)
    near(l.sublegs.reduce((n,x)=>n+x.movingSec,0),l.movingSec,1e-8)
    for(let k=0;k<l.sublegs.length;k++){const x=l.sublegs[k];near((x.toKm-x.fromKm)/x.speedKmh*3600,x.movingSec,1e-8)
      assert(x.endsMs>x.beginsMs||x.endsMs===x.beginsMs&&x.movingSec>0&&x.movingSec<=.001&&x.toKm>x.fromKm)
      if(k){assert.equal(x.fromKm,l.sublegs[k-1].toKm);assert.equal(x.beginsMs,l.sublegs[k-1].endsMs)}
    }
  }
}
test('MV-001 disabled caps preserve nominal arithmetic; classify daylight separately',async()=>{
  const s=await good();near(s.movingSec,s.actualDistanceKm/24*3600);check(s)
  assert(parts(s).every(x=>x.speedKmh===24));assert(s.daylight.dayKm>0)
  assert.equal(s.algorithmVersion,'schedule-moving-v2')
})
test('MV-002 daytime automatic cap does not lower speed',async()=>{
  const r=fixture();r.planning.night={mode:'automatic',maxKmh:15}
  const s=await good(r);near(s.daylight.dayKm,s.actualDistanceKm);assert(parts(s).every(x=>x.speedKmh===24));check(s)
})
test('MV-003 nighttime automatic cap changes actual, not nominal speed',async()=>{
  const r=fixture();r.startTime='18:00';r.planning.night={mode:'automatic',maxKmh:15}
  const s=await good(r);near(s.daylight.nightKm,s.actualDistanceKm);assert(parts(s).every(x=>x.speedKmh===15));assert(s.legs.every(l=>l.nominalKmh===24));check(s)
})
test('MV-004 fixed night conflict never silently slows locked strategy',async()=>{
  for(const strategy of ['rest-only','assess-only']){
    const r=fixture();r.startTime='18:00';r.planning.strategy=strategy;r.planning.night={mode:'automatic',maxKmh:15}
    const a=await run(r);assert.equal(a.status,'violated');assert.equal(a.diagnostics[0].code,'night-cap');assert.equal(a.schedule,undefined)
  }
})
test('MV-005 adjustable speed cannot fall below minimum',async()=>{
  const r=fixture();r.startTime='18:00';r.planning.night={mode:'automatic',maxKmh:9}
  assert.equal((await run(r)).status,'violated')
})
test('MV-006 fixed local sunset splits movement at exact clock boundary',async()=>{
  const r=fixture();r.startTime='19:59';r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const s=await good(r,{provider:fixed()});near(s.daylight.dayMovingSec,60,.001);near(s.daylight.dayKm,.4,.00001)
  assert(parts(s).filter(x=>x.daylight==='night').every(x=>x.speedKmh===12));check(s)
})
test('MV-007 fixed local sunrise restores nominal speed',async()=>{
  const r=fixture();r.startTime='05:59';r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const s=await good(r,{provider:fixed()});near(s.daylight.nightMovingSec,60,.001);near(s.daylight.nightKm,.2,.00001)
  assert(parts(s).filter(x=>x.daylight==='day').every(x=>x.speedKmh===24));check(s)
})
test('MV-008 fixed local uses traverse geography, not configured start zone',async()=>{
  const r=fixture();r.startTime='20:00';r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const s=await good(r,{provider:fixed('America/Denver')});near(s.daylight.dayKm,s.actualDistanceKm)
})
test('MV-009 fixed local missing or ambiguous geography fails closed',async()=>{
  const r=fixture();r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  for(const provider of [undefined,{...fixed(),inspectGeodesicSegment:(a,b)=>a[0]===b[0]&&a[1]===b[1]?{status:'constant',zoneId:'America/Chicago'}:{status:'boundary'}}]){
    const a=await run(r,{provider});assert.equal(a.status,'unresolved');assert.equal(a.diagnostics[0].code,'geographic-boundary')
  }
})
test('MV-010 dwell advances clock before next moving leg',async()=>{
  const r=fixture();r.startTime='19:56';r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const s=await good(r,{provider:fixed()});assert(s.legs[0].sublegs.every(x=>x.daylight==='day'));assert(s.legs[1].sublegs.every(x=>x.daylight==='night'));check(s)
})
test('MV-011 soft terrain preference adjusts only preferred candidate, not arbitrary speed',async()=>{
  const r=fixture();r.elevations=[0,100,200];r.planning.terrain=terrain()
  const s=await good(r,{},(m,i)=>m.createTerrainPreferredCandidate(i));assert(s.legs.every(l=>Math.abs(l.nominalKmh-19.2)<1e-10));check(s)
  const a=await good(r);assert(a.legs.every(l=>l.nominalKmh===24));assert(parts(a).every(x=>x.speedKmh===24))
})
test('MV-012 hard terrain cap combines with nighttime cap',async()=>{
  const r=fixture();r.elevations=[0,100,200];r.startTime='18:00';r.planning.terrain={...terrain(),uphillMaxKmh:18};r.planning.night={mode:'automatic',maxKmh:15}
  const s=await good(r);assert(parts(s).every(x=>x.speedKmh===15&&x.terrainBand==='uphill'));check(s)
  r.planning.night.maxKmh=20;assert(parts(await good(r)).every(x=>x.speedKmh===18))
})
test('MV-013 hard terrain cap conflicts with fixed or minimum',async()=>{
  const r=fixture();r.elevations=[0,100,200];r.planning.terrain={...terrain(),uphillMaxKmh:9}
  assert.equal((await run(r)).diagnostics[0].code,'terrain-cap')
  r.planning.terrain.uphillMaxKmh=20;r.planning.strategy='rest-only'
  assert.equal((await run(r)).diagnostics[0].code,'terrain-cap')
})
test('MV-014 incomplete terrain blocks when below coverage or hard cap configured',async()=>{
  const r=fixture();r.elevations=[null,10,20];r.planning.terrain=terrain()
  assert.equal((await run(r)).diagnostics[0].code,'terrain-coverage')
  r.checkpoints=[r.checkpoints[0]];r.planning.terrain.minimumCoverage=.4
  const a=await run(r);assert.equal(a.status,'evaluated');assert(a.diagnostics.some(x=>x.code==='terrain-warning'));check(a.schedule)
  r.planning.terrain.flatMaxKmh=30;assert.equal((await run(r)).diagnostics[0].code,'terrain-coverage')
})
test('MV-015 zero-distance leg and fixed Finish dwell retained',async()=>{
  const r=fixture();r.checkpoints.push({...r.checkpoints[1],id:'second'})
  const s=await good(r);assert.equal(s.legs[1].effectiveKmh,null);assert.deepEqual(s.legs[1].sublegs,[]);assert.equal(s.checkpoints.at(-1).restSec,300);check(s)
})
test('MV-016 original traversal repeats coordinates without shortcut',async()=>{
  const r=fixture();r.coordinates=[[0,0],[.01,0],[0,0]];r.checkpoints=[r.checkpoints[0]]
  const s=await good(r);near(s.actualDistanceKm,2.2239016047,1e-8);check(s)
})
test('MV-017 cancellation, work budget, and immutability fail closed',async()=>{
  const r=fixture(),i=await ready(r),m=await sim,c=m.createPreferredCandidate(i),before=JSON.stringify(c)
  const ac=new AbortController();ac.abort();assert.equal(m.evaluateConstrainedSchedule(i,c,{signal:ac.signal}).status,'cancelled')
  for(const maxWork of [0,2,5])assert.equal(m.evaluateConstrainedSchedule(i,c,{maxWork}).status,'unresolved')
  const a=m.evaluateConstrainedSchedule(i,c);assert.equal(a.status,'evaluated');assert(Object.isFrozen(a.schedule.legs[0].sublegs[0]));assert.equal(JSON.stringify(c),before)
  assert.deepEqual(m.evaluateConstrainedSchedule(i,c),a)
})
test('MV-018 moving constraints no longer pending but checkpoint windows remain pending',async()=>{
  const r=fixture(),s=(await snap).capturePlanningSnapshot(r,'w',true)
  r.planning.restOverridesByCheckpointId.c={occurrenceKey:s.checkpoints[0].occurrenceKey,window:{arrivalNotAfter:{localDate:'2026-06-21',localTime:'07:00',zoneId:'America/Denver'}}}
  r.planning.night={mode:'automatic',maxKmh:15};r.planning.terrain=terrain()
  const a=await run(r);assert.equal(a.status,'evaluated');assert.deepEqual(a.pendingConstraints,['checkpoint-windows']);assert.equal(a.applicable,false)
})
test('MV-019 solar sunset on moving route conservatively reduces speed',async()=>{
  const r=fixture();r.planning.startZoneId='Etc/UTC';r.startDate='2026-06-21';r.startTime='18:00'
  r.coordinates=[[0,0],[.1,0]];r.elevations=[0,0];r.checkpoints=[r.checkpoints[0]];r.planning.night={mode:'automatic',maxKmh:12}
  const s=await good(r);assert(s.daylight.dayKm>0&&s.daylight.nightKm>0)
  assert(parts(s).filter(x=>x.daylight!=='day').every(x=>x.speedKmh<=12));check(s)
})
test('MV-020 solar sunrise restores speed after crossing',async()=>{
  const r=fixture();r.planning.startZoneId='Etc/UTC';r.startDate='2026-06-21';r.startTime='05:45'
  r.coordinates=[[0,0],[.1,0]];r.elevations=[0,0];r.checkpoints=[r.checkpoints[0]];r.planning.night={mode:'automatic',maxKmh:12}
  const s=await good(r);assert(s.daylight.dayKm>0&&s.daylight.nightKm>0)
  assert(parts(s).some(x=>x.daylight==='day'&&x.speedKmh===24));assert(parts(s).filter(x=>x.daylight!=='day').every(x=>x.speedKmh<=12));check(s)
})
test('MV-021 explicit speed lock survives soft terrain but rejects hard cap',async()=>{
  const r=fixture(),s=(await snap).capturePlanningSnapshot(r,'w',true)
  r.planning.speedOverridesByLegId[s.legs[0].id]={occurrenceKey:s.legs[0].occurrenceKey,lockedValue:24}
  r.elevations=[0,100,200]
  // Elevations are part of the geometry revision; capture the new leg key.
  const newSnapshot=(await snap).capturePlanningSnapshot({...r,planning:{...r.planning,speedOverridesByLegId:{}}},'w',true)
  r.planning.speedOverridesByLegId[s.legs[0].id].occurrenceKey=newSnapshot.legs[0].occurrenceKey
  r.planning.terrain=terrain()
  const a=await good(r,{},(m,i)=>m.createTerrainPreferredCandidate(i));assert.equal(a.legs[0].nominalKmh,24);assert.equal(a.legs[0].effectiveKmh,24)
  r.planning.terrain.uphillMaxKmh=18;assert.equal((await run(r)).status,'violated')
})
test('MV-022 fixed local fall-back timeline preserves UTC duration',async()=>{
  const r=fixture();r.startDate='2026-11-01';r.startTime='01:55';r.planning.startFold='earlier'
  r.coordinates=[[0,0],[.1,0]];r.elevations=[0,0];r.checkpoints=[r.checkpoints[0]]
  r.planning.night={mode:'fixed-local',startsAt:'01:00',endsAt:'02:00',maxKmh:12}
  const s=await good(r,{provider:fixed()});near(s.daylight.nightKm,s.actualDistanceKm);check(s)
})
test('MV-023 terrain band caps apply to individual uphill/downhill spans not whole-leg average',async()=>{
  const r=fixture();r.elevations=[0,100,0];r.checkpoints=[r.checkpoints[0]]
  r.planning.terrain={...terrain(),uphillMaxKmh:18,downhillMaxKmh:22}
  const s=await good(r);assert(parts(s).some(x=>x.terrainBand==='uphill'));assert(parts(s).some(x=>x.terrainBand==='downhill'))
  for(const x of parts(s))assert.equal(x.speedKmh,x.terrainBand==='uphill'?18:x.terrainBand==='downhill'?22:24)
  check(s)
})
test('MV-024 very long duration cannot bypass schedule horizon',async()=>{
  const r=fixture();r.planning.speedBoundsKmh={min:.00001,preferred:.00001,max:40}
  const a=await run(r,{maxWork:100});assert.equal(a.status,'unresolved');assert.equal(a.applicable,false)
})
test('MV-025 disabled terrain does not require elevations',async()=>{
  const r=fixture();r.elevations=[null,null,null]
  const s=await good(r);assert(parts(s).every(x=>x.terrainBand==='disabled'));check(s)
})
test('MV-026 360-mile synthetic traversal with 10001 points and 40 checkpoints reconciles',async()=>{
  const r=fixture();r.coordinates=Array.from({length:10001},(_,i)=>[i*579.36384/111.1950802335/10000,0]);r.elevations=r.coordinates.map(()=>0)
  r.checkpoints=[...Array.from({length:39},(_,i)=>({id:'p'+i,type:'split',name:'Split',distanceKm:(i+1)*579.36384/40+.02,restDurationMinutes:0})),r.checkpoints[0]]
  r.targetDistanceKm=579.36384;r.timeLimitMinutes=3000
  const s=await good(r);near(s.actualDistanceKm,579.36384,1e-5);assert.equal(s.legs.length,40);check(s)
})
test('MV-027 sub-millisecond checkpoint-to-vertex fragment retains distance and duration',async()=>{
  const r=fixture(),g=(await snap).capturePlanningSnapshot(r,'w',true).geometry
  r.checkpoints[1].distanceKm=g.cumulativeKm[1]+1e-8
  const s=await good(r);check(s);near(s.movingSec,s.actualDistanceKm/24*3600);assert(parts(s).some(x=>x.beginsMs===x.endsMs&&x.movingSec>0))
})

test('MV-028 rounded fragments preserve the automatic nighttime speed cap',async()=>{
  const r=fixture(),g=(await snap).capturePlanningSnapshot(r,'w',true).geometry
  r.checkpoints[1].distanceKm=g.cumulativeKm[1]+1e-8
  r.startTime='18:00';r.planning.night={mode:'automatic',maxKmh:15}
  const s=await good(r);check(s);near(s.movingSec,s.actualDistanceKm/15*3600)
  assert(parts(s).some(x=>x.beginsMs===x.endsMs&&x.speedKmh===15&&x.daylight==='night'))
})
test('MV-029 rounded fragments preserve fixed-local geographic certification and cap',async()=>{
  const r=fixture(),g=(await snap).capturePlanningSnapshot(r,'w',true).geometry
  r.checkpoints[1].distanceKm=g.cumulativeKm[1]+1e-8
  r.startTime='20:01';r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const s=await good(r,{provider:fixed()});check(s);near(s.movingSec,s.actualDistanceKm/12*3600)
  assert(parts(s).some(x=>x.beginsMs===x.endsMs&&x.speedKmh===12&&x.daylight==='night'))
})
test('MV-030 fractional terrain boundary retains distance, duration and hard speed cap',async()=>{
  const r=fixture(),g=(await snap).capturePlanningSnapshot(r,'w',true).geometry
  r.checkpoints[1].distanceKm=g.cumulativeKm[1]+1e-8
  r.elevations=[0,100,200];r.planning.terrain={...terrain(),uphillMaxKmh:18}
  const s=await good(r);check(s);near(s.movingSec,s.actualDistanceKm/18*3600)
  assert(parts(s).every(x=>x.speedKmh===18));assert(parts(s).some(x=>x.beginsMs===x.endsMs))
})

test('MV-031 fixed-local optimization reuses geographic certificates across candidates and minute splits',async()=>{
  const r=fixture();r.coordinates=Array.from({length:1001},(_,i)=>[i*.001,0]);r.elevations=r.coordinates.map(()=>0)
  r.checkpoints=[r.checkpoints[0]];r.targetDistanceKm=111.1950802335;r.timeLimitMinutes=1200
  r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12}
  const i=await ready(r),m=await sim,c=m.createPreferredCandidate(i)
  let checks=0
  const provider={...fixed(),inspectGeodesicSegment:()=>{checks++;return {status:'constant',zoneId:'America/Chicago'}}}
  const a=m.evaluateConstrainedSchedule(i,c,{provider});assert.equal(a.status,'evaluated');check(a.schedule)
  assert.equal(checks,1000)
  const b=m.evaluateConstrainedSchedule(i,{...c,nominalSpeedsKmh:Object.fromEntries(Object.keys(c.nominalSpeedsKmh).map(k=>[k,30]))},{provider})
  assert.equal(b.status,'evaluated');check(b.schedule);assert.equal(checks,1000)
  assert.notEqual(a.schedule.elapsedSec,b.schedule.elapsedSec)
  let independent=0
  const other={...fixed('America/Denver'),inspectGeodesicSegment:()=>{independent++;return {status:'constant',zoneId:'America/Denver'}}}
  assert.equal(m.evaluateConstrainedSchedule(i,c,{provider:other}).status,'evaluated');assert.equal(independent,1000)
})
test('MV-032 uncertain original edges never bypass actual subarc validation',async()=>{
  const r=fixture();r.planning.night={mode:'fixed-local',startsAt:'20:00',endsAt:'06:00',maxKmh:12};let checks=0
  const provider={...fixed(),inspectGeodesicSegment:(a,b)=>{checks++;return a[0]===b[0]?{status:'constant',zoneId:'America/Chicago'}:{status:'boundary'}}}
  const a=await run(r,{provider});assert.equal(a.status,'unresolved');assert.equal(a.diagnostics[0].code,'geographic-boundary');assert(checks>=3)
})
