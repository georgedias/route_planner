/**
 * Mounts the actual Auto Compute dialog with an injectable browser-worker port.
 * Real runner responses exercise the production protocol and presentation.
 * Fault, cancellation and stale-response tests deliberately control delivery.
 */
const {test,before,after}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path'),os=require('node:os')
const {pathToFileURL}=require('node:url')
const {JSDOM}=require('jsdom'),{parse,compileScript}=require('@vue/compiler-sfc'),ts=require('typescript')
const runner=import('../apps/web/src/services/planning/autoComputeRunner.ts')
const protocol=import('../apps/web/src/services/planning/computationProtocol.ts')
const presentation=import('../apps/web/src/services/planning/computationPresentation.ts')
const route=()=>({
  id:'r',name:'Worker UI fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],
  distanceKm:99,targetDistanceKm:3,timeLimitMinutes:60,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',
  startDate:'2026-06-21',startTime:'06:00',
  checkpoints:[{id:'f',name:'Finish',type:'finish',distanceKm:3,restDurationMinutes:5},{id:'c',name:'Rest',type:'rest',distanceKm:1,averageSpeedKmh:20,restDurationMinutes:2}],
  planning:{schemaVersion:1,strategy:'balanced',desiredBufferSec:30,startZoneId:'America/Chicago',
    speedBoundsKmh:{min:10,preferred:24,max:40},restBoundsSec:{min:0,preferred:120,max:600},speedOverridesByLegId:{},restOverridesByCheckpointId:{},restAllocation:'preferred',
    night:{mode:'disabled'},terrain:{enabled:false},poiLinksByCheckpointId:{}}
})
let dom,vue,Dialog,dir,previous,workers=[],app
const globals=['window','document','Document','Element','HTMLElement','SVGElement','location','Worker']
class FakeWorker {
  constructor(url,options){assert.match(String(url),/autoCompute\.worker\.ts$/);assert.equal(options.type,'module');workers.push(this);this.terminated=0}
  postMessage(request){this.request=request}
  terminate(){this.terminated++}
  emit(fields){this.onmessage?.({data:{protocol:1,id:this.request.id,revision:this.request.revision,...fields}})}
  async complete(transform=m=>m){await (await runner).runComputationRequest(this.request,m=>this.emit(transform(structuredClone(m))))}
}
before(async()=>{
  dom=new JSDOM('<div id="app"></div>',{url:'http://localhost/'})
  previous=Object.fromEntries(globals.map(k=>[k,global[k]]))
  for(const k of globals)global[k]=dom.window[k]
  global.Worker=FakeWorker
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'))}
  dir=fs.mkdtempSync(path.join(os.tmpdir(),'erp-compute-ui-'))
  const component=path.resolve('apps/web/src/components/AutoComputeDialog.vue')
  const {descriptor,errors}=parse(fs.readFileSync(component,'utf8'),{filename:component})
  assert.equal(errors.length,0)
  let code=ts.transpileModule(compileScript(descriptor,{id:'compute-ui-test',inlineTemplate:true}).content,
    {compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText
  code=code.replace(/from ["'](vue|\.\.\/services\/planning\/[^"']+)["']/g,(_,id)=>'from '+JSON.stringify(pathToFileURL(id==='vue'?require.resolve('vue'):path.resolve(path.dirname(component),id+'.ts')).href))
  const file=path.join(dir,'dialog.mjs');fs.writeFileSync(file,code)
  vue=require('vue');Dialog=(await import(pathToFileURL(file).href)).default
})
after(()=>{app?.unmount();dom?.window.close();for(const k of globals){if(previous?.[k]===undefined)delete global[k];else global[k]=previous[k]}if(dir)fs.rmSync(dir,{recursive:true,force:true})})
const tick=async()=>{await Promise.resolve();await vue.nextTick();await Promise.resolve();await vue.nextTick()}
async function mount(seed=route(),applyPlan){
  app?.unmount();workers=[];global.Worker=FakeWorker
  const r=vue.reactive(seed),workspace=vue.ref('rwgps:123'),before=JSON.stringify(r),close=vue.ref(0)
  app=vue.createApp({render:()=>vue.h(Dialog,{route:r,workspaceKey:workspace.value,applyPlan,onClose:()=>close.value++})});app.mount('#app')
  const doc=dom.window.document,button=text=>[...doc.querySelectorAll('button')].find(b=>b.textContent.trim()===text)
  const label=text=>[...doc.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(text))
  const input=text=>{const l=label(text);return l.htmlFor?doc.getElementById(l.htmlFor):l.querySelector('input,select')}
  const edit=async(text,value)=>{const el=input(text);el.value=value;el.dispatchEvent(new dom.window.Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));await tick()}
  const ack=async()=>{const e=doc.querySelector('.ac-distance-warning input');e.checked=true;e.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick()}
  const run=async()=>{button('Calculate').click();await tick();return workers.at(-1)}
  const result=()=>doc.querySelector('.ac-result')?.textContent??''
  return {doc,button,edit,ack,run,result,r,before,workspace,close}
}
test('CU-001 requires mismatch acknowledgement and valid draft; no worker created prematurely',async()=>{
  const h=await mount();assert(h.button('Calculate').disabled);h.button('Calculate').click();assert.equal(workers.length,0)
  await h.ack();assert(!h.button('Calculate').disabled);await h.edit('Minimum moving speed','');assert(h.button('Calculate').disabled);assert.equal(workers.length,0)
  assert(h.button('Apply').disabled);assert.equal(JSON.stringify(h.r),h.before)
})
test('CU-002 calculation captures current draft and workspace; real static result renders without applying',async()=>{
  const h=await mount();await h.ack();await h.edit('Desired finish buffer','2');const w=await h.run()
  const input=(await protocol).decodeComputationRequest(w.request).input
  assert.equal(input.workspaceKey,'rwgps:123');assert.equal(input.route.planning.desiredBufferSec,120);assert(input.acknowledgeMismatch)
  assert(h.button('Validate configuration').disabled);assert(h.button('Cancel computation'));assert(h.doc.querySelector('progress'))
  await w.complete();await tick();assert.match(h.result(),/Feasible pacing plan found/);assert.match(h.result(),/Static optimization/);assert.match(h.result(),/Time remaining at completion/);assert.match(h.result(),/Fastest possible ride time/);assert.match(h.result(),/Cannot finish sooner than/);assert.match(h.result(),/Fastest valid ride found/);assert.match(h.result(),/this time may not be achievable/);assert.doesNotMatch(h.result(),/Proven lower bound|Verified upper bound|Bound gap/);assert(h.button('Apply').disabled)
  assert.equal(w.terminated,1);assert.equal(JSON.stringify(h.r),h.before)
})
test('CU-003 dynamic nighttime strategy uses actual worker runner report',async()=>{
  const r=route();r.planning.night={mode:'automatic',maxKmh:12}
  const h=await mount(r);await h.ack();const w=await h.run();await w.complete();await tick()
  assert.match(h.result(),/Time-dependent optimization/);assert.match(h.result(),/Feasible pacing plan found/);assert.equal(JSON.stringify(h.r),h.before)
})
test('CU-004 phase progress is semantic and indeterminate, not fake percent',async()=>{
  const h=await mount();await h.ack();const w=await h.run();w.emit({type:'progress',stage:'validating'});await tick()
  assert.match(h.doc.querySelector('.ac-progress').textContent,/Validating route/);assert(!h.doc.querySelector('progress').hasAttribute('value'))
  w.emit({type:'progress',stage:'normalizing'});await tick();assert.match(h.doc.querySelector('.ac-progress').textContent,/Resolving ride start/)
})
test('CU-005 cancel terminates, restores Calculate, suppresses late result and permits restart',async()=>{
  const h=await mount();await h.ack();const w=await h.run();const late=w.onmessage
  h.button('Cancel computation').click();await tick();assert.equal(w.terminated,1);assert.match(h.result(),/Computation cancelled/);assert(!h.button('Calculate').disabled)
  late({data:{protocol:1,id:w.request.id,revision:w.request.revision,type:'result',report:{}}});await tick();assert.match(h.result(),/Computation cancelled/)
  const w2=await h.run();await w2.complete();await tick();assert.match(h.result(),/Feasible pacing plan found/)
})
test('CU-006 draft edit during run invalidates immediately; stale callback cannot overwrite a new job',async()=>{
  const h=await mount();await h.ack();const w=await h.run(),late=w.onmessage
  await h.edit('Desired finish buffer','4');assert.equal(w.terminated,1);assert.equal(h.result(),'')
  const w2=await h.run();late({data:{protocol:1,id:w.request.id,revision:w.request.revision,type:'result',report:null}})
  await w2.complete();await tick();assert.match(h.result(),/Feasible pacing plan found/);assert.equal(JSON.stringify(h.r),h.before)
})
test('CU-007 edit after result clears it; reverting the edit never resurrects it',async()=>{
  const h=await mount();await h.ack();const w=await h.run();await w.complete();await tick();assert(h.result())
  await h.edit('Desired finish buffer','1');assert.equal(h.result(),'');await h.edit('Desired finish buffer','0.5');assert.equal(h.result(),'')
})
test('CU-008 active route changes terminate and block calculation until reopen',async()=>{
  const h=await mount();await h.ack();const w=await h.run();h.r.name='Changed externally';await tick()
  assert.equal(w.terminated,1);assert(h.button('Calculate').disabled);assert.match(h.doc.querySelector('[role=alert]').textContent,/route or workspace changed/);assert.equal(h.result(),'')
})
test('CU-009 workspace identity change clears previously completed result',async()=>{
  const h=await mount();await h.ack();const w=await h.run();await w.complete();await tick();assert(h.result())
  h.workspace.value='guest';await tick();assert.equal(h.result(),'');assert(h.button('Calculate').disabled)
})
test('CU-010 close terminates current worker without writing original route',async()=>{
  const h=await mount();await h.ack();const w=await h.run();h.button('Close').click();await tick()
  assert.equal(w.terminated,1);assert.equal(h.close.value,1);assert.equal(JSON.stringify(h.r),h.before)
})
test('CU-011 assessment-only is explicitly non-mutating and is not presented as a proposal',async()=>{
  const h=await mount();await h.ack();await h.edit('Strategy','assess-only');const w=await h.run();await w.complete();await tick()
  assert.match(h.result(),/Existing plan assessed/);assert.match(h.result(),/Assessment only/);assert.doesNotMatch(h.result(),/Proposed pacing plan/);assert(h.button('Apply').disabled)
})
test('CU-012 hard time limit proof distinguishes diagnostic witness and target overrun',async()=>{
  const r=route();r.timeLimitMinutes=1;r.planning.desiredBufferSec=0
  const h=await mount(r);await h.ack();const w=await h.run();await w.complete();await tick()
  assert.match(h.result(),/Time limit proven infeasible/);assert.match(h.result(),/diagnostic schedule/);assert.match(h.result(),/Time limit exceeded by/);assert.doesNotMatch(h.result(),/Proposed pacing plan/)
})
test('CU-013 missing geographic data renders unresolved, not infeasible',async()=>{
  const h=await mount();await h.ack();h.button('Use route start location').click();await tick();const w=await h.run();await w.complete();await tick()
  assert.match(h.result(),/Computation unresolved/);assert.match(h.result(),/Geographic assets are not available/);assert.doesNotMatch(h.result(),/proven infeasible/)
})
test('CU-014 worker error, malformed response and startup failure are displayed and recoverable',async()=>{
  const h=await mount();await h.ack();let w=await h.run();w.onerror({message:'Injected failure'});await tick()
  assert.match(h.result(),/worker failed/);assert.match(h.result(),/Injected failure/)
  w=await h.run();w.emit({type:'result',report:null});await tick();assert.match(h.result(),/response rejected/)
  global.Worker=class{constructor(){throw Error('Worker unavailable')}};await h.run();await tick();assert.match(h.result(),/Worker unavailable/);assert(!h.button('Calculate').disabled)
})
test('CU-015 explicit unmount terminates execution and ignores terminal message',async()=>{
  const h=await mount();await h.ack();const w=await h.run();const late=w.onmessage
  app.unmount();app=null;assert.equal(w.terminated,1)
  late({data:{type:'result',id:w.request.id,revision:w.request.revision,protocol:1,report:null}});await tick();assert.equal(h.doc.querySelector('dialog'),null)
})
test('CU-016 presentation differentiates search exhaustion, buffer proof and transport timeout',async()=>{
  const {describeComputation:d}=await presentation
  const o={status:'result',report:{status:'computed',optimization:{status:'unknown',best:null,fastest:null,diagnostics:[],exhausted:true}}}
  assert.match(d(o).detail,/not proof of infeasibility/);assert.equal(d(o).witness,null)
  o.report.optimization.status='infeasible';o.report.optimization.proof='desired-buffer'
  assert.equal(d(o).title,'Desired buffer proven infeasible');assert.match(d(o).detail,/absolute time limit may still be achievable/)
  assert.match(d({status:'timeout',report:null}).detail,/No result was accepted/)
})
test('CU-017 duration format handles near-zero, minutes, hours and invalid values',async()=>{
  const {formatComputationDuration:f}=await presentation
  assert.equal(f(0),'0h 0m 0s');assert.equal(f(.2),'<1s');assert.equal(f(3599.8),'1h 0m 0s');assert.equal(f(32*3600+60),'32h 1m 0s')
  assert.equal(f(-1),'Unavailable');assert.equal(f(NaN),'Unavailable')
})
test('CU-018 all five contextual help panels are accessible, exclusive and dismissible without changing the draft',async()=>{
  const h=await mount(),doc=h.doc
  const topics=[
    ['strategy','Computation strategy',/Balanced speed and rest.*Speed only.*Rest only.*Assess existing plan/s],
    ['pacing','Rider pacing constraints',/every riding segment.*each eligible rest stop or aid station.*Hard limits.*Checkpoint exceptions/s],
    ['nighttime','Nighttime pacing',/Automatic sunset \/ sunrise.*Fixed local time override.*Disabled.*Maximum night moving speed.*Ride start time zone/s],
    ['terrain','Elevation-aware pacing',/Grade thresholds.*Minimum elevation coverage.*Incomplete elevation/s],
    ['checkpoint','Checkpoint constraints',/Lock incoming segment speed.*Lock current rest.*Latest arrival.*Earliest departure.*Latest departure/s]
  ]
  const formValues=()=>[...doc.querySelectorAll('input,select')].map(e=>[e.value,e.checked])
  const before=formValues()
  assert.equal(doc.querySelectorAll('.ac-help-icon').length,5)
  for(const [key,label,content] of topics){
    const button=doc.getElementById('ac-'+key+'-help-button'),panel=doc.getElementById('ac-'+key+'-help')
    assert.equal(button.getAttribute('aria-label'),'Help: '+label)
    assert.equal(button.getAttribute('aria-controls'),panel.id)
    assert.equal(button.getAttribute('aria-expanded'),'false')
    assert.equal(panel.getAttribute('role'),'region')
    assert(doc.getElementById(panel.getAttribute('aria-labelledby')))
    assert.equal(panel.style.display,'none')
    assert.match(panel.textContent,content)
  }
  for(const [key] of topics){
    const button=doc.getElementById('ac-'+key+'-help-button'),panel=doc.getElementById('ac-'+key+'-help')
    button.click();await tick()
    assert.equal(button.getAttribute('aria-expanded'),'true');assert.notEqual(panel.style.display,'none')
    assert.equal([...doc.querySelectorAll('.ac-help-panel')].filter(p=>p.style.display!=='none').length,1)
    assert.equal(h.close.value,0);assert.deepEqual(formValues(),before)
  }
  const checkpointButton=doc.getElementById('ac-checkpoint-help-button')
  doc.getElementById('ac-checkpoint-help').querySelector('.ac-help-close').click();await tick()
  assert.equal(checkpointButton.getAttribute('aria-expanded'),'false');assert.equal(doc.activeElement,checkpointButton)
  const strategyButton=doc.getElementById('ac-strategy-help-button')
  strategyButton.click();await tick()
  doc.querySelector('dialog').dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));await tick()
  assert.equal(strategyButton.getAttribute('aria-expanded'),'false');assert.equal(doc.activeElement,strategyButton)
  assert(doc.querySelector('dialog').open);assert.equal(h.close.value,0)
  strategyButton.click();await tick();strategyButton.click();await tick();assert.equal(strategyButton.getAttribute('aria-expanded'),'false')
  assert.deepEqual(formValues(),before);assert.equal(workers.length,0);assert.equal(JSON.stringify(h.r),h.before)
})
test('CU-019 opening and closing contextual help does not cancel computation or invalidate its result',async()=>{
  const h=await mount();await h.ack();const w=await h.run()
  for(const key of ['strategy','pacing','nighttime','terrain','checkpoint']){
    h.doc.getElementById('ac-'+key+'-help-button').click();await tick()
    assert.equal(w.terminated,0);assert(h.button('Cancel computation'))
  }
  await w.complete();await tick();const result=h.result();assert.match(result,/Feasible pacing plan found/)
  h.doc.getElementById('ac-checkpoint-help').querySelector('.ac-help-close').click();await tick()
  h.doc.getElementById('ac-strategy-help-button').click();await tick()
  assert.equal(h.result(),result);assert.equal(workers.length,1);assert.equal(JSON.stringify(h.r),h.before)
})
test('CU-020 checkpoint instructions remain visible and switching selections retains configured constraints',async()=>{
  const h=await mount(),doc=h.doc
  const instructions=doc.getElementById('ac-checkpoint-instructions')
  assert.match(instructions.textContent,/Select each checkpoint in turn/);assert.match(instructions.textContent,/only those you want to enforce/);assert.match(instructions.textContent,/retains the settings/)
  const selector=doc.querySelector('select[aria-describedby="ac-checkpoint-instructions"]')
  assert.equal(selector.value,'c')
  const restLock=()=>[...doc.querySelectorAll('label.ac-check')].find(l=>l.textContent.includes('Lock current rest'))?.querySelector('input')
  restLock().click();await tick();assert(restLock().checked)
  selector.value='f';selector.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();assert.equal(restLock(),undefined)
  selector.value='c';selector.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick();assert(restLock().checked)
  await h.ack();const w=await h.run(),captured=(await protocol).decodeComputationRequest(w.request).input
  assert.equal(captured.route.planning.restOverridesByCheckpointId.c.lockedValue,120);assert.equal(JSON.stringify(h.r),h.before)
})

