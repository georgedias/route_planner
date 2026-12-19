const {test}=require('node:test')
const assert=require('node:assert/strict')
const api=import('../apps/web/src/services/planning/terrainMetrics.ts')
const snap=import('../apps/web/src/services/planning/routeSnapshot.ts')
const near=(a,b,eps=1e-8)=>assert(Math.abs(a-b)<=eps,`${a} != ${b}`)
const config=(overrides={})=>({enabled:true,uphillFactor:.7,flatFactor:1,downhillFactor:1.2,uphillGrade:.02,downhillGrade:-.02,minimumCoverage:.9,...overrides})
// Exact cumulative distance fixtures; canonical km and metres.
function geometry(km,elevationsM){return {points:km.map(x=>[x/111,0]),elevationsM,cumulativeKm:km,lengthKm:km.at(-1),revision:'fixture'}}
function leg(g,a=0,b=g.lengthKm){return {id:'leg',occurrenceKey:'occ',from:{geometryRevision:g.revision,distanceKm:a},to:{geometryRevision:g.revision,distanceKm:b},lengthKm:b-a}}
async function run(g,c=config(),a=0,b=g.lengthKm){return (await api).measureTerrain(g,leg(g,a,b),c)}
test('TM-001 initial opt-in factors neutral and grade units are fractional',async()=>{
 const {DEFAULT_TERRAIN_CONFIG:c}=await api
 assert.deepEqual(c,{enabled:true,uphillFactor:1,flatFactor:1,downhillFactor:1,uphillGrade:.02,downhillGrade:-.02,minimumCoverage:.9})
 assert(Object.isFrozen(c))
})
test('TM-002 continuous climbing grade and ascent',async()=>{
 const r=await run(geometry([0,.2,.7,1],[100,110,135,150]))
 assert.equal(r.status,'ready');near(r.gainM,50);near(r.lossM,0);near(r.coverage,1);near(r.uphillShare,1);near(r.preferenceFactor,.7)
})
test('TM-003 negative elevation and descending grade',async()=>{
 const r=await run(geometry([0,.2,1],[10,0,-40]))
 near(r.lossM,50);near(r.gainM,0);near(r.downhillShare,1);near(r.preferenceFactor,1.2)
})
test('TM-004 inclusive positive and negative flat thresholds',async()=>{
 for(const end of [20,-20,0]){const r=await run(geometry([0,1],[0,end]));near(r.flatShare,1);near(r.preferenceFactor,1)}
})
test('TM-005 mixed grade window splits exact band roots rather than entire edges',async()=>{
 const r=await run(geometry([0,.5,1],[0,50,0]))
 near(r.gainM,50);near(r.lossM,50);near(r.uphillShare,.49);near(r.flatShare,.02);near(r.downhillShare,.49)
 near(r.preferenceFactor,.49*.7+.02+.49*1.2);assert.deepEqual(r.spans.map(x=>x.band),['uphill','flat','downhill'])
 near(r.spans[0].toKm,.49);near(r.spans[1].toKm,.51)
})
test('TM-006 short leg clips gradient window to boundaries',async()=>{
 const r=await run(geometry([0,1],[0,100]),config(),.2,.23)
 near(r.gainM,3);near(r.uphillShare,1);near(r.distanceKm,.03)
})
test('TM-007 fractional checkpoints reconcile ascent across legs',async()=>{
 const g=geometry([0,.4,1],[10,50,20]),a=await run(g,config(),0,.2),b=await run(g,config(),.2,.7),c=await run(g,config(),.7,1)
 near(a.gainM+b.gainM+c.gainM,40);near(a.lossM+b.lossM+c.lossM,30)
})
test('TM-008 missing spans never bridge or interpolate through null',async()=>{
 const r=await run(geometry([0,.2,.3,.4,1],[0,10,null,500,530]))
 near(r.knownKm,.8);near(r.unknownKm,.2);near(r.gainM,40);near(r.lossM,0);assert.equal(r.status,'blocked');assert.equal(r.preferenceFactor,null)
 assert.deepEqual(r.spans.map(x=>x.band),['uphill','unknown','uphill'])
})
test('TM-009 sufficient incomplete coverage uses neutral missing fraction, shares use known distance',async()=>{
 const r=await run(geometry([0,.95,1],[0,95,null]))
 assert.equal(r.status,'ready');near(r.coverage,.95);near(r.uphillShare,1);near(r.preferenceFactor,.95*.7+.05)
 assert(r.warnings.some(x=>x.includes('neutral')))
})
test('TM-010 any missing positive distance blocks configured hard caps',async()=>{
 const r=await run(geometry([0,.99999,1],[0,99.999,null]),config({uphillMaxKmh:15,minimumCoverage:0}))
 assert.equal(r.status,'blocked');assert.equal(r.preferenceFactor,null);assert(r.warnings.some(x=>x.includes('complete grade coverage')))
})
test('TM-011 per-band caps separated, never averaged',async()=>{
 const r=await run(geometry([0,.5,1],[0,50,0]),config({uphillMaxKmh:15,flatMaxKmh:25,downhillMaxKmh:40}))
 assert.equal(r.status,'ready');assert.deepEqual(r.spans.map(x=>[x.band,x.maximumKmh]),[['uphill',15],['flat',25],['downhill',40]])
 near(r.preferenceFactor,.951)
})
test('TM-012 no elevation blocks opt-in even with zero minimum coverage',async()=>{
 const r=await run(geometry([0,1],[null,null]),config({minimumCoverage:0}))
 assert.equal(r.status,'blocked');assert.equal(r.uphillShare,null);assert.equal(r.flatShare,null);near(r.coverage,0)
})
test('TM-013 explicit disabled fallback, all missing data allowed',async()=>{
 const r=await run(geometry([0,1],[null,null]),{enabled:false})
 assert.equal(r.status,'disabled');near(r.preferenceFactor,1);assert(r.spans.every(x=>x.maximumKmh===null))
 assert.deepEqual((await api).adjustTerrainPreference(r,{min:10,preferred:20,max:30}),{preferredKmh:20,truncated:false})
})
test('TM-014 zero-distance leg neutral and no fabricated grades',async()=>{
 const r=await run(geometry([0,1],[null,null]),config({flatMaxKmh:10}),.5,.5)
 assert.equal(r.status,'no-distance');assert.equal(r.coverage,null);assert.equal(r.preferenceFactor,1);assert.equal(r.spans.length,0)
})
test('TM-015 duplicate-distance discontinuity ignored and no phantom ascent',async()=>{
 const r=await run(geometry([0,.5,.5,1],[0,25,500,525]))
 near(r.gainM,50);near(r.uphillShare,1);assert(r.warnings.some(x=>x.includes('Duplicate')))
})
test('TM-016 identical duplicates preserve smoothing across the shared sample',async()=>{
 const a=await run(geometry([0,.5,1],[0,50,0])),b=await run(geometry([0,.5,.5,1],[0,50,50,0]))
 near(a.flatShare,b.flatShare);near(a.preferenceFactor,b.preferenceFactor)
})
test('TM-017 adjusted soft preference clamps to bounds, no lock or bound mutation',async()=>{
 const bounds=Object.freeze({min:18,preferred:20,max:22}),{adjustTerrainPreference:adjust}=await api
 const climb=await run(geometry([0,1],[0,50])),down=await run(geometry([0,1],[50,0]))
 assert.deepEqual(adjust(climb,bounds),{preferredKmh:18,truncated:true});assert.deepEqual(adjust(down,bounds),{preferredKmh:22,truncated:true})
 assert.deepEqual(bounds,{min:18,preferred:20,max:22})
 assert.equal(adjust(await run(geometry([0,1],[null,null])),bounds),null)
})
test('TM-018 validates invalid terrain config and malformed geometry',async()=>{
 const g=geometry([0,1],[0,50]);for(const bad of [{minimumCoverage:1.1},{uphillFactor:0},{downhillGrade:0},{flatMaxKmh:NaN}])await assert.rejects(run(g,config(bad)))
 await assert.rejects(run({...g,elevationsM:[0,Infinity]}));await assert.rejects(run({...g,cumulativeKm:[0,-1]}));await assert.rejects(run(g,config(),.8,.6))
})
test('TM-019 real captured geometry including repeated traversal and immutability',async()=>{
 const {createGeometrySnapshot,occurrenceAt}=await snap
 const g=createGeometrySnapshot({coordinates:[[0,0],[.01,0],[0,0]],elevations:[0,50,100]})
 const from=occurrenceAt(g,g.cumulativeKm[1]),to=occurrenceAt(g,g.lengthKm)
 const before=JSON.stringify(g),r=(await api).measureTerrain(g,{id:'return',occurrenceKey:'return',from,to,lengthKm:to.distanceKm-from.distanceKm},config())
 near(r.gainM,50);near(r.uphillShare,1);assert.equal(JSON.stringify(g),before);assert(Object.isFrozen(r));assert(Object.isFrozen(r.spans));assert(Object.isFrozen(r.spans[0]))
})
test('TM-020 10001-point synthetic route reconciles coverage and span ordering',async()=>{
 const n=10001,g=geometry(Array.from({length:n},(_,i)=>i*.058),Array.from({length:n},(_,i)=>100+100*Math.sin(i/40)))
 const t=performance.now(),r=await run(g);assert.equal(r.status,'ready');near(r.knownKm,g.lengthKm);near(r.uphillShare+r.flatShare+r.downhillShare,1);assert(r.spans.length>10);near(r.spans[0].fromKm,0);near(r.spans.at(-1).toKm,g.lengthKm)
 for(let i=1;i<r.spans.length;i++)assert.equal(r.spans[i-1].toKm,r.spans[i].fromKm)
 console.log(JSON.stringify({fixture:'10001-point synthetic terrain',elapsedMs:performance.now()-t,spans:r.spans.length,distanceKm:r.distanceKm,gainM:r.gainM,lossM:r.lossM}))
})
test('TM-021 independently sampled smoothed grades agree with reported bands',async()=>{
 const km=[0,.07,.19,.25,.43,.8,1],m=[0,15,12,30,10,5,40],g=geometry(km,m)
 const r=await run(g,config({minimumCoverage:1}),.03,.92)
 function elev(x){let i=1;while(km[i]<x)i++;return m[i-1]+(m[i]-m[i-1])*(x-km[i-1])/(km[i]-km[i-1])}
 for(let q=0;q<1000;q++){
  const x=.03+(.92-.03)*(q+.5)/1000,l=Math.max(.03,x-.05),h=Math.min(.92,x+.05),slope=(elev(h)-elev(l))/((h-l)*1000)
  const band=slope>.02+1e-12?'uphill':slope<-.02-1e-12?'downhill':'flat'
  assert.equal(r.spans.find(s=>x>=s.fromKm&&x<s.toKm).band,band)
 }
})
test('TM-022 exact coverage threshold and just below threshold distinguish opt-in outcome',async()=>{
 const a=await run(geometry([0,.9,1],[0,90,null])),b=await run(geometry([0,.8999,1],[0,90,null]))
 assert.equal(a.status,'ready');near(a.coverage,.9);assert.equal(b.status,'blocked')
})
test('TM-023 disabled mode on known terrain leaves preference neutral and removes caps',async()=>{
 const g=geometry([0,.5,1],[0,50,0]),on=await run(g,config({uphillMaxKmh:13})),off=await run(g,{enabled:false})
 near(on.gainM,off.gainM);near(on.lossM,off.lossM);near(off.preferenceFactor,1);assert(off.spans.every(s=>s.maximumKmh===null));assert.equal(off.status,'disabled')
})
