/** Safe POI entry-point snapshot and occurrence selection for the new-stop UI.
 * Discovery proximity is geometric; no cycling route or checkpoint is created here.
 */
import type { Position, RoutePlan } from '../../types/route'
import type { ModificationPlace } from '../routeModificationDraft'
import { ON_ROUTE_KM, poiInsertionOccurrences, type PoiInsertionDraft } from './poiStopInsertion'

export interface PoiInsertionSelection {
  id:string
  name:string
  destination:Position
  category:string
  warnings:string[]
}
export function capturePoiInsertionSelection(place:ModificationPlace):PoiInsertionSelection|null {
  const {id,longitude,latitude}=place
  if(typeof id!=='string'||!id.trim()||!Number.isFinite(longitude)||!Number.isFinite(latitude)||Math.abs(longitude)>180||Math.abs(latitude)>90)return null
  return {id,name:place.name?.trim()||'Discovered place',destination:[longitude,latitude],category:place.poi?.types??'',warnings:[...(place.poi?.warnings??[])]}
}
export function canInsertAtPoi(route:Pick<RoutePlan,'coordinates'>,place:ModificationPlace):boolean {
  return route.coordinates.length>=2&&capturePoiInsertionSelection(place)!==null
}
export function insertionOptions(route:RoutePlan,selection:PoiInsertionSelection){
  return poiInsertionOccurrences(route,selection.destination).map(match=>({
    ...match,
    mode:(match.geometricDistanceKm<=ON_ROUTE_KM?'direct':'out-and-back') as PoiInsertionDraft['mode'],
  }))
}
export type InsertionOption=ReturnType<typeof insertionOptions>[number]
export function recommendedInsertionIndex(options:readonly InsertionOption[]):number {
  return options.length===1?0:-1
}
export function insertionDraftError(route:RoutePlan,option:InsertionOption|undefined,name:string,minutes:number|string):string {
  if(!option)return 'Select the intended route occurrence.'
  if(!name.trim())return 'Enter a checkpoint name.'
  if(typeof minutes!=='number'||!Number.isFinite(minutes)||minutes<0)return 'Enter a valid stop duration (zero or more minutes).'
  const chain=option.occurrence.distanceKm
  if(option.mode==='direct'&&(route.checkpoints.some(c=>c.type!=='finish'&&Math.abs(c.distanceKm-chain)<=1e-6)))return 'A checkpoint already occupies this route position. Edit the existing checkpoint instead.'
  // Canonical geometry and finish/target boundaries are revalidated by the calculation.
  return ''
}
export function appendPoiInsertionAction(doc:Document,content:HTMLElement,enabled:boolean,onSelect:()=>void) {
  const label=doc.createElement('strong');label.className='poi-result-category';label.textContent='Add a new checkpoint';content.append(label)
  const button=doc.createElement('button');button.type='button';button.className='primary-btn';button.textContent='Add new stop';button.disabled=!enabled;button.setAttribute('aria-haspopup','dialog')
  button.addEventListener('click',()=>{if(!button.disabled)onSelect()});content.append(button)
  const note=doc.createElement('div');note.className='poi-result-meta';note.textContent='On-route checkpoint or out-and-back from the nearest route position.';content.append(note)
  const heading=doc.createElement('strong');heading.className='poi-result-category';heading.textContent='Modify an existing checkpoint';content.append(heading)
}