test('CU-021 Split explanation differentiates stop duration from arrival and departure; all dialog stop terminology is consistent',async()=>{
  const r=route()
  r.checkpoints.push({id:'s',name:'Split',type:'split',distanceKm:0.5,restDurationMinutes:3})
  const h=await mount(r),doc=h.doc
  const pacing=doc.getElementById('ac-pacing-help')
  assert.match(pacing.textContent,/Split and Finish stop durations remain fixed/)
  assert.match(pacing.textContent,/An intermediate checkpoint used for pacing and progress measurement/)
  assert.match(pacing.textContent,/estimated arrival and departure times.*preserves its configured stop duration/)
  assert.match(doc.getElementById('ac-checkpoint-help').textContent,/Split and Finish stop durations are already fixed/)
  const selector=doc.querySelector('select[aria-describedby="ac-checkpoint-instructions"]')
  for(const [id,minutes] of [['s',3],['f',5]]){
    selector.value=id;selector.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await tick()
    assert.match(doc.querySelector('#ac-checkpoint-heading').closest('section').textContent,new RegExp('Current stop duration is fixed: '+minutes+' min'))
    assert(![...doc.querySelectorAll('label.ac-check')].some(l=>l.textContent.includes('Lock current rest')))
  }
  await h.ack();const w=await h.run();await w.complete();await tick()
  assert.match(h.result(),/Feasible pacing plan found/)
  assert.match(h.result(),/including the configured Finish stop duration/)
  assert(!/\bdwell\b/i.test(doc.querySelector('dialog').textContent))
  assert.equal(JSON.stringify(h.r),h.before)
})

