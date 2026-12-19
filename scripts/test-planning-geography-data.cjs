const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs/promises')
const path=require('node:path')
const api=import('../apps/web/src/services/planning/geographicProvider.ts')
const clock=import('../apps/web/src/services/planning/geographicTime.ts')
const root=path.join(__dirname,'../apps/web/public/planning-geography')
const read=async(file,max)=>{const b=await fs.readFile(path.join(root,file));assert(b.length<=max);return b}
const controls=[
 ['Dallas',[-96.797,32.7767],'America/Chicago'],
 ['Denver',[-104.9903,39.7392],'America/Denver'],
 ['New York',[-74.006,40.7128],'America/New_York'],
 ['Phoenix',[-112.074,33.4484],'America/Phoenix'],
 ['London',[-0.1276,51.5072],'Europe/London'],
 ['Kathmandu',[85.324,27.7172],'Asia/Kathmandu'],
 ['Sydney',[151.2093,-33.8688],'Australia/Sydney'],
 ['Kiritimati',[-157.34,1.98],'Pacific/Kiritimati']
]
for(const [i,[name,point,zone]] of controls.entries())test('GD-'+String(i+1).padStart(3,'0')+' real control '+name,async()=>{const p=await api,g=await p.prepareRouteGeography([point],read);assert.deepEqual(g.lookup(point),[zone]);assert.equal((await clock).resolveGeographicZone(point,g).zoneId,zone)})
test('GD-009 Texas / New Mexico boundary, actual polygon intersection',async()=>{const p=await api,a=[-103.2,34.8],b=[-102.8,34.8],g=await p.prepareRouteGeography([a,b],read);assert.deepEqual(g.lookup(a),['America/Denver']);assert.deepEqual(g.lookup(b),['America/Chicago']);assert.equal(g.inspectLinearSegment(a,b).status,'boundary')})
test('GD-010 unchanged zone for short inland segment',async()=>{const p=await api,a=[-96.8,32.77],b=[-96.79,32.78],g=await p.prepareRouteGeography([a,b],read);assert.deepEqual(g.inspectLinearSegment(a,b),{status:'constant',zoneId:'America/Chicago'})})
test('GD-011 ocean, unloaded coordinates and antimeridian fail closed',async()=>{const p=await api,g=await p.prepareRouteGeography([[0,0],[179.99,0],[-179.99,0]],read);assert.deepEqual(g.lookup([0,0]),[]);assert.equal(g.lookup([0,80]),null);assert.equal(g.lookup([180,0]),null);assert.equal(g.inspectLinearSegment([179.99,0],[-179.99,0]).status,'unresolved')})
test('GD-012 tampered zone content fails integrity check',async()=>{const p=await api;await assert.rejects(p.prepareRouteGeography([[-96.8,32.77]],async(file,max)=>{const bytes=await read(file,max);if(file!=='manifest.json')bytes[0]^=1;return bytes}),/asset integrity/)})
test('GD-013 10,001-point repeated synthetic inland route and offline lookups',async()=>{const p=await api,points=Array.from({length:10001},(_,i)=>[-96.8+0.001*Math.sin(i/100),32.77+0.001*Math.cos(i/100)]);let requests=0;const t=performance.now(),g=await p.prepareRouteGeography(points,async(...args)=>{requests++;return read(...args)}),prep=performance.now()-t,initial=requests;const t2=performance.now();for(const point of points)assert.deepEqual(g.lookup(point),['America/Chicago']);const ms=performance.now()-t2;assert.equal(requests,initial);console.log(JSON.stringify({fixture:'10001 Dallas points, synthetic',prepMs:prep,lookupMs:ms,loadedZones:g.loadedZones,bytes:g.loadedBytes,requests,heapMiB:process.memoryUsage().heapUsed/1048576}))})
test('GD-014 360-mile-scale synthetic TX/NM transect with 10,001 points',async()=>{
  const p=await api,points=Array.from({length:10001},(_,i)=>[-106+6.36*i/10000,34.8])
  const t=performance.now(),g=await p.prepareRouteGeography(points,read),prepMs=performance.now()-t
  const t2=performance.now(),counts={}
  for(const point of points){const id=g.lookup(point)?.join('|')||'unresolved';counts[id]=(counts[id]||0)+1}
  assert(counts['America/Denver']>0&&counts['America/Chicago']>0)
  assert.equal(g.inspectLinearSegment(points[0],points.at(-1)).status,'boundary')
  console.log(JSON.stringify({fixture:'synthetic 360-mile-scale transect',prepMs,lookupMs:performance.now()-t2,counts,loadedZones:g.loadedZones,loadedBytes:g.loadedBytes}))
})
test('GD-015 disputed timekeeping locations are not silently resolved',async()=>{
  const p=await api,point=[87.526148,43.839319],g=await p.prepareRouteGeography([point],read)
  assert.deepEqual(g.lookup(point),['Asia/Shanghai','Asia/Urumqi'])
  assert.equal((await clock).resolveGeographicZone(point,g).status,'ambiguous-zone')
})
test('GD-016 geographic start resolves route coordinate rather than runtime host zone',async()=>{
  const p=await api,c=await clock,point=[-104.9903,39.7392]
  const g=await p.prepareRouteGeography([point],read)
  const start=c.resolvePlanningStart({geometry:{points:[point]},start:{localDate:'2026-06-21',localTime:'06:00'}},undefined,g)
  assert.equal(start.zoneSource,'geographic');assert.equal(start.zoneDataVersion,'2026f')
  assert.equal(start.clock.status,'resolved');assert.match(start.clock.rulesVersion,/^iana-tzdb-2026f/);assert.equal(new Date(start.clock.instantMs).toISOString(),'2026-06-21T12:00:00.000Z')
})

