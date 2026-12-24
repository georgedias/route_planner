/** Compile and mount the actual Vue dialog and exercise both discovery entry points. */
const {test,before,after}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {JSDOM}=require('jsdom'),{parse,compileScript}=require('@vue/compiler-sfc'),ts=require('typescript')
const {loadTs}=require('./rwgps-ts-loader.cjs')
const load=p=>loadTs(path.resolve(__dirname,'../apps/web/src/services',p))
const {capturePoiInsertionSelection,appendPoiInsertionAction}=load('poi/poiInsertionPresentation.ts')
const {buildEnhancedPoiPopup}=load('poi/poiModification.ts')
const {distanceKm}=load('routeUpdateService.ts')
const route=(coordinates=[[0,0],[.02,0],[.04,0]])=>{
 const km=coordinates.reduce((s,p,i)=>s+(i?distanceKm(coordinates[i-1],p):0),0)
 return {id:'ride',name:'Ride',source:'gpx',coordinates,elevations:coordinates.map(()=>10),distanceKm:km,targetDistanceKm:km,timeLimitMinutes:300,averageSpeedKmh:20,speedMode:'overall',distanceUnit:'mi',startTime:'07:00',startDate:'2027-04-30',clockFormat:'12h',checkpoints:[{id:'finish',type:'finish',name:'Finish',distanceKm:km,restDurationMinutes:0}]}
}
const place=(lat=.005)=>capturePoiInsertionSelection({id:'osm:node:1',name:'Fuel <b>fixture</b>',longitude:.01,latitude:lat,poi:{types:'Fuel stations',occurrenceDistancesKm:[],warnings:['Mapped center, not a verified entrance.']}})
let dom,vue,Dialog,app,previous={},fetches=[],production=false,routingBodies=[],holdLeg=false,releaseLeg
const globals=['window','document','Element','HTMLElement','SVGElement','fetch']
before(()=>{
 dom=new JSDOM('<div id="app"></div><div id="route-preview-panel"></div>',{url:'http://localhost/'})
 for(const k of globals){previous[k]=Object.getOwnPropertyDescriptor(global,k);if(k!=='fetch')Object.defineProperty(global,k,{value:dom.window[k],configurable:true,writable:true})}
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'))}
 global.fetch=async(url,init)=>{
  fetches.push(String(url))
  if(String(url).endsWith('/routing/leg')){
   const body=JSON.parse(init.body);routingBodies.push(body)
   if(holdLeg)await new Promise(resolve=>{releaseLeg=resolve})
   return new Response(JSON.stringify({coordinates:[body.from,body.to],elevations:[1,2]}))
  }
  return new Response(JSON.stringify({enabled:production}))
 }
 vue=require('vue')
 const file=path.resolve('apps/web/src/components/PoiInsertionDialog.vue')
 const {descriptor,errors}=parse(fs.readFileSync(file,'utf8'),{filename:file});assert.equal(errors.length,0)
 const js=ts.transpileModule(compileScript(descriptor,{id:'poi-insertion-dialog-test',inlineTemplate:true}).content,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
 const mod={exports:{}}
 new Function('module','exports','require',js)(mod,mod.exports,id=>{
  if(id==='../config/runtimeMode')return {API_BASE_URL:'/api/v1'}
  if(id.startsWith('..'))return loadTs(path.resolve(path.dirname(file),id+'.ts'))
  return require(id)
 })
 Dialog=mod.exports.default
})
after(()=>{app?.unmount();dom?.window.close();for(const k of globals){if(previous[k])Object.defineProperty(global,k,previous[k]);else delete global[k]}})
const wait=async()=>{await vue.nextTick();await new Promise(r=>setTimeout(r,20));await vue.nextTick()}
async function mount({r=route(),selection=place(),enabled=false,unit='mi',applyFailure=false}={}){
 app?.unmount();fetches=[];routingBodies=[];production=enabled;holdLeg=false;releaseLeg=undefined
 const active=vue.reactive(r),original=JSON.stringify(active),available=vue.ref(true),events=[]
 app=vue.createApp({render:()=>vue.h(Dialog,{route:active,selection,available:available.value,formatDistance:(km,n=2)=>(unit==='mi'?km/1.609344:km).toFixed(n),unit,mapReady:true,applyStop:async(d,result)=>{events.push(['apply',d,result]);if(applyFailure)throw Error('Injected save failure')},onPreview:value=>events.push(['preview',value]),onVisibility:value=>events.push(['visibility',value]),onClose:()=>events.push('close')})})
 app.mount('#app');await wait()
 const doc=dom.window.document
 const field=(name,tag='select')=>[...doc.querySelectorAll('label')].find(e=>e.textContent.trim().startsWith(name)).querySelector(tag)
 const button=name=>[...doc.querySelectorAll('button')].find(e=>e.textContent.trim()===name)
 return {active,original,available,events,doc,field,button}
}
async function set(element,value,event='change'){element.value=value;element.dispatchEvent(new dom.window.Event(event,{bubbles:true}));await wait()}
test('PIUI-001 new action enabled independently of relocation, exact button labels and explicit callback',()=>{
 const doc=dom.window.document,p={facility:{key:{provider:'osm',elementType:'node',elementId:'1'},entityIds:['fuel'],position:[.01,.005],name:'Fuel <b>fixture</b>',positionKind:'node',mappingConfidence:'mapped'},scopeDistanceKm:.1,matches:[],nearCenters:[]},calls=[]
 for(const mode of ['details','actions']){
  const el=buildEnhancedPoiPopup(doc,p,mode,String,false,false,()=>assert.fail('relocate disabled'),()=>{}, {enabled:true,onSelect:()=>calls.push(mode)})
  const buttons=[...el.querySelectorAll('button')];assert.equal(buttons[0].textContent,'Add new stop');assert.equal(buttons[0].getAttribute('aria-haspopup'),'dialog');assert(!buttons[0].disabled);assert(buttons[1].disabled&&buttons[2].disabled);assert.equal(el.querySelector('b'),null);buttons[0].click()
 }
 assert.deepEqual(calls,['details','actions'])
 const traditional=doc.createElement('div');appendPoiInsertionAction(doc,traditional,false,()=>assert.fail('disabled'));traditional.querySelector('button').click();assert(traditional.querySelector('button').disabled)
})
test('PIUI-002 single occurrence recommended, default rest stop, no route mutation or routing leg',async()=>{
 const h=await mount();assert.equal(h.field('Route occurrence').value,'0');assert.equal(h.field('Checkpoint name','input').value,'Fuel <b>fixture</b>');assert.equal(h.field('Checkpoint type').value,'rest');assert.equal(h.field('Stop duration','input').value,'30');assert.match(h.doc.body.textContent,/out and back/i);assert.match(h.doc.body.textContent,/mi from POI/);assert.equal(routingBodies.length,0);assert.equal(fetches.length,1);assert.equal(JSON.stringify(h.active),h.original)
})
test('PIUI-003 repeated passage requires explicit choice and calculation is read-only',async()=>{
 const h=await mount({r:route([[0,0],[.02,0],[0,0]])});assert.equal(h.field('Route occurrence').value,'-1');assert(h.button('Calculate test geometry').disabled)
 await set(h.field('Route occurrence'),'1');assert(!h.button('Calculate test geometry').disabled);h.button('Calculate test geometry').click();await wait();assert.match(h.doc.body.textContent,/Test geometry — not navigable/);assert.match(h.doc.body.textContent,/Active route unchanged/);assert.equal(JSON.stringify(h.active),h.original);assert(!h.button('Apply'))
})
test('PIUI-004 direct checkpoint calculation requires no routing request and retains distance',async()=>{
 const h=await mount({selection:place(0),unit:'km'});assert.equal(fetches.length,0);assert.match(h.doc.body.textContent,/Add checkpoint directly on route/);h.button('Calculate checkpoint').click();await wait();assert.match(h.doc.body.textContent,/On-route checkpoint calculation/);assert.match(h.doc.body.textContent,/Added riding distance0.00 km/);assert.equal(fetches.length,0);assert.equal(JSON.stringify(h.active),h.original)
})
test('PIUI-005 production legs use exact POI and editing draft invalidates result',async()=>{
 const h=await mount({enabled:true});h.button('Calculate cycling route').click();await wait();assert.match(h.doc.body.textContent,/Cycling route calculation/);assert.equal(routingBodies.length,2);assert.deepEqual(routingBodies[0].to,[.01,.005]);assert.deepEqual(routingBodies[1].from,[.01,.005]);assert.equal(JSON.stringify(h.active),h.original)
 await set(h.field('Checkpoint name','input'),'Changed','input');assert.doesNotMatch(h.doc.body.textContent,/Cycling route calculation/);assert(!h.button('Calculate cycling route').disabled)
})
test('PIUI-006 stale discovery, stale route and invalid form block calculation',async()=>{
 let h=await mount();await set(h.field('Checkpoint name','input'),' ','input');assert(h.button('Calculate test geometry').disabled);await set(h.field('Checkpoint name','input'),'Valid','input');assert(!h.button('Calculate test geometry').disabled)
 h.available.value=false;await wait();assert(h.button('Calculate test geometry').disabled);assert.match(h.doc.body.textContent,/discovery results changed/)
 h=await mount();h.active.name='Changed';await wait();assert(h.button('Calculate test geometry').disabled)
})
test('PIUI-007 cancellation invalidates pending provider and Close preserves route',async()=>{
 const h=await mount({enabled:true});holdLeg=true;h.button('Calculate cycling route').click();await wait();assert.equal(routingBodies.length,1);h.button('Cancel calculation').click();await wait();releaseLeg();await wait();assert.equal(routingBodies.length,1);assert.doesNotMatch(h.doc.body.textContent,/Cycling route calculation/);h.button('Close').click();await wait();assert.deepEqual(h.events,['close']);assert.equal(JSON.stringify(h.active),h.original)
})
test('PIUI-008 App wires both discovery modes and blocks route mutation while new dialog is open',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../apps/web/src/App.vue'),'utf8')
 assert.match(source,/appendPoiInsertionAction\(document,content,canInsertAtPoi\(store.route,place\),/);assert.match(source,/onSelect:\(\)=>\{if\(current\(\)\)openPoiInsertion\(key\)\}/);assert.match(source,/<PoiInsertionDialog v-if="poiInsertion"[^>]+:available="poiInsertionAvailable"/);assert.match(source,/if \(!map \|\| routePreview.value \|\| poiInsertion.value \|\| store.route.coordinates.length < 2\) return/)
})

test('PIUI-009 routing status avoids the footer status class and wraps at full dialog width',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../apps/web/src/components/PoiInsertionDialog.vue'),'utf8')
 assert.match(source,/class="modal-field-note poi-routing-status"/)
 assert.doesNotMatch(source,/class="modal-field-note status"/)
 assert.match(source,/\.poi-routing-status\s*\{[^}]*width:100%;[^}]*max-width:100%;[^}]*white-space:normal;[^}]*overflow-wrap:anywhere;/)
})