test('CU-022 result time cards distinguish both objectives, buffer-only shortfall and absolute overrun',async()=>{
  for(const [minutes,buffer,targetClass,bufferClass] of [[60,30,'ac-time-met','ac-time-met'],[14,120,'ac-time-met','ac-buffer-short'],[10,30,'ac-time-missed','ac-time-missed']]){
    const r=route();r.timeLimitMinutes=minutes;r.planning.strategy='assess-only';r.planning.desiredBufferSec=buffer
    const h=await mount(r);await h.ack();const w=await h.run();await w.complete();await tick()
    assert.match(h.result(),/Existing plan assessed/)
    const cards=[...h.doc.querySelectorAll('.ac-witness .ac-result-grid div')]
    assert(cards[4].classList.contains(targetClass),cards[4].outerHTML)
    assert(cards[5].classList.contains(bufferClass),cards[5].outerHTML)
    assert.equal(JSON.stringify(h.r),h.before)
  }
})
test('CU-023 lock outside pacing bounds scrolls to visible warning without mutating route',async()=>{
  const h=await mount(),proto=dom.window.HTMLElement.prototype,prior=proto.scrollIntoView,calls=[]
  proto.scrollIntoView=function(options){calls.push([this,options])}
  try{
    const lock=[...h.doc.querySelectorAll('label.ac-check')].find(l=>l.textContent.includes('Lock current rest')).querySelector('input')
    lock.click();await tick()
    await h.edit('Preferred rest','3');await h.edit('Minimum rest','3')
    const warning=h.doc.querySelector('.ac-message')
    assert.match(warning.textContent,/Lock conflicts with bounds/);assert.match(warning.textContent,/unlock the conflicting value/)
    assert(calls.some(([el,options])=>el===warning&&options.block==='center'))
    assert(h.button('Calculate').disabled);assert(h.button('Validate configuration').disabled)
    lock.click();await tick();assert.equal(h.doc.querySelector('.ac-message'),null)
    assert.equal(JSON.stringify(h.r),h.before)
  }finally{if(prior)proto.scrollIntoView=prior;else delete proto.scrollIntoView}
})

