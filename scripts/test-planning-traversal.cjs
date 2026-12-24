const {test}=require('node:test')
const assert=require('node:assert/strict')
const arcApi=import('../apps/web/src/services/planning/sphericalArc.ts')
const api=import('../apps/web/src/services/planning/timedTraversal.ts')
const solar=import('../apps/web/src/services/planning/solarTime.ts')
const refs=require('./fixtures/planning-solar-references.json')
const T=s=>Date.parse(s),M=60000,H=60*M,auto={mode:'automatic',maxKmh:18},fixed={mode:'fixed-local',maxKmh:18,startsAt:'22:00',endsAt:'06:00'}
const edge=(startMs,endMs,from,to=from)=>({startMs,endMs,from,to,kind:from[0]===to[0]&&from[1]===to[1]?'stopped':'moving'})
const fixture=inspectGeodesicSegment=>({dataVersion:'synthetic',license:'test',loadedBytes:0,loadedZones:1,lookup:()=>null,inspectLinearSegment:()=>assert.fail('Chord must not be used'),inspectGeodesicSegment})
const constant=zoneId=>fixture(()=>({status:'constant',zoneId}))
const inside=(box,p)=>p[0]>=box[0]-1e-10&&p[0]<=box[2]+1e-10&&p[1]>=box[1]-1e-10&&p[1]<=box[3]+1e-10
test('MT-001 great-circle arc bulges beyond its linear chord, envelope includes interior maximum',async()=>{
 const a=(await arcApi).sphericalArc([-60,60],[60,60]),m=a.at(.5)
 assert(m[1]>70);assert(a.boxes()[0][3]>m[1]);assert(Math.abs(m[0])<1e-10)
 for(let i=0;i<=1000;i++)assert(a.boxes().some(b=>inside(b,a.at(i/1000))))
})
test('MT-002 antimeridian arc is short and envelope split, never crosses Greenwich',async()=>{
 const a=(await arcApi).sphericalArc([179.95,0],[-179.95,0])
 assert(Math.abs(a.angle*180/Math.PI-.1)<1e-10);assert.equal(a.boxes().length,2)
 assert(Math.abs(a.at(.5)[0])>179.99)
 for(let i=0;i<=1000;i++)assert(a.boxes().some(b=>inside(b,a.at(i/1000))))
})
test('MT-003 pole and antipodal cases fail closed for planar envelopes',async()=>{
 const {sphericalArc}=await arcApi
 assert.equal(sphericalArc([0,0],[180,0]),null)
 assert.equal(sphericalArc([0,80],[180,80]).boxes(),null)
 assert.equal(sphericalArc([0,90],[1,90]).boxes(),null)
 assert.equal(sphericalArc([NaN,0],[0,0]),null)
})
test('MT-004 deterministic varied arc envelope containment diagnostic',async()=>{
 const {sphericalArc}=await arcApi;let n=0,seed=41761
 const rng=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
 for(let i=0;i<400;i++){const pos=()=>[rng()*360-180,rng()*178-89],arc=sphericalArc(pos(),pos()),boxes=arc?.boxes()
  if(!boxes)continue
  for(let j=0;j<=100;j++){assert(boxes.some(b=>inside(b,arc.at(j/100))));n++}
 }
 assert(n>39000)
})
test('MT-005 invalid edge sequence, coordinates, duration, constraints and budget rejected',async()=>{
 const {inspectTimedTraversal:run}=await api,t=T('2026-06-21T12:00Z'),p=[0,0],e=edge(t,t+M,p)
 for(const edges of [[],[edge(t,t,p)],[edge(t,t+M,[181,0])],[{...e,kind:'moving'}],[{...e,to:[1,0]}],[e,edge(t+M+1,t+2*M,p)],[e,edge(t+M,t+2*M,[1,0])],[edge(t,t+M,[0,0],[180,0])]])
  assert.equal(run(edges,auto).status,'unresolved')
 for(const n of [{mode:'bogus'},{mode:'automatic',maxKmh:0},{...fixed,endsAt:'22:00'}])assert.equal(run([e],n).status,'unresolved')
 assert.equal(run([e],auto,undefined,{maxWork:0}).totals,null)
})
test('MT-006 bounded work and cancellation invalidate all evidence',async()=>{
 const {inspectTimedTraversal:run}=await api,t=T('2026-06-21T12:00Z'),e=edge(t,t+H,[0,0]),c=new AbortController()
 const b=run([e],auto,undefined,{maxWork:10});assert.equal(b.status,'unresolved');assert.equal(b.daylight.length,0);assert.equal(b.totals,null)
 c.abort();assert.equal(run([e],auto,undefined,{signal:c.signal}).status,'cancelled')
 const d=new AbortController(),g=fixture(()=>{d.abort();return {status:'constant',zoneId:'UTC'}})
 assert.equal(run([e],fixed,g,{signal:d.signal}).status,'cancelled')
})
test('MT-007 stationary independent solar reference corpus (24 roots, 2 polar cases)',async()=>{
 const {inspectTimedTraversal:run}=await api;let count=0,max=0
 for(const x of refs.stationary){
  const r=run([edge(x.startMs,x.endMs,x.position)],auto)
  assert.equal(r.status,'bounded',x.name+' '+r.reason);assert.equal(r.nightTransitions.length,x.events.length,x.name)
  for(let i=0;i<x.events.length;i++){const b=r.nightTransitions[i],ref=x.events[i],error=Math.abs((b.loMs+b.hiMs)/2-ref.instantMs)/1000
   assert.equal(b.from,ref.from);assert.equal(b.to,ref.to);assert(b.hiMs-b.loMs<=1000);assert(error<=120,x.name+' '+error);max=Math.max(max,error);count++
  }
  if(!x.events.length)assert(r.daylight.every(z=>z.state===x.initial))
 }
 assert.equal(count,24);console.log('Independent stationary reference roots:',count,'max error seconds:',max.toFixed(2))
})
test('MT-008 independent moving sunrise/sunset and date-line reference events',async()=>{
 const {inspectTimedTraversal:run}=await api;let max=0
 for(const x of refs.moving){
  const r=run([edge(x.startMs,x.endMs,x.from,x.to)],auto)
  assert.equal(r.status,'bounded',x.name+' '+r.reason);assert.equal(r.nightTransitions.length,1,x.name);assert.equal(x.events.length,1)
  const b=r.nightTransitions[0],ref=x.events[0],delta=Math.abs((b.loMs+b.hiMs)/2-ref.instantMs)/1000
  assert.equal(b.from,ref.from);assert.equal(b.to,ref.to);assert(b.hiMs-b.loMs<=1000);assert(delta<=120,x.name+' '+delta)
  max=Math.max(max,delta)
  assert.equal(r.totals.dayMovingMs+r.totals.nightMovingMs+r.totals.uncertainMovingMs,x.endMs-x.startMs)
  assert(Math.abs(r.totals.dayKm+r.totals.nightKm+r.totals.uncertainKm-(await arcApi).sphericalArc(x.from,x.to).angle*6371.0088)<1e-9)
 }
 console.log('Independent moving reference roots: 3; max error seconds:',max.toFixed(2))
})
test('MT-009 sunset uncertainty carried across moving/dwell edge boundary',async()=>{
 const {inspectTimedTraversal:run}=await api,s=await solar,p=[-96.797,32.7767],x=refs.stationary[0],ref=x.events.find(v=>v.to==='night').instantMs
 let l=ref-M*2,r=ref+M*2
 while(r-l>1){const m=Math.floor((r+l)/2);if(s.solarDaylight(s.approximateSolar,m,p)==='day')l=m;else r=m}
 const t=r,inputs=[edge(t-2*M,t,[-96.797,32.7747],p),edge(t,t+2*M,p),edge(t+2*M,t+4*M,p,[-96.797,32.7787])]
 const out=run(inputs,auto)
 assert.equal(out.status,'bounded');assert.equal(out.nightTransitions.length,1)
 assert(out.nightTransitions[0].loMs<=t&&out.nightTransitions[0].hiMs>=t)
 assert.equal(out.totals.stoppedMs,2*M);assert.equal(out.daylight.at(-1).state,'night')
})
test('MT-010 interval starting on horizon stays unresolved rather than pretending a complete bracket',async()=>{
 const {inspectTimedTraversal:run}=await api,s=await solar,p=[-96.797,32.7767],ref=refs.stationary[0].events.find(v=>v.to==='day').instantMs
 let l=ref-2*M,r=ref+2*M
 while(r-l>1){const m=Math.floor((r+l)/2);if(s.solarDaylight(s.approximateSolar,m,p)==='night')l=m;else r=m}
 assert.equal(run([edge(r,r+M,p)],auto).status,'unresolved')
})
test('MT-011 fixed local membership across midnight and stopped interval',async()=>{
 const {inspectTimedTraversal:run}=await api,t=T('2026-06-21T21:59:30Z'),p=[0,0]
 const r=run([edge(t,t+M,p,[0,.001]),edge(t+M,t+9*H,[0,.001])],fixed,constant('UTC'))
 assert.equal(r.status,'bounded');assert.equal(r.geographicStatus,'bounded')
 assert.deepEqual(r.nightTransitions,[{loMs:t+30000,hiMs:t+30000,from:'day',to:'night'},{loMs:T('2026-06-22T06:00Z'),hiMs:T('2026-06-22T06:00Z'),from:'night',to:'day'}])
 assert.equal(r.totals.dayMovingMs,30000);assert.equal(r.totals.nightMovingMs,30000);assert.equal(r.totals.stoppedMs,9*H-M)
})
test('MT-012 fixed local DST spring-forward and fall-back use pinned labels',async()=>{
 const {inspectTimedTraversal:run}=await api,p=[-96,33],g=constant('America/Chicago'),n={...fixed,startsAt:'01:00',endsAt:'02:00'}
 const spring=run([edge(T('2026-03-08T06:30Z'),T('2026-03-08T09:30Z'),p)],n,g)
 const fall=run([edge(T('2026-11-01T05:30Z'),T('2026-11-01T09:30Z'),p)],n,g)
 for(const [out,h] of [[spring,1],[fall,2]]){assert.equal(out.status,'bounded');assert.equal(out.daylight.filter(s=>s.state==='night').reduce((a,z)=>a+z.endMs-z.startMs,0),h*H)}
})
test('MT-013 geographic boundary refined but never treated as fully resolved for fixed local',async()=>{
 const {inspectTimedTraversal:run}=await api,t=T('2026-06-21T11:30Z'),g=fixture((a,b)=>Math.min(a[0],b[0])<=0&&Math.max(a[0],b[0])>=0?{status:'boundary',reason:'fixture'}:{status:'constant',zoneId:a[0]<0?'America/Denver':'America/Chicago'})
 const e=edge(t,t+M,[-.001,0],[.001,0]),r=run([e],fixed,g)
 assert.equal(r.status,'unresolved');assert.equal(r.geographicStatus,'unresolved');assert.equal(r.geographicBrackets.length,1)
 const b=r.geographicBrackets[0];assert(b.loMs<=t+30000&&b.hiMs>=t+30000&&b.hiMs-b.loMs<=1000)
 assert(r.totals.nightMovingMs>0&&r.totals.dayMovingMs>0&&r.totals.uncertainMovingMs>0)
 const autoResult=run([e],auto,g);assert.equal(autoResult.status,'bounded');assert.equal(autoResult.geographicStatus,'unresolved')
})
test('MT-014 missing, unknown, overlapping or bad geographic evidence cannot certify fixed local',async()=>{
 const {inspectTimedTraversal:run}=await api,t=T('2026-06-21T12:00Z'),e=edge(t,t+M,[0,0],[.001,0])
 for(const g of [undefined,fixture(()=>({status:'unresolved',reason:'ambiguous'})),constant('invalid-zone'),fixture(()=>{throw Error('missing')})])assert.equal(run([e],fixed,g).status,'unresolved')
})
test('MT-015 unqualified solar and geography diagnostics never mutate captured inputs',async()=>{
 const {inspectTimedTraversal:run}=await api,t=T('2026-06-21T12:00Z'),e=Object.freeze({...edge(t,t+M,Object.freeze([0,0]),Object.freeze([.001,0]))}),n=Object.freeze({...auto})
 const before=JSON.stringify([e,n]),r=run(Object.freeze([e]),n)
 assert.equal(r.status,'bounded');assert.equal(r.geographicStatus,'not-requested');assert.match(r.rulesVersion,/2026f/);assert.match(r.solarVersion,/usno/);assert.equal(JSON.stringify([e,n]),before)
})
test('MT-016 near-grazing independent solar fixture exposes unresolved event-duration budget',async()=>{
 const {inspectTimedTraversal:run}=await api,x=refs.grazing,r=run([edge(x.startMs,x.endMs,x.position)],auto)
 assert.equal(x.events.length,2);assert.equal(r.status,'unresolved');assert(r.daylight.some(z=>z.state==='uncertain'))
 console.log('Near-grazing case intentionally unresolved; reference roots:',x.events.map(z=>new Date(z.instantMs).toISOString()).join(', '))
})
test('MT-017 inconsistent or malformed geographic certificates invalidate report',async()=>{
 const {inspectTimedTraversal:run}=await api,t=T('2026-06-21T12:00Z'),e=edge(t,t+2*M,[0,0],[.001,0])
 let calls=0;const g=fixture(()=>({status:'constant',zoneId:calls++?'America/Chicago':'America/Denver'}))
 for(const p of [g,fixture(()=>({status:'bogus'})),fixture(()=>undefined)]){const r=run([e],fixed,p);assert.equal(r.status,'unresolved');assert.equal(r.totals,null)}
})
