/**
 * Versioned, provider-neutral POI vocabulary and preset membership.
 * Identifiers are stable at persistence/API boundaries; labels and icon keys
 * are presentation only. Provider predicates are owned by the backend.
 */
import type { CategoryId, EntityId, PresetId } from './planning'

export const POI_CATALOG_VERSION = 1 as const
export type EntityDefinition = Readonly<{
  id: EntityId; categoryId: CategoryId; label: string; iconKey: string
}>
export type CategoryDefinition = Readonly<{id: CategoryId; label: string}>
export const POI_CATEGORIES: readonly CategoryDefinition[] = Object.freeze([
  {id:'food-hydration',label:'Food and Hydration'},
  {id:'medical-emergency',label:'Medical and Emergency'},
  {id:'accommodation-rest',label:'Accommodation and Rest'},
  {id:'cycling-services',label:'Cycling Services'},
  {id:'public-transportation',label:'Public Transportation'},
  {id:'general-services',label:'General Services'},
].map(c=>Object.freeze(c as CategoryDefinition)))

const entity=(id:EntityId,categoryId:CategoryId,label:string,iconKey:string):EntityDefinition=>
  Object.freeze({id,categoryId,label,iconKey})
export const POI_ENTITIES: readonly EntityDefinition[] = Object.freeze([
  entity('restaurant','food-hydration','Restaurants','utensils'),
  entity('cafe','food-hydration','Cafés','coffee'),
  entity('fast-food','food-hydration','Fast food','sandwich'),
  entity('convenience','food-hydration','Convenience stores','store'),
  entity('supermarket','food-hydration','Supermarkets','shopping-cart'),
  entity('variety-store','food-hydration','Discount and variety stores','store'),
  entity('general-store','food-hydration','General stores','store'),
  entity('grocery-store','food-hydration','Grocery stores','shopping-cart'),
  entity('drinking-water','food-hydration','Drinking water','droplet'),
  entity('bakery','food-hydration','Bakeries','croissant'),
  entity('hospital','medical-emergency','Hospitals','hospital'),
  entity('clinic','medical-emergency','Clinics','stethoscope'),
  entity('urgent-care','medical-emergency','Urgent care facilities','cross'),
  entity('pharmacy','medical-emergency','Pharmacies','pill'),
  entity('police','medical-emergency','Police stations','shield'),
  entity('fire-station','medical-emergency','Fire stations','flame'),
  entity('campground','accommodation-rest','Campgrounds','tent'),
  entity('hotel-motel','accommodation-rest','Hotels and motels','bed'),
  entity('hostel','accommodation-rest','Hostels','bed-double'),
  entity('shelter','accommodation-rest','Shelters','house'),
  entity('picnic-area','accommodation-rest','Picnic areas','trees'),
  entity('public-restroom','accommodation-rest','Public restrooms','toilet'),
  entity('bicycle-shop','cycling-services','Bicycle shops','bike'),
  entity('bicycle-repair-station','cycling-services','Bicycle repair stations','wrench'),
  entity('bicycle-rental','cycling-services','Bicycle rental facilities','bike'),
  entity('bicycle-parking','cycling-services','Bicycle parking','parking'),
  entity('bus-stop','public-transportation','Bus stops','bus'),
  entity('bus-station','public-transportation','Bus stations','bus'),
  entity('train-station','public-transportation','Train stations','train'),
  entity('ferry-terminal','public-transportation','Ferry terminals','ship'),
  entity('transit-station','public-transportation','Transit stations','train-front'),
  entity('fuel','general-services','Fuel stations','fuel'),
  entity('atm','general-services','ATMs','banknote'),
  entity('public-park','general-services','Public parks','trees'),
  entity('visitor-center','general-services','Visitor centers','info'),
  entity('public-charging','general-services','Public charging stations','plug'),
])

export const POI_ENTITY_IDS: readonly EntityId[] = Object.freeze(POI_ENTITIES.map(e=>e.id))
const entityIds = new Set<string>(POI_ENTITY_IDS)
export const isPoiEntityId=(value:unknown):value is EntityId=>typeof value==='string'&&entityIds.has(value)
export const isPoiCategoryId=(value:unknown):value is CategoryId=>POI_CATEGORIES.some(c=>c.id===value)
export function poiCategoryEntities(categoryId:CategoryId):readonly EntityId[] {
  if(!isPoiCategoryId(categoryId))throw Error('Unknown POI category')
  return Object.freeze(POI_ENTITIES.filter(e=>e.categoryId===categoryId).map(e=>e.id))
}
export type PresetDefinition=Readonly<{id:PresetId;label:string;entityIds:readonly EntityId[]}>
const traditional:readonly EntityId[]=Object.freeze(['convenience','supermarket','fuel','drinking-water','variety-store','general-store','grocery-store'])
const preset=(id:PresetId,label:string,ids:readonly EntityId[]):PresetDefinition=>
  Object.freeze({id,label,entityIds:Object.freeze([...ids])})
export const POI_PRESETS:readonly PresetDefinition[]=Object.freeze([
  preset('traditional','Traditional Rest Stops',traditional),
  preset('endurance','Endurance Cycling',[...traditional,'restaurant','cafe','fast-food','bakery','public-restroom','bicycle-shop','bicycle-repair-station','shelter','pharmacy']),
  preset('bikepacking','Bikepacking',[...traditional,'campground','hotel-motel','hostel','shelter','picnic-area','public-restroom','bicycle-shop','bicycle-repair-station','public-park','public-charging']),
  preset('emergency-safety','Emergency and Safety',poiCategoryEntities('medical-emergency')),
  preset('public-transportation','Public Transportation',poiCategoryEntities('public-transportation')),
  preset('all-entities','All Entities',POI_ENTITY_IDS),
  preset('custom','Custom Selection',[]),
])
export const isPoiPresetId=(value:unknown):value is PresetId=>POI_PRESETS.some(p=>p.id===value)
export function poiPreset(id:PresetId):PresetDefinition {
  const result=POI_PRESETS.find(p=>p.id===id)
  if(!result)throw Error('Unknown POI preset')
  return result
}

/** Sort by stable ID, reject unknown values and sparse arrays, deduplicate. */
export function canonicalPoiEntityIds(value:unknown):readonly EntityId[] {
  if(!Array.isArray(value)||value.length>POI_ENTITY_IDS.length)throw Error('Invalid POI entity selection')
  const ids=Array.from(value)
  if(!ids.every(isPoiEntityId))throw Error('Invalid POI entity selection')
  return Object.freeze([...new Set(ids)].sort())
}