test('PIUI-010 production preview moves result to map panel; Apply emits exact validated transaction and closes',async()=>{
 const h=await mount({enabled:true});h.button('Calculate cycling route').click();await wait()
 assert(!h.button('Apply new checkpoint'));h.button('Preview on map').click();await wait()
 assert(!h.doc.querySelector('dialog').open);assert(h.doc.querySelector('#route-preview-panel .poi-preview-panel'))
 const event=h.events.find(e=>Array.isArray(e)&&e[0]==='preview'&&e[1]);assert(event);assert.equal(event[1].result.calculation.providerKind,'production')
 assert.equal(JSON.stringify(h.active),h.original);assert(!h.button('Apply new checkpoint').disabled)
 h.button('Apply new checkpoint').click();await wait()
 const applied=h.events.find(e=>Array.isArray(e)&&e[0]==='apply');assert.deepEqual(applied[1],event[1].draft);assert.deepEqual(applied[2],event[1].result)
 assert(h.events.includes('close'));assert(h.events.some(e=>Array.isArray(e)&&e[0]==='preview'&&e[1]===null))
})
test('PIUI-011 direct preview may apply without provider; test geometry cannot apply',async()=>{
 let h=await mount({selection:place(0)});h.button('Calculate checkpoint').click();await wait();h.button('Preview on map').click();await wait()
 assert(!h.button('Apply new checkpoint').disabled);assert.equal(fetches.length,0);h.button('Apply new checkpoint').click();await wait()
 assert.equal(h.events.find(e=>Array.isArray(e)&&e[0]==='apply')[2].calculation,null)
 h=await mount();h.button('Calculate test geometry').click();await wait();h.button('Preview on map').click();await wait()
 assert(h.button('Apply new checkpoint').disabled);h.button('Apply new checkpoint').click();await wait();assert(!h.events.some(e=>Array.isArray(e)&&e[0]==='apply'))
})
test('PIUI-012 edit preserves candidate until configuration changes; cancel clears preview',async()=>{
 const h=await mount({enabled:true});h.button('Calculate cycling route').click();await wait();h.button('Preview on map').click();await wait()
 h.button('Edit new stop').click();await wait();assert(h.doc.querySelector('dialog').open);assert(h.button('Preview on map'));assert(!h.doc.querySelector('#route-preview-panel .poi-preview-panel'))
 await set(h.field('Checkpoint name','input'),'Changed','input');assert(!h.button('Preview on map'))
 h.button('Calculate cycling route').click();await wait();h.button('Preview on map').click();await wait();h.button('Cancel preview').click();await wait()
 assert(h.events.includes('close'));assert.equal(JSON.stringify(h.active),h.original)
})
test('PIUI-013 stale preview invalidates Apply and reopens configuration',async()=>{
 const h=await mount({enabled:true});h.button('Calculate cycling route').click();await wait();h.button('Preview on map').click();await wait()
 h.available.value=false;await wait();assert(h.doc.querySelector('dialog').open);assert(!h.button('Apply new checkpoint'));assert(h.button('Calculate cycling route').disabled)
 assert(h.events.some(e=>Array.isArray(e)&&e[0]==='preview'&&e[1]===null))
})
test('PIUI-014 failed Apply displays error and leaves preview available for retry',async()=>{
 const h=await mount({enabled:true,applyFailure:true});h.button('Calculate cycling route').click();await wait();h.button('Preview on map').click();await wait();h.button('Apply new checkpoint').click();await wait()
 assert.match(h.doc.querySelector('#route-preview-panel').textContent,/Injected save failure/);assert(!h.button('Apply new checkpoint').disabled);assert(!h.events.includes('close'));assert.equal(JSON.stringify(h.active),h.original)
})