test('GD-017 Havana geographic start uses pinned 2026f civil rules',async()=>{
  const p=await api,c=await clock,point=[-82.36,23.1]
  const g=await p.prepareRouteGeography([point],read)
  const start=c.resolvePlanningStart({geometry:{points:[point]},start:{localDate:'2026-11-01',localTime:'01:30'}},undefined,g)
  assert.equal(start.zoneSource,'geographic');assert.equal(start.clock.zoneId,'America/Havana')
  assert.equal(start.clock.status,'resolved');assert.match(start.clock.rulesVersion,/^iana-tzdb-2026f/)
  assert.equal(new Date(start.clock.instantMs).toISOString(),'2026-11-01T05:30:00.000Z')
})

const traversal=import('../apps/web/src/services/planning/timedTraversal.ts')
test('GD-018 actual geodesic envelope stays in known inland zone',async()=>{
 const p=await api,a=[-96.8,32.77],b=[-96.79,32.78],g=await p.prepareRouteGeography([a,b],read)
 assert.deepEqual(g.inspectGeodesicSegment(a,b),{status:'constant',zoneId:'America/Chicago'})
})
test('GD-019 real NM/TX boundary bracket, fixed night fails closed',async()=>{
 const p=await api,{inspectTimedTraversal:run}=await traversal,a=[-103.06,34.8],b=[-103.04,34.8],g=await p.prepareRouteGeography([a,b],read)
 assert.equal(g.inspectGeodesicSegment(a,b).status,'boundary')
 const t=Date.parse('2026-06-21T11:30Z'),out=run([{kind:'moving',startMs:t,endMs:t+5*60000,from:a,to:b}],{mode:'fixed-local',maxKmh:18,startsAt:'22:00',endsAt:'06:00'},g)
 assert.equal(out.status,'unresolved');assert.equal(out.geographicStatus,'unresolved')
 assert(out.geography.some(s=>s.zoneId==='America/Denver'));assert(out.geography.some(s=>s.zoneId==='America/Chicago'))
 assert(out.geography.some(s=>s.state==='boundary'))
 assert.equal(out.geographicBrackets.length,1)
 for(const tr of out.geographicBrackets){assert(tr.hiMs-tr.loMs<=1000);assert.equal(tr.fromZone,'America/Denver');assert.equal(tr.toZone,'America/Chicago')}
 console.log('Actual NM/TX arc geographic brackets:',JSON.stringify(out.geographicBrackets),'uncertain ms:',out.totals.uncertainMovingMs)
})
test('GD-020 actual land-only coverage and seam never fabricate a fixed-local zone',async()=>{
 const p=await api,a=[179.99,0],b=[-179.99,0],g=await p.prepareRouteGeography([a,b],read)
 assert.equal(g.inspectGeodesicSegment(a,b).status,'unresolved')
 assert.notEqual(g.inspectGeodesicSegment([0,0],[.001,0]).status,'constant')
})
test('GD-021 actual disputed zone remains unresolved over a short moving arc',async()=>{
 const p=await api,a=[87.526148,43.839319],b=[87.5262,43.8394],g=await p.prepareRouteGeography([a,b],read)
 assert.notEqual(g.inspectGeodesicSegment(a,b).status,'constant')
})
test('GD-022 360-mile-scale actual geographic data + synthetic timed geometry diagnostic',async()=>{
 const p=await api,{inspectTimedTraversal:run}=await traversal
 const points=Array.from({length:10001},(_,i)=>[-106+6.36*i/10000,34.8])
 let reads=0;const start=performance.now(),g=await p.prepareRouteGeography(points,async(...args)=>{reads++;return read(...args)}),prepMs=performance.now()-start,initial=reads
 const t=Date.parse('2026-06-21T11:00Z'),edges=points.slice(1).map((to,i)=>({kind:'moving',startMs:t+i*10000,endMs:t+(i+1)*10000,from:points[i],to}))
 const started=performance.now(),r=run(edges,{mode:'automatic',maxKmh:18},g),elapsed=performance.now()-started
 assert(r.totals,r.reason);assert.equal(r.status,'bounded');assert.equal(reads,initial);assert.equal(r.geographicStatus,'unresolved')
 assert(r.geography.some(z=>z.zoneId==='America/Denver'));assert(r.geography.some(z=>z.zoneId==='America/Chicago'))
 assert.equal(r.totals.dayMovingMs+r.totals.nightMovingMs+r.totals.uncertainMovingMs,100000000)
 console.log(JSON.stringify({fixture:'10001-point actual-asset synthetic transect; diagnostic only',prepMs,traversalMs:elapsed,visited:r.visited,loadedBytes:g.loadedBytes,loadedZones:g.loadedZones,reads,geographicBrackets:r.geographicBrackets.length,nightTransitions:r.nightTransitions.length}))
})
