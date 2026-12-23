import type { Request, Response, NextFunction } from 'express'
const limits: Record<string, number> = {connect:10, callback:20, status:60, identity:60, routes:20, route:30, disconnect:10, rest:15, routing:10}
export function createApiRateLimiter() {
  const buckets = new Map<string, {minute:number; count:number}>()
  const global = new Map<string, {minute:number; count:number}>()
  let lastMinute = -1
  const rejected = new Set<string>()
  const configuredLimits = Object.fromEntries(Object.entries(limits).map(([category, fallback]) => {
    const raw = process.env[`ERP_RATE_${category.toUpperCase()}_PER_MINUTE`]
    const value = raw === undefined ? fallback : Number(raw)
    if (!Number.isSafeInteger(value) || value < 1 || value > Math.floor(Number.MAX_SAFE_INTEGER / 20)) {
      throw new Error(`Invalid rate limit configuration for ${category}.`)
    }
    return [category, value]
  }))
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next()
    const path = req.path.toLowerCase().replace(/\/$/, '')
    const prefix = '/api/v1/integrations/ridewithgps/'
    const suffix = path.startsWith(prefix) ? path.slice(prefix.length) : ''
    const category = /^routes\/[^/]+$/.test(suffix) ? 'route' : (path.startsWith('/api/v1/rest-stops') || path.startsWith('/api/v1/pois/')) ? 'rest' : path.startsWith('/api/v1/routing/') ? 'routing' : suffix
    if (!Object.hasOwn(limits, category)) return next()
    const minute = Math.floor(Date.now()/60000)
    if (minute !== lastMinute) { buckets.clear(); global.clear(); rejected.clear(); lastMinute = minute }
    const limit = configuredLimits[category]
    const key = `${category}:${req.ip || req.socket.remoteAddress || 'unknown'}`
    const count = buckets.get(key)?.count ?? 0
    const total = global.get(category)?.count ?? 0
    const reason = count >= limit ? 'client_limit' : total >= limit * 20 ? 'global_limit' : !buckets.has(key) && buckets.size >= 10000 ? 'capacity' : null
    if (reason) {
      const retryAfterSeconds = 60 - Math.floor(Date.now()/1000)%60
      const eventKey = `${category}:${reason}`
      if (!rejected.has(eventKey)) {
        rejected.add(eventKey)
        console.warn(JSON.stringify({event:'erp.rate_limit.rejected', category, reason, status:429, retryAfterSeconds, timestamp:new Date().toISOString()}))
      }
      res.setHeader('Retry-After', String(retryAfterSeconds))
      res.setHeader('Cache-Control','no-store')
      return res.status(429).json({statusCode:429,message:'Too many requests. Try again shortly.'})
    }
    buckets.set(key,{minute,count:count+1}); global.set(category,{minute,count:total+1}); next()
  }
}
