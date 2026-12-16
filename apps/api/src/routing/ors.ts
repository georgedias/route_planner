import { readBoundedResponse } from '../rest-stop-discovery/bounded-response'
type Position = [number, number]
export const validPosition = (p: unknown): p is Position => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite) && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90
export class RoutingError extends Error { constructor(public status: number, message: string, public providerStatus?: number, public providerCode?: number) { super(message) } }
export const DEFAULT_ORS_BASE_URL = 'https://api.heigit.org/openrouteservice'
export function routingEndpoint(base = process.env.ORS_BASE_URL || DEFAULT_ORS_BASE_URL) {
  // Credentials must only be sent to the official HTTPS service.
  const url = new URL(base)
  if (url.origin !== 'https://api.heigit.org' || url.username || url.password || url.search || url.hash || url.pathname.replace(/\/+$/, '') !== '/openrouteservice') throw new RoutingError(503, 'Invalid HeiGIT routing base URL.')
  return `${url.origin}/openrouteservice/v2/directions/cycling-road/geojson`
}
const errorMessages: Record<number,string> = {400:'Invalid cycling routing request.',401:'Routing API key was not accepted.',403:'Routing API access denied; verify the configured key and Directions entitlement.',404:'No cycling route found.',410:'Routing endpoint retired; update the backend HeiGIT URL.',429:'Routing quota exceeded; retry later.'}
async function providerError(response: Response) {
  let code: number | undefined
  try { const data = JSON.parse(await readBoundedResponse(response, 16384)); if (Number.isSafeInteger(data?.error?.code)) code = data.error.code } catch { /* HTML or malformed error body: never expose raw upstream content. */ }
  const status = response.status
  const message = errorMessages[status] || (status >= 500 ? 'Cycling routing provider unavailable.' : 'Cycling routing provider rejected the request.')
  return new RoutingError(status === 429 ? 429 : status === 404 || status === 400 ? 422 : 502, `${message} (Provider HTTP ${status}${code === undefined ? '' : `, code ${code}`})`, status, code)
}

export async function orsLeg(body: unknown, key: string, signal: AbortSignal, transport: typeof fetch = fetch) {
  const input = body as { from?: unknown; to?: unknown } | null
  if (!input || !validPosition(input.from) || !validPosition(input.to) || input.from.every((v,i)=>v === (input.to as Position)[i])) throw new RoutingError(400, 'Invalid routing endpoints.')
  try {
    const response = await transport(routingEndpoint(), { method:'POST', redirect:'error', signal, headers:{ Authorization:key, 'Content-Type':'application/json', Accept:'application/geo+json' }, body:JSON.stringify({coordinates:[input.from,input.to], elevation:true, instructions:false, radiuses:[50,50]}) })
    if (!response.ok) throw await providerError(response)
    const data = JSON.parse(await readBoundedResponse(response))
    const geometry = data?.features?.[0]?.geometry
    const points: unknown[] = geometry?.coordinates
    if (geometry?.type !== 'LineString' || !Array.isArray(points) || points.length < 2 || points.length > 24998 || !points.every(p=>Array.isArray(p) && (p.length===2 || p.length===3) && validPosition(p.slice(0,2)) && (p.length===2 || Number.isFinite(p[2])))) throw new RoutingError(502,'Invalid cycling route geometry.')
    const warnings = Array.isArray(data?.features?.[0]?.properties?.warnings) ? data.features[0].properties.warnings.slice(0, 20).filter((w: any) => Number.isSafeInteger(w?.code)).map((w: any) => ({code:w.code, message:w.code === 4 ? "Detailed road access restriction information may be unavailable." : `Provider warning ${w.code}; verify route conditions.`})) : []
    return { ...(warnings.length ? {warnings} : {}), coordinates: points.map(p=>(p as number[]).slice(0,2)), elevations: points.map(p=>(p as number[])[2] ?? null) }
  } catch(e) { if(e instanceof RoutingError) throw e; throw new RoutingError(signal.aborted ? 504 : 502, signal.aborted ? 'Routing cancelled or timed out.' : 'Cycling routing provider unavailable.') }
}