test('CU-024 unknown nighttime lock conflict gives actionable guidance without claiming infeasibility',async()=>{
  const r=route();r.startTime='18:00';r.planning.night={mode:'automatic',maxKmh:12}
  const h=await mount(r);await h.ack()
  const lock=[...h.doc.querySelectorAll('label.ac-check')].find(l=>l.textContent.includes('Lock incoming segment speed')).querySelector('input')
  lock.click();await tick();const w=await h.run();await w.complete();await tick()
  assert.match(h.result(),/Feasibility not established/)
  assert.match(h.result(),/locked or minimum moving speed can conflict with the maximum nighttime speed/)
  assert.match(h.result(),/not proved that every possible schedule/)
  assert(h.button('Apply').disabled);assert.equal(JSON.stringify(h.r),h.before)
})

test('CU-025 raising minimum moving speed above preferred scrolls once to styled warning and recovers',async()=>{
  const h=await mount(),proto=dom.window.HTMLElement.prototype,prior=proto.scrollIntoView,calls=[]
  proto.scrollIntoView=function(options){calls.push([this,options])}
  try{
    await h.ack()
    await h.edit('Preferred moving speed','11');await h.edit('Maximum moving speed','11');await h.edit('Minimum moving speed','11')
    const plus=h.doc.querySelector('[aria-label="Increase Minimum speed"]')
    const minus=h.doc.querySelector('[aria-label="Decrease Minimum speed"]')
    assert(!h.button('Calculate').disabled)
    plus.click();await tick()
    const warning=h.doc.querySelector('.ac-message')
    assert(warning.classList.contains('ac-warning'));assert(!warning.classList.contains('modal-error'))
    assert.equal(warning.getAttribute('role'),'alert')
    assert.equal(warning.querySelector('.ac-warning-heading strong').textContent,'Invalid moving speed bounds')
    assert.match(warning.textContent,/Invalid bounds: min <= preferred <= max required/)
    assert.match(warning.textContent,/Adjust the values in Rider pacing constraints/)
    assert(calls.some(([el,options])=>el===warning&&options.block==='center'))
    assert(h.button('Calculate').disabled&&h.button('Validate configuration').disabled)
    const count=calls.length
    plus.click();await tick();assert.equal(calls.length,count)
    minus.click();await tick();minus.click();await tick()
    assert.equal(h.doc.querySelector('.ac-message'),null);assert(!h.button('Calculate').disabled)
    plus.click();await tick();assert.equal(calls.length,count+1)
    assert.equal(JSON.stringify(h.r),h.before);assert.equal(workers.length,0)
  }finally{if(prior)proto.scrollIntoView=prior;else delete proto.scrollIntoView}
})

