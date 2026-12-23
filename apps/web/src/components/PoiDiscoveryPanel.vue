<script setup lang="ts">
/** Enhanced discovery controls and informational results; no route edits; map selection is informational. */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { POI_CATEGORIES, POI_ENTITIES, POI_PRESETS, poiCategoryEntities, poiRadiusLabel, poiStandardRadiusOptions, type CategoryId, type PresetId, type StandardRadiusId, type RoutePlan } from '@endurance-route-planner/shared'
import { useAppSettingsStore } from '../stores/settingsStore'
import { API_BASE_URL } from '../config/runtimeMode'
import { captureDiscovery, discoveryAnchors, START, FINISH, type DiscoveryScope } from '../services/poi/discoveryScope'
import { createDiscoveryClient, type DiscoveryResult } from '../services/poi/discoveryClient'
import { facilityKey, type DiscoveredFacility } from '../services/poi/discoveryProjection'
import { filterPoiPlaces, poiCategories, POI_MAP_STYLES, safePoiWebsite } from '../services/poi/poiMapPresentation'

const props=defineProps<{route:RoutePlan;actualDistanceKm:number;selectedKey?:string|null;mapReady?:boolean}>()
const emit=defineEmits<{(e:'places',places:readonly DiscoveredFacility[],category:CategoryId|'all',checkpointScope:boolean):void;(e:'focus',key:string):void}>()
const settings=useAppSettingsStore(),client=createDiscoveryClient(API_BASE_URL)
const mode=ref<DiscoveryScope['kind']>('whole'),from=ref(START),to=ref(FINISH),selected=ref<string[]>([])
const busy=ref(false),error=ref(''),notice=ref(''),result=ref<DiscoveryResult|null>(null)
const resultCategory=ref<CategoryId|'all'>('all')
const visiblePlaces=computed(()=>filterPoiPlaces(result.value?.places??[],resultCategory.value))
const availableCategories=computed(()=>POI_CATEGORIES.filter(c=>result.value?.places.some(p=>poiCategories(p).includes(c.id))))
const resultsList=ref<HTMLElement|null>(null)
watch(visiblePlaces,places=>emit('places',places,resultCategory.value,mode.value==='checkpoints'),{flush:'sync'})
watch(()=>props.selectedKey,async key=>{
  if(!key)return
  await nextTick()
  const row=Array.from(resultsList.value?.querySelectorAll<HTMLElement>('[data-poi-key]')??[]).find(e=>e.dataset.poiKey===key)
  if(row&&resultsList.value){
    const bounds=resultsList.value.getBoundingClientRect(),r=row.getBoundingClientRect()
    if(r.top<bounds.top)resultsList.value.scrollTop+=r.top-bounds.top
    else if(r.bottom>bounds.bottom)resultsList.value.scrollTop+=r.bottom-bounds.bottom
  }
})
let generation=0
const prefs=computed(()=>settings.poiPreferences)
const unit=computed(()=>props.route.distanceUnit)
const radii=computed(()=>poiStandardRadiusOptions(unit.value))
const anchors=computed(()=>discoveryAnchors(props.route,props.actualDistanceKm))
const formatDistance=(km:number,precision=2)=>(unit.value==='mi'?km/1.609344:km).toFixed(Math.min(2,precision))+' '+unit.value
const scope=computed<DiscoveryScope>(()=>mode.value==='whole'?{kind:'whole'}:mode.value==='interval'?{kind:'interval',from:from.value,to:to.value}:{kind:'checkpoints',ids:selected.value})
const selectedCount=(category:CategoryId)=>poiCategoryEntities(category).filter(id=>prefs.value.entityIds.includes(id)).length
const scopeError=computed(()=>{
  if(props.route.coordinates.length<2||props.actualDistanceKm<=0)return 'Import a route before searching.'
  if(props.route.coordinates.length>20000||props.actualDistanceKm>5000)return 'Discovery supports up to 20,000 route points and 5,000 km.'
  if(!prefs.value.entityIds.length)return 'Select at least one POI type.'
  if(mode.value==='checkpoints'&&!selected.value.length)return 'Select at least one checkpoint.'
  if(mode.value==='interval'){
    const a=anchors.value.find(x=>x.id===from.value),b=anchors.value.find(x=>x.id===to.value)
    if(!a||!b||b.distanceKm<=a.distanceKm)return 'Select an end checkpoint after the start.'
  }
  return ''
})
function clear(message=''){
  generation++;client.cancel();busy.value=false;result.value=null;error.value='';notice.value=message;resultCategory.value='all'
}
function reset(){settings.restorePoiDefaults();mode.value='whole';from.value=START;to.value=FINISH;selected.value=[];clear()}
function selectPreset(e:Event){settings.selectPoiPreset((e.target as HTMLSelectElement).value as PresetId)}
function selectRadius(e:Event){settings.setPoiRadius((e.target as HTMLSelectElement).value as StandardRadiusId)}
function checked(e:Event){return (e.target as HTMLInputElement).checked}
async function search(){
  if(scopeError.value||busy.value)return
  clear();const current=generation;busy.value=true
  try{
    const intent=captureDiscovery(props.route,prefs.value,scope.value)
    const r=await client.search(intent)
    if(current===generation&&r)result.value=r
  }catch(e){if(current===generation)error.value=e instanceof Error?e.message:'Unable to search for POIs.'}
  finally{if(current===generation)busy.value=false}
}
// Display units and label preference are not search inputs. Route edits, scope
// changes and actual entity/radius edits invalidate immediately, even mid-request.
watch(()=>[props.route.id,props.route.coordinates,props.route.checkpoints.map(c=>[c.id,c.type,c.name,c.distanceKm,c.coordinates]),scope.value],()=>clear(),{deep:true,flush:'sync'})
watch([()=>prefs.value.entityIds.join(','),()=>prefs.value.radiusId],()=>clear(),{flush:'sync'})
watch(()=>props.route.id,()=>{from.value=START;to.value=FINISH;selected.value=[]})
onBeforeUnmount(()=>clear())
const entityLabel=(id:string)=>POI_ENTITIES.find(e=>e.id===id)?.label??id
const diagnosticLabels:Record<string,string>={
  'provider-not-qualified':'Enhanced POI provider is not configured on the ERP API. Configure an approved Overpass endpoint and restart the API to enable this search. Traditional Rest Stops remains available.',
  'provider-coverage-unavailable':'No approved discovery provider covers one or more requested search areas and their search radius. Try a smaller area or use Traditional Rest Stops.',
  'unsupported-geography':'This geographic scope is not supported by the configured query model.',
  'partition-limit':'Try a shorter route interval or fewer checkpoints to search the remaining areas.',
  'attempt-limit':'The search attempt limit was reached.',
  'shared-rate-limit':'Discovery is busy or rate limited. Wait and retry.',
  'provider-rate-limit':'The provider requested a cooldown. Wait before retrying.',
  'provider-http-error':'The provider returned an HTTP error.',
  'provider-response-error':'The provider response could not be verified.',
  'provider-timeout':'The provider did not respond within the request time limit.',
  'provider-dns-error':'The API could not resolve the provider hostname.',
  'provider-tls-error':'The API could not verify the provider TLS connection.',
  'provider-transport-error':'The API could not establish or maintain the provider connection.',
  'provider-response-too-large':'The provider response exceeded the safe response size limit.',
  'provider-missing-body':'The provider returned no response body.',
  'provider-invalid-encoding':'The provider returned invalid text encoding.',
  'provider-database-unavailable':'The provider database is temporarily unavailable.',
  'provider-data-stale':'A provider returned OSM data older than the configured freshness limit.',
  'provider-timestamp-unverified':'A provider returned no verifiable OSM data timestamp.',
  'provider-failover':'An alternate search provider was used.',
  'provider-html-response':'The provider returned an HTML page instead of discovery JSON.',
  'provider-invalid-json':'The provider returned malformed JSON.',
  'provider-invalid-schema':'The provider JSON did not contain the expected elements array.',
  'provider-body-error':'The provider response could not be read completely.',
  'provider-partial':'The provider reported incomplete data.',
  'result-limit':'The result limit was reached. Try fewer types or a smaller area.',
  'invalid-elements':'Some provider elements could not be validated.',
  'cancelled-or-deadline':'The search was stopped or reached its deadline.',
  'queue-capacity':'Discovery is busy. Please retry shortly.',
  'internal-discovery-error':'The search could not be completed.',
}
const resultTitle=computed(()=>{
  const r=result.value;if(!r)return ''
  switch(r.response.status){
    case 'complete':return r.places.length?'Search complete — '+r.places.length+(r.places.length===1?' place found':' places found'):'Search complete — no mapped places returned'
    case 'partial':return 'Partial results — '+r.places.length+(r.places.length===1?' place found':' places found')
    case 'unavailable':return r.response.diagnostics.includes('unsupported-geography')?'Discovery coverage could not be established':'Discovery unavailable'
    case 'failed':return 'Search failed'
  }
})
const resultTone=computed(()=>result.value?.response.status==='complete'&&result.value.places.length?'success':'warning')
const coverageText=computed(()=>{
  const c=result.value?.response.coverage
  if(!c||c.plannedPartitions===0)return ''
  return c.completedPartitions+' of '+c.plannedPartitions+(mode.value==='checkpoints'
    ?(c.plannedPartitions===1?' search area completed':' search areas completed')
    :(c.plannedPartitions===1?' route section searched':' route sections searched'))
})
</script>

