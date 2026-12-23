/** Mount the actual enhanced Vue panel with real Pinia preferences and fixture HTTP. */
const {test,before,after}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {JSDOM}=require('jsdom'),{parse,compileScript}=require('@vue/compiler-sfc'),ts=require('typescript')
const {loadTs}=require('./rwgps-ts-loader.cjs')
let dom,vue,pinia,Panel,Help,app,previous={},fetches=[]
const names=['window','document','Element','HTMLElement','SVGElement','localStorage','fetch']
before(()=>{
 dom=new JSDOM('<div id="app"></div>',{url:'http://localhost/'})
 for(const k of names){previous[k]=Object.getOwnPropertyDescriptor(global,k);if(k!=='fetch')Object.defineProperty(global,k,{value:dom.window[k],configurable:true,writable:true})}
 // JSDOM has no browser top layer. Stub the native modal operations only.
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'))}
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
 const helpFile=path.resolve('apps/web/src/components/PoiDiscoveryHelp.vue')
 const parsed=parse(fs.readFileSync(helpFile,'utf8'),{filename:helpFile});assert.equal(parsed.errors.length,0)
 const helpJs=ts.transpileModule(compileScript(parsed.descriptor,{id:'poi-help-test',inlineTemplate:true}).content,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
 const helpMod={exports:{}}
 new Function('module','exports','require',helpJs)(helpMod,helpMod.exports,require)
 Help=helpMod.exports.default
})
after(()=>{app?.unmount();dom?.window.close();for(const k of names){if(previous[k])Object.defineProperty(global,k,previous[k]);else delete global[k]}})
const route=()=>({id:'r',name:'Fixture',coordinates:[[0,0],[.1,0],[0,0]],elevations:[0,0,0],distanceUnit:'mi',checkpoints:[{id:'cp',type:'rest',name:'Stop',distanceKm:5,restDurationMinutes:30},{id:'f',type:'finish',name:'Finish',distanceKm:22.239,restDurationMinutes:0}]})
const wait=async()=>{await vue.nextTick();await new Promise(r=>setTimeout(r,15));await vue.nextTick()}
async function mount(withHelp=false){
 app?.unmount();dom.window.localStorage.clear();fetches=[]
 const r=vue.reactive(route()),before=JSON.stringify(r),events=[],selectedKey=vue.ref(null)
 const discoveryMode=vue.ref('enhanced')
 const renderPanel=()=>vue.h(Panel,{route:r,actualDistanceKm:22.239,selectedKey:selectedKey.value,mapReady:true,onPlaces:(...args)=>events.push(args),onFocus:key=>{selectedKey.value=key}})
 app=vue.createApp({render:()=>withHelp?vue.h('div',{class:'poi-panel'},[vue.h('div',{class:'panel-heading'},['Point of interest discovery',vue.h(Help)]),discoveryMode.value==='enhanced'?renderPanel():vue.h('p','Traditional Rest Stops')]):renderPanel()});app.use(pinia.createPinia());app.mount('#app');await wait()
 const doc=dom.window.document
 const button=name=>[...doc.querySelectorAll('button')].find(b=>b.textContent.trim()===name)
 const select=name=>[...doc.querySelectorAll('label.field')].find(l=>l.textContent.trim().startsWith(name)).querySelector('select')
 const change=async(name,value)=>{const el=select(name);el.value=value;el.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await wait()}
 return {r,before,doc,button,select,change,events,selectedKey,discoveryMode}
}
const result=(status='complete',candidates=[],extra={})=>new Response(JSON.stringify({contractVersion:1,catalogVersion:1,status,candidates,coverage:{plannedPartitions:1,completedPartitions:status==='complete'?1:0,truncated:false,gaps:[]},fetchedAtMs:Date.now(),fromCache:false,attribution:'OSM',diagnostics:[],...extra}))
test('POIUI-001 default preset, six categories, five radii plus legacy, no auto search',async()=>{
 const h=await mount();assert.equal(h.select('Discovery preset').value,'traditional');assert.equal(h.doc.querySelectorAll('.category').length,6);assert.equal(h.select('Search radius').options.length,6);assert.match(h.doc.body.textContent,/7 of 36 types/);assert.equal(fetches.length,0)
})
test('POIUI-002 select all, clear, defaults and empty selection disabled',async()=>{
 const h=await mount();for(const name of ['Select all','Clear','Defaults']){assert(h.button(name).classList.contains('secondary-btn'));assert.equal(h.button(name).type,'button')}h.button('Select all').click();await wait();assert.match(h.doc.body.textContent,/36 of 36 types/)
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
 const block=h.doc.querySelector('.result-block');assert.match(block.textContent,/Partial results/);assert.match(block.textContent,/1 of 2 route sections searched/);assert.match(block.textContent,/Fixture place/);assert.match(block.textContent,/Route occurrences/);assert.match(block.textContent,/Mapped center, not verified entrance/);assert.match(block.textContent,/Mapped hours/);assert.equal(JSON.stringify(h.r),h.before)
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

test('POIUI-012 shared modal opens from main heading, covers both modes and never starts a search',async()=>{
 const h=await mount(true),help=h.doc.querySelector('[aria-label="Help: Point of interest discovery"]')
 assert(help.closest('.panel-heading'));assert(!h.doc.querySelector('.enhanced-poi .poi-help-icon'))
 const panel=h.doc.querySelector('#poi-discovery-help')
 assert.equal(panel.tagName,'DIALOG');assert.equal(panel.parentElement,h.doc.body)
 assert.equal(panel.open,false);assert.equal(help.getAttribute('aria-haspopup'),'dialog')
 help.click();await wait()
 assert.equal(help.getAttribute('aria-expanded'),'true');assert.equal(panel.open,true)
 assert.equal(h.doc.activeElement,panel.querySelector('#poi-help-title'))
 for(const words of ['How to discover','Traditional Rest Stops','Enhanced POI Discovery','250 query coordinates','20,000 route points','four provider attempts','500 returned candidates','OpenStreetMap','not that no facilities exist','Auto Compute','another mapping application','Modify Route and custom coordinates','Worldwide discovery','Automatic provider selection','Facility availability','Missing facilities','Riders do not need to configure providers or geographic regions','including the search radius','not where you live','Some areas may not have a qualified alternate','Polar and date-line-crossing scopes are not currently supported'])assert(panel.textContent.includes(words),words)
 assert(!panel.textContent.includes('Provider coverage is configured by the ERP administrator'))
 panel.querySelector('[aria-label="Close POI discovery help"]').click();await wait()
 assert.equal(panel.open,false);assert.equal(help.getAttribute('aria-expanded'),'false');assert.equal(h.doc.activeElement,help)
 h.discoveryMode.value='traditional';await wait()
 assert(!h.doc.querySelector('.enhanced-poi'));assert.equal(h.doc.querySelector('[aria-label="Help: Point of interest discovery"]'),help)
 help.click();await wait();assert.equal(panel.open,true)
 panel.dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));await wait()
 assert.equal(panel.open,false);assert.equal(help.getAttribute('aria-expanded'),'false');assert.equal(h.doc.activeElement,help)
 help.click();await wait();panel.querySelector('.poi-help-footer button').click();await wait();assert.equal(panel.open,false)
 assert.equal(fetches.length,0);assert.equal(JSON.stringify(h.r),h.before)
})
test('POIUI-012a actual App places the shared Help in the unconditional panel heading',()=>{
 const appSource=fs.readFileSync(path.resolve('apps/web/src/App.vue'),'utf8')
 assert.match(appSource,/import PoiDiscoveryHelp from '\.\/components\/PoiDiscoveryHelp\.vue'/)
 assert.match(appSource,/<div class="panel-heading">⌖ Point of interest discovery <PoiDiscoveryHelp \/><\/div>[\s\S]*?<PoiDiscoveryPanel v-if="discoveryMode === 'enhanced'"/)
 assert.equal((appSource.match(/<PoiDiscoveryHelp \/>/g)||[]).length,1)
})
test('POIUI-013 complete empty result has careful wording and a warning tone',async()=>{
 const h=await mount();h.button('Search POIs').click();await wait();fetches[0].resolve(result());await wait()
 const block=h.doc.querySelector('.feedback')
 assert.match(block.textContent,/no mapped places returned/);assert.match(block.textContent,/1 of 1 route section searched/);assert.match(block.textContent,/does not necessarily mean/);assert(block.classList.contains('warning'))
})
test('POIUI-014 Coldwater variety store can be returned under enhanced Traditional; successful fallback and singular count',async()=>{
 const h=await mount();h.button('Search POIs').click();await wait()
 const request=JSON.parse(fetches[0].init.body);assert(request.entityIds.includes('variety-store'))
 const place={key:{provider:'osm',elementType:'way',elementId:'1221243179'},entityIds:['variety-store'],position:[.05,0],positionKind:'representative-center',mappingConfidence:'standard',name:'Dollar General'}
 fetches[0].resolve(result('complete',[place],{diagnostics:['provider-failover']}));await wait()
 const block=h.doc.querySelector('.feedback');assert(block.classList.contains('success'));assert.match(block.textContent,/1 place found/);assert.match(block.textContent,/alternate search provider/);assert.match(h.doc.querySelector('.place').textContent,/Discount and variety stores/)
})
test('POIUI-015 checkpoint search reports areas, not search engines or partitions',async()=>{
 const h=await mount();await h.change('Search scope','checkpoints');h.doc.querySelector('.checkpoint-selection input').click();await wait()
 h.button('Search POIs').click();await wait();fetches[0].resolve(result());await wait()
 assert.match(h.doc.querySelector('.feedback').textContent,/1 of 1 search area completed/);assert.doesNotMatch(h.doc.querySelector('.feedback').textContent,/partition|search engines|Truncated/)
})
test('POIUI-016 partial section coverage warning retains verified map and list results',async()=>{
 const h=await mount();h.button('Search POIs').click();await wait()
 const place={key:{provider:'osm',elementType:'node',elementId:'11'},entityIds:['fuel'],position:[.05,0],positionKind:'mapped-point',mappingConfidence:'standard',name:'Verified stop'}
 fetches[0].resolve(result('partial',[place],{coverage:{plannedPartitions:3,completedPartitions:2,truncated:false,gaps:['partition-2']},diagnostics:['provider-coverage-unavailable']}));await wait()
 const block=h.doc.querySelector('.feedback')
 assert(block.classList.contains('warning'));assert.match(block.textContent,/Partial results — 1 place found/);assert.match(block.textContent,/2 of 3 route sections searched/);assert.match(block.textContent,/one or more requested search areas/);assert.doesNotMatch(block.textContent,/entire selected area/)
 assert.match(h.doc.querySelector('.place').textContent,/Verified stop/);assert.equal(h.events.at(-1)[0].length,1);assert.equal(JSON.stringify(h.r),h.before)
})
