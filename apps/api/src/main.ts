import 'reflect-metadata'
import { ValidationPipe } from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { NestExpressApplication } from '@nestjs/platform-express'
import { createHash, timingSafeEqual } from 'node:crypto'
import { resolve } from 'node:path'
import type { Request, Response, NextFunction } from 'express'
import { createApiRateLimiter } from './rate-limit'
import { AppModule } from './app.module'

async function bootstrap() {
  const hosted = process.env.ERP_RENDER_HOSTED === 'true'
  const app = await NestFactory.create<NestExpressApplication>(AppModule)
  const webOrigin = process.env.WEB_ORIGIN || 'http://localhost:5173'
  const origins = webOrigin.split(',').map(origin => origin.trim())
  if (hosted && (!process.env.WEB_ORIGIN || origins.some(origin => {
    try { const url = new URL(origin); return url.protocol !== 'https:' || url.origin !== origin }
    catch { return true }
  }))) throw new Error('Hosted WEB_ORIGIN must contain explicit HTTPS origins.')
  app.set('x-powered-by', false)

  if (hosted) {
    const mode = process.env.ERP_ACCESS_MODE || 'private'
    if (mode !== 'public' && mode !== 'private') throw new Error('Invalid ERP_ACCESS_MODE')
    const user = process.env.ERP_ACCESS_USER || ''
    const password = process.env.ERP_ACCESS_PASSWORD || ''
    if (mode === 'private' && (!user || user.includes(':') || password.length < 24)) {
      throw new Error('Hosted access requires a username and a password of at least 24 characters.')
    }
    const digest = (value: string) => createHash('sha256').update(value).digest()
    const expected = digest(`${user}:${password}`)
    app.use((req: Request, res: Response, next: NextFunction) => {
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
      res.setHeader('X-Frame-Options', 'DENY')
      res.setHeader('Permissions-Policy', 'camera=(), microphone=()')
      res.setHeader('Cache-Control', 'no-store')
      // Render's unauthenticated health probe receives only a generic status.
      if (req.method === 'GET' && req.path === '/healthz') {
        res.status(200).send('ok')
        return
      }
      if (mode === 'public') {
        next()
        return
      }
      const header = req.headers.authorization || ''
      const match = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(header)
      if (!match || !timingSafeEqual(digest(Buffer.from(match[1], 'base64').toString('utf8')), expected)) {
        res.setHeader('WWW-Authenticate', 'Basic realm="ERP", charset="UTF-8"')
        res.status(401).send('Authentication required')
        return
      }
      next()
    })
    const webRoot = resolve(process.cwd(), '../web/dist')
    app.useStaticAssets(webRoot, { index: false })
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method === 'GET' && req.path === '/') {
        res.sendFile(resolve(webRoot, 'index.html'))
        return
      }
      next()
    })
  }

  app.setGlobalPrefix('api/v1')
  app.enableCors({ origin: origins, credentials: true })
  // Trust proxy hops only when explicitly configured for the deployment topology.
  const hops = Number(process.env.ERP_TRUST_PROXY_HOPS || 0)
  if (!Number.isSafeInteger(hops) || hops < 0 || hops > 5) throw new Error('ERP_TRUST_PROXY_HOPS must be an integer from 0 to 5.')
  if (hops > 0) app.set('trust proxy', hops)
  app.use(createApiRateLimiter())
  app.useBodyParser('json', { limit: '1mb' })
  app.useBodyParser('urlencoded', { limit: '100kb' })
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }))
  const port = Number(process.env.PORT || 3000)
  await app.listen(port, '0.0.0.0')
}

void bootstrap()
