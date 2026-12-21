/** Mount the actual enhanced Vue panel with real Pinia preferences and fixture HTTP. */
const {test,before,after}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {JSDOM}=require('jsdom'),{parse,compileScript}=require('@vue/compiler-sfc'),ts=require('typescript')
const {loadTs}=require('./rwgps-ts-loader.cjs')
let dom,vue,pinia,Panel,app,previous={},fetches=[]
const names=['window','document','Element','HTMLElement','SVGElement','localStorage','fetch']
before(()=>{
 dom=new JSDOM('<div id="app"></div>',{url:'http://localhost/'})
 for(const k of names){previous[k]=Object.getOwnPropertyDescriptor(global,k);if(k!=='fetch')Object.defineProperty(global,k,{value:dom.window[k],configurable:true,writable:true})}
 global.fetch=(_url,init)=>new Promise(resolve=>fetches.push({init,resolve}))
 vue=require('vue');pinia=require('pinia')
 const file=path.resolve('apps/web/src/components/PoiDiscoveryPanel.vue')
 const {descriptor,errors}=parse(fs.readFileSync(file,'utf8'),{filename:file});assert.equal(errors.length,0)
 const js=ts.transpileModule(compileScript(descriptor,{id:'poi-ui-test',inlineTemplate:true}).content,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
 const mod={exports:{}}
 new Function('module','exports','require',js)(mod,mod.exports,id=>{
  if(id==='@endurance-route-planner/shared')return loadTs('../packages/shared/src/index.ts')
  if(id==='../config/runtimeMode')return {API_BASE_URL:'/api/v1'}
  if(id.startsWith('..'))return loadTs(path.resolve(path.dirname(file),id+'.ts'))
  return require(id)
 })
 Panel=mod.exports.default
})
after(()=>{app?.unmount();dom?.window.close();for(const k of names){if(previous[k])Object.defineProperty(global,k,previous[k]);else delete global[k]}})
const route=()=>({id:'r',name:'Fixture',coordinates:[[0,0],[.1,0],[0,0]],elevations:[0,0,0],distanceUnit:'mi',checkpoints:[{id:'cp',type:'rest',name:'Stop',distanceKm:5,restDurationMinutes:30},{id:'f',type:'finish',name:'Finish',distanceKm:22.239,restDurationMinutes:0}]})
const wait=async()=>{await vue.nextTick();await new Promise(r=>setTimeout(r,15));await vue.nextTick()}
async function mount(){
 app?.unmount();dom.window.localStorage.clear();fetches=[]
 const r=vue.reactive(route()),before=JSON.stringify(r),events=[],selectedKey=vue.ref(null)
 app=vue.createApp({render:()=>vue.h(Panel,{route:r,actualDistanceKm:22.239,selectedKey:selectedKey.value,mapReady:true,onPlaces:(...args)=>events.push(args),onFocus:key=>{selectedKey.value=key}})});app.use(pinia.createPinia());app.mount('#app');await wait()
 const doc=dom.window.document
 const button=name=>[...doc.querySelectorAll('button')].find(b=>b.textContent.trim()===name)
 const select=name=>[...doc.querySelectorAll('label.field')].find(l=>l.textContent.trim().startsWith(name)).querySelector('select')
 const change=async(name,value)=>{const el=select(name);el.value=value;el.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await wait()}
 return {r,before,doc,button,select,change,events,selectedKey}
}
const result=(status='complete',candidates=[],extra={})=>new Response(JSON.stringify({contractVersion:1,catalogVersion:1,status,candidates,coverage:{plannedPartitions:1,completedPartitions:status==='complete'?1:0,truncated:false,gaps:[]},fetchedAtMs:Date.now(),fromCache:false,attribution:'OSM',diagnostics:[],...extra}))
test('POIUI-001 default preset, six categories, five radii plus legacy, no auto search',async()=>{
 const h=await mount();assert.equal(h.select('Discovery preset').value,'traditional');assert.equal(h.doc.querySelectorAll('.category').length,6);assert.equal(h.select('Search radius').options.length,6);assert.match(h.doc.body.textContent,/4 of 33 types/);assert.equal(fetches.length,0)
})
test('POIUI-002 select all, clear, defaults and empty selection disabled',async()=>{
 const h=await mount();for(const name of ['Select all','Clear','Defaults']){assert(h.button(name).classList.contains('secondary-btn'));assert.equal(h.button(name).type,'button')}h.button('Select all').click();await wait();assert.match(h.doc.body.textContent,/33 of 33 types/)
 h.button('Clear').click();await wait();assert(h.button('Search POIs').disabled)
 h.button('Defaults').click();await wait();assert(!h.button('Search POIs').disabled);assert.equal(h.select('Discovery preset').value,'traditional')
})
test('POIUI-003 display changes do not alter selected physical radius or trigger search',async()=>{
 const h=await mount();await h.change('Search radius','mi-100');assert.equal(h.select('Search radius').value,'mi-100')
 h.r.distanceUnit='km';await wait();assert.equal(h.select('Search radius').value,'mi-100');assert.match(h.select('Search radius').selectedOptions[0].textContent,/1.61 km/);assert.equal(fetches.length,0)
})
test('POIUI-004 scope controls checkpoint search and explicit cancel',async()=>{
 const h=await mount();await h.change('Search scope','checkpoints');assert(h.button('Search POIs').disabled)
 const cp=h.doc.querySelector('.checkpoint-selection input');cp.click();await wait();assert(!h.button('Search POIs').disabled)
 h.button('Search POIs').click();await wait();assert.equal(fetches.length,1);assert.equal(JSON.parse(fetches[0].init.body).shape.kind,'points')
 h.button('Cancel').click();await wait();assert(fetches[0].init.signal.aborted);fetches[0].resolve(result());await wait();assert.match(h.doc.body.textContent,/Search cancelled/);assert(!h.doc.querySelector('.result-block'))
})
test('POIUI-005 unavailable provider understood; route unchanged, retry available',async()=>{
 const h=await mount();h.button('Search POIs').click();await wait();fetches[0].resolve(result('unavailable',[],{diagnostics:['provider-not-qualified']}));await wait()
 assert.match(h.doc.body.textContent,/Discovery unavailable/);assert.match(h.doc.body.textContent,/Traditional Rest Stops remains available/);assert.match(h.doc.body.textContent,/restart the API/);assert.doesNotMatch(h.doc.querySelector('.result-block').textContent,/Retrieved|search partitions completed/);assert.equal(JSON.stringify(h.r),h.before);assert(!h.button('Search POIs').disabled)
})
test('POIUI-006 route edit and entity changes invalidate old response; unit toggle keeps valid results',async()=>{
 const h=await mount();h.button('Search POIs').click();await wait();h.r.coordinates[1][0]=.11;await wait();assert(fetches[0].init.signal.aborted);fetches[0].resolve(result());await wait();assert(!h.doc.querySelector('.result-block'))
 h.button('Search POIs').click();await wait();fetches[1].resolve(result());await wait();assert(h.doc.querySelector('.result-block'));h.r.distanceUnit='km';await wait();assert(h.doc.querySelector('.result-block'))
 await h.change('Discovery preset','bikepacking');assert(!h.doc.querySelector('.result-block'))
})
test('POIUI-007 partial result list distinguishes mapped center and multiple occurrences',async()=>{
 const h=await mount();h.button('Search POIs').click();await wait()
 const f={key:{provider:'osm',elementType:'way',elementId:'123'},entityIds:['fuel','convenience'],position:[.05,0],positionKind:'representative-center',mappingConfidence:'standard',name:'Fixture place',openingHours:'Mo-Su 08:00-20:00'}
 fetches[0].resolve(result('partial',[f],{coverage:{plannedPartitions:2,completedPartitions:1,truncated:true,gaps:['partition-2']},diagnostics:['partition-limit']}));await wait()
 const block=h.doc.querySelector('.result-block');assert.match(block.textContent,/Partial results/);assert.match(block.textContent,/1 \/ 2 search partitions completed/);assert.match(block.textContent,/Fixture place/);assert.match(block.textContent,/Route occurrences/);assert.match(block.textContent,/Mapped center, not verified entrance/);assert.match(block.textContent,/Mapped hours/);assert.equal(JSON.stringify(h.r),h.before)
})
test('POIUI-008 ordered interval controls reject reversed endpoints',async()=>{
 const h=await mount();await h.change('Search scope','interval');await h.change('From','@finish');assert(h.button('Search POIs').disabled)
 await h.change('From','@start');await h.change('To','cp');assert(!h.button('Search POIs').disabled)
 h.button('Search POIs').click();await wait();const shape=JSON.parse(fetches[0].init.body).shape;assert.equal(shape.kind,'corridor');assert.equal(shape.coordinates.length,2);assert(shape.coordinates[1][0]>.04&&shape.coordinates[1][0]<.05)
 h.button('Cancel').click();fetches[0].resolve(result());await wait()
})
test('POIUI-009 provider-specific diagnostics distinguish timeout and malformed responses',async()=>{
 const h=await mount();h.button('Search POIs').click();await wait()
 fetches[0].resolve(result('failed',[],{diagnostics:['provider-timeout','provider-html-response','provider-invalid-schema']}));await wait()
 const content=h.doc.querySelector('.result-block').textContent
 assert.match(content,/time limit/);assert.match(content,/HTML page/);assert.match(content,/elements array/)
 assert.equal(JSON.stringify(h.r),h.before)
})

test('POIUI-010 partial places emitted, filtering affects map and list only, selection and clearing synchronize',async()=>{
 const h=await mount();h.button('Select all').click();await wait();h.button('Search POIs').click();await wait()
 const f=(id,entityIds,name)=>({key:{provider:'osm',elementType:'node',elementId:id},entityIds,position:[.05,0],positionKind:'mapped-point',mappingConfidence:'standard',name})
 fetches[0].resolve(result('partial',[f('1',['fuel'],'Fuel'),f('2',['hospital'],'Hospital')],{coverage:{plannedPartitions:2,completedPartitions:1,truncated:true,gaps:['partition-2']}}));await wait()
 assert.equal(h.events.at(-1)[0].length,2);assert.match(h.doc.body.textContent,/Partial results — 2 places found/)
 await h.change('Filter displayed results','medical-emergency');assert.equal(h.events.at(-1)[0].length,1);assert.equal(h.events.at(-1)[1],'medical-emergency');assert.equal(h.doc.querySelectorAll('.place').length,1)
 h.button('Show on map').click();await wait();assert.equal(h.selectedKey.value,'osm:node:2');assert(h.doc.querySelector('.place').classList.contains('selected'))
 const label=[...h.doc.querySelectorAll('label.check')].find(l=>l.textContent.includes('Show facility names'));label.querySelector('input').click();await wait()
 assert.equal(fetches.length,1);assert.equal(h.events.at(-1)[0].length,1);assert.match(h.doc.body.textContent,/Partial results — 2 places found/)
 h.r.distanceUnit='km';await wait();assert.equal(h.doc.querySelectorAll('.place').length,1)
 h.button('Clear results').click();await wait();assert.equal(h.events.at(-1)[0].length,0);assert(!h.doc.querySelector('.place'))
 h.r.distanceUnit='mi';assert.equal(JSON.stringify(h.r),h.before)
})
test('POIUI-011 map-originated selection highlights the matching card; route edits clear map',async()=>{
 const h=await mount();h.button('Search POIs').click();await wait()
 fetches[0].resolve(result('complete',[{key:{provider:'osm',elementType:'node',elementId:'44'},entityIds:['fuel'],position:[.05,0],positionKind:'mapped-point',mappingConfidence:'standard',name:'Place'}]));await wait()
 h.selectedKey.value='osm:node:44';await wait();assert(h.doc.querySelector('.place.selected'));assert.equal(h.button('Show on map').getAttribute('aria-pressed'),'true')
 h.r.coordinates[1][0]=.11;await wait();assert.equal(h.events.at(-1)[0].length,0);assert(!h.doc.querySelector('.place'))
})
