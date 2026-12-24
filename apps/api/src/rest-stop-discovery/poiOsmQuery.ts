/**
 * Compile validated POI partitions to bounded, server-owned Overpass QL.
 * All predicates come from the curated catalog; no client query text or provider URL.
 * The extra result detects truncation; no network operations are performed here.
 */
import { osmPoiMapping } from './poiOsmCatalog'
import { planPoiQuery, POI_SEARCH_LIMITS, SEARCH_RADIUS_METERS } from './poiSearchGeometry'

export function compilePoiQueries(value:unknown){
  const plan=planPoiQuery(value)
  const queries=plan.parts.map(part=>{
    const radius=SEARCH_RADIUS_METERS[plan.request.radiusId]+part.haloMeters
    const around='(around:'+radius.toFixed(3)+','+part.coords.flatMap(([lon,lat])=>[lat.toFixed(6),lon.toFixed(6)]).join(',')+')'
    const filters=new Set<string>()
    for(const id of plan.request.entityIds)
      for(const clause of osmPoiMapping(id).alternatives)
        filters.add('nwr'+clause.map(([key,val])=>'["'+key+'"="'+val+'"]').join('')+around+';')
    const query='[out:json][timeout:25];('+[...filters].join('')+');out center '+(POI_SEARCH_LIMITS.maxResults+1)+';'
    if(Buffer.byteLength(query)>POI_SEARCH_LIMITS.maxQueryBytes)throw Error('Discovery query byte limit')
    return Object.freeze({part,query})
  })
  return Object.freeze({...plan,queries:Object.freeze(queries)})
}
