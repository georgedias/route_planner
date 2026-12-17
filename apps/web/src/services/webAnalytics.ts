const beaconUrl = 'https://static.cloudflareinsights.com/beacon.min.js'
const beaconId = 'erp-cloudflare-web-analytics'

export interface WebAnalyticsConfig {
  production: boolean
  enabled?: string
  token?: string
}

/** Optional telemetry must never prevent the planner from starting. */
export function initializeWebAnalytics(config: WebAnalyticsConfig, doc: Document): boolean {
  if (!config.production || config.enabled !== 'true') return false
  const token = config.token?.trim()
  if (!token || !/^[a-f0-9]{32}$/i.test(token)) return false
  try {
    if (doc.getElementById(beaconId) || doc.querySelector(`script[src="${beaconUrl}"]`)) return false
    const script = doc.createElement('script')
    script.id = beaconId
    script.type = 'module'
    script.async = true
    script.src = beaconUrl
    script.setAttribute('data-cf-beacon', JSON.stringify({ token }))
    doc.body.appendChild(script)
    return true
  } catch {
    return false
  }
}
