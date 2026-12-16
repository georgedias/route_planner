import type { Position } from '../types/route'
import type { RoutingProvider, RoutingLeg } from './routeCalculation'
import { distanceKm } from './routeUpdateService'
const valid = (p: unknown): p is Position => Array.isArray(p) && p.length===2 && p.every(Number.isFinite) && Math.abs(p[0])<=180 && Math.abs(p[1])<=90
export function normalizeProductionLeg(leg: RoutingLeg, from: Position, to: Position): RoutingLeg {
  if (!leg || !Array.isArray(leg.coordinates) || leg.coordinates.length<2 || leg.coordinates.length>24998 || !leg.coordinates.every(valid) || !Array.isArray(leg.elevations) || leg.elevations.length!==leg.coordinates.length || !leg.elevations.every(e=>e===null || Number.isFinite(e))) throw new Error('Invalid production routing response.')
  const coordinates = leg.coordinates.map(p=>[...p] as Position), elevations=[...leg.elevations]
  const first=distanceKm(from,coordinates[0]), last=distanceKm(to,coordinates[coordinates.length-1])
  if(first>0.05 || last>0.05) throw new Error('Cycling route endpoint exceeds 50 m snapping tolerance.')
  if(!coordinates.some((p,i)=>i>0 && distanceKm(coordinates[i-1],p)>0)) throw new Error('Empty cycling route.')
  // Retain network geometry; explicitly connect short off-network access links.
  if(first>0) { coordinates.unshift([...from]); elevations.unshift(null) }
  if(last>0) { coordinates.push([...to]); elevations.push(null) }
  const warnings = Array.isArray(leg.warnings) ? leg.warnings.filter(w => Number.isSafeInteger(w?.code) && typeof w.message === "string").slice(0,20).map(w => ({code:w.code,message:w.message.slice(0,200)})) : []
  return {coordinates,elevations, ...(warnings.length ? {warnings} : {})}
}
export function createProductionProvider(base: string, transport: typeof fetch=fetch): RoutingProvider {
  return {kind:'production', async route(from,to,signal) {
    const response=await transport(`${base}/routing/leg`,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify({from,to}),signal})
    const payload=await response.json().catch(()=>null)
    if(!response.ok) throw new Error(typeof payload?.message==='string' ? payload.message : `Production routing failed (${response.status}).`)
    return normalizeProductionLeg(payload,from,to)
  }}
}