test('CU-026 invalid rest duration bounds use same warning presentation and scroll',async()=>{
  const h=await mount(),proto=dom.window.HTMLElement.prototype,prior=proto.scrollIntoView,calls=[]
  proto.scrollIntoView=function(options){calls.push([this,options])}
  try{
    await h.ack();await h.edit('Preferred rest','11')
    const warning=h.doc.querySelector('.ac-message')
    assert.equal(warning.querySelector('strong').textContent,'Invalid rest duration bounds')
    assert(warning.classList.contains('ac-warning'));assert(calls.some(([el])=>el===warning))
    assert(h.button('Calculate').disabled)
    await h.edit('Preferred rest','2');assert.equal(h.doc.querySelector('.ac-message'),null)
    assert(!h.button('Calculate').disabled);assert.equal(JSON.stringify(h.r),h.before)
  }finally{if(prior)proto.scrollIntoView=prior;else delete proto.scrollIntoView}
})

test('CU-027 other validation errors scroll to the same accessible warning',async()=>{
  const h=await mount(),proto=dom.window.HTMLElement.prototype,prior=proto.scrollIntoView,calls=[]
  proto.scrollIntoView=function(options){calls.push([this,options])}
  try{
    await h.ack();await h.edit('Minimum moving speed','')
    const warning=h.doc.querySelector('.ac-message')
    assert.equal(warning.querySelector('strong').textContent,'Configuration requires attention')
    assert.match(warning.textContent,/Enter a valid speed/)
    assert(warning.classList.contains('ac-warning'));assert(calls.some(([el])=>el===warning))
    assert(h.button('Calculate').disabled&&h.button('Validate configuration').disabled)
    await h.edit('Minimum moving speed','8');assert.equal(h.doc.querySelector('.ac-message'),null)
    assert(!h.button('Calculate').disabled);assert.equal(JSON.stringify(h.r),h.before)
  }finally{if(prior)proto.scrollIntoView=prior;else delete proto.scrollIntoView}
})

