/**
 * Verifies draft defaults, canonical unit conversions, and mounted planning UI.
 * Route-specific saved configuration takes precedence over new-draft defaults.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const draftModule=import('../apps/web/src/services/planning/autoComputeDraft.ts')
const snapshotModule=import('../apps/web/src/services/planning/routeSnapshot.ts')
const route=()=>({id:'r',name:'Fixture',source:'gpx',coordinates:[[0,0],[.01,0],[.02,0]],elevations:[0,10,20],distanceKm:2,targetDistanceKm:2,timeLimitMinutes:600,averageSpeedKmh:24,speedMode:'overall',distanceUnit:'mi',clockFormat:'12h',startDate:'2026-12-18',startTime:'07:00',checkpoints:[{id:'f',name:'Finish',type:'finish',distanceKm:2,restDurationMinutes:5},{id:'c',name:'Rest',type:'rest',distanceKm:1,averageSpeedKmh:20,restDurationMinutes:0}]})
test('UI-001 new draft uses exact requested pacing defaults independent of existing route values',async()=>{
  const m=await draftModule
  for(const speed of [12,24,42]){
    const r=route();r.averageSpeedKmh=speed;r.checkpoints[1].restDurationMinutes=90
    const before=JSON.stringify(r),d=m.createAutoComputeDraft(r),c=m.draftPlanningConfig(d,r)
    assert.deepEqual(d.speed,{min:'10',preferred:'12',max:'15'})
    assert.deepEqual(d.rest,{min:'15',preferred:'30',max:'60'})
    assert.equal(d.nightSpeed,'12.5')
    assert.equal(c.strategy,'balanced');assert.equal(c.night.mode,'automatic')
    assert.deepEqual(c.speedBoundsKmh,{min:10*1.609344,preferred:12*1.609344,max:15*1.609344})
    assert.deepEqual(c.restBoundsSec,{min:900,preferred:1800,max:3600})
    assert.equal(c.night.maxKmh,12.5*1.609344)
    assert.equal(JSON.stringify(r),before)
  }
})
test('UI-002 physical defaults and edited values consistent in miles and kilometres',async()=>{
  const m=await draftModule,r=route(),mi=m.createAutoComputeDraft(r)
  const a=m.draftPlanningConfig(mi,r)
  r.distanceUnit='km'
  const km=m.createAutoComputeDraft(r)
  assert.deepEqual(km.speed,{min:'16.09',preferred:'19.31',max:'24.14'})
  assert.equal(km.nightSpeed,'20.12')
  assert.deepEqual(m.draftPlanningConfig(km,r),a)
  r.distanceUnit='mi';mi.speed.preferred='14'
  const edited=m.draftPlanningConfig(mi,r)
  r.distanceUnit='km';km.speed.preferred=String(14*1.609344)
  assert.deepEqual(m.draftPlanningConfig(km,r),edited)
})
test('UI-003 reject blank and invalid numeric values',async()=>{const m=await draftModule,r=route();for(const bad of ['',' ','Infinity','not a number','-1']){const d=m.createAutoComputeDraft(r);d.speed.min=bad;assert.throws(()=>m.draftPlanningConfig(d,r))}})
test('UI-004 buffer and fixed nighttime validation',async()=>{const m=await draftModule,r=route(),d=m.createAutoComputeDraft(r);d.buffer='601';assert.throws(()=>m.draftPlanningConfig(d,r));d.buffer='15';d.nightMode='fixed-local';d.nightStart=d.nightEnd;assert.throws(()=>m.draftPlanningConfig(d,r));d.nightStart='22:00';assert.equal(m.draftPlanningConfig(d,r).desiredBufferSec,900)})
test('UI-005 route mismatch requires explicit acknowledgement',async()=>{const m=await draftModule,r=route(),d=m.createAutoComputeDraft(r);assert(m.validateAutoComputeDraft(r,d).errors.some(e=>e.includes('Acknowledge')));d.acknowledgeMismatch=true;assert.deepEqual(m.validateAutoComputeDraft(r,d).errors,[])})
test('UI-006 lock binding to captured occurrence and no route mutation',async()=>{const m=await draftModule,r=route();r.checkpoints[1].restDurationMinutes=15;const d=m.createAutoComputeDraft(r),s=(await snapshotModule).capturePlanningSnapshot(r,'draft');d.speedOverrides[s.legs[0].id]={occurrenceKey:s.legs[0].occurrenceKey,lockedValue:24};d.restOverrides.c={occurrenceKey:s.checkpoints[0].occurrenceKey,lockedValue:900};const before=JSON.stringify(r);const v=m.validateAutoComputeDraft(r,d);assert.equal(v.snapshot.legs[0].fixedKmh,24);assert.equal(v.snapshot.checkpoints[0].fixedRestSec,900);assert.equal(JSON.stringify(r),before);r.checkpoints[1].distanceKm=1.1;assert.throws(()=>m.validateAutoComputeDraft(r,d),/Stale/)})
test('UI-007 window with contradictory departure constraints rejected',async()=>{const m=await draftModule,r=route(),d=m.createAutoComputeDraft(r),s=(await snapshotModule).capturePlanningSnapshot(r,'draft');d.restOverrides.c={occurrenceKey:s.checkpoints[0].occurrenceKey,window:{departureNotBefore:{localDate:'2026-12-18',localTime:'09:00',zoneId:'America/Chicago'},departureNotAfter:{localDate:'2026-12-18',localTime:'08:00',zoneId:'America/Chicago'}}};assert(m.validateAutoComputeDraft(r,d).errors.some(e=>e.includes('departure')))})
test('UI-008 missing elevation blocks opted-in terrain; disabled produces diagnostic metrics',async()=>{const m=await draftModule,r=route();r.elevations=[null,null,null];const d=m.createAutoComputeDraft(r);d.acknowledgeMismatch=true;assert.equal(m.validateAutoComputeDraft(r,d).terrain[0].status,'disabled');d.terrainEnabled=true;assert(m.validateAutoComputeDraft(r,d).errors.some(e=>e.includes('coverage')))})
test('UI-009 stored configuration is cloned and exact values preserved',async()=>{const m=await draftModule,r=route();r.planning=m.draftPlanningConfig(m.createAutoComputeDraft(r),r);r.planning.speedBoundsKmh.preferred=23.123456789;r.planning.restBoundsSec={min:0,preferred:1234,max:9999};r.planning.night={mode:'fixed-local',maxKmh:17.123456789,startsAt:'21:00',endsAt:'05:00'};r.planning.desiredBufferSec=123.456;const d=m.createAutoComputeDraft(r);assert.equal(d.buffer,'2.06');assert.equal(d.rest.preferred,'20.57');assert.equal(d.rest.max,'166.65');assert.equal(d.speed.preferred,'14.37');assert.equal(d.nightSpeed,'10.64');assert.deepEqual(m.draftPlanningConfig(d,r),r.planning);d.speed.preferred='12';assert.equal(r.planning.speedBoundsKmh.preferred,23.123456789)})
test('UI-010 component and entry point wired; calculation and guarded Apply available',()=>{const app=fs.readFileSync('apps/web/src/App.vue','utf8'),dialog=fs.readFileSync('apps/web/src/components/AutoComputeDialog.vue','utf8');assert.match(app,/<AutoComputeDialog v-if="autoComputeOpen"/);assert.match(app,/@click="autoComputeOpen = true">Auto Compute/);assert.match(dialog,/:disabled="!canCalculate" @click="calculate">Calculate<\/button>/);assert.match(dialog,/:disabled="!canApply" @click="applyPlan"/);assert.match(dialog,/Maximum night moving speed/);assert.match(dialog,/validateAutoComputeDraft\(route,draft.value\)/)})
test('UI-011 mounted dialog validates draft, detects edits and closes without changing route',async()=>{
  const path=require('node:path'),os=require('node:os'),{pathToFileURL}=require('node:url')
  const {JSDOM}=require('jsdom'),{parse,compileScript}=require('@vue/compiler-sfc'),ts=require('typescript')
  const dom=new JSDOM('<div id="app"></div>',{url:'http://localhost/'})
  const globals=['window','document','Document','Element','HTMLElement','SVGElement','location']
  const previous=Object.fromEntries(globals.map(k=>[k,global[k]]))
  for(const k of globals)global[k]=dom.window[k]
  dom.window.HTMLDialogElement.prototype.showModal=function(){this.open=true}
  dom.window.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new dom.window.Event('close'))}
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'erp-ui-')),file=path.join(dir,'dialog.mjs')
  let app
  try{
    const component=path.resolve('apps/web/src/components/AutoComputeDialog.vue')
    const {descriptor,errors}=parse(fs.readFileSync(component,'utf8'),{filename:component})
    assert.equal(errors.length,0)
    const script=compileScript(descriptor,{id:'auto-compute-test',inlineTemplate:true}).content
    let code=ts.transpileModule(script,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText
    code=code.replace(/from ["'](vue|\.\.\/services\/planning\/[^"']+)["']/g,(_,id)=>'from '+JSON.stringify(pathToFileURL(id==='vue'?require.resolve('vue'):path.resolve(path.dirname(component),id+'.ts')).href))
    fs.writeFileSync(file,code)
    const vue=require('vue'),{default:Dialog}=await import(pathToFileURL(file).href)
    const r=vue.reactive({...route(),elevations:[0,10,null],startTime:'15:00'}),before=JSON.stringify(r);let closed=0
    app=vue.createApp({render:()=>vue.h(Dialog,{route:r,onClose:()=>closed++})});app.mount('#app')
    const doc=dom.window.document,button=t=>[...doc.querySelectorAll('button')].find(b=>b.textContent.trim()===t)
    const input=t=>{const l=[...doc.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(t));return l.htmlFor?doc.getElementById(l.htmlFor):l.querySelector('input')}
    const change=(el,v)=>{el.value=v;el.dispatchEvent(new dom.window.Event('input',{bubbles:true}))}
    assert(doc.querySelector('dialog').open);assert(button('Calculate').disabled);assert(button('Apply').disabled)
    const checkpointInstructions=doc.getElementById('ac-checkpoint-instructions')
    assert.match(checkpointInstructions.textContent,/Select each checkpoint in turn/)
    assert.match(checkpointInstructions.textContent,/only those you want to enforce/)
    assert(doc.querySelector('select[aria-describedby="ac-checkpoint-instructions"]'))

    assert.match(doc.querySelector('.auto-compute-dialog').textContent,/Ride start: 2026-12-18 3:00 PM/)
    assert.equal(doc.querySelectorAll('[role=spinbutton]').length,7)
    for(const [label,value] of [['Minimum moving speed','10'],['Preferred moving speed','12'],['Maximum moving speed','15'],['Minimum rest','15'],['Preferred rest','30'],['Maximum rest','60'],['Maximum night moving speed','12.5']])assert.equal(input(label).value,value,label)
    assert.equal(input('Start time zone').value,(await draftModule).deviceStartZone())
    button('Use route start location').click();await vue.nextTick()
    assert.equal(input('Start time zone').value,'')
    if((await draftModule).deviceStartZone()){
      button('Use device time zone').click();await vue.nextTick()
      assert.equal(input('Start time zone').value,(await draftModule).deviceStartZone())
    }
    change(input('Start time zone'),'America/Chicago')
    const min=input('Minimum moving speed'),originalMin=min.value
    doc.querySelector('[aria-label="Increase Minimum speed"]').click();await vue.nextTick()
    assert(Number(min.value)>Number(originalMin))
    min.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));await vue.nextTick()
    assert(Number(min.value)<=Number(originalMin))
    change(min,originalMin)
    const night=input('Maximum night moving speed'),originalNight=night.value
    doc.querySelector('[aria-label="Increase maximum night moving speed"]').click();await vue.nextTick()
    assert(Number(night.value)>Number(originalNight))
    change(night,originalNight)
    const rest=input('Maximum rest'),originalRest=rest.value
    doc.querySelector('[aria-label="Decrease Maximum rest"]').click();await vue.nextTick()
    assert(Number(rest.value)<Number(originalRest))
    change(rest,originalRest)
    assert.match(doc.querySelector('.ac-distance-warning').textContent,/Auto Compute cannot shorten or extend the track/)
    const help=doc.querySelector('[aria-label="Help: Elevation-aware pacing"]'),panel=doc.getElementById('ac-terrain-help')
    assert.equal(help.getAttribute('aria-controls'),panel.id);assert.equal(help.getAttribute('aria-expanded'),'false');assert.equal(panel.style.display,'none')
    assert.equal(input('Adjust preferred speed by terrain').checked,false)
    const draftBeforeHelp=[...doc.querySelectorAll('input,select')].map(el=>[el.value,el.checked])
    help.click();await vue.nextTick()
    assert.equal(help.getAttribute('aria-expanded'),'true');assert.notEqual(panel.style.display,'none')
    assert(panel.querySelector('svg[role=img] title'));assert(panel.querySelector('svg desc'));assert(panel.querySelector('#ac-missing-elevation-title'))
    for(const content of [/about 100 m/,/90%/,/20% slower/,/20% faster/])assert.match(panel.textContent,content)
    doc.querySelector('dialog').dispatchEvent(new dom.window.Event('cancel',{cancelable:true}));await vue.nextTick()
    assert.equal(closed,0);assert(doc.querySelector('dialog').open);assert.equal(panel.style.display,'none')
    assert.equal(doc.activeElement,help)
    help.click();await vue.nextTick();panel.querySelector('[aria-label="Close elevation help"]').click();await vue.nextTick()
    assert.equal(help.getAttribute('aria-expanded'),'false');assert.equal(panel.style.display,'none');assert.equal(doc.activeElement,help)
    assert.deepEqual([...doc.querySelectorAll('input,select')].map(el=>[el.value,el.checked]),draftBeforeHelp)
    const terrainEnabled=input('Adjust preferred speed by terrain')
    terrainEnabled.checked=true;terrainEnabled.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await vue.nextTick()
    const labelFor=el=>el.closest('label').textContent
    const uphill=input('Uphill factor'),flat=input('Flat factor'),downhill=input('Downhill factor')
    change(uphill,'0.8');change(flat,'1');change(downhill,'1.2');await vue.nextTick()
    assert.match(labelFor(uphill),/Uphill factor \(20% slower\)/)
    assert.match(labelFor(flat),/Flat factor \(0% change\)/)
    assert.match(labelFor(downhill),/Downhill factor \(20% faster\)/)
    const coverage=input('Minimum elevation coverage'),grade=input('Uphill grade threshold'),descent=input('Downhill grade threshold')
    change(coverage,'0.8');change(grade,'0.03');change(descent,'-0.04');await vue.nextTick()
    assert.match(labelFor(coverage),/Minimum elevation coverage \(80%\)/)
    assert.match(labelFor(grade),/Uphill grade threshold \(3%\)/)
    assert.match(labelFor(descent),/Downhill grade threshold \(-4%\)/)
    change(uphill,'');await vue.nextTick();assert.doesNotMatch(labelFor(uphill),/%/)
    assert(button('Validate configuration').disabled)
    change(uphill,'0.8');await vue.nextTick()
    terrainEnabled.checked=false;terrainEnabled.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await vue.nextTick()
    const ack=doc.querySelector('.ac-warning input');ack.checked=true;ack.dispatchEvent(new dom.window.Event('change',{bubbles:true}))
    await vue.nextTick();button('Validate configuration').click();await vue.nextTick()
    assert.match(doc.querySelector('[role=status]').textContent,/Configuration validated.*3:00 PM/)
    assert.match(doc.querySelector('.ac-terrain-info').textContent,/does not affect Auto Compute/)
    assert.match(doc.querySelector('.ac-terrain-info').textContent,/known portions only/)
    terrainEnabled.checked=true;terrainEnabled.dispatchEvent(new dom.window.Event('change',{bubbles:true}));await vue.nextTick()
    assert.equal(doc.querySelector('.ac-terrain'),null)
    button('Validate configuration').click();await vue.nextTick()
    assert.match(doc.querySelector('.ac-terrain-blocked').textContent,/minimum 80% required/)
    assert.match(doc.querySelector('.ac-terrain-blocked').textContent,/cannot proceed/)
    assert.match(doc.querySelector('[role=alert]').textContent,/insufficient elevation coverage/)
    assert.doesNotMatch(doc.querySelector('[role=status]')?.textContent??'',/Configuration validated/)

    change(input('Minimum moving speed'),'');await vue.nextTick()
    assert(button('Validate configuration').disabled);assert.equal(doc.querySelector('[role=status]'),null)
    assert.equal(JSON.stringify(r),before);button('Close').click();assert.equal(closed,1)
  }finally{app?.unmount();dom.window.close();for(const k of globals){if(previous[k]===undefined)delete global[k];else global[k]=previous[k]}fs.rmSync(dir,{recursive:true,force:true})}
})

test('UI-012 ride-start clock follows 12h/24h preference including midnight and noon',async()=>{
  const {formatRideClock:f}=await draftModule
  assert.equal(f('15:00','12h'),'3:00 PM');assert.equal(f('15:00','24h'),'15:00')
  assert.equal(f('00:05','12h'),'12:05 AM');assert.equal(f('12:30','12h'),'12:30 PM')
  assert.equal(f('08:01','12h'),'8:01 AM');assert.equal(f('08:01','24h'),'08:01')
  assert.equal(f('','12h'),'')
})
test('UI-013 supported device zone is an editable default, stored or automatic choice respected',async()=>{
  const m=await draftModule,r=route()
  assert.equal(m.deviceStartZone(()=> 'America/Chicago'),'America/Chicago')
  assert.equal(m.deviceStartZone(()=> 'Invalid/Zone'),'')
  assert.equal(m.deviceStartZone(()=>{throw Error('unavailable')}),'')
  const d=m.createAutoComputeDraft(r,'America/Chicago')
  assert.equal(d.zone,'America/Chicago')
  assert.equal(m.draftPlanningConfig(d,r).startZoneId,'America/Chicago')
  d.zone='';assert.equal(m.draftPlanningConfig(d,r).startZoneId,undefined)
  r.planning=m.draftPlanningConfig(d,r)
  assert.equal(m.createAutoComputeDraft(r,'America/New_York').zone,'')
  r.planning={...r.planning,startZoneId:'America/Denver',startFold:'later'}
  const saved=m.createAutoComputeDraft(r,'America/Chicago')
  assert.equal(saved.zone,'America/Denver');assert.equal(saved.fold,'later')
  assert.equal(m.createAutoComputeDraft(route(),'unsupported').zone,'')
})
test('UI-014 pacing stepper handles fractional starts, zero rest and invalid values without autofixing constraints',async()=>{
  const {stepPacingValue:s}=await draftModule
  assert.equal(s('14.9129',.5,1,true),'15')
  assert.equal(s('14.9129',.5,-1,true),'14.5')
  assert.equal(s('15',.5,1,true),'15.5');assert.equal(s('15',.5,-1,true),'14.5')
  assert.equal(s('0.5',.5,-1,true),'0.5');assert.equal(s('0.1',.5,1,true),'0.5')
  assert.equal(s('0',1,-1,false),'0');assert.equal(s('0.25',1,-1,false),'0')
  assert.equal(s('10',1,1,false),'11');assert.equal(s('10',1,-1,false),'9')
  for(const v of ['','bad','Infinity','-1'])assert.equal(s(v,.5,1,true),v)
})
test('UI-015 summary meanings, step actions and concise terrain factor guidance are wired',()=>{
  const d=fs.readFileSync('apps/web/src/components/AutoComputeDialog.vue','utf8')
  for(const value of ['Actual route distance','Full GPS track, start to finish. Used by Auto Compute.','Configured target distance','Distance set in Route configuration.','Ride time limit','Total time allowed, including stops.','Use device time zone','Use route start location','20% slower uphill','20% faster downhill','Hard speed limits still apply.'])assert(d.includes(value),value)
  assert.match(d,/formatRideClock\(route.startTime,route.clockFormat\)/)
  assert.match(d,/@keydown.up.prevent="stepPace/);assert.match(d,/@keydown.down.prevent="stepPace/)
})

test('UI-016 factor effects show direction and percentage; invalid factors have no misleading effect',async()=>{
  const {terrainFactorEffect:f}=await draftModule
  assert.equal(f(.8),'20% slower');assert.equal(f(1),'0% change');assert.equal(f(1.2),'20% faster')
  assert.equal(f(.955),'4.5% slower');assert.equal(f(1.125),'12.5% faster')
  for(const invalid of ['',0,-1,NaN,Infinity,'0.8'])assert.equal(f(invalid),'')
})
test('UI-017 grade and elevation coverage ratio labels show signed percentages only for valid values',async()=>{
  const {terrainRatioPercent:f}=await draftModule
  assert.equal(f(.02,'uphill'),'2%');assert.equal(f(-.02,'downhill'),'-2%')
  assert.equal(f(.9,'coverage'),'90%');assert.equal(f(1,'coverage'),'100%');assert.equal(f(0,'coverage'),'0%')
  assert.equal(f(.02,'downhill'),'');assert.equal(f(-.02,'uphill'),'')
  for(const invalid of ['',-0.1,1.1,NaN,Infinity])assert.equal(f(invalid,'coverage'),'')
})
test('UI-018 shorter or longer configured target cannot shorten or extend the captured route, and acknowledgement does not mutate it',async()=>{
  const m=await draftModule,snap=await snapshotModule
  for(const target of [1.8,3]){
    const r=route();r.targetDistanceKm=target;r.checkpoints[0].distanceKm=target
    const before=JSON.stringify(r),d=m.createAutoComputeDraft(r)
    assert(m.validateAutoComputeDraft(r,d).errors.some(e=>e.includes('Acknowledge')))
    d.acknowledgeMismatch=true
    const v=m.validateAutoComputeDraft(r,d).snapshot,actual=snap.capturePlanningSnapshot(r,'draft').geometry.lengthKm
    assert.equal(v.geometry.lengthKm,actual);assert.equal(v.targetDistanceKm,target)
    assert.equal(v.checkpoints.at(-1).occurrence.distanceKm,actual)
    assert.equal(v.legs.reduce((sum,l)=>sum+l.lengthKm,0),actual)
    assert.equal(JSON.stringify(r),before)
  }
})

test('UI-019 contextual elevation coverage messages preserve actual validation and diagnostics',async()=>{
  const m=await draftModule
  for(const [missing,enabled,hard,expected] of [[0,true,false,'none'],[1,false,false,'info'],[1,true,false,'warning'],[3,true,false,'blocked'],[21,true,false,'blocked'],[1,true,true,'blocked']]){
    const r=route();r.coordinates=Array.from({length:21},(_,i)=>[i*.001,0]);r.elevations=r.coordinates.map((_,i)=>i>=21-missing?null:i*2);r.checkpoints=[{...r.checkpoints[0]}]
    const before=JSON.stringify(r),d=m.createAutoComputeDraft(r);d.acknowledgeMismatch=true;d.terrainEnabled=enabled
    if(hard)d.terrain.uphillMaxKmh=30
    const v=m.validateAutoComputeDraft(r,d),t=v.terrain[0],config=m.draftPlanningConfig(d,r).terrain,p=m.terrainCoveragePresentation(t,config)
    assert.equal(p.severity,expected)
    assert.equal(v.errors.length,expected==='blocked'?1:0)
    assert.equal(JSON.stringify(r),before)
    assert.match(p.coverageText,/elevation coverage/)
    if(enabled)assert.match(p.coverageText,/minimum 90% required/)
    if(expected==='warning'){assert.match(p.message,/neutral speed factor \(1.0\)/);assert.match(p.message,/not an assumption of flat terrain/);assert(t.preferenceFactor!==null)}
    if(expected==='info')assert.match(p.message,/does not affect Auto Compute/)
    if(expected==='blocked'){assert.match(p.message,/cannot proceed/);assert.equal(t.preferenceFactor,null)}
    if(hard)assert.match(p.message,/require complete elevation coverage/)
    if(missing===21)assert.match(p.message,/No usable elevation data/)
    assert(!p.diagnostics.some(x=>x.startsWith('Incomplete elevation:')))
  }
})

test('UI-020 sidebar contextual help displays all four types and defaults; accessible toggle, close, Escape and count update',async()=>{
  const path=require('node:path'),os=require('node:os'),{pathToFileURL}=require('node:url')
  const {JSDOM}=require('jsdom'),{parse,compileScript}=require('@vue/compiler-sfc'),ts=require('typescript')
  const root=fs.readFileSync('apps/web/src/App.vue','utf8')
  assert.match(root,/import CheckpointHelp from '.\/components\/CheckpointHelp.vue'/)
  assert.match(root,/<CheckpointHelp :count="checkpointRows.length" \/>\s*<div class="legend">/)
  const dom=new JSDOM('<div id="app"></div>',{url:'http://localhost/'})
  const globals=['window','document','Document','Element','HTMLElement','SVGElement','location']
  const previous=Object.fromEntries(globals.map(k=>[k,global[k]]))
  for(const k of globals)global[k]=dom.window[k]
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'erp-checkpoint-help-')),file=path.join(dir,'help.mjs')
  let app
  try {
    const component=path.resolve('apps/web/src/components/CheckpointHelp.vue')
    const {descriptor,errors}=parse(fs.readFileSync(component,'utf8'),{filename:component})
    assert.equal(errors.length,0)
    const script=compileScript(descriptor,{id:'checkpoint-help-test',inlineTemplate:true}).content
    let code=ts.transpileModule(script,{compilerOptions:{target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText
    code=code.replace(/from ["']vue["']/g,'from '+JSON.stringify(pathToFileURL(require.resolve('vue')).href))
    fs.writeFileSync(file,code)
    const vue=require('vue'),{default:Help}=await import(pathToFileURL(file).href)
    const count=vue.ref(4)
    app=vue.createApp({render:()=>vue.h(Help,{count:count.value})});app.mount('#app')
    const doc=dom.window.document,button=doc.querySelector('.checkpoint-help-icon'),panel=doc.getElementById('checkpoint-types-help')
    assert.equal(button.getAttribute('aria-controls'),panel.id)
    assert.equal(button.getAttribute('aria-expanded'),'false')
    assert.equal(panel.style.display,'none')
    assert.equal(doc.querySelector('.count-pill').textContent,'4')
    button.click();await vue.nextTick()
    assert.equal(button.getAttribute('aria-expanded'),'true');assert.notEqual(panel.style.display,'none')
    assert.deepEqual([...panel.querySelectorAll('dt')].map(e=>e.textContent.trim().replace(/\s+/g,' ')),[
      'Split Default: 0 min','Rest Stop Default: 15 min','Aid Station (A) Default: 15 min','Finish Default: 0 min'])
    assert.match(panel.textContent,/Split and Finish stop durations stay fixed/)
    assert.match(panel.textContent,/Estimated arrival times can still change/)
    assert.equal(panel.querySelectorAll('dt .dot[aria-hidden="true"]').length,4)
    const close=panel.querySelector('.checkpoint-help-close')
    close.focus();close.click();await vue.nextTick();await vue.nextTick()
    assert.equal(panel.style.display,'none');assert.equal(doc.activeElement,button)
    button.click();await vue.nextTick()
    close.focus();close.dispatchEvent(new dom.window.KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
    await vue.nextTick();await vue.nextTick()
    assert.equal(button.getAttribute('aria-expanded'),'false');assert.equal(doc.activeElement,button)
    button.click();await vue.nextTick();button.click();await vue.nextTick()
    assert.equal(panel.style.display,'none')
    count.value=5;await vue.nextTick();assert.equal(doc.querySelector('.count-pill').textContent,'5')
  } finally {
    app?.unmount();dom.window.close()
    for(const k of globals){if(previous[k]===undefined)delete global[k];else global[k]=previous[k]}
    fs.rmSync(dir,{recursive:true,force:true})
  }
})

test('UI-021 release display refinements keep checkpoint controls accessible and canonical values exact',async()=>{
  const m=await draftModule,r=route()
  assert.equal(m.displaySpeed(12.123456,'km'),'12.12')
  assert.equal(m.displaySpeed(12.5*1.609344,'mi'),'12.5')
  const app=fs.readFileSync('apps/web/src/App.vue','utf8')
  assert.match(app,/checkpointListExpanded = ref\(false\)/)
  assert.match(app,/:aria-expanded="checkpointListExpanded" aria-controls="checkpoint-list-body"/)
  assert.match(app,/id="checkpoint-list-body" class="checkpoint-list" v-show="checkpointListExpanded"/)
  assert.match(app,/@click="store.removeCheckpoint\(cp.id\)"/)
  assert.match(app,/<button type="button" class="primary-btn"[^\n]+@click="openRouteModification\(\)">Modify Route/)
  assert.match(app,/class="primary-btn print-open-btn"/)
  assert.match(app,/if \(Number\(creationDistance.value\) !== Number\(displayDistance\(draft.distanceKm, 2\)\)\)/)
  assert.match(app,/v-model.number="draftRestDisplay"/)
})
