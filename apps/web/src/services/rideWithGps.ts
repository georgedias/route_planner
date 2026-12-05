/** Pure Ride with GPS input validation and GPX conversion. No Vue or browser state. */
export function isRwgpsRouteId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function parseRwgpsRouteId(input: string): number {
  const raw = input.trim()
  let id = raw
  if (!/^\d+$/.test(raw)) {
    try {
      const u = new URL(raw)
      const match = u.pathname.match(/^\/routes\/(\d+)\/?$/)
      if (u.protocol !== 'https:' || !['ridewithgps.com', 'www.ridewithgps.com'].includes(u.hostname) || u.port || u.username || u.password || !match) throw new Error()
      id = match[1]
    } catch { throw new Error('Enter a Ride with GPS route URL or numeric route ID.') }
  }
  const value = Number(id)
  if (!isRwgpsRouteId(value)) throw new Error('Invalid route ID.')
  return value
}

export function rwgpsCoordinate(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) return NaN
  const n = Number(value)
  return Number.isFinite(n) ? n : NaN
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function validPosition(x: number, y: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= 180 && Math.abs(y) <= 90
}
function xmlEscape(value: string): string {
  // XML 1.0 permits only these code points; remove invalid controls and lone surrogates.
  return Array.from(value).filter(c => {
    const n = c.codePointAt(0)!
    return n === 9 || n === 10 || n === 13 || (n >= 32 && n <= 0xd7ff) || (n >= 0xe000 && n <= 0xfffd) || n >= 0x10000
  }).join('').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] || c)
}
function label(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value : fallback
}

export function convertRwgpsRoute(route: unknown): { gpx: string; filename: string } {
  if (!record(route)) throw new Error('Invalid Ride with GPS route response.')
  const track = Array.isArray(route.track_points) ? route.track_points : []
  const coordinates = track.filter(record).map(point => ({ x: rwgpsCoordinate(point.x), y: rwgpsCoordinate(point.y), e: rwgpsCoordinate(point.e) })).filter(p => validPosition(p.x, p.y))
  if (coordinates.length < 2 || !coordinates.some(p => p.x !== coordinates[0].x || p.y !== coordinates[0].y)) throw new Error('This Ride with GPS route does not contain enough usable track points.')
  const trackXml = coordinates.map(p => `<trkpt lat="${p.y}" lon="${p.x}">${Number.isFinite(p.e) ? `<ele>${p.e}</ele>` : ''}</trkpt>`).join('')
  const waypoints = Array.isArray(route.points_of_interest) ? route.points_of_interest : []
  const waypointXml = waypoints.filter(record).map(point => {
    if (['start', 'finish', 'segment_start', 'segment_end'].includes(String(point.type || '').toLowerCase())) return ''
    const x = rwgpsCoordinate(point.lng ?? point.longitude ?? point.x)
    const y = rwgpsCoordinate(point.lat ?? point.latitude ?? point.y)
    if (!validPosition(x, y)) return ''
    const name = label(point.name, label(point.title, 'Ride with GPS point of interest'))
    const pointType = label(point.type_name, typeof point.type === 'string' || typeof point.type === 'number' ? String(point.type) : '')
    return `<wpt lat="${y}" lon="${x}"><name>${xmlEscape(name)}</name><type>${xmlEscape(pointType)}</type></wpt>`
  }).join('')
  const name = label(route.name, 'Ride with GPS route')
  const gpx = `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="Endurance Route Planner"><metadata><name>${xmlEscape(name)}</name></metadata>${waypointXml}<trk><name>${xmlEscape(name)}</name><trkseg>${trackXml}</trkseg></trk></gpx>`
  const filename = `${label(route.name, 'ride-with-gps-route').replace(/[\x00-\x1f\x7f\\/:*?"<>|]/g, '-')}.gpx`
  return { gpx, filename }
}