<template>
  <section class="enhanced-poi" aria-label="Enhanced point of interest discovery">
    <p class="support">Choose facilities, search distance and route scope. Search results are informational and do not change your ride.</p>
    <label class="field">Discovery preset
      <select :value="prefs.preset" @change="selectPreset">
        <option v-for="preset in POI_PRESETS" :key="preset.id" :value="preset.id">{{ preset.label }}</option>
      </select>
    </label>
    <div class="selection-heading"><strong>{{ prefs.entityIds.length }} of {{ POI_ENTITIES.length }} types</strong><div class="actions selection-actions"><button type="button" class="secondary-btn" @click="settings.selectAllPoiEntities()">Select all</button><button type="button" class="secondary-btn" @click="settings.clearPoiSelection()">Clear</button><button type="button" class="secondary-btn" @click="reset">Defaults</button></div></div>
    <details v-for="category in POI_CATEGORIES" :key="category.id" class="category">
      <summary>{{ category.label }} <span>{{ selectedCount(category.id) }}/{{ poiCategoryEntities(category.id).length }}</span></summary>
      <div class="category-content">
        <label class="check category-select"><input type="checkbox" :checked="selectedCount(category.id)===poiCategoryEntities(category.id).length" :indeterminate="selectedCount(category.id)>0&&selectedCount(category.id)<poiCategoryEntities(category.id).length" @change="settings.selectPoiCategory(category.id,checked($event))"/> Select entire category</label>
        <label v-for="entity in POI_ENTITIES.filter(e=>e.categoryId===category.id)" :key="entity.id" class="check"><input type="checkbox" :checked="prefs.entityIds.includes(entity.id)" @change="settings.selectPoiEntity(entity.id,checked($event))"/> {{entity.label}}</label>
      </div>
    </details>
    <label class="field">Search radius
      <select :value="prefs.radiusId" @change="selectRadius">
        <option v-if="prefs.radiusId==='legacy-1000m'" value="legacy-1000m">{{poiRadiusLabel('legacy-1000m',unit)}}</option>
        <option v-for="radius in radii" :key="radius.id" :value="radius.id">{{radius.label}}</option>
      </select>
    </label>
    <label class="field">Search scope
      <select v-model="mode">
        <option value="whole">Entire route</option>
        <option value="interval">Between checkpoints</option>
        <option value="checkpoints">Around selected checkpoints</option>
      </select>
    </label>
    <template v-if="mode==='interval'">
      <label class="field">From <select v-model="from"><option v-for="a in anchors" :key="a.id" :value="a.id">{{ a.name }} · {{formatDistance(a.distanceKm,1)}}</option></select></label>
      <label class="field">To <select v-model="to"><option v-for="a in anchors" :key="a.id" :value="a.id">{{ a.name }} · {{formatDistance(a.distanceKm,1)}}</option></select></label>
    </template>
    <div v-if="mode==='checkpoints'" class="checkpoint-selection">
      <p class="support">Each selected checkpoint is searched independently.</p>
      <label v-for="cp in route.checkpoints" :key="cp.id" class="check"><input v-model="selected" type="checkbox" :value="cp.id"/> {{cp.name}}</label>
      <p v-if="!route.checkpoints.length" class="support">No checkpoints available.</p>
    </div>
    <p v-if="scopeError" class="support" role="status">{{scopeError}}</p>
    <div class="actions search-actions">
      <button class="primary-btn" :disabled="busy||!!scopeError" @click="search">{{busy?'Searching…':'Search POIs'}}</button>
      <button v-if="busy" class="secondary-btn" @click="clear('Search cancelled.')">Cancel</button>
      <button v-else-if="result||error||notice" class="secondary-btn" @click="clear()">Clear results</button>
    </div>
    <p v-if="notice" class="support" role="status">{{notice}}</p>
    <div v-if="error" class="feedback warning" role="alert">{{error}}</div>
    <div v-if="result" class="result-block" aria-live="polite">
      <div class="feedback" :class="resultTone">
        <strong class="feedback-title"><span aria-hidden="true" class="feedback-symbol">{{resultTone==='success'?'✓':'!'}}</span>{{resultTitle}}</strong>
        <small v-if="coverageText&&!result.response.diagnostics.includes('provider-not-qualified')">{{coverageText}}<span v-if="result.response.fromCache"> · Cached</span></small>
        <small v-if="result.response.status==='complete'&&!result.places.length">No matching mapped facilities were returned. This does not necessarily mean there are no facilities in the selected area.</small>
        <small v-if="result.response.status==='partial'">Additional facilities may exist in the areas or results not returned. Try a shorter route interval or fewer checkpoints.</small>
        <small v-if="result.response.coverage.truncated&&result.response.status!=='partial'">The search did not cover all requested areas or results.</small>
        <small v-if="result.response.coverage.completedPartitions>0||result.places.length">Retrieved {{new Date(result.response.fetchedAtMs).toLocaleString()}}</small>
        <small v-if="result.response.osmTimestamp">OSM data: {{new Date(result.response.osmTimestamp).toLocaleString()}}</small>
        <small v-for="d in result.response.diagnostics" :key="d">{{diagnosticLabels[d]??'Discovery returned an additional diagnostic.'}}</small>
        <small v-if="result.excluded">{{result.excluded}} candidates excluded by the original search geometry.</small>
      </div>
      <template v-if="result.places.length">
        <label class="field">Filter displayed results
          <select v-model="resultCategory">
            <option value="all">All categories ({{result.places.length}})</option>
            <option v-for="category in availableCategories" :key="category.id" :value="category.id">{{category.label}}</option>
          </select>
        </label>
        <label class="check"><input type="checkbox" :checked="prefs.showLabels" @change="settings.setPoiShowLabels(checked($event))"/> Show facility names on map</label>
        <div class="map-legend" aria-label="Map marker legend">
          <span v-for="category in availableCategories.filter(c=>resultCategory==='all'||c.id===resultCategory)" :key="category.id"><b class="legend-symbol" :style="{background:POI_MAP_STYLES[category.id].color}">{{POI_MAP_STYLES[category.id].symbol}}</b>{{category.label}}</span>
        </div>
        <p class="support">{{visiblePlaces.length}} displayed · Zoom in to expand numbered clusters.</p>
      </template>
      <div v-if="visiblePlaces.length" ref="resultsList" class="places" aria-label="Discovered facilities">
        <article v-for="p in visiblePlaces" :key="facilityKey(p.facility)" :data-poi-key="facilityKey(p.facility)" :class="{selected:selectedKey===facilityKey(p.facility)}" class="place">
          <strong>{{p.facility.name||'Unnamed facility'}}</strong>
          <small>{{p.facility.entityIds.map(entityLabel).join(' · ')}}</small>
          <small>{{formatDistance(p.scopeDistanceKm)}} {{mode==='checkpoints'?'from nearest selected checkpoint':'from selected route'}}</small>
          <small v-if="p.nearCenters.length">Near: {{p.nearCenters.map(c=>c.name).join(', ')}}</small>
          <small v-if="p.matches.length">Route occurrence{{p.matches.length===1?'':'s'}}: {{p.matches.map(m=>formatDistance(m.occurrence.distanceKm,2)+' (edge '+(m.occurrence.edgeIndex+1)+')').join(' · ')}}</small>
          <small v-if="p.facility.positionKind==='representative-center'">Mapped center, not verified entrance.</small>
          <small v-if="p.facility.mappingConfidence==='candidate-limited'">Facility type requires confirmation.</small>
          <small v-if="p.facility.openingHours">Mapped hours: {{p.facility.openingHours}}</small>
          <small v-if="p.facility.address">Mapped address: {{p.facility.address}}</small>
          <small v-if="p.facility.phone">Mapped phone: {{p.facility.phone}}</small>
          <small v-if="p.facility.access">Mapped access: {{p.facility.access}}</small>
          <small v-if="safePoiWebsite(p.facility.website)"><a :href="safePoiWebsite(p.facility.website)!" target="_blank" rel="noopener noreferrer">Mapped website</a></small>
          <button type="button" class="secondary-btn" :disabled="mapReady===false" :aria-pressed="selectedKey===facilityKey(p.facility)" @click="emit('focus',facilityKey(p.facility))">Show on map</button>
        </article>
      </div>
    </div>
    <small class="support">Only the selected geometry is sent to the search service. Distances are geometric, not riding detours. Verify facilities and access independently. Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>.</small>
  </section>
