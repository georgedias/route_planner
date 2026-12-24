/** Normalize untrusted Overpass elements into bounded, plain-text facility data.
 * Stable identity is OSM namespace + type + decimal ID, never display name.
 * No inferred opening hours, access rights, entrance or emergency capability.
 */
import type { EntityId, PoiFacility, PoiSearchCoordinate, ProviderKey } from '@endurance-route-planner/shared'
import { matchesOsmPoi, osmPoiMapping } from './poiOsmCatalog'
const object=(v:unknown):Record<string,unknown>|undefined=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,unknown>:undefined
const clean=(v:unknown,max=200)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,max)||undefined:undefined
const web=(v:unknown)=>{
  const text=clean(v,500)
  if(!text)return undefined
  try{const u=new URL(text);return ['http:','https:'].includes(u.protocol)&&!u.username&&!u.password?u.href:undefined}catch{return undefined}
}
export function facilityIdentity(x:PoiFacility):string{return x.key.provider+':'+x.key.elementType+':'+x.key.elementId}
export function normalizePoi(value:unknown,ids:readonly EntityId[]):{facility?:PoiFacility;invalid:boolean}{
  const e=object(value)
  const type=e?.type
  const id=typeof e?.id==='number'&&Number.isSafeInteger(e.id)&&e.id>0?String(e.id):typeof e?.id==='string'&&/^[1-9]\d{0,19}$/.test(e.id)?e.id:undefined
  if(!e||!id||(type!=='node'&&type!=='way'&&type!=='relation'))return {invalid:true}
  const position=type==='node'?e:object(e.center),lon=position?.lon,lat=position?.lat
  if(typeof lon!=='number'||typeof lat!=='number'||!Number.isFinite(lon)||!Number.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>90)return {invalid:true}
  const tags=object(e.tags)
  if(!tags)return {invalid:true}
  const matched=ids.filter(id=>matchesOsmPoi(id,tags))
  if(!matched.length)return {invalid:false}
  const address=clean([clean(tags['addr:housenumber']),clean(tags['addr:street']),clean(tags['addr:city']),clean(tags['addr:postcode'])].filter(Boolean).join(' '),500)
  const key:ProviderKey=Object.freeze({provider:'osm',elementType:type,elementId:id})
  return {invalid:false,facility:Object.freeze({
    key,entityIds:Object.freeze(matched),position:Object.freeze([lon,lat]) as PoiSearchCoordinate,
    positionKind:type==='node'?'mapped-point':'representative-center',
    mappingConfidence:matched.some(id=>osmPoiMapping(id).mappingClass==='candidate-limited')?'candidate-limited':'standard',
    name:clean(tags.name)??clean(tags.brand),address,openingHours:clean(tags.opening_hours,500),
    phone:clean(tags.phone)??clean(tags['contact:phone']),website:web(tags.website)??web(tags['contact:website']),access:clean(tags.access)
  })}
}
export function mergePoi(first:PoiFacility,next:PoiFacility):PoiFacility{
  const entityIds=Object.freeze([...new Set([...first.entityIds,...next.entityIds])].sort())
  return Object.freeze({...first,entityIds,mappingConfidence:entityIds.some(id=>osmPoiMapping(id).mappingClass==='candidate-limited')?'candidate-limited':'standard',
    name:first.name??next.name,address:first.address??next.address,openingHours:first.openingHours??next.openingHours,
    phone:first.phone??next.phone,website:first.website??next.website,access:first.access??next.access})
}
