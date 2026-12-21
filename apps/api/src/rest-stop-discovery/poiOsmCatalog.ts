/**
 * Server-owned OSM allowlist for catalog v1. OR alternatives contain AND tag
 * pairs; no arbitrary client expressions. A match is a candidate, not proof
 * of operating hours, public access, emergency service or bicycle suitability.
 * Not connected to the legacy endpoint; later discovery service consumes this.
 */
import type { EntityId } from '@endurance-route-planner/shared'
type TagPair=readonly [key:string,value:string]
type TagClause=readonly TagPair[]
type Mapping=Readonly<{alternatives:readonly TagClause[];mappingClass:'standard'|'candidate-limited'}>
const mapping=(alternatives:readonly TagClause[],mappingClass:Mapping['mappingClass']='standard'):Mapping=>
  Object.freeze({mappingClass,alternatives:Object.freeze(alternatives.map(clause=>Object.freeze(clause.map(pair=>Object.freeze([...pair]) as TagPair))))})
const single=(key:string,value:string)=>mapping([[[key,value]]])
export const OSM_POI_MAPPINGS:Readonly<Record<EntityId,Mapping>>=Object.freeze({
  restaurant:single('amenity','restaurant'),
  cafe:single('amenity','cafe'),
  'fast-food':single('amenity','fast_food'),
  convenience:single('shop','convenience'),
  supermarket:single('shop','supermarket'),
  'variety-store':single('shop','variety_store'),
  'general-store':single('shop','general'),
  'grocery-store':single('shop','grocery'),
  'drinking-water':single('amenity','drinking_water'),
  bakery:single('shop','bakery'),
  hospital:mapping([[['amenity','hospital']],[['healthcare','hospital']]]),
  clinic:mapping([[['amenity','clinic']],[['healthcare','clinic']]]),
  'urgent-care':mapping([[['healthcare','urgent_care']],[['amenity','clinic'],['urgent_care','yes']]],'candidate-limited'),
  pharmacy:single('amenity','pharmacy'),
  police:single('amenity','police'),
  'fire-station':single('amenity','fire_station'),
  campground:single('tourism','camp_site'),
  'hotel-motel':mapping([[['tourism','hotel']],[['tourism','motel']]]),
  hostel:single('tourism','hostel'),
  shelter:single('amenity','shelter'),
  'picnic-area':single('tourism','picnic_site'),
  'public-restroom':single('amenity','toilets'),
  'bicycle-shop':single('shop','bicycle'),
  'bicycle-repair-station':single('amenity','bicycle_repair_station'),
  'bicycle-rental':single('amenity','bicycle_rental'),
  'bicycle-parking':single('amenity','bicycle_parking'),
  'bus-stop':mapping([[['highway','bus_stop']],[['public_transport','platform'],['bus','yes']]]),
  'bus-station':mapping([[['amenity','bus_station']],[['public_transport','station'],['bus','yes']]]),
  'train-station':mapping([[['railway','station']],[['public_transport','station'],['train','yes']]]),
  'ferry-terminal':single('amenity','ferry_terminal'),
  'transit-station':mapping([[['public_transport','station']],[['railway','halt']],[['railway','tram_stop']]],'candidate-limited'),
  fuel:single('amenity','fuel'),
  atm:single('amenity','atm'),
  'public-park':single('leisure','park'),
  'visitor-center':mapping([[['tourism','information'],['information','office']]]),
  'public-charging':single('amenity','charging_station'),
})
export function osmPoiMapping(id:unknown):Mapping {
  if(typeof id!=='string'||!Object.hasOwn(OSM_POI_MAPPINGS,id))throw Error('Unsupported OSM entity ID')
  return OSM_POI_MAPPINGS[id as EntityId]
}
export function matchesOsmPoi(id:EntityId,tags:unknown):boolean {
  const rule=osmPoiMapping(id)
  if(!tags||typeof tags!=='object'||Array.isArray(tags))return false
  const record=tags as Record<string,unknown>
  return rule.alternatives.some(clause=>clause.every(([key,value])=>Object.hasOwn(record,key)&&record[key]===value))
}
