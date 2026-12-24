import type { PlanningPosition } from '../../types/route'
import { validPosition } from './constraintValidation.ts'

export const EARTH_RADIUS_KM=6371.0088
const rad=Math.PI/180
const vector=([lon,lat]:PlanningPosition)=>[Math.cos(lat*rad)*Math.cos(lon*rad),Math.cos(lat*rad)*Math.sin(lon*rad),Math.sin(lat*rad)]
const cross=(a:number[],b:number[])=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]
export type GeographicBox=readonly [number,number,number,number]
export interface SphericalArc {
  readonly angle:number
  at(fraction:number):PlanningPosition
  /** Envelope of the entire minor arc in planar lon/lat. Two boxes at the date line;
   * null for polar/near-antipodal cases where longitude is not safely established. */
  boxes():readonly GeographicBox[]|null
}
/** Same spherical Earth and minor-arc convention as route snapshots. */
export function sphericalArc(from:PlanningPosition,to:PlanningPosition):SphericalArc|null {
  if(!validPosition(from)||!validPosition(to))return null
  const a:PlanningPosition=[...from],b:PlanningPosition=[...to],A=vector(a),B=vector(b)
  const c=cross(A,B),s=Math.hypot(...c),dot=A.reduce((t,x,i)=>t+x*B[i],0),angle=Math.atan2(s,dot)
  if(angle>=Math.PI-1e-7)return null
  const tangent=s>1e-15?cross(c.map(x=>x/s),A):[0,0,0]
  const at=(f:number):PlanningPosition=>{
    if(!Number.isFinite(f)||f<0||f>1)throw new Error('Invalid arc fraction')
    if(f===0||angle<1e-15)return [...a]
    if(f===1)return [...b]
    const p=A.map((x,i)=>x*Math.cos(f*angle)+tangent[i]*Math.sin(f*angle))
    return [Math.atan2(p[1],p[0])/rad,Math.atan2(p[2],Math.hypot(p[0],p[1]))/rad]
  }
  function boxes():readonly GeographicBox[]|null {
    // Along an arc, z(s)=A_z cos(s)+T_z sin(s). Include every interior
    // stationary latitude. Longitude is monotone on non-polar minor arcs.
    const pad=1e-7,latitudes=[a[1],b[1]]
    if(angle>=1e-15){
      const phase=Math.atan2(tangent[2],A[2])
      for(let k=-1;k<=2;k++){
        const u=phase+k*Math.PI
        if(u>0&&u<angle)latitudes.push(at(u/angle)[1])
      }
    }
    const lo=Math.min(...latitudes)-pad,hi=Math.max(...latitudes)+pad
    if(lo<=-90||hi>=90)return null
    let x=a[0],y=b[0]
    if(y-x>180)y-=360
    else if(y-x< -180)y+=360
    if(Math.abs(y-x)>=180-pad)return null
    const west=Math.min(x,y)-pad,east=Math.max(x,y)+pad
    if(west< -180)return [[west+360,lo,180,hi],[-180,lo,east,hi]]
    if(east>180)return [[west,lo,180,hi],[-180,lo,east-360,hi]]
    return [[west,lo,east,hi]]
  }
  return {angle,at,boxes}
}
