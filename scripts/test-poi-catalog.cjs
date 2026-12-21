/**
 * Catalog/settings qualification: expanded enhanced default candidate scope, curated
 * mappings, canonical radii, immutable selection and actual Pinia persistence.
 * No provider calls or active-route mutations.
 */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {createPinia,setActivePinia}=require('pinia')
const {loadTs}=require('./rwgps-ts-loader.cjs')
const p=loadTs('../packages/shared/src/index.ts')
const osm=loadTs('../apps/api/src/rest-stop-discovery/poiOsmCatalog.ts')
const {useAppSettingsStore}=loadTs('../apps/web/src/stores/settingsStore.ts')
const key='endurance-route-planner:app-settings:v1'
const copy=x=>JSON.parse(JSON.stringify(x))
const defaults=()=>p.defaultPoiPreferences()
const ids=x=>[...x].sort()
const old={rwgpsPageSize:50,defaultDistanceUnit:'km',defaultSpeedMode:'split',defaultSpeedKmh:24,defaultClockFormat:'24h',duplicateCheckpointThresholdKm:.42}
function storage(initial,callback){
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  let data=initial===undefined?null:typeof initial==='string'?initial:JSON.stringify(initial),writes=0
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>{assert.equal(k,key);return data},setItem:(k,v)=>{assert.equal(k,key);data=v;writes++}}})
  const newStore=()=>{setActivePinia(createPinia());return useAppSettingsStore()}
  try{callback({newStore,read:()=>JSON.parse(data),writes:()=>writes})}
  finally{if(original)Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage}
}
const expectedGroups={
  'food-hydration':['restaurant','cafe','fast-food','convenience','supermarket','variety-store','general-store','grocery-store','drinking-water','bakery'],
  'medical-emergency':['hospital','clinic','urgent-care','pharmacy','police','fire-station'],
  'accommodation-rest':['campground','hotel-motel','hostel','shelter','picnic-area','public-restroom'],
  'cycling-services':['bicycle-shop','bicycle-repair-station','bicycle-rental','bicycle-parking'],
  'public-transportation':['bus-stop','bus-station','train-station','ferry-terminal','transit-station'],
  'general-services':['fuel','atm','public-park','visitor-center','public-charging']
}
const traditional=['convenience','supermarket','fuel','drinking-water','variety-store','general-store','grocery-store']
const expectedPresets={
  traditional,
  endurance:[...traditional,'restaurant','cafe','fast-food','bakery','public-restroom','bicycle-shop','bicycle-repair-station','shelter','pharmacy'],
  bikepacking:[...traditional,'campground','hotel-motel','hostel','shelter','picnic-area','public-restroom','bicycle-shop','bicycle-repair-station','public-park','public-charging'],
  'emergency-safety':expectedGroups['medical-emergency'],
  'public-transportation':expectedGroups['public-transportation'],
  'all-entities':Object.values(expectedGroups).flat(),
  custom:[]
}
const expectedTags={
  restaurant:'amenity=restaurant',cafe:'amenity=cafe','fast-food':'amenity=fast_food',convenience:'shop=convenience',supermarket:'shop=supermarket','variety-store':'shop=variety_store','general-store':'shop=general','grocery-store':'shop=grocery','drinking-water':'amenity=drinking_water',bakery:'shop=bakery',
  hospital:'amenity=hospital|healthcare=hospital',clinic:'amenity=clinic|healthcare=clinic','urgent-care':'healthcare=urgent_care|amenity=clinic&urgent_care=yes',pharmacy:'amenity=pharmacy',police:'amenity=police','fire-station':'amenity=fire_station',
  campground:'tourism=camp_site','hotel-motel':'tourism=hotel|tourism=motel',hostel:'tourism=hostel',shelter:'amenity=shelter','picnic-area':'tourism=picnic_site','public-restroom':'amenity=toilets',
  'bicycle-shop':'shop=bicycle','bicycle-repair-station':'amenity=bicycle_repair_station','bicycle-rental':'amenity=bicycle_rental','bicycle-parking':'amenity=bicycle_parking',
  'bus-stop':'highway=bus_stop|public_transport=platform&bus=yes','bus-station':'amenity=bus_station|public_transport=station&bus=yes','train-station':'railway=station|public_transport=station&train=yes','ferry-terminal':'amenity=ferry_terminal','transit-station':'public_transport=station|railway=halt|railway=tram_stop',
  fuel:'amenity=fuel',atm:'amenity=atm','public-park':'leisure=park','visitor-center':'tourism=information&information=office','public-charging':'amenity=charging_station'
}
test('POIC-001 exactly 36 unique stable entities and six category memberships with labels/icons',()=>{
  assert.equal(p.POI_CATALOG_VERSION,1)
  assert.deepEqual(p.POI_CATEGORIES.map(c=>c.id),Object.keys(expectedGroups))
  assert.equal(p.POI_ENTITIES.length,36);assert.equal(new Set(p.POI_ENTITY_IDS).size,36)
  for(const [category,entities] of Object.entries(expectedGroups))assert.deepEqual(p.poiCategoryEntities(category),entities)
  for(const e of p.POI_ENTITIES){assert(e.label.trim());assert(e.iconKey.trim());assert(p.isPoiEntityId(e.id));assert(Object.isFrozen(e))}
  assert(Object.isFrozen(p.POI_CATEGORIES));assert(Object.isFrozen(p.POI_CATEGORIES[0]));assert(Object.isFrozen(p.POI_ENTITIES))
})
test('POIC-002 all seven presets exactly match expanded catalog membership, never duplicate IDs',()=>{
  assert.deepEqual(p.POI_PRESETS.map(x=>x.id),Object.keys(expectedPresets))
  for(const [id,expected] of Object.entries(expectedPresets)){const preset=p.poiPreset(id);assert.deepEqual(preset.entityIds,expected);assert.equal(new Set(preset.entityIds).size,expected.length);assert(Object.isFrozen(preset));assert(Object.isFrozen(preset.entityIds))}
})
test('POIC-003 backend mapping covers each entity without exposing predicates in shared catalog',()=>{
  assert.deepEqual(ids(Object.keys(osm.OSM_POI_MAPPINGS)),ids(p.POI_ENTITY_IDS))
  for(const [id,expected] of Object.entries(expectedTags)){
    const rule=osm.osmPoiMapping(id)
    assert.equal(rule.alternatives.map(c=>c.map(x=>x.join('=')).join('&')).join('|'),expected)
    assert(Object.isFrozen(rule)&&Object.isFrozen(rule.alternatives)&&Object.isFrozen(rule.alternatives[0][0]))
    for(const clause of rule.alternatives){
      const positive=Object.fromEntries(clause);assert(osm.matchesOsmPoi(id,positive),id)
      for(const [tag] of clause)assert.equal(osm.matchesOsmPoi(id,{...positive,[tag]:'not-a-match'}),false,id)
    }
  }
  assert(p.POI_ENTITIES.every(e=>!Object.hasOwn(e,'alternatives')))
})
test('POIC-004 expanded enhanced default seven OSM predicates and legacy 1000 meter radius',()=>{
  const d=defaults();assert.equal(d.preset,'traditional');assert.deepEqual(d.entityIds,ids(traditional))
  assert.equal(d.radiusId,'legacy-1000m');assert.equal(p.poiRadiusMeters(d.radiusId),1000)
  assert.deepEqual(d.entityIds.map(id=>expectedTags[id]).sort(),['amenity=drinking_water','amenity=fuel','shop=convenience','shop=general','shop=grocery','shop=supermarket','shop=variety_store'])
  // Legacy UI and legacy server remain unchanged at this increment.
  const app=fs.readFileSync(path.join(__dirname,'../apps/web/src/App.vue'),'utf8')
  const server=fs.readFileSync(path.join(__dirname,'../apps/api/src/rest-stop-discovery/rest-stop-discovery.service.ts'),'utf8')
  assert.match(app,/poiRadiusMeters = ref\(1000\)/);assert.match(app,/\['convenience', 'fuel', 'water'\]/)
  assert.match(server,/convenience\|supermarket/);assert.match(server,/amenities.push\('drinking_water'\)/)
})
test('POIC-005 urgent care is explicit only; transit overlap remains possible',()=>{
  assert.equal(osm.osmPoiMapping('urgent-care').mappingClass,'candidate-limited')
  assert.equal(osm.osmPoiMapping('transit-station').mappingClass,'candidate-limited')
  assert(!osm.matchesOsmPoi('urgent-care',{amenity:'clinic',walk_in:'yes',name:'Urgent Care'}))
  assert(osm.matchesOsmPoi('urgent-care',{amenity:'clinic',urgent_care:'yes'}))
  const tags={public_transport:'station',train:'yes'}
  assert(osm.matchesOsmPoi('train-station',tags)&&osm.matchesOsmPoi('transit-station',tags))
  assert(!osm.matchesOsmPoi('hospital',Object.create({amenity:'hospital'})))
})
test('POIC-006 unknown IDs and arbitrary query predicates rejected at catalog and server boundaries',()=>{
  for(const id of ['__proto__','constructor','amenity=restaurant','restaurant";','',null,123]){
    assert(!p.isPoiEntityId(id));assert.throws(()=>p.canonicalPoiEntityIds([id]));assert.throws(()=>osm.osmPoiMapping(id))
  }
  assert.throws(()=>p.canonicalPoiEntityIds(new Array(2)))
  assert.throws(()=>p.canonicalPoiEntityIds(Array(37).fill('fuel')))
  assert.throws(()=>p.poiCategoryEntities('invalid'))
  assert.throws(()=>p.poiPreset('invalid'))
})
test('POIC-007 five standard exact physical distances, two decimal labels, named separate legacy state',()=>{
  const options=[['mi-025',402.336,'0.25 mi','0.40 km'],['mi-050',804.672,'0.50 mi','0.80 km'],['mi-100',1609.344,'1.00 mi','1.61 km'],['mi-200',3218.688,'2.00 mi','3.22 km'],['mi-500',8046.720,'5.00 mi','8.05 km']]
  assert.deepEqual(p.POI_STANDARD_RADIUS_IDS,options.map(a=>a[0]))
  for(const [id,meters,mi,km] of options){assert.equal(p.poiRadiusMeters(id),meters);assert.equal(p.poiRadiusLabel(id,'mi'),mi);assert.equal(p.poiRadiusLabel(id,'km'),km)}
  assert.equal(p.poiRadiusLabel('legacy-1000m','mi'),'0.62 mi (Traditional legacy default)')
  assert.equal(p.poiRadiusLabel('legacy-1000m','km'),'1.00 km (Traditional legacy default)')
  assert.equal(p.poiStandardRadiusOptions('km').length,5)
  assert.throws(()=>p.poiRadiusMeters('1000'));assert.throws(()=>p.poiRadiusLabel('mi-100','m'))
})
test('POIC-008 canonical selection stable and detached despite ordering/duplicates',()=>{
  const input=['fuel','drinking-water','fuel'];const selected=p.canonicalPoiEntityIds(input)
  assert.deepEqual(selected,['drinking-water','fuel']);input[0]='hospital';assert.deepEqual(selected,['drinking-water','fuel']);assert(Object.isFrozen(selected))
  const a=p.withPoiSelection(defaults(),['fuel','atm']),b=p.withPoiSelection(defaults(),['atm','fuel','atm'])
  assert.deepEqual(p.poiSearchSelection(a),p.poiSearchSelection(b))
})
test('POIC-009 schema, field types, preset consistency and radius validated fail closed',()=>{
  const base=defaults()
  for(const patch of [{schemaVersion:2},{preset:'bad'},{radiusId:1000},{radiusId:'__proto__'},{entityIds:['fuel']},{entityIds:['nope']},{showLabels:'false'},{extra:1}]){
    const invalid={...base,...patch};assert.throws(()=>p.validatePoiPreferences(invalid));assert.deepEqual(p.restorePoiPreferences(invalid),base)
  }
  assert.throws(()=>p.validatePoiPreferences(null));assert.deepEqual(p.restorePoiPreferences(undefined),base)
  assert.deepEqual(p.validatePoiPreferences(copy(base)),base)
})
test('POIC-010 selections and presetable changes immutable, radius and labels retained',()=>{
  const d=defaults(),baseline=copy(d)
  let s=p.withPoiLabels(p.withPoiRadius(d,'mi-200'),true)
  s=p.withPoiPreset(s,'endurance');assert.equal(s.preset,'endurance');assert.equal(s.radiusId,'mi-200');assert(s.showLabels)
  s=p.withPoiEntity(s,'hospital',true);assert.equal(s.preset,'custom');assert(s.entityIds.includes('hospital'))
  s=p.withPoiEntity(s,'hospital',false);assert(!s.entityIds.includes('hospital'))
  s=p.withPoiCategory(s,'cycling-services',true);assert(expectedGroups['cycling-services'].every(id=>s.entityIds.includes(id)))
  s=p.withPoiCategory(s,'cycling-services',false);assert(expectedGroups['cycling-services'].every(id=>!s.entityIds.includes(id)))
  assert.deepEqual(d,baseline);assert(Object.isFrozen(s)&&Object.isFrozen(s.entityIds))
})
test('POIC-011 custom clear and Select All, no search authorization on empty selection',()=>{
  let s=p.withPoiPreset(defaults(),'custom');assert.equal(s.preset,'custom');assert.equal(s.entityIds.length,0);assert.equal(p.poiSearchSelection(s),null)
  s=p.withAllPoiEntities(s);assert.equal(s.preset,'custom');assert.equal(s.entityIds.length,36)
  assert.deepEqual(p.withPoiPreset(s,'custom'),s)
  s=p.withPoiSelection(s,[]);assert.equal(p.poiSearchSelection(s),null)
  assert.deepEqual(p.withPoiPreset(s,'traditional').entityIds,ids(traditional))
})
test('POIC-012 search selection ignores label visibility and units, changes on canonical radius or selected entities',()=>{
  let s=p.withPoiRadius(defaults(),'mi-050');const initial=p.poiSearchSelection(s)
  for(let n=0;n<100;n++){p.poiRadiusLabel(s.radiusId,n%2?'mi':'km');assert.deepEqual(p.poiSearchSelection(s),initial)}
  assert.deepEqual(p.poiSearchSelection(p.withPoiLabels(s,true)),initial)
  assert.notDeepEqual(p.poiSearchSelection(p.withPoiRadius(s,'mi-100')),initial)
  assert.notDeepEqual(p.poiSearchSelection(p.withPoiEntity(s,'atm',true)),initial)
  assert.throws(()=>p.withPoiRadius(s,'legacy-1000m'));assert.equal(defaults().radiusId,'legacy-1000m')
})
test('POIC-013 old settings load with expanded enhanced discovery defaults without losing other preferences',()=>storage(old,({newStore,writes})=>{
  const s=newStore();for(const [k,v] of Object.entries(old))assert.equal(s[k],v)
  assert.deepEqual(s.poiPreferences,defaults());assert.equal(writes(),0)
}))
test('POIC-014 actual settings round trip persists preset, selection, radius, labels; unit changes do not alter canonical preferences',()=>storage(old,({newStore,read})=>{
  let s=newStore();s.selectPoiPreset('bikepacking');s.selectPoiEntity('hospital',true);s.setPoiRadius('mi-500');s.setPoiShowLabels(true)
  const expected=copy(s.poiPreferences);assert.equal(expected.preset,'custom');assert(expected.entityIds.includes('hospital'));assert.equal(expected.radiusId,'mi-500')
  for(let n=0;n<20;n++){s.defaultDistanceUnit=n%2?'mi':'km';assert.deepEqual(s.poiPreferences,expected);assert.deepEqual(read().poiPreferences,expected)}
  s=newStore();assert.deepEqual(s.poiPreferences,expected);assert.equal(s.defaultDistanceUnit,'mi')
  assert.equal(s.rwgpsPageSize,50);assert.equal(s.defaultSpeedKmh,24)
}))
test('POIC-015 individual/category/all/clear and restore defaults store commands persist only validated state',()=>storage(old,({newStore,read})=>{
  const s=newStore();s.setPoiRadius('mi-025');s.selectPoiCategory('medical-emergency',true);s.selectPoiEntity('hospital',false)
  assert(s.poiPreferences.entityIds.includes('pharmacy'));assert(!s.poiPreferences.entityIds.includes('hospital'))
  s.selectAllPoiEntities();assert.equal(s.poiPreferences.entityIds.length,36);s.clearPoiSelection()
  assert.equal(p.poiSearchSelection(s.poiPreferences),null);assert.deepEqual(read().poiPreferences.entityIds,[])
  const before=copy(s.poiPreferences);assert.throws(()=>s.setPoiPreferences({...before,schemaVersion:42}))
  assert.deepEqual(s.poiPreferences,before);assert.deepEqual(read().poiPreferences,before)
  s.restorePoiDefaults();assert.deepEqual(s.poiPreferences,defaults());assert.deepEqual(read().poiPreferences,defaults());assert.equal(s.defaultDistanceUnit,'km')
  s.selectPoiPreset('endurance');s.resetSettings();assert.deepEqual(s.poiPreferences,defaults());assert.equal(s.defaultDistanceUnit,'mi')
}))
test('POIC-016 malformed POI settings isolated from other settings; malformed storage falls back',()=>{
  storage({...old,poiPreferences:{schemaVersion:9,radiusId:'mi-500'}},({newStore})=>{const s=newStore();assert.deepEqual(s.poiPreferences,defaults());assert.equal(s.defaultSpeedKmh,24)})
  storage('{bad-json',({newStore})=>{const s=newStore();assert.deepEqual(s.poiPreferences,defaults());assert.equal(s.defaultSpeedKmh,20)})
})
test('POIC-017 storage access errors do not block preference editing or rollback the in-memory selection',()=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem(){throw Error('denied')},setItem(){throw Error('quota')}}})
  try{setActivePinia(createPinia());const s=useAppSettingsStore();assert.deepEqual(s.poiPreferences,defaults());s.setPoiRadius('mi-050');assert.equal(s.poiPreferences.radiusId,'mi-050')}
  finally{if(prior)Object.defineProperty(globalThis,'localStorage',prior);else delete globalThis.localStorage}
})

