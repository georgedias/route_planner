/** Read-only POI map presentation. One point per provider identity, not per
 * route occurrence; category filtering never changes the captured search. */
import { POI_CATEGORIES, POI_ENTITIES, type CategoryId } from '@endurance-route-planner/shared'
import type { FeatureCollection, Point } from 'geojson'
import { facilityKey, type DiscoveredFacility } from './discoveryProjection'

export const POI_MAP_STYLES: Readonly<Record<CategoryId, {color:string; symbol:string}>> = {
  'food-hydration': {color:'#15803d',symbol:'F'},
  'medical-emergency': {color:'#b91c1c',symbol:'+'},
  'accommodation-rest': {color:'#7e22ce',symbol:'R'},
  'cycling-services': {color:'#0369a1',symbol:'B'},
  'public-transportation': {color:'#b45309',symbol:'T'},
  'general-services': {color:'#475569',symbol:'S'},
}
export const poiName=(p:DiscoveredFacility)=>p.facility.name||'Unnamed facility'
export const poiTypeLabels=(p:DiscoveredFacility)=>p.facility.entityIds.map(id=>POI_ENTITIES.find(e=>e.id===id)?.label??id)
export function poiCategories(p:DiscoveredFacility):CategoryId[] {
  return POI_CATEGORIES.filter(c=>p.facility.entityIds.some(id=>POI_ENTITIES.some(e=>e.id===id&&e.categoryId===c.id))).map(c=>c.id)
}
export function filterPoiPlaces(places:readonly DiscoveredFacility[],category:CategoryId|'all'){
  return category==='all'?[...places]:places.filter(p=>poiCategories(p).includes(category))
}
export function poiMapData(places:readonly DiscoveredFacility[],category:CategoryId|'all'='all'):FeatureCollection<Point> {
  const seen=new Set<string>()
  return {type:'FeatureCollection',features:filterPoiPlaces(places,category).flatMap(p=>{
    const id=facilityKey(p.facility),group=category==='all'?poiCategories(p)[0]:category
    if(seen.has(id)||!group)return []
    seen.add(id)
    return [{type:'Feature',geometry:{type:'Point',coordinates:[...p.facility.position]},properties:{id,name:poiName(p),category:group,...POI_MAP_STYLES[group]}}]
  })}
}
export const safePoiWebsite=(value:unknown):string|null=>{
  if(typeof value!=='string')return null
  try {const url=new URL(value);return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password?url.href:null}catch{return null}
}
export function poiDetailRows(p:DiscoveredFacility,format:(km:number,precision?:number)=>string,checkpointScope:boolean):string[]{
  const f=p.facility
  return [
    poiTypeLabels(p).join(' · '),
    format(p.scopeDistanceKm,2)+(checkpointScope?' from nearest selected checkpoint':' from selected route'),
    ...(p.nearCenters.length?['Near: '+p.nearCenters.map(c=>c.name).join(', ')]:[]),
    ...(p.matches.length?['Route occurrence'+(p.matches.length===1?'':'s')+': '+p.matches.map(m=>format(m.occurrence.distanceKm,3)+' (edge '+(m.occurrence.edgeIndex+1)+')').join(' · ')]:[]),
    ...(f.address?['Mapped address: '+f.address]:[]),
    ...(f.phone?['Mapped phone: '+f.phone]:[]),
    ...(f.openingHours?['Mapped hours: '+f.openingHours]:[]),
    ...(f.access?['Mapped access: '+f.access]:[]),
    ...(f.positionKind==='representative-center'?['Mapped center, not verified entrance.']:[]),
    ...(f.mappingConfidence==='candidate-limited'?['Facility type requires confirmation.']:[]),
    'Geometric proximity only; verify facilities and access independently.',
  ]
}
