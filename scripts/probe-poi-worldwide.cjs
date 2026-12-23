/** Opt-in, single-request local ERP smoke probe. Public city-centre coordinates
 * are synthetic QA inputs, never rider data. A successful response is evidence
 * for this sample only, not proof of provider-wide geographic coverage. */
const PLACES=Object.freeze({
 'kansas':Object.freeze([-96.5717,39.1836]),
 'coldwater':Object.freeze([-86.7135615,35.0198338]),
 'london':Object.freeze([-.1276,51.5072]),
 'lisbon':Object.freeze([-9.1393,38.7223]),
 'paris':Object.freeze([2.3522,48.8566]),
 'tokyo':Object.freeze([139.6917,35.6895]),
 'sydney':Object.freeze([151.2093,-33.8688]),
 'sao-paulo':Object.freeze([-46.6333,-23.5505]),
 'nairobi':Object.freeze([36.8219,-1.2921]),
 'guatemala-city':Object.freeze([-90.5069,14.6349]),
})
function requestFor(place){
 if(!Object.hasOwn(PLACES,place))throw Error('Unknown sample location')
 return {contractVersion:1,catalogVersion:1,entityIds:['cafe','restaurant','convenience','supermarket','fuel','variety-store','grocery-store','general-store'],radiusId:'mi-050',shape:{kind:'points',centers:[PLACES[place]]}}
}
function assess(payload,now=Date.now(),maxAgeHours=168){
 const r=payload,c=r?.coverage
 if(r?.contractVersion!==1||r?.catalogVersion!==1||!Array.isArray(r.candidates)||r.candidates.length>500||!c||c.plannedPartitions!==1||![0,1].includes(c.completedPartitions)||typeof c.truncated!=='boolean'||!Array.isArray(c.gaps)||!['complete','partial','unavailable','failed'].includes(r.status)||typeof r.fromCache!=='boolean')throw Error('Unexpected ERP discovery response')
 if(!r.candidates.every(f=>f?.key?.provider==='osm'&&['node','way','relation'].includes(f.key.elementType)&&typeof f.key.elementId==='string'&&/^\d+$/.test(f.key.elementId)&&Array.isArray(f.entityIds)&&f.entityIds.length>0&&Array.isArray(f.position)&&f.position.length===2&&f.position.every(Number.isFinite)&&Math.abs(f.position[0])<=180&&Math.abs(f.position[1])<=90))throw Error('Unexpected mapped place in ERP discovery response')
 const stamp=typeof r.osmTimestamp==='string'?Date.parse(r.osmTimestamp):NaN
 const ageHours=(now-stamp)/3600000
 const fresh=Number.isFinite(ageHours)&&ageHours>=-5/60&&ageHours<=maxAgeHours
 const complete=r.status==='complete'&&c.completedPartitions===1&&!c.truncated&&!c.gaps.length
 const reasons=[]
 if(!complete)reasons.push('coverage-not-complete')
 if(!fresh)reasons.push('freshness-not-confirmed')
 if(!r.candidates.length)reasons.push('no-positive-mapped-place')
 if(r.fromCache)reasons.push('cached-result')
 return {outcome:reasons.length?'INCONCLUSIVE':'PASS',status:r.status,completedSections:c.completedPartitions,plannedSections:c.plannedPartitions,candidates:r.candidates.length,osmTimestamp:Number.isFinite(stamp)?new Date(stamp).toISOString():null,ageHours:Number.isFinite(ageHours)?Math.round(ageHours*100)/100:null,fromCache:r.fromCache,reasons,diagnostics:Array.isArray(r.diagnostics)?r.diagnostics.filter(x=>typeof x==='string'&&/^[a-z0-9-]{1,100}$/.test(x)):[]}
}
async function run(place,{port=3000,maxAgeHours=168,fetcher=fetch,now=Date.now}={}){
 if(!Number.isSafeInteger(port)||port<1||port>65535)throw Error('Invalid local API port')
 if(!Number.isSafeInteger(maxAgeHours)||maxAgeHours<1||maxAgeHours>8760)throw Error('Invalid maximum data age')
 const request=requestFor(place)
 const response=await fetcher('http://127.0.0.1:'+port+'/api/v1/pois/search',{method:'POST',redirect:'error',headers:{'content-type':'application/json',accept:'application/json'},body:JSON.stringify(request),signal:AbortSignal.timeout(75000)})
 if(!response.ok)throw Error('Local ERP API returned HTTP '+response.status)
 return {sample:place,...assess(await response.json(),now(),maxAgeHours)}
}
if(require.main===module){
 const place=process.argv[2]
 if(!place||place==='--help'||place==='--list'){
  console.log('Usage: node scripts/probe-poi-worldwide.cjs <sample> [local-port]\nSamples: '+Object.keys(PLACES).join(', ')+'\nOne local API request; no automatic retry. Wait at least 60 seconds between probes to respect the shared upstream budget.')
 }else if(process.argv.length>4||!Object.hasOwn(PLACES,place)){
  console.error('Unknown sample or too many arguments. Use --list.');process.exitCode=2
 }else run(place,{port:process.argv[3]===undefined?3000:Number(process.argv[3]),maxAgeHours:Number(process.env.ERP_POI_OVERPASS_MAX_DATA_AGE_HOURS||168)}).then(r=>{
  console.log(JSON.stringify(r,null,2))
  console.log('Inspect the ERP API diagnostic log for actual provider ID(s). A sample PASS is not complete provider qualification.')
  if(r.outcome!=='PASS')process.exitCode=2
 }).catch(e=>{console.error('Probe could not complete: '+(e instanceof Error?e.message:'unknown error'));process.exitCode=2})
}
module.exports={PLACES,requestFor,assess,run}
