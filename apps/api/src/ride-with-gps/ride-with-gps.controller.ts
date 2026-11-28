import {
  Controller,
  Get,
  Header,
  Headers,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common'
import type { Request, Response } from 'express'
import { RideWithGpsService } from './ride-with-gps.service'

@Controller('integrations/ridewithgps')
export class RideWithGpsController {
  constructor(private readonly rideWithGps: RideWithGpsService) {}

  @Header('Cache-Control', 'no-store')
  @Get('connect')
  connect(@Res({ passthrough: true }) response: Response) {
    const result = this.rideWithGps.createState()
    response.append('Set-Cookie', result.cookie)
    return { authorizationUrl: result.authorizationUrl }
  }

  @Header('Cache-Control', 'no-store')
  @Get('callback')
  async callback(
    @Query('code') code: string,
    @Query('state') state: string,
    @Query('error') error: string,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    const clearState = this.rideWithGps.clearStateCookie()
    if (error) {
      response.setHeader('Set-Cookie', clearState)
      return response.redirect(`${this.rideWithGps.getReturnUrl()}?rwgps=denied`)
    }
    if (
      !code ||
      !this.rideWithGps.verifyState(state, this.rideWithGps.getStateCookie(request.headers.cookie))
    ) {
      throw new UnauthorizedException('Ride with GPS authorization state validation failed.')
    }
    const session = await this.rideWithGps.exchangeCode(code)
    response.setHeader('Set-Cookie', [session.cookie, clearState])
    return response.redirect(`${this.rideWithGps.getReturnUrl()}?rwgps=connected`)
  }

  @Header('Cache-Control', 'no-store')
  @Get('status')
  status(@Req() request: Request) {
    const cookie = request.headers.cookie ?? ''
    return { connected: this.rideWithGps.isConnected(cookie) }
  }

  @Header('Cache-Control', 'no-store')
  @Get('routes')
  routes(@Req() request: Request, @Query('page') page = '1', @Query('search') search = '') {
    return this.rideWithGps.listRoutes(
      request.headers.cookie,
      Math.max(1, Number(page) || 1),
      search,
    )
  }

  @Header('Cache-Control', 'no-store')
  @Get('routes/:id')
  route(@Req() request: Request, @Param('id') id: string) {
    return this.rideWithGps.getRoute(request.headers.cookie, Number(id))
  }

  @Header('Cache-Control', 'no-store')
  @Post('disconnect')
  async disconnect(
    @Req() request: Request,
    @Headers('origin') origin: string | undefined,
    @Res() response: Response,
  ) {
    this.rideWithGps.assertTrustedOrigin(origin)
    await this.rideWithGps.revoke(request.headers.cookie)
    response.setHeader('Set-Cookie', this.rideWithGps.clearSessionCookie())
    return response.json({ connected: false })
  }
}