test('POIC-018 exact old named presets migrate while keeping radius and labels',()=>{
 const added=['variety-store','general-store','grocery-store']
 for(const preset of ['traditional','endurance','bikepacking','all-entities']){
   const old={schemaVersion:1,preset,entityIds:p.poiPreset(preset).entityIds.filter(id=>!added.includes(id)),radiusId:'mi-500',showLabels:true}
   const migrated=p.restorePoiPreferences(old)
   assert.equal(migrated.preset,preset);assert.equal(migrated.radiusId,'mi-500');assert.equal(migrated.showLabels,true)
   assert.deepEqual(migrated.entityIds,ids(p.poiPreset(preset).entityIds));assert.equal(old.entityIds.some(id=>added.includes(id)),false)
 }
})
test('POIC-019 custom selection remains exact and invalid old presets do not silently upgrade',()=>{
 const custom={schemaVersion:1,preset:'custom',entityIds:['fuel','convenience'],radiusId:'mi-200',showLabels:true}
 assert.deepEqual(p.restorePoiPreferences(custom),p.validatePoiPreferences(custom))
 const old={...custom,preset:'traditional',entityIds:['fuel','convenience','supermarket','drinking-water']}
 for(const invalid of [{...old,showLabels:'true'},{...old,extra:true},{...old,entityIds:['fuel']},{...old,schemaVersion:9}]){
   assert.deepEqual(p.restorePoiPreferences(invalid),defaults())
 }
 storage({...old,poiPreferences:{...custom,preset:'traditional',entityIds:['fuel','convenience','supermarket','drinking-water']}},({newStore})=>{
   const s=newStore();assert.equal(s.poiPreferences.radiusId,'mi-200');assert.equal(s.poiPreferences.showLabels,true);assert.equal(s.poiPreferences.entityIds.length,7)
 })
})

test('POIC-020 Traditional radius options follow display units without changing legacy API meters',()=>{
 const km=p.poiTraditionalRadiusOptions('km'),mi=p.poiTraditionalRadiusOptions('mi')
 assert.deepEqual(km.map(x=>x.meters),[500,1000,2000,5000])
 assert.deepEqual(mi.map(x=>x.meters),km.map(x=>x.meters))
 assert.deepEqual(km.map(x=>x.label),['0.50 km','1.00 km','2.00 km','5.00 km'])
 assert.deepEqual(mi.map(x=>x.label),['0.31 mi','0.62 mi','1.24 mi','3.11 mi'])
 assert.throws(()=>p.poiTraditionalRadiusOptions('m'))
 const source=fs.readFileSync(path.join(__dirname,'../apps/web/src/App.vue'),'utf8')
 assert.match(source,/<select v-model\.number="poiRadiusMeters">\s*<option v-for="radius in poiTraditionalRadiusOptions\(unitLabel\)" :key="radius\.meters" :value="radius\.meters">/)
 assert.match(source,/radiusMeters: poiRadiusMeters\.value/)
 assert.match(source,/const poiRadiusMeters = ref\(1000\)/)
})
