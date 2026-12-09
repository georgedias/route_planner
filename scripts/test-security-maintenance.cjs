const {test} = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const {createRequire} = require('node:module')
const apiRequire = createRequire(path.resolve(__dirname,'../apps/api/package.json'))
const ts = apiRequire('typescript')
function load(file) {
  const mod = {exports:{}}
  const js = ts.transpileModule(fs.readFileSync(path.resolve(__dirname,'../apps/api/src',file),'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  new Function('module','exports','require',js)(mod,mod.exports,apiRequire)
  return mod.exports
}
const {readBoundedResponse} = load('rest-stop-discovery/bounded-response.ts')
const {createApiRateLimiter} = load('rate-limit.ts')
test('bounded reader preserves split UTF-8 and exact byte limit',async()=>{
  const bytes = new TextEncoder().encode('aé')
  const body = new ReadableStream({start(c){c.enqueue(bytes.slice(0,2));c.enqueue(bytes.slice(2));c.close()}})
  assert.equal(await readBoundedResponse(new Response(body),3),'aé')
})
test('bounded reader rejects oversized declared body',async()=>{
  await assert.rejects(readBoundedResponse(new Response('abc',{headers:{'content-length':'10'}}),3),/size limit/)
})
test('bounded reader rejects oversized streamed body and cancels',async()=>{
  let cancelled=false
  const body = new ReadableStream({pull(c){c.enqueue(new Uint8Array(4))},cancel(){cancelled=true}})
  await assert.rejects(readBoundedResponse(new Response(body),3),/size limit/)
  assert.equal(cancelled,true)
})
test('rate limits retain default allowance, isolate IPs, bound logs and reset',()=>{
  const oldNow=Date.now, oldWarn=console.warn, logs=[]
  let now=60000; Date.now=()=>now; console.warn=x=>logs.push(JSON.parse(x))
  try {
    const middleware=createApiRateLimiter()
    function call(ip,method='GET',path='/api/v1/integrations/ridewithgps/connect'){
      let status=200,headers={};const res={setHeader(k,v){headers[k]=v},status(v){status=v;return this},json(){}}
      middleware({ip,method,path,socket:{}},res,()=>{});return {status,headers}
    }
    for(let i=0;i<10;i++)assert.equal(call('192.0.2.1').status,200)
    assert.equal(call('192.0.2.1').status,429)
    assert.equal(call('192.0.2.1').headers['Retry-After'],'60')
    assert.equal(call('192.0.2.2').status,200)
    assert.equal(call('192.0.2.1','OPTIONS').status,200)
    assert.equal(call('192.0.2.1','GET','/api/v1/health').status,200)
    assert.equal(logs.length,1);assert.equal(logs[0].reason,'client_limit');assert.ok(!JSON.stringify(logs).includes('192.0.2.1'))
    now+=60000;assert.equal(call('192.0.2.1').status,200)
  }finally{Date.now=oldNow;console.warn=oldWarn}
})
test('invalid rate override fails startup',()=>{
  const key='ERP_RATE_CONNECT_PER_MINUTE', old=process.env[key]
  try{process.env[key]='0';assert.throws(createApiRateLimiter,/Invalid rate limit/)}finally{if(old===undefined)delete process.env[key];else process.env[key]=old}
})