</template>

<style scoped>
.enhanced-poi{display:grid;gap:10px;min-width:0}
.support{font-size:.76rem;color:var(--muted,#9aa8b7);line-height:1.45;margin:0}
.field{display:grid;gap:5px;font-size:.8rem;min-width:0}
.field select{width:100%;min-width:0}
.selection-heading,.actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.selection-heading{justify-content:space-between;font-size:.78rem}
.selection-actions{gap:5px}
.selection-actions .secondary-btn{padding:6px 9px;white-space:nowrap}
.category{border:1px solid var(--border,#34475a);border-radius:7px}
.category summary{cursor:pointer;padding:8px 10px;font-size:.8rem;font-weight:600;line-height:1.4}
.category summary span{float:right;color:var(--muted,#9aa8b7);font-weight:400}
.category-content,.checkpoint-selection{display:grid;gap:7px;padding:8px 10px;border-top:1px solid var(--border,#34475a)}
.check{display:flex;gap:8px;align-items:flex-start;font-size:.78rem;line-height:1.4;cursor:pointer}
.check input{flex:none;margin-top:2px}
.category-select{font-weight:600;padding-bottom:5px}
.search-actions .primary-btn{flex:1}
.feedback{display:grid;gap:5px;border:1px solid var(--border,#34475a);padding:10px;border-radius:7px;font-size:.8rem;overflow-wrap:anywhere}
.feedback small,.place small{line-height:1.4;color:var(--muted,#9aa8b7);font-size:.76rem}
.feedback.success{border-color:#42765b}
.feedback.success .feedback-title{color:var(--success,#70b98b)}
.feedback.warning{border-color:#b88542}
.feedback.warning .feedback-title{color:var(--warning,#c58e49)}
.feedback-title{display:flex;align-items:center;gap:7px;line-height:1.4}
.feedback-symbol{display:inline-grid;place-items:center;border:1px solid currentColor;border-radius:50%;width:17px;height:17px;flex:none;font-size:12px}
.result-block{display:grid;gap:8px}
.places{display:grid;gap:7px;max-height:350px;overflow:auto}
.place{display:grid;gap:4px;padding:9px;border:1px solid var(--border,#34475a);border-radius:7px;font-size:.85rem;overflow-wrap:anywhere}
.place.selected{border-color:#168cf5;box-shadow:inset 0 0 0 1px #168cf5}
.map-legend{display:grid;gap:5px;font-size:.76rem}
.map-legend span{display:flex;align-items:center;gap:6px}
.legend-symbol{display:inline-grid;place-items:center;width:19px;height:19px;border-radius:50%;color:white;flex:none}
.place a,.support a{color:inherit;text-decoration:underline}
</style>
