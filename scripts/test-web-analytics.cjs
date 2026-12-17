const test = require('node:test'), assert = require('node:assert/strict'), path = require('node:path'), fs = require('node:fs');
const {loadTs} = require('./rwgps-ts-loader.cjs');
const {initializeWebAnalytics: init} = loadTs(path.resolve(__dirname,'../apps/web/src/services/webAnalytics.ts'));
const config = {production:true,enabled:'true',token:'a'.repeat(32)};
function fixture() {
  const scripts=[];
  const doc={getElementById:id=>scripts.find(s=>s.id===id),querySelector:()=>scripts.find(s=>s.src==='https://static.cloudflareinsights.com/beacon.min.js'),createElement:tag=>({tag,setAttribute(k,v){this[k]=v}}),body:{appendChild:s=>scripts.push(s)}};
  return {doc,scripts};
}
test('development disabled even with valid configuration',()=>{const {doc,scripts}=fixture();assert.equal(init({...config,production:false},doc),false);assert.equal(scripts.length,0)});
test('explicit enablement required',()=>{for(const enabled of [undefined,'false','TRUE','1','']){const {doc,scripts}=fixture();assert.equal(init({...config,enabled},doc),false);assert.equal(scripts.length,0)}});
test('missing and malformed site tokens rejected',()=>{for(const token of [undefined,'','abc','z'.repeat(32),'a'.repeat(33),'"<script>']){const {doc,scripts}=fixture();assert.equal(init({...config,token},doc),false);assert.equal(scripts.length,0)}});
test('valid configuration loads only official asynchronous module beacon',()=>{const {doc,scripts}=fixture();assert.equal(init(config,doc),true);assert.equal(scripts.length,1);assert.equal(scripts[0].src,'https://static.cloudflareinsights.com/beacon.min.js');assert.equal(scripts[0].type,'module');assert.equal(scripts[0].async,true);assert.deepEqual(JSON.parse(scripts[0]['data-cf-beacon']),{token:config.token})});
test('duplicate initialization is suppressed',()=>{const {doc,scripts}=fixture();init(config,doc);assert.equal(init(config,doc),false);assert.equal(scripts.length,1)});
test('existing externally inserted beacon is respected',()=>{const {doc,scripts}=fixture();scripts.push({src:'https://static.cloudflareinsights.com/beacon.min.js'});assert.equal(init(config,doc),false);assert.equal(scripts.length,1)});
test('DOM insertion failure is isolated',()=>{const {doc}=fixture();doc.body.appendChild=()=>{throw Error('blocked')};assert.equal(init(config,doc),false)});
test('initialization follows application mount and uses production flag',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../apps/web/src/main.ts'),'utf8');assert.ok(s.indexOf("app.mount('#app')")<s.indexOf('initializeWebAnalytics({'));assert.match(s,/production: import\.meta\.env\.PROD/)});
test('Render Docker build accepts opt-in public variables',()=>{const s=fs.readFileSync(path.resolve(__dirname,'../deployment/render/Dockerfile'),'utf8');assert.match(s,/ARG VITE_WEB_ANALYTICS_ENABLED=false/);assert.match(s,/ARG VITE_CLOUDFLARE_ANALYTICS_TOKEN=/);assert.ok(s.indexOf('ENV VITE_WEB_ANALYTICS_ENABLED=')<s.indexOf('RUN npm run build'))});
test('privacy disclosure is searchable',()=>{const {helpTopics}=loadTs(path.resolve(__dirname,'../apps/web/src/help/helpTopics.ts'));const {searchHelp}=loadTs(path.resolve(__dirname,'../apps/web/src/help/helpSearch.ts'));assert.equal(searchHelp(helpTopics,'cloudflare privacy')[0].id,'help-web-analytics')});
