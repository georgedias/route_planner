const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const crypto=require('node:crypto')
const api=import('../apps/web/src/services/planning/pinnedClockRules.ts')
const geo=import('../apps/web/src/services/planning/geographicTime.ts')
const d=import('../apps/web/src/services/planning/pinnedZoneData.ts')
const night=import('../apps/web/src/services/planning/nightEvents.ts')
const validation=import('../apps/web/src/services/planning/constraintValidation.ts')
const file=path.join(__dirname,'../apps/web/src/services/planning/ianaRules2026f.json')
const data=JSON.parse(fs.readFileSync(file,'utf8')),rules=api.then(a=>a.createPinnedClockRules())
const t=Date.parse, H=3600000, M=60000
const input=(localDate,localTime,zoneId,fold)=>({localDate,localTime,zoneId,...(fold?{fold}:{})})
const iso=x=>new Date(x).toISOString()
const expectResolved=(r,local,expected)=>{const x=r.resolve(local);assert.equal(x.status,'resolved');assert.equal(iso(x.instantMs),expected);assert.match(x.rulesVersion,/^iana-tzdb-2026f/)}
console.log('Pinned clock host:',JSON.stringify({node:process.version,hostZone:Intl.DateTimeFormat().resolvedOptions().timeZone,runtimeTzdb:process.versions.tz}))
test('PC-001 full pinned asset checksum and source provenance',()=>{
  assert.equal(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),'5e4de2b06d89f966836f872341361d6bcc28325697023cecbab460fa827132ca')
  assert.equal(data.dataVersion,'2026f');assert.equal(data.startEpochSec,946684800);assert.equal(data.endEpochSec,4102444800)
  assert.equal(data.dataSha256,'01b4a91cec5167ed48c11e8ab78f2048cead78ce94b0cafcad0ae8c5a3044d3d')
  assert.equal(data.codeSha256,'5a18da01393679ef2559214dc687563f7f3d05691f6f58b7fbc0166f3e796cd6')
  assert.equal(Object.keys(data.zones).length,597);assert.equal(data.rules.length,193)
})
test('PC-002 all 419 approved geographic identifiers covered',async()=>{
  const p=await d;assert.equal(data.geographicNames.length,419);assert.equal(new Set(data.geographicNames).size,419)
  for(const id of data.geographicNames)assert(p.validPinnedZone(id),id)
})
test('PC-003 every identifier and transition table valid, sorted, minute aligned',async()=>{
  const p=await d;assert.equal(p.pinnedZoneNames().length,597)
  for(const id of p.pinnedZoneNames())assert.equal(p.pinnedTable(id),p.pinnedTable(id))
  for(const r of data.rules){
    assert(r.length%2===1);let previous=data.startEpochSec
    for(let i=0;i<r.length;i++){
      assert(Number.isSafeInteger(r[i]))
      if(i%2){assert(r[i]>previous&&r[i]<data.endEpochSec&&r[i]%60===0);previous=r[i]}
      else assert(r[i]>=-720&&r[i]<=840)
    }
  }
})
test('PC-004 exact pre/post offset at every transition for each distinct table',async()=>{
  const a=await api,representative=new Map()
  for(const [name,i] of Object.entries(data.zones))if(!representative.has(i))representative.set(i,name)
  let count=0
  for(const [i,name] of representative){
    const table=data.rules[i]
    assert.equal(a.pinnedOffsetMinutes(data.startEpochSec*1000,name),table[0])
    for(let j=1;j<table.length;j+=2){const ms=table[j]*1000;assert.equal(a.pinnedOffsetMinutes(ms-1,name),table[j-1]);assert.equal(a.pinnedOffsetMinutes(ms,name),table[j+1]);count++}
    assert.equal(a.pinnedOffsetMinutes(data.endEpochSec*1000-1,name),table.at(-1))
  }
  console.log('Distinct table offset transitions checked:',count)
})
test('PC-005 aliases and UTC equivalence',async()=>{
  const p=await d,r=await rules;assert.equal(p.pinnedTable('US/Central'),p.pinnedTable('America/Chicago'))
  expectResolved(r,input('2026-06-21','06:00','UTC'),'2026-06-21T06:00:00.000Z')
  expectResolved(r,input('2026-06-21','06:00','Etc/UTC'),'2026-06-21T06:00:00.000Z')
})
test('PC-006 invalid zone, malformed dates, numeric offsets and prototype keys rejected',async()=>{
  const r=await rules,v=await validation
  for(const z of ['Bad/Zone','+05:00','__proto__','constructor','america/chicago']){assert(!v.validZone(z));assert.equal(r.resolve(input('2026-05-01','12:00',z)).status,'invalid')}
  for(const x of [input('2026-02-30','12:00','UTC'),input('2026-05-01','24:00','UTC'),input('2026-05-01','12:00','UTC','guess')])assert.equal(r.resolve(x).status,'invalid')
})
test('PC-007 finite UTC and civil input horizons, no extrapolation',async()=>{
  const r=await rules,a=await api
  assert.equal(a.pinnedOffsetMinutes(data.startEpochSec*1000-1,'UTC'),null)
  assert.equal(a.pinnedOffsetMinutes(data.endEpochSec*1000,'UTC'),null)
  assert.equal(r.format(data.endEpochSec*1000,'UTC'),null)
  for(const day of ['1999-12-31','2000-01-01','2099-12-31','2100-01-01'])assert.equal(r.resolve(input(day,'12:00','UTC')).status,'unsupported')
  expectResolved(r,input('2099-12-30','12:00','UTC'),'2099-12-30T12:00:00.000Z')
})
test('PC-008 Chicago summer and winter',async()=>{const r=await rules;expectResolved(r,input('2026-06-21','06:00','America/Chicago'),'2026-06-21T11:00:00.000Z');expectResolved(r,input('2026-12-21','06:00','America/Chicago'),'2026-12-21T12:00:00.000Z')})
test('PC-009 Chicago DST gap is not silently corrected',async()=>{const r=await rules;assert.equal(r.resolve(input('2026-03-08','02:30','America/Chicago')).status,'nonexistent');expectResolved(r,input('2026-03-08','03:00','America/Chicago'),'2026-03-08T08:00:00.000Z')})
test('PC-010 Chicago fold requires explicit occurrence',async()=>{
  const r=await rules,x=r.resolve(input('2026-11-01','01:30','America/Chicago'));assert.equal(x.status,'ambiguous');assert.equal(x.candidates[1]-x.candidates[0],H)
  expectResolved(r,input('2026-11-01','01:30','America/Chicago','earlier'),'2026-11-01T06:30:00.000Z')
  expectResolved(r,input('2026-11-01','01:30','America/Chicago','later'),'2026-11-01T07:30:00.000Z')
})
test('PC-011 Nepal non-hour offset and Lord Howe half-hour fold',async()=>{const r=await rules;expectResolved(r,input('2026-06-21','06:00','Asia/Kathmandu'),'2026-06-21T00:15:00.000Z');const x=r.resolve(input('2026-04-05','01:45','Australia/Lord_Howe'));assert.equal(x.status,'ambiguous');assert.equal(x.candidates[1]-x.candidates[0],30*M)})
test('PC-012 IANA 2026f Cuba does not fall back November 1 2026',async()=>{const r=await rules;expectResolved(r,input('2026-11-01','01:30','America/Havana'),'2026-11-01T05:30:00.000Z');assert.equal(r.format(t('2026-11-01T06:30Z'),'America/Havana').offsetMinutes,-240)})
test('PC-013 Manitoba year-round -05 after 2026 change',async()=>{const r=await rules;assert.equal(r.format(t('2026-12-01T12:00Z'),'America/Winnipeg').offsetMinutes,-300);assert.equal(r.format(t('2035-01-01T12:00Z'),'America/Winnipeg').offsetMinutes,-300)})
test('PC-014 date line local date difference and Apia skipped civil date',async()=>{const r=await rules,x=t('2026-06-21T12:00Z');assert.equal(r.format(x,'Pacific/Kiritimati').date,'2026-06-22');assert.equal(r.format(x,'Pacific/Honolulu').date,'2026-06-21');assert.equal(r.resolve(input('2011-12-30','12:00','Pacific/Apia')).status,'nonexistent')})
test('PC-015 UTC elapsed arithmetic and repeated hour labels',async()=>{const r=await rules,g=await geo,x=t('2026-11-01T06:45Z');assert.equal(r.format(x,'America/Chicago').time,r.format(g.addElapsedSeconds(x,3600),'America/Chicago').time);assert.notEqual(r.format(x,'America/Chicago').offsetMinutes,r.format(x+H,'America/Chicago').offsetMinutes)})
test('PC-016 default planning start is pinned, even when Intl throws',async()=>{
  const g=await geo,r=await rules,v=await validation,prior=Intl.DateTimeFormat
  try{Intl.DateTimeFormat=()=>{throw Error('Host Intl unavailable')};assert(v.validZone('America/Havana'))
    const start=g.resolvePlanningStart({geometry:{points:[[-82.36,23.1]]},start:{localDate:'2026-11-01',localTime:'01:30',zoneId:'America/Havana'}})
    assert.equal(start.clock.status,'resolved');assert.equal(start.clock.rulesVersion,r.version);assert.equal(iso(start.clock.instantMs),'2026-11-01T05:30:00.000Z')
    assert.equal(r.format(start.clock.instantMs,'America/Havana').time,'01:30:00')
  }finally{Intl.DateTimeFormat=prior}
})
test('PC-017 geographic injected zone resolves default pinned clock',async()=>{const g=await geo,r=await rules;const result=g.resolvePlanningStart({geometry:{points:[[-104.99,39.74]]},start:{localDate:'2026-06-21',localTime:'06:00'}},undefined,{dataVersion:'2026f',license:'ODbL-1.0',lookup:()=>['America/Denver']});assert.equal(result.zoneSource,'geographic');assert.equal(result.clock.rulesVersion,r.version);assert.equal(iso(result.clock.instantMs),'2026-06-21T12:00:00.000Z')})
test('PC-018 checkpoint windows use pinned rules by default, mixed zones and chronology',async()=>{const g=await geo;const x=g.resolveWindow({arrivalNotAfter:input('2026-06-21','12:00','America/Denver'),departureNotBefore:input('2026-06-21','13:00','America/Chicago'),departureNotAfter:input('2026-06-21','14:00','America/Chicago')});assert.equal(x.status,'resolved');assert.equal(x.window.arrivalNotAfterMs,x.window.departureNotBeforeMs);assert.equal(g.resolveWindow({arrivalNotAfter:input('2026-11-01','01:30','America/Chicago')}).status,'unresolved');assert.equal(g.resolveWindow({departureNotBefore:input('2026-06-21','14:00','UTC'),departureNotAfter:input('2026-06-21','13:00','UTC')}).status,'unresolved')})
test('PC-019 fixed night membership handles both fold occurrences',async()=>{const r=await rules,n=await night;for(const fold of ['earlier','later']){const x=r.resolve(input('2026-11-01','01:30','America/Chicago',fold));assert.equal(n.fixedDaylight(r,x.instantMs,'America/Chicago','01:00','02:00'),'night')}})
test('PC-020 fixed local step responds exactly at a DST jump',async()=>{const r=await rules,n=await night,start=t('2026-03-08T07:59:30Z');const x=n.inspectFixedZoneStep(r,'America/Chicago',start,start+60000,'01:00','02:00',true);assert.equal(x.status,'bounded');assert.deepEqual(x.transitions,[{loMs:start+30000,hiMs:start+30000,from:'night',to:'day'}])})
test('PC-021 fixed override uses route zone and rejects unknown lookup',async()=>{const r=await rules,n=await night,c={mode:'fixed-local',maxKmh:18,startsAt:'22:00',endsAt:'06:00'},x=t('2026-06-21T11:30Z');assert.equal(n.evaluateNight(c,x,[-105,40],r,{dataVersion:'2026f',license:'test',lookup:()=>['America/Denver']}).maximumKmh,18);assert.equal(n.evaluateNight(c,x,[-105,40],r).status,'unresolved')})
test('PC-022 immutable results and data cannot be edited through exported accessors',async()=>{const r=await rules,p=await d;const x=r.resolve(input('2026-11-01','01:30','America/Chicago'));assert(Object.isFrozen(x));assert(Object.isFrozen(x.candidates));assert(Object.isFrozen(p.pinnedTable('America/Chicago')));assert(Object.isFrozen(p.pinnedZoneNames()))})
test('PC-023 civil round trip across all names using representative dates',async()=>{const r=await rules,p=await d;let count=0;for(const id of p.pinnedZoneNames())for(const instant of ['2000-07-01T12:00Z','2026-11-01T06:30Z','2099-07-01T12:00Z']){const ms=t(instant),label=r.format(ms,id),x=r.resolve(input(label.date,label.time.slice(0,5),id));assert(x.candidates.includes(ms),id+' '+instant);count++}console.log('Civil round trips:',count)})
test('PC-024 diagnostic 10,000 pinned format operations',async()=>{const r=await rules,start=performance.now(),x=t('2026-06-21T12:00Z');for(let i=0;i<10000;i++)assert(r.format(x+i*M,'America/Chicago'));console.log('10k pinned format ms:',(performance.now()-start).toFixed(2))})
