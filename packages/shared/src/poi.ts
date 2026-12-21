/**
 * POI preference and radius contracts. Radius = exact miles × 1609.344 m;
 * presentation converts meters to miles or km without modifying identity.
 * All edits return validated, detached, immutable settings; no I/O or search.
 */
import type { CategoryId, EntityId, PoiPreferencesV1, PresetId, RadiusId } from './planning'
import type { DistanceUnit } from './route'
import { POI_CATALOG_VERSION, POI_ENTITY_IDS, canonicalPoiEntityIds, isPoiCategoryId, isPoiEntityId, isPoiPresetId, poiCategoryEntities, poiPreset } from './poiCatalog'

export const POI_RADIUS_METERS:Readonly<Record<RadiusId,number>>=Object.freeze({
  'mi-025':402.336,'mi-050':804.672,'mi-100':1609.344,'mi-200':3218.688,'mi-500':8046.720,'legacy-1000m':1000,
})
export type StandardRadiusId=Exclude<RadiusId,'legacy-1000m'>
export const POI_STANDARD_RADIUS_IDS:readonly StandardRadiusId[]=Object.freeze(['mi-025','mi-050','mi-100','mi-200','mi-500'])
export const isPoiRadiusId=(value:unknown):value is RadiusId=>typeof value==='string'&&Object.hasOwn(POI_RADIUS_METERS,value)
export function poiRadiusMeters(id:RadiusId):number {
  if(!isPoiRadiusId(id))throw Error('Unknown POI radius')
  return POI_RADIUS_METERS[id]
}
function radiusMetersLabel(meters:number,unit:DistanceUnit):string {
  if(unit!=='mi'&&unit!=='km')throw Error('Invalid distance unit')
  return (meters/(unit==='mi'?1609.344:1000)).toFixed(2)+' '+unit
}
export function poiRadiusLabel(id:RadiusId,unit:DistanceUnit):string {
  return radiusMetersLabel(poiRadiusMeters(id),unit)+(id==='legacy-1000m'?' (Traditional legacy default)':'')
}
/** Legacy API accepts these exact physical distances in meters. Unit changes
 * affect only their labels, never the selected value or request identity. */
export function poiTraditionalRadiusOptions(unit:DistanceUnit) {
  return [500,1000,2000,5000].map(meters=>({meters,label:radiusMetersLabel(meters,unit)}))
}
export function poiStandardRadiusOptions(unit:DistanceUnit) {
  return POI_STANDARD_RADIUS_IDS.map(id=>({id,meters:poiRadiusMeters(id),label:poiRadiusLabel(id,unit)}))
}
const sameIds=(a:readonly EntityId[],b:readonly EntityId[])=>a.length===b.length&&a.every((id,i)=>id===b[i])

/** Strict runtime boundary for restored and proposed preference objects. */
export function validatePoiPreferences(value:unknown):PoiPreferencesV1 {
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('Invalid POI preferences')
  const p=value as Record<string,unknown>
  const keys=['schemaVersion','preset','entityIds','radiusId','showLabels']
  if(Object.keys(p).length!==keys.length||!keys.every(k=>Object.hasOwn(p,k))||
    p.schemaVersion!==1||!isPoiPresetId(p.preset)||!isPoiRadiusId(p.radiusId)||typeof p.showLabels!=='boolean')
    throw Error('Unsupported or invalid POI preferences')
  const ids=canonicalPoiEntityIds(p.entityIds)
  if(p.preset!=='custom'&&!sameIds(ids,canonicalPoiEntityIds(poiPreset(p.preset).entityIds)))
    throw Error('Selection does not match POI preset')
  return Object.freeze({schemaVersion:1,preset:p.preset,entityIds:ids,radiusId:p.radiusId,showLabels:p.showLabels})
}
export function defaultPoiPreferences():PoiPreferencesV1 {
  return validatePoiPreferences({schemaVersion:1,preset:'traditional',entityIds:poiPreset('traditional').entityIds,radiusId:'legacy-1000m',showLabels:false})
}
export function restorePoiPreferences(value:unknown):PoiPreferencesV1 {
  try{return validatePoiPreferences(value)}catch{
    // An additive catalog revision expands named presets, not custom selections.
    // Accept only an exact previous preset membership and fully validate all
    // remaining fields before retaining the user's physical radius and labels.
    if(value&&typeof value==='object'&&!Array.isArray(value)){
      const p=value as Record<string,unknown>
      if(isPoiPresetId(p.preset)&&p.preset!=='custom'){
        try{
          const oldIds=canonicalPoiEntityIds(poiPreset(p.preset).entityIds.filter(id=>!['variety-store','general-store','grocery-store'].includes(id)))
          if(sameIds(canonicalPoiEntityIds(p.entityIds),oldIds)){
            return validatePoiPreferences({...p,entityIds:poiPreset(p.preset).entityIds})
          }
        }catch{/* invalid old preference: use defaults */}
      }
    }
    return defaultPoiPreferences()
  }
}
export function withPoiPreset(settings:PoiPreferencesV1,preset:PresetId):PoiPreferencesV1 {
  const p=validatePoiPreferences(settings)
  const ids=preset==='custom'&&p.preset==='custom'?p.entityIds:poiPreset(preset).entityIds
  return validatePoiPreferences({...p,preset,entityIds:ids})
}
export function withPoiSelection(settings:PoiPreferencesV1,entityIds:readonly EntityId[]):PoiPreferencesV1 {
  return validatePoiPreferences({...validatePoiPreferences(settings),preset:'custom',entityIds})
}
export function withPoiEntity(settings:PoiPreferencesV1,id:EntityId,selected:boolean):PoiPreferencesV1 {
  if(!isPoiEntityId(id)||typeof selected!=='boolean')throw Error('Invalid entity selection')
  const p=validatePoiPreferences(settings),ids=new Set(p.entityIds)
  if(selected)ids.add(id);else ids.delete(id)
  return withPoiSelection(p,[...ids])
}
export function withPoiCategory(settings:PoiPreferencesV1,id:CategoryId,selected:boolean):PoiPreferencesV1 {
  if(!isPoiCategoryId(id)||typeof selected!=='boolean')throw Error('Invalid category selection')
  const p=validatePoiPreferences(settings),ids=new Set(p.entityIds)
  for(const entityId of poiCategoryEntities(id)){if(selected)ids.add(entityId);else ids.delete(entityId)}
  return withPoiSelection(p,[...ids])
}
export function withAllPoiEntities(settings:PoiPreferencesV1):PoiPreferencesV1 {
  return withPoiSelection(settings,POI_ENTITY_IDS)
}
export function withPoiRadius(settings:PoiPreferencesV1,radiusId:StandardRadiusId):PoiPreferencesV1 {
  if(!POI_STANDARD_RADIUS_IDS.includes(radiusId))throw Error('Choose a standard POI radius; restore defaults for the legacy radius')
  return validatePoiPreferences({...validatePoiPreferences(settings),radiusId})
}
export function withPoiLabels(settings:PoiPreferencesV1,showLabels:boolean):PoiPreferencesV1 {
  return validatePoiPreferences({...validatePoiPreferences(settings),showLabels})
}

/** Discovery-selection identity only. The API must also bind scope/geometry/provider.
 * Empty Custom selection is persisted normally but cannot authorize a search.
 */
export function poiSearchSelection(settings:PoiPreferencesV1) {
  const p=validatePoiPreferences(settings)
  if(!p.entityIds.length)return null
  return Object.freeze({catalogVersion:POI_CATALOG_VERSION,entityIds:p.entityIds,radiusId:p.radiusId})
}
