import type { Request, Response, NextFunction } from 'express'
const limits: Record<string, number> = {connect:10, callback:20, status:60, identity:60, routes:20, route:30, disconnect:10, rest:15}
export function createApiRateLimiter() {
  const buckets = new Map<string, {minute:number; count:number}>()
  const global = new Map<string, {minute:number; count:number}>()
  let lastMinute = -1
  return (req: Request, res: Response, next: NextFunction) => {
    if (req.method === 'OPTIONS') return next()
    const path = req.path.toLowerCase().replace(/\/$/, '')
    const prefix = '/api/v1/integrations/ridewithgps/'
    const suffix = path.startsWith(prefix) ? path.slice(prefix.length) : ''
    const category = /^routes\/[^/]+$/.test(suffix) ? 'route' : path.startsWith('/api/v1/rest-stops') ? 'rest' : suffix
    if (!Object.hasOwn(limits, category)) return next()
    const minute = Math.floor(Date.now()/60000)
    if (minute !== lastMinute) { buckets.clear(); global.clear(); lastMinute = minute }
    const configured = Number(process.env[`ERP_RATE_${category.toUpperCase()}_PER_MINUTE`])
    const limit = Number.isSafeInteger(configured) && configured > 0 ? configured : limits[category]
    const key = `${category}:${req.ip || req.socket.remoteAddress || 'unknown'}`
    const count = buckets.get(key)?.count ?? 0
    const total = global.get(category)?.count ?? 0
    if (count >= limit || total >= limit * 20 || (!buckets.has(key) && buckets.size >= 10000)) {
      res.setHeader('Retry-After', String(60 - Math.floor(Date.now()/1000)%60))
      res.setHeader('Cache-Control','no-store')
      return res.status(429).json({statusCode:429,message:'Too many requests. Try again shortly.'})
    }
    buckets.set(key,{minute,count:count+1}); global.set(category,{minute,count:total+1}); next()
  }
}
