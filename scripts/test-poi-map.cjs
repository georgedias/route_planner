/** Verify read-only map feature identity, category filtering, detail formatting and web link safety. */
const {test}=require('node:test')
const assert=require('node:assert/strict')
const {loadTs}=require('./rwgps-ts-loader.cjs')
const {poiMapData,poiCategories,filterPoiPlaces,poiDetailRows,safePoiWebsite,POI_MAP_STYLES}=loadTs('../apps/web/src/services/poi/poiMapPresentation.ts')
function place(id='1',entityIds=['fuel','convenience'],overrides={}){
 return {facility:{key:{provider:'osm',elementType:'node',elementId:id},entityIds,position:[-96,38],positionKind:'mapped-point',mappingConfidence:'standard',...overrides},scopeDistanceKm:.1,matches:[{occurrence:{distanceKm:5,edgeIndex:1}},{occurrence:{distanceKm:5.004,edgeIndex:7}}],nearCenters:[]}
}
test('POIM-001 one marker per source identity, distinct node and way, repeated traversal kept in details',()=>{
 const p=place(),q=place('1',['fuel'],{key:{provider:'osm',elementType:'way',elementId:'1'}}),before=JSON.stringify([p,q])
 const data=poiMapData([p,p,q]);assert.equal(data.features.length,2);assert.deepEqual(data.features.map(f=>f.properties.id),['osm:node:1','osm:way:1']);assert.deepEqual(data.features[0].geometry.coordinates,[-96,38])
 const lines=poiDetailRows(p,(km,n)=>km.toFixed(n)+' km',false).join(' ')
 assert.match(lines,/5.000 km \(edge 2\).*5.004 km \(edge 8\)/);assert.equal(JSON.stringify([p,q]),before)
})
test('POIM-002 all six category styles are distinct; multi-category filter uses selected category',()=>{
 const p=place('2',['hospital','restaurant']);assert.deepEqual(poiCategories(p),['food-hydration','medical-emergency']);assert.equal(filterPoiPlaces([p],'cycling-services').length,0)
 assert.equal(poiMapData([p],'medical-emergency').features[0].properties.symbol,'+');assert.equal(new Set(Object.values(POI_MAP_STYLES).map(s=>s.color)).size,6)
})
test('POIM-003 unnamed and uncertain facilities are explicitly described; units supplied by UI',()=>{
 const p=place('3',['hospital'],{positionKind:'representative-center',mappingConfidence:'candidate-limited',address:'Mapped address',phone:'123',access:'private',openingHours:'Mo-Fr'})
 assert.equal(poiMapData([p]).features[0].properties.name,'Unnamed facility')
 const rows=poiDetailRows(p,(km,n)=>(km/1.609344).toFixed(n)+' mi',true).join(' ')
 for(const needle of ['0.06 mi from nearest selected checkpoint','Mapped address','Mapped phone','Mapped access','Mapped hours','not verified entrance','requires confirmation','Geometric proximity'])assert(rows.includes(needle))
})
test('POIM-004 unsafe or credential-bearing links are rejected; ordinary HTTPS accepted',()=>{
 for(const value of ['javascript:alert(1)','data:text/html,x','https://u:p@example.org','//example.org','broken',undefined])assert.equal(safePoiWebsite(value),null)
 assert.equal(safePoiWebsite('https://example.org/path'),'https://example.org/path')
})
test('POIM-005 clearing results yields an empty collection without changing input',()=>{
 const p=Object.freeze(place());assert.equal(poiMapData([p]).features.length,1);assert.deepEqual(poiMapData([]),{type:'FeatureCollection',features:[]});assert.equal(poiMapData([p],'cycling-services').features.length,0)
})
