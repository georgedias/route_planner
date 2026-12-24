/** Exercise enhanced facility identity, popup actions, real dialog wiring and
 * the existing read-only calculation/preview boundary without network routing. */
const {test,before,after}=require('node:test')
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path')
const {JSDOM}=require('jsdom'),{parse,compileScript}=require('@vue/compiler-sfc'),ts=require('typescript')
const {loadTs}=require('./rwgps-ts-loader.cjs')
const {enhancedModificationPlaces,enhancedModificationSelection,recommendModificationCheckpoint,canModifyAtPoi,buildEnhancedPoiPopup}=loadTs('../apps/web/src/services/poi/poiModification.ts')
const {distanceKm}=loadTs('../apps/web/src/services/routeUpdateService.ts')
const {initializeModificationDraft}=loadTs('../apps/web/src/services/routeModificationDraft.ts')
const {checkpointProximityCenter,checkpointNearbyPlaces}=loadTs('../apps/web/src/services/poi/checkpointProximity.ts')
const leg=distanceKm([0,0],[.01,0])
const route=()=>({id:'r',name:'Fixture',coordinates:[[0,0],[.01,0],[.02,0],[.01,0],[0,0]],elevations:[0,1,2,1,0],distanceUnit:'mi',targetDistanceKm:4*leg,checkpoints:[{id:'first',type:'rest',name:'First passage',distanceKm:leg,coordinates:[.01,0],restDurationMinutes:15},{id:'second',type:'rest',name:'Second passage',distanceKm:3*leg,coordinates:[.01,0],restDurationMinutes:15},{id:'f',type:'finish',name:'Finish',distanceKm:4*leg,restDurationMinutes:0}]})
const place=(matches=[3*leg],overrides={})=>({facility:{key:{provider:'osm',elementType:'way',elementId:'42'},entityIds:['fuel'],position:[.01023456,.00123456],positionKind:'representative-center',mappingConfidence:'candidate-limited',name:'Fuel <b>fixture</b>',...overrides},scopeDistanceKm:.12,matches:matches.map((distanceKm,i)=>({occurrence:{distanceKm,edgeIndex:i},geometricDistanceKm:.12})),nearCenters:[]})
test('POIRM-001 adapter preserves exact coordinates and distinct provider identities; deduplicates same identity',()=>{
 const p=place(),q=place([],{key:{provider:'osm',elementType:'node',elementId:'42'}}),before=JSON.stringify([p,q])
 const list=enhancedModificationPlaces([p,p,q]);assert.deepEqual(list.map(x=>x.id),['osm:way:42','osm:node:42']);assert.equal(list[0].longitude,.01023456);assert.equal(list[0].latitude,.00123456);assert.deepEqual(list[0].poi.occurrenceDistancesKm,[3*leg]);assert.equal(JSON.stringify([p,q]),before)
})
test('POIRM-002 invalid destination cannot initialize a route modification; no eligible checkpoint or stale key blocked',()=>{
 const r=route(),p=place(),before=JSON.stringify(r)
 assert.equal(enhancedModificationSelection([p],'osm:way:gone','reroute',r),null)
 assert.equal(enhancedModificationSelection([place([],{position:[Infinity,0]})],'osm:way:42','reroute',r),null)
 assert.equal(enhancedModificationSelection([p],'osm:way:42','invalid',r),null)
 assert.equal(canModifyAtPoi({...r,checkpoints:[r.checkpoints.at(-1)]}),false)
 assert.equal(enhancedModificationSelection([p],'osm:way:42','out-and-back',{...r,checkpoints:[r.checkpoints.at(-1)]}),null)
 for(const mode of ['out-and-back','reroute']){
  const selection=enhancedModificationSelection([p],'osm:way:42',mode,r)
  assert.deepEqual(initializeModificationDraft(enhancedModificationPlaces([p]),selection),{mode,source:'discovery',placeId:'osm:way:42'})
 }
 assert.equal(JSON.stringify(r),before)
})
test('POIRM-003 unique occurrence selects the second traversal, not geographic first match; multiple/no occurrence requires selection',()=>{
 const r=route()
 for(const mode of ['out-and-back','reroute']){
  assert.equal(recommendModificationCheckpoint(r,enhancedModificationPlaces([place()])[0],mode),'second')
  for(const matches of [[],[leg,3*leg]])assert.equal(recommendModificationCheckpoint(r,enhancedModificationPlaces([place(matches)])[0],mode),'')
  assert.equal(recommendModificationCheckpoint(r,{id:'legacy',name:null,longitude:.01023456,latitude:.00123456},mode),'first')
 }
})
test('POIRM-004 popup details and right-click actions use accessible buttons; no HTML injection or auto action',()=>{
 const doc=new JSDOM('').window.document,p=place([leg,3*leg],{website:'javascript:alert(1)'}),calls=[]
 for(const mode of ['details','actions']){
  const el=buildEnhancedPoiPopup(doc,p,mode,(km,n)=>km.toFixed(n)+' km',false,true,m=>calls.push(m),()=>calls.push('details'))
  assert.equal(el.querySelector('b'),null);assert.equal(el.querySelector('a'),null);assert.match(el.textContent,/Fuel <b>fixture<\/b>/)
  const buttons=[...el.querySelectorAll('button')];assert.equal(buttons[0].getAttribute('aria-haspopup'),'dialog');assert.equal(buttons[0].type,'button')
  assert.equal(calls.length,mode==='details'?0:2)
  buttons[0].click();buttons[1].click()
  if(mode==='actions'){assert.match(el.textContent,/intended checkpoint/);buttons[2].click()}
 }
 assert.deepEqual(calls,['out-and-back','reroute','out-and-back','reroute','details'])
 const disabled=buildEnhancedPoiPopup(doc,p,'actions',String,false,false,()=>assert.fail('disabled action called'),()=>{})
 assert(disabled.querySelector('button').disabled);disabled.querySelector('button').click();assert.match(disabled.textContent,/non-finish checkpoint/)
})
let dom,vue,Dialog,app,previous={},fetches=[],production=false,routingBodies=[]
const names=['window','document','Element','HTMLElement','SVGElement','fetch']
before(()=>{
 dom=new JSDOM('<div id="app"></div><div id="route-preview-panel"></div>',{url:'http://localhost/'})
 for(const k of names){previous[k]=Object.getOwnPropertyDescriptor(global,k);if(k!=='fetch')Object.defineProperty(global,k,{value:dom.window[k],configurable:true,writable:true})}
 dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
 dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'))}
 global.fetch=async(url,init)=>{fetches.push(String(url));if(String(url).endsWith('/routing/leg')){const body=JSON.parse(init.body);routingBodies.push(body);return new Response(JSON.stringify({coordinates:[body.from,body.to],elevations:[1,2]}))}return new Response(JSON.stringify({enabled:production}))}
 vue=require('vue')
 const file=path.resolve('apps/web/src/components/RouteModificationDialog.vue')
 const {descriptor,errors}=parse(fs.readFileSync(file,'utf8'),{filename:file});assert.equal(errors.length,0)
 const js=ts.transpileModule(compileScript(descriptor,{id:'poi-dialog-test',inlineTemplate:true}).content,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText
 const mod={exports:{}}
 new Function('module','exports','require',js)(mod,mod.exports,id=>{
  if(id==='../config/runtimeMode')return {API_BASE_URL:'/api/v1'}
  if(id.startsWith('..'))return loadTs(path.resolve(path.dirname(file),id+'.ts'))
  return require(id)
 })
 Dialog=mod.exports.default
})
after(()=>{app?.unmount();dom?.window.close();for(const k of names){if(previous[k])Object.defineProperty(global,k,previous[k]);else delete global[k]}})
const wait=async()=>{await vue.nextTick();await new Promise(r=>setTimeout(r,20));await vue.nextTick()}
async function mount(p,mode='out-and-back',enhanced=true,useProduction=false,options={}){
 app?.unmount();fetches=[];routingBodies=[];production=useProduction
 const r=vue.reactive(options.route||route()),original=JSON.stringify(r),events=[],places=vue.ref(enhanced?enhancedModificationPlaces(options.places||[p]):(options.traditionalPlaces||[{id:'legacy',name:'Legacy',longitude:.01023456,latitude:.00123456}]))
 const selection=options.manual?null:{placeId:places.value[0].id,mode}
 app=vue.createApp({render:()=>vue.h(Dialog,{route:r,places:places.value,selection,enhanced,discoveryRadiusKm:options.radius??1,formatDistance:(km,n=1)=>(options.unit==='mi'?km/1.609344:km).toFixed(n),unit:options.unit||'km',mapReady:true,selectingDestination:false,selectedDestination:null,onClose:()=>events.push(['close']),onApply:(...args)=>events.push(['apply',...args]),onPreview:result=>events.push(['preview',result])})});app.mount('#app');await wait()
 const doc=dom.window.document
 const select=name=>[...doc.querySelectorAll('label')].find(e=>e.textContent.trim().startsWith(name)).querySelector('select')
 const button=name=>[...doc.querySelectorAll('button')].find(e=>e.textContent.trim()===name)
 return {r,original,events,places,doc,select,button}
}
test('POIRM-005 actual dialog prepopulates exact enhanced destination and mode, warns mapped center, no change before calculation',async()=>{
 for(const mode of ['out-and-back','reroute']){
  const h=await mount(place(),mode)
  assert.equal(h.select('Existing checkpoint').value,'second')
  assert.equal(h.select('Destination source').value,'discovery')
  assert.equal(h.select('Discovered point of interest').value,'osm:way:42')
  assert.equal(h.select('Modification mode').value,mode)
  assert.match(h.doc.body.textContent,/Mapped center, not a verified entrance/);assert.match(h.doc.body.textContent,/requires confirmation/)
  assert.equal(fetches.length,1);assert.equal(JSON.stringify(h.r),h.original);assert.equal(h.events.length,0)
 }
})
test('POIRM-006 actual dialog requires explicit checkpoint for repeated traversal; clearing candidate disables calculation',async()=>{
 const h=await mount(place([leg,3*leg]));assert.equal(h.select('Existing checkpoint').value,'');assert(h.button('Calculate test geometry').disabled);assert.match(h.doc.body.textContent,/No occurrence is automatically chosen/)
 const cp=h.select('Existing checkpoint');cp.value='second';cp.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await wait()
 assert(!h.button('Calculate test geometry').disabled);h.places.value=[];await wait();assert(h.button('Calculate test geometry').disabled);assert.equal(JSON.stringify(h.r),h.original)
})
test('POIRM-007 actual dialog calculates test geometry through exact mapped destination and previews without Apply authorization',async()=>{
 const h=await mount(place());h.button('Calculate test geometry').click();await wait()
 assert(h.button('Preview on map'),h.doc.body.textContent)
 h.button('Preview on map').click();await wait()
 const preview=h.events.find(e=>e[0]==='preview'&&e[1])?.[1];assert(preview);assert.equal(preview.providerKind,'test')
 assert.match(JSON.stringify(preview),/0\.01023456,0\.00123456/);assert(!h.events.some(e=>e[0]==='apply'));assert(h.button('🔒 Apply route modification').disabled);assert.equal(JSON.stringify(h.r),h.original)
})
test('POIRM-008 traditional dialog retains legacy source and geographic recommendation',async()=>{
 const h=await mount(place(),'out-and-back',false);assert.equal(h.select('Discovered rest stop').value,'legacy');assert.equal(h.select('Existing checkpoint').value,'first');assert.doesNotMatch(h.doc.body.textContent,/Mapped facility destination/);assert.equal(JSON.stringify(h.r),h.original)
})

test('POIRM-009 fixture production legs use exact POI coordinate for both modes; Apply is explicit and emits unchanged transaction contract',async()=>{
 for(const mode of ['out-and-back','reroute']){
  const h=await mount(place(),mode,true,true)
  h.button('Calculate cycling route').click();await wait();assert(h.button('Preview on map'),h.doc.body.textContent)
  assert.equal(routingBodies.length,2);assert.deepEqual(routingBodies[0].to,[.01023456,.00123456]);assert.deepEqual(routingBodies[1].from,[.01023456,.00123456])
  assert.equal(JSON.stringify(h.r),h.original);assert(!h.events.some(e=>e[0]==='apply'))
  h.button('Preview on map').click();await wait()
  const apply=h.button('Apply route modification');assert(apply&&!apply.disabled,h.doc.body.textContent);assert(!h.events.some(e=>e[0]==='apply'));apply.click();await wait()
  const event=h.events.find(e=>e[0]==='apply');assert.deepEqual(event[1],{checkpointId:'second',mode,destination:{longitude:.01023456,latitude:.00123456}});assert.equal(event[2].providerKind,'production');assert.equal(JSON.stringify(h.r),h.original)
 }
})

test('POIRM-010 geographic filter uses exact physical radius and sorts nearest first without mutating inputs',()=>{
 const r=route(),center=checkpointProximityCenter(r,'second')
 assert.deepEqual(center,[.01,0]);assert.equal(checkpointProximityCenter(r,'f'),null);assert.equal(checkpointProximityCenter(r,'gone'),null)
 const sample=(id,position)=>({id,name:id,longitude:position[0],latitude:position[1]})
 const places=[sample('outside',[.02,0]),sample('boundary',[.01,.001]),sample('near',[.01,.0005]),sample('invalid',[Infinity,0])]
 const before=JSON.stringify([r,places]),radius=distanceKm(center,[.01,.001])
 assert.deepEqual(checkpointNearbyPlaces(places,center,radius).map(x=>x.place.id),['near','boundary'])
 assert.equal(checkpointNearbyPlaces(places,center,0).length,0)
 assert.equal(checkpointNearbyPlaces(places,null,radius).length,0)
 assert.equal(JSON.stringify([r,places]),before)
})
test('POIRM-011 missing stored coordinates use spherical interpolation at checkpoint chainage; no invalid location guessing',()=>{
 const r=route();delete r.checkpoints[1].coordinates;r.checkpoints[1].distanceKm=2.5*leg
 assert(Math.abs(checkpointProximityCenter(r,'second')[0]-.015)<1e-8)
 r.checkpoints[1].distanceKm=99;assert.equal(checkpointProximityCenter(r,'second'),null)
 const cross=checkpointNearbyPlaces([{id:'across',name:null,longitude:-179.999,latitude:0}],[179.999,0],.3)
 assert.equal(cross.length,1)
})
const spread=()=>[place(),place([.1],{key:{provider:'osm',elementType:'node',elementId:'10'},position:[0,.001],name:'Near start'}),place([2*leg],{key:{provider:'osm',elementType:'node',elementId:'20'},position:[.02,.001],name:'Near turn'})]
const distinctRoute=()=>{const r=route();r.checkpoints[0].coordinates=[0,0];r.checkpoints[0].distanceKm=0;return r}
async function change(h,name,value){const s=h.select(name);s.value=value;s.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await wait()}
const nearby=h=>h.doc.querySelector('.nearby-filter:not(.poi-other-filter) input')
const other=h=>h.doc.querySelector('.poi-other-filter input')
test('POIRM-012 manual dialog defaults to nearby only; checkpoint change filters, excludes old choice and never makes another request',async()=>{
 const h=await mount(place(),'out-and-back',true,false,{manual:true,places:spread(),route:distinctRoute(),radius:.5})
 assert(nearby(h).checked&&nearby(h).disabled)
 await change(h,'Existing checkpoint','first');assert(!nearby(h).disabled)
 const sel=h.select('Discovered point of interest')
 assert.deepEqual([...sel.options].map(o=>o.value),['','osm:node:10']);assert.match(h.doc.body.textContent,/1 of 3 discovered POIs within 0.50 km/)
 await change(h,'Discovered point of interest','osm:node:10')
 await change(h,'Existing checkpoint','second')
 assert.equal(sel.value,'');assert.deepEqual([...sel.options].map(o=>o.value),['','osm:way:42'])
 assert.match(h.doc.body.textContent,/Previous destination is outside/);assert(h.button('Calculate test geometry').disabled)
 nearby(h).click();await wait();assert.equal(sel.options.length,4);assert.equal(sel.value,'');assert.equal(fetches.length,1);assert.equal(JSON.stringify(h.r),h.original)
})
test('POIRM-013 map-driven POI is the only choice by default; explicit expansion and radius filter remain available',async()=>{
 const h=await mount(place(),'out-and-back',true,false,{places:spread(),route:distinctRoute(),radius:.1,unit:'mi'})
 const sel=h.select('Discovered point of interest');assert.equal(sel.value,'osm:way:42');assert(sel.disabled);assert.deepEqual([...sel.options].map(o=>o.value),['osm:way:42']);assert.equal(nearby(h),null);assert(!other(h).checked)
 other(h).click();await wait();assert(!sel.disabled);assert.equal(sel.options.length,4);assert(!nearby(h).checked);assert.equal(sel.value,'osm:way:42')
 nearby(h).click();await wait()
 assert.equal(sel.value,'');assert.equal(sel.options.length,1);assert.match(h.doc.body.textContent,/0 of 3 discovered POIs within 0.06 mi/);assert.match(h.doc.body.textContent,/No discovered POIs within this radius/)
 nearby(h).click();await wait();assert.equal(sel.options.length,4);assert.equal(sel.value,'');assert.equal(fetches.length,1)
})
test('POIRM-014 traditional mode remains unfiltered and manual custom destination remains independent',async()=>{
 const h=await mount(place(),'out-and-back',false,false,{manual:true,radius:.01})
 assert.equal(nearby(h),null);assert.equal(h.select('Discovered rest stop').options.length,2)
 const e=await mount(place(),'out-and-back',true,false,{manual:true,places:spread(),radius:.01})
 await change(e,'Existing checkpoint','second')
 await change(e,'Destination source','custom');assert.equal(nearby(e),null);assert(e.doc.querySelector('input[placeholder="-90 to 90"]'))
 assert.equal(fetches.length,1)
})


test('POIRM-015 traditional map selection is locked to the clicked place; explicit expansion and return restore it',async()=>{
 const places=[{id:'legacy',name:'Legacy',longitude:.01023456,latitude:.00123456},{id:'other',name:'Other',longitude:.02,latitude:.001}]
 const h=await mount(place(),'out-and-back',false,false,{traditionalPlaces:places})
 const sel=h.select('Discovered rest stop');assert(sel.disabled);assert.deepEqual([...sel.options].map(o=>o.value),['legacy'])
 other(h).click();await wait();assert(!sel.disabled);assert.equal(sel.options.length,3)
 await change(h,'Discovered rest stop','other');assert.equal(sel.value,'other')
 other(h).click();await wait();assert(sel.disabled);assert.equal(sel.value,'legacy');assert.equal(sel.options.length,1);assert.equal(JSON.stringify(h.r),h.original)
})
test('POIRM-016 disappearing clicked POI never silently selects an alternative',async()=>{
 const h=await mount(place(),'out-and-back',true,false,{places:spread(),route:distinctRoute()})
 const sel=h.select('Discovered point of interest');h.places.value=h.places.value.filter(p=>p.id!=='osm:way:42');await wait()
 assert(sel.disabled);assert.equal(sel.value,'');assert(h.button('Calculate test geometry').disabled);assert.match(h.doc.body.textContent,/selected POI is no longer available/)
 other(h).click();await wait();assert(!sel.disabled);assert.equal(sel.value,'');assert.equal(sel.options.length,3)
})
