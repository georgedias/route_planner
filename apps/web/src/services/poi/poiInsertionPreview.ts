/** Render a verified new-stop candidate on the existing modification overlay.
 * The working route owns a fractional anchor when the original track does not
 * have a vertex there. Direct insertion displays only the new checkpoint.
 */
import type {RoutePlan,Position} from '../../types/route'
import {buildRoutePreview,type PreviewVisibility} from '../routePreview'
import {reconcilePoiInsertion,type PoiInsertionDraft,type PoiInsertionResult} from './poiStopInsertion'
export interface PoiInsertionPreview {draft:PoiInsertionDraft;result:PoiInsertionResult}
export function buildPoiInsertionPreview(route:RoutePlan,preview:PoiInsertionPreview,visibility:PreviewVisibility={candidate:true,affected:false,markers:true}):ReturnType<typeof buildRoutePreview>{
  const {draft,result}=preview
  const reconciled=reconcilePoiInsertion(route,draft,result)
  if(result.calculation)return buildRoutePreview(reconciled.working,result.calculation,visibility)
  const coordinates:Position=[...reconciled.checkpoint.coordinates!]
  return {geojson:{type:'FeatureCollection',features:visibility.markers?[{type:'Feature',properties:{role:'destination',label:'Proposed checkpoint'},geometry:{type:'Point',coordinates}}]:[]},fitPoints:[[...coordinates]]}
}
