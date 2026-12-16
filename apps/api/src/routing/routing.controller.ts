import { Body, Controller, Get, Header, HttpException, Post, Res } from '@nestjs/common'
import type { Response } from 'express'
import { orsLeg, RoutingError } from './ors'
@Controller('routing')
export class RoutingController {
  private key() { return process.env.ORS_API_KEY || process.env.HEIGIT_API_KEY || '' }
  private enabled() { return process.env.ORS_ROUTING_ENABLED === 'true' && !!this.key() }
  @Get('status')
  @Header('Cache-Control','no-store')
  status() { return { enabled:this.enabled() } }
  @Post('leg')
  @Header('Cache-Control','no-store')
  async leg(@Body() body: unknown, @Res({passthrough:true}) response: Response) {
    if (!this.enabled()) throw new HttpException('Production routing is disabled.',503)
    const controller = new AbortController()
    const cancel = () => controller.abort()
    response.once('close',cancel)
    const timer = setTimeout(cancel,15000)
    try { return await orsLeg(body,this.key(),controller.signal) }
    catch(e) { if(e instanceof RoutingError) throw new HttpException({message:e.message,providerStatus:e.providerStatus,providerCode:e.providerCode},e.status); throw new HttpException('Routing failed.',502) }
    finally { clearTimeout(timer); response.off('close',cancel) }
  }
}
