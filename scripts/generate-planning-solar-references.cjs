// Maintenance-only offline reference generator. No dependency of ERP or normal tests.
// Use the unpacked astronomy-engine@2.1.19 astronomy.js (npm tarball).
// Independent geometric solar altitude, topocentric, no refraction correction;
// compare to ERP's conventional -0.8333 degree geometric horizon, not local terrain.
const fs=require('node:fs')
const path=require('node:path')
const {createHash}=require('node:crypto')
const source=path.resolve(process.argv[2]??'')
const hash=createHash('sha256').update(fs.readFileSync(source)).digest('hex')
if(hash!=='729c0ce37cc1a8096034a689039a5f04585ee8184177c638e8c74dec4fa3185a')throw Error('Unexpected reference engine bytes')
const a=require(source)
const H=3600000,M=60000,horizon=-.8333
const f=(ms,[lon,lat])=>{
  const observer=new a.Observer(lat,lon,0),date=new Date(ms)
  const e=a.Equator('Sun',date,observer,true,true)
  return a.Horizon(date,observer,e.ra,e.dec).altitude-horizon
}
// Reference samples bracket ordinary sign changes; not itself a completeness
// proof for tangencies or two roots within a sample interval.
function crossings(start,end,at,step){
  const events=[]
  for(let lo=start;lo<end;lo+=step){
    const hi=Math.min(end,lo+step),negative=f(lo,at(lo))<0
    if(negative===(f(hi,at(hi))<0))continue
    let l=lo,r=hi
    while(r-l>1){const m=Math.floor((l+r)/2);if((f(m,at(m))<0)===negative)l=m;else r=m}
    events.push({instantMs:Math.round((l+r)/2),from:negative?'night':'day',to:negative?'day':'night'})
  }
  return events
}
const stationary=[
 ['Dallas summer','2026-06-21',[-96.797,32.7767]],
 ['Denver winter','2026-12-21',[-104.9903,39.7392]],
 ['New York early range','2000-03-20',[-74.006,40.7128]],
 ['London late range','2099-09-22',[-.1276,51.5072]],
 ['Sydney winter','2026-06-21',[151.2093,-33.8688]],
 ['Cape Town summer','2026-12-21',[18.4241,-33.9249]],
 ['Kathmandu spring','2026-03-20',[85.324,27.7172]],
 ['Singapore equinox','2026-09-22',[103.8198,1.3521]],
 ['Kiritimati summer','2026-06-21',[-157.34,1.98]],
 ['Ushuaia winter','2026-06-21',[-68.303,-54.8019]],
 ['Reykjavik spring','2026-03-20',[-21.9426,64.1466]],
 ['Tromso autumn','2026-09-22',[18.9553,69.6492]],
 ['Tromso polar day','2026-06-21',[18.9553,69.6492]],
 ['Tromso polar night','2026-12-21',[18.9553,69.6492]]
].map(([name,date,position])=>{
 const startMs=Date.parse(date+'T00:00:00Z'),endMs=startMs+24*H
 return {name,position,startMs,endMs,events:crossings(startMs,endMs,()=>position,5*M),initial:f(startMs,position)<0?'night':'day'}
})
// Meridian paths and equatorial wrapped paths are exact constant-angular-speed
// great circles using this independent simple interpolation, not ERP arc code.
const moving=[
 ['Dallas moving sunrise',stationary[0].events.find(x=>x.to==='day').instantMs,[-96.797,32.76],[-96.797,32.79]],
 ['Sydney moving sunset',stationary[4].events.find(x=>x.to==='night').instantMs,[151.2093,-33.85],[151.2093,-33.88]],
 ['Date-line equatorial moving sunrise',Date.parse('2026-06-21T18:00:00Z'),[179.95,0],[-179.95,0]]
].map(([name,center,from,to])=>{
 // A wider window for the date-line example (longitude wraps, never interpolates via Greenwich).
 const duration=name.startsWith('Date-line')?40*M:12*M,startMs=center-duration/2,endMs=center+duration/2
 const dlon=((to[0]-from[0]+540)%360)-180
 const at=t=>{const k=(t-startMs)/duration;return [((from[0]+dlon*k+540)%360)-180,from[1]+(to[1]-from[1])*k]}
 return {name,startMs,endMs,from,to,events:crossings(startMs,endMs,at,30*1000)}
})
const grazingStart=Date.parse('2026-06-21T12:00:00Z'),grazingPosition=[0,65.73]
const grazing={name:'Near-grazing Arctic Circle horizon',startMs:grazingStart,endMs:grazingStart+24*H,position:grazingPosition,
 events:crossings(grazingStart,grazingStart+24*H,()=>grazingPosition,30*1000)}
console.log(JSON.stringify({source:'Astronomy Engine 2.1.19, Don Cross, MIT; https://github.com/cosinekitty/astronomy',
 tarball:'https://registry.npmjs.org/astronomy-engine/-/astronomy-engine-2.1.19.tgz',tarballSha256:'605e9e9ebd0a364f1c5b556f10c1f163e4b8aa63b97ada1ab72e960d73189cdd',
 engineSha256:hash,horizonDeg:horizon,method:'Topocentric geometric altitude; sign-change reference sampling and millisecond bisection; no terrain/refraction model.',stationary,moving,grazing},null,2))