test('CU-028 overall mode requires explicit switch; Apply persists exact verified timeline and closes',async()=>{
  const {consumePlanningApplication,currentAppliedSchedule}=await import('../apps/web/src/services/planning/planningApplication.ts')
  let h,accepted
  h=await mount(route(),async application=>{
    accepted=consumePlanningApplication(application,h.r,h.workspace.value)
    assert.throws(()=>consumePlanningApplication(application,h.r,h.workspace.value),/changed/)
  })
  await h.ack();const w=await h.run();await w.complete();await tick()
  assert(h.button('Apply').disabled)
  const confirm=[...h.doc.querySelectorAll('label')].find(l=>l.textContent.includes('Switch to speed for each segment')).querySelector('input')
  confirm.click();await tick();assert(!h.button('Apply').disabled)
  h.button('Apply').click();await tick()
  assert(accepted);assert.equal(accepted.speedMode,'split');assert.equal(h.close.value,1)
  const original=JSON.parse(h.before)
  for(const key of ['coordinates','elevations','targetDistanceKm','distanceKm','averageSpeedKmh','startTime','startDate','timeLimitMinutes'])assert.deepEqual(accepted[key],original[key])
  assert.deepEqual(accepted.checkpoints.map(c=>[c.id,c.type,c.distanceKm,c.name]),original.checkpoints.map(c=>[c.id,c.type,c.distanceKm,c.name]))
  assert.equal(accepted.checkpoints[0].restDurationMinutes,original.checkpoints[0].restDurationMinutes)
  assert.equal(JSON.stringify(h.r),h.before)
  const saved=JSON.parse(JSON.stringify(accepted)),verified=currentAppliedSchedule(saved)
  assert(verified);assert.equal(verified.rows.length,2)
  assert.equal(verified.elapsedSec,verified.movingSec+verified.restSec+verified.waitSec)
  saved.distanceUnit='km';saved.clockFormat='24h';assert(currentAppliedSchedule(saved))
  saved.startTime='07:00';assert.equal(currentAppliedSchedule(saved),null)
})
test('CU-029 failed save leaves dialog and route unchanged; retry uses fresh authorization',async()=>{
  const {consumePlanningApplication}=await import('../apps/web/src/services/planning/planningApplication.ts')
  let h,count=0
  const seed=route();seed.speedMode='split'
  h=await mount(seed,async application=>{
    consumePlanningApplication(application,h.r,h.workspace.value)
    if(++count===1)throw Error('Injected storage failure')
  })
  await h.ack();const w=await h.run();await w.complete();await tick()
  assert(!h.button('Apply').disabled);h.button('Apply').click();await tick()
  assert.match(h.doc.querySelector('.ac-message').textContent,/Injected storage failure/)
  assert.equal(h.close.value,0);assert.equal(JSON.stringify(h.r),h.before)
  assert(!h.button('Apply').disabled);h.button('Apply').click();await tick();assert.equal(count,2);assert.equal(h.close.value,1)
})
test('CU-030 changed draft, assessment and stale workspace never authorize Apply',async()=>{
  let calls=0
  const seed=route();seed.speedMode='split'
  const h=await mount(seed,async()=>{calls++})
  await h.ack();let w=await h.run();await w.complete();await tick();assert(!h.button('Apply').disabled)
  await h.edit('Desired finish buffer','1');assert(h.button('Apply').disabled)
  await h.edit('Strategy','assess-only');w=await h.run();await w.complete();await tick();assert(h.button('Apply').disabled)
  await h.edit('Strategy','balanced');w=await h.run();await w.complete();await tick();assert(!h.button('Apply').disabled)
  h.workspace.value='guest';await tick();assert(h.button('Apply').disabled);assert.equal(calls,0)
})

