/** Enhanced discovery to route-modification adapter and popup controls.
 * Keep provider identity, exact mapped position and traversal occurrences.
 * No checkpoint creation, route mutation or routing request is authorized here. */
import type { RoutePlan } from '../../types/route'
import { closestEligibleCheckpoint, selectAnchorCandidates } from '../routeAnchors'
import { distanceKm } from '../routeUpdateService'
import type { ModificationMode, ModificationPlace, MapModificationSelection } from '../routeModificationDraft'
import { facilityKey, type DiscoveredFacility } from './discoveryProjection'
import { appendPoiInsertionAction } from './poiInsertionPresentation'
import { poiName, poiTypeLabels, poiDetailRows, safePoiWebsite } from './poiMapPresentation'

export function enhancedModificationPlaces(places: readonly DiscoveredFacility[]): ModificationPlace[] {
  const seen = new Set<string>()
  return places.flatMap(p => {
    const id = facilityKey(p.facility), [longitude, latitude] = p.facility.position
    if (seen.has(id) || !Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude)>180 || Math.abs(latitude)>90) return []
    seen.add(id)
    return [{
      id, name: p.facility.name || poiName(p), longitude, latitude,
      poi: {
        types: poiTypeLabels(p).join(' · '),
        occurrenceDistancesKm: p.matches.map(m=>m.occurrence.distanceKm),
        warnings: [
          ...(p.facility.positionKind==='representative-center'?['Mapped center, not a verified entrance. Confirm cycling access or use custom coordinates.']:[]),
          ...(p.facility.mappingConfidence==='candidate-limited'?['Facility type requires confirmation.']:[]),
          ...(p.facility.access?['Mapped access: '+p.facility.access]:[]),
        ],
      },
    }]
  })
}
export function enhancedModificationSelection(places: readonly DiscoveredFacility[], key: string, mode: ModificationMode, route: RoutePlan): MapModificationSelection | null {
  if ((mode!=='out-and-back' && mode!=='reroute') || !canModifyAtPoi(route)) return null
  return enhancedModificationPlaces(places).some(p=>p.id===key) ? {placeId:key,mode} : null
}
export const canModifyAtPoi=(route:RoutePlan)=>route.coordinates.length>=2 && route.checkpoints.some(cp=>cp.type!=='finish')

// Traditional discovery retains its geographic recommendation. For enhanced
// discovery, rank eligible checkpoints by chainage difference |cpKm - occurrenceKm|.
// Multiple or missing occurrences must be resolved by explicit checkpoint selection.
export function recommendModificationCheckpoint(route:RoutePlan,place:ModificationPlace,mode:ModificationMode):string {
  if (!place.poi) return closestEligibleCheckpoint(route,place,mode)
  const occurrences=place.poi.occurrenceDistancesKm
  if(occurrences.length!==1 || !Number.isFinite(occurrences[0])) return ''
  const position:[number,number]=[place.longitude,place.latitude]
  let best='', bestDelta=Infinity
  for(const cp of route.checkpoints){
    if(cp.type==='finish')continue
    try{
      const a=selectAnchorCandidates(route,cp.id,mode)
      if(distanceKm(route.coordinates[a.recommendedDeparture],position)===0 || distanceKm(route.coordinates[a.recommendedRejoin],position)===0)continue
      const delta=Math.abs(cp.distanceKm-occurrences[0])
      if(delta<bestDelta){best=cp.id;bestDelta=delta}
    }catch{/* Unavailable anchors never authorize a modification. */}
  }
  return best
}

export type EnhancedPopupMode='details'|'actions'
export function buildEnhancedPoiPopup(doc:Document,place:DiscoveredFacility,mode:EnhancedPopupMode,format:(km:number,precision?:number)=>string,checkpointScope:boolean,canModify:boolean,onModify:(mode:ModificationMode)=>void,onDetails:()=>void,insertion?:{enabled:boolean;onSelect:()=>void}):HTMLElement {
  const content=doc.createElement('div')
  content.className='route-discovery-menu panel'
  content.setAttribute('aria-label',mode==='actions'?'Facility route planning actions':'Facility details')
  const addText=(tag:string,value:string,className='')=>{
    const el=doc.createElement(tag);el.className=className;el.textContent=value;content.append(el)
  }
  addText('strong',poiName(place),'poi-result-title')
  if(mode==='details'){
    for(const row of poiDetailRows(place,format,checkpointScope))addText('div',row,'poi-result-meta')
    const website=safePoiWebsite(place.facility.website)
    if(website){const a=doc.createElement('a');a.href=website;a.target='_blank';a.rel='noopener noreferrer';a.textContent='Mapped website';content.append(a)}
    addText('strong','Route planning actions','poi-result-category')
  }else{
    addText('div',poiTypeLabels(place).join(' · '),'poi-result-category')
    if(place.facility.positionKind==='representative-center')addText('div','Mapped center, not a verified entrance.','poi-result-meta')
    if(place.matches.length!==1)addText('div','Select the intended checkpoint and route occurrence in the dialog.','poi-result-meta')
  }
  const addButton=(label:string,handler:()=>void,disabled=false,dialog=false)=>{
    const b=doc.createElement('button');b.type='button';b.className='secondary-btn';b.textContent=label;b.disabled=disabled
    if(dialog)b.setAttribute('aria-haspopup','dialog')
    b.addEventListener('click',handler);content.append(b)
  }
  if(insertion) appendPoiInsertionAction(doc,content,insertion.enabled,insertion.onSelect)
  addButton('Relocate checkpoint — out and back',()=>onModify('out-and-back'),!canModify,true)
  addButton('Relocate checkpoint — localized reroute',()=>onModify('reroute'),!canModify,true)
  if(!canModify)addText('div','Relocation requires an existing non-finish checkpoint.','poi-result-meta')
  else addText('div','Relocate an existing checkpoint. Calculate and preview before applying.','poi-result-meta')
  if(mode==='actions')addButton('View facility details',onDetails)
  return content
}
