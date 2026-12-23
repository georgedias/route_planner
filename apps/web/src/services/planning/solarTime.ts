import type { PlanningPosition } from '../../types/route'
import { validPosition } from './constraintValidation.ts'
import { supportedInstant } from './geographicTime.ts'

// Approximate apparent rise/set convention, geometric center altitude (no double refraction).
// USNO: https://aa.usno.navy.mil/faq/sun_approx ; https://aa.usno.navy.mil/faq/GAST
// https://aa.usno.navy.mil/faq/RST_defs
export const SOLAR_MODEL_VERSION='usno-approx-geometric-v1'
export const APPARENT_HORIZON_DEG=-0.8333
export type Daylight='day'|'night'|'unknown'
export type SolarSample=Readonly<{ elevationDeg:number; modelVersion:string; errorDeg:number|null }>
export interface SolarModel {
  readonly version:string
  sample(instantMs:number,position:PlanningPosition):SolarSample|null
}
const rad=(x:number)=>x*Math.PI/180,deg=(x:number)=>x*180/Math.PI
const mod=(x:number,n:number)=>((x%n)+n)%n
export function solarElevation(instantMs:number,position:PlanningPosition):number|null {
  if(!supportedInstant(instantMs)||!validPosition(position))return null
  const [lon,lat]=position,d=instantMs/86400000-10957.5
  const g=rad(mod(357.529+0.98560028*d,360)),q=mod(280.459+0.98564736*d,360)
  const L=rad(mod(q+1.915*Math.sin(g)+0.020*Math.sin(2*g),360)),eps=rad(23.439-0.00000036*d)
  const ra=Math.atan2(Math.cos(eps)*Math.sin(L),Math.cos(L)),dec=Math.asin(Math.sin(eps)*Math.sin(L))
  const gst=mod(18.697375+24.065709824279*d,24)*15
  const hour=rad(mod(gst+lon-deg(ra)+180,360)-180),phi=rad(lat)
  return deg(Math.asin(Math.max(-1,Math.min(1,Math.sin(phi)*Math.sin(dec)+Math.cos(phi)*Math.cos(dec)*Math.cos(hour)))))
}
export const approximateSolar:SolarModel=Object.freeze({
  version:SOLAR_MODEL_VERSION,
  sample(instantMs:number,position:PlanningPosition):SolarSample|null{
    const elevationDeg=solarElevation(instantMs,position)
    return elevationDeg===null?null:{elevationDeg,modelVersion:SOLAR_MODEL_VERSION,errorDeg:null}
  }
})
/** Classification of the selected mathematical model, not a guarantee of actual visibility.
 * If an approved provider supplies a nonzero error bound, uncertainty spans the horizon.
 * Null error means model accuracy is not certified, rather than zero physical error.
 */
export function solarDaylight(model:SolarModel,instantMs:number,position:PlanningPosition):Daylight {
  if(!supportedInstant(instantMs)||!validPosition(position))return 'unknown'
  try{
    const s=model.sample(instantMs,position)
    if(!s||s.modelVersion!==model.version||!Number.isFinite(s.elevationDeg)||Math.abs(s.elevationDeg)>90||s.errorDeg!==null&&(!Number.isFinite(s.errorDeg)||s.errorDeg<0))return 'unknown'
    const margin=s.elevationDeg-APPARENT_HORIZON_DEG,err=s.errorDeg??0
    if(margin-err>=0)return 'day'
    if(margin+err<0)return 'night'
    return 'unknown'
  }catch{return 'unknown'}
}