test('CU-031 comparative review shows original manual estimate, elapsed, slack, completion and checkpoint values without mutation',async()=>{
  const h=await mount();await h.ack();const w=await h.run();await w.complete();await tick()
  const comparison=h.doc.querySelector('.ac-comparison')
  assert(comparison);assert.match(comparison.textContent,/manual planner estimate/);assert.match(comparison.textContent,/Total stopped time/)
  assert.match(comparison.textContent,/Completion time/);assert.match(comparison.textContent,/Time limit: 1h 0m 0s/)
  assert.match(comparison.textContent,/Daylight riding/);assert.match(comparison.textContent,/Unknown \/ uncertain/)
  const rows=[...comparison.querySelectorAll('.ac-checkpoint-table tbody tr')]
  assert.equal(rows.length,2);assert.match(rows[0].textContent,/Rest/);assert.match(rows[1].textContent,/Finish/)
  assert.match(rows[0].textContent,/Nominal:/);assert.match(rows[0].textContent,/mph/);assert.match(rows[0].textContent,/AM/)
  assert.match(rows[1].textContent,/Unchanged/);assert.equal(JSON.stringify(h.r),h.before)
  await h.edit('Desired finish buffer','2');assert.equal(h.doc.querySelector('.ac-comparison'),null)
})
test('CU-032 overrun bars use common time scale and never render negative remaining',async()=>{
  const r=route();r.timeLimitMinutes=10;r.planning.strategy='assess-only'
  const h=await mount(r);await h.ack();const w=await h.run();await w.complete();await tick()
  assert.match(h.result(),/Over limit/);assert.match(h.result(),/Existing plan assessed/)
  const tracks=[...h.doc.querySelectorAll('.ac-chart-track')]
  assert.equal(tracks.length,2)
  assert.equal(tracks[0].querySelector('.ac-limit-marker').style.left,tracks[1].querySelector('.ac-limit-marker').style.left)
  assert.equal(tracks[1].querySelector('.ac-bar-remaining').style.width,'0%')
  assert(h.button('Apply').disabled)
})
test('CU-033 pure comparison reconciles elapsed, stopped, slack, original manual estimate and chart portions',async()=>{
  const {compareComputation,manualComparisonClock,signedDuration}=await import('../apps/web/src/services/planning/computationComparison.ts')
  const h=await mount();await h.ack();const w=await h.run();let report
  await w.complete(m=>{if(m.type==='result')report=m.report;return m});await tick()
  const c=compareComputation(h.r,report.optimization.best.schedule)
  assert.equal(c.original.movingSec,450);assert.equal(c.original.restSec,420);assert.equal(c.original.elapsedSec,870)
  assert.equal(c.original.remainingSec,2730)
  assert.equal(c.result.stoppedSec,c.result.restSec+c.result.waitSec)
  assert(Math.abs(c.resultBar.reduce((sum,x)=>sum+x.seconds,0)-3600)<.001)
  assert.equal(c.limitPercent,100);assert.equal(signedDuration(-60),'−0h 1m 0s')
  assert.equal(manualComparisonClock({startDate:'2026-06-21',startTime:'23:50',clockFormat:'12h'},1200),'2026-06-22 12:10:00 AM')
})
test('CU-034 subsequent comparison uses verified persisted schedule rather than manual estimate',async()=>{
  let h,accepted
  const {consumePlanningApplication}=await import('../apps/web/src/services/planning/planningApplication.ts')
  const seed=route();seed.speedMode='split'
  h=await mount(seed,async application=>{accepted=consumePlanningApplication(application,h.r,h.workspace.value)})
  await h.ack();let w=await h.run();await w.complete();await tick();h.button('Apply').click();await tick()
  assert(accepted?.appliedSchedule)
  h=await mount(accepted);await h.ack();w=await h.run();await w.complete();await tick()
  assert.match(h.result(),/previously applied verified schedule/)
  assert.equal(JSON.stringify(h.r),h.before)
})

