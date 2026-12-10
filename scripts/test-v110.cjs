const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const ts=require('typescript')
const moduleSource=ts.transpileModule(fs.readFileSync(require('node:path').join(__dirname,'../apps/web/src/utils/elevationUnits.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText
const mod={exports:{}};new Function('exports',moduleSource)(mod.exports)
const {formatElevation,elevationStats}=mod.exports
test('elevation units preserve canonical values',()=>{const a=[0,100,null,-10,20];assert.equal(formatElevation(100,'mi'),'328 ft');assert.equal(formatElevation(0,'km'),'0 m');assert.equal(formatElevation(null,'mi'),'Unavailable');assert.deepEqual(elevationStats(a),{min:-10,max:100,gain:130,loss:0});assert.deepEqual(a,[0,100,null,-10,20])})
test('missing elevation remains missing',()=>assert.deepEqual(elevationStats([null]),{min:null,max:null,gain:null,loss:null}))
test('profile uses cumulative distance rather than sample index',()=>{
 const {elevationDistances,nearestElevationIndex}=mod.exports
 const d=elevationDistances([[0,0],[0,0.01],[0,0.1]])
 assert.equal(d[0],0); assert.ok(Math.abs(d[2]-11.1195)<0.001)
 assert.equal(nearestElevationIndex(d,2),1); assert.equal(nearestElevationIndex(d,10),2)
 assert.equal(nearestElevationIndex([],0),null)
})
test('metadata generator uses package version and validated revision',()=>{
 const os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process')
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'erp-build-test-'))
 try {
  for(const dir of ['scripts','apps/web/src','apps/api/src']) fs.mkdirSync(path.join(root,dir),{recursive:true})
  fs.copyFileSync(path.join(__dirname,'generate-build-metadata.mjs'),path.join(root,'scripts/generate-build-metadata.mjs'))
  fs.writeFileSync(path.join(root,'package.json'),JSON.stringify({version:'1.1.0'}))
  execFileSync(process.execPath,[path.join(root,'scripts/generate-build-metadata.mjs')],{env:{...process.env,ERP_BUILD_DATE:'2026-12-10T12:00:00Z',ERP_BUILD_COMMIT:'abcdef123456'}})
  const web=fs.readFileSync(path.join(root,'apps/web/src/buildMetadata.ts'),'utf8')
  assert.equal(web,fs.readFileSync(path.join(root,'apps/api/src/buildMetadata.ts'),'utf8'))
  assert.match(web,/"version":"1.1.0"/);assert.match(web,/2026-12-10T12:00:00.000Z/);assert.match(web,/abcdef123456/)
 } finally {fs.rmSync(root,{recursive:true,force:true})}
})