test('CU-035 successful validation reveals the current status every time without calculating',async()=>{
  const h=await mount(),proto=dom.window.HTMLElement.prototype,prior=proto.scrollIntoView,calls=[]
  proto.scrollIntoView=function(options){calls.push([this,options])}
  try{
    await h.ack()
    for(let i=0;i<2;i++){
      h.button('Validate configuration').click();await tick()
      const status=h.doc.querySelector('.ac-status')
      assert.match(status.textContent,/Configuration validated/)
      assert.match(status.textContent,/No pacing calculation has been performed/)
      assert.equal(calls.length,i+1)
      assert.equal(calls.at(-1)[0],status)
      assert.equal(calls.at(-1)[1].block,'center')
    }
    assert.equal(workers.length,0);assert.equal(JSON.stringify(h.r),h.before)
  }finally{if(prior)proto.scrollIntoView=prior;else delete proto.scrollIntoView}
})
test('CU-036 validation failure reveals the warning on each explicit attempt, not the ride-start status',async()=>{
  const h=await mount(),proto=dom.window.HTMLElement.prototype,prior=proto.scrollIntoView,calls=[]
  proto.scrollIntoView=function(options){calls.push([this,options])}
  try{
    for(let i=0;i<2;i++){
      h.button('Validate configuration').click();await tick()
      const warning=h.doc.querySelector('.ac-message')
      assert.match(warning.textContent,/Acknowledge the actual route and target distance difference/)
      assert.equal(calls.length,i+1);assert.equal(calls.at(-1)[0],warning)
    }
    await h.ack();h.button('Validate configuration').click();await tick()
    assert.equal(h.doc.querySelector('.ac-message'),null)
    assert.equal(calls.at(-1)[0],h.doc.querySelector('.ac-status'))
    assert.equal(workers.length,0);assert.equal(JSON.stringify(h.r),h.before)
  }finally{if(prior)proto.scrollIntoView=prior;else delete proto.scrollIntoView}
})

test('CU-037 stale saved references require explicit draft-only reset and preserve valid references',async()=>{
  const {capturePlanningSnapshot}=await import('../apps/web/src/services/planning/routeSnapshot.ts')
  const r=route(),s=capturePlanningSnapshot(r,'guest',true)
  r.planning.speedOverridesByLegId[s.legs[0].id]={occurrenceKey:'old occurrence',lockedValue:24}
  r.planning.restOverridesByCheckpointId.c={occurrenceKey:s.checkpoints[0].occurrenceKey,lockedValue:120}
  const h=await mount(r);await h.ack()
  assert.match(h.doc.querySelector('.ac-message').textContent,/Review saved checkpoint constraints/)
  assert(h.button('Calculate').disabled)
  h.button('Remove outdated references from draft').click();await tick()
  assert.equal(h.doc.querySelector('.ac-message'),null)
  assert.match(h.doc.querySelector('.ac-status').textContent,/draft only/)
  assert.equal(JSON.stringify(h.r),h.before)
  const w=await h.run(),input=(await protocol).decodeComputationRequest(w.request).input
  assert.deepEqual(input.route.planning.speedOverridesByLegId,{})
  assert.equal(input.route.planning.restOverridesByCheckpointId.c.lockedValue,120)
  await w.complete();await tick();assert.match(h.result(),/Feasible pacing plan found/)
})
