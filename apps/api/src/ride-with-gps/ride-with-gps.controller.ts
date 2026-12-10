import { BadRequestException, Controller, Get, Header, Headers, HttpCode, HttpException, HttpStatus, Param, Post, Query, Req, Res, UnauthorizedException } from '@nestjs/common'
import type { Request, Response } from 'express'
import { RideWithGpsService } from './ride-with-gps.service'

@Controller('integrations/ridewithgps')
export class RideWithGpsController {
  constructor(private readonly rideWithGps: RideWithGpsService) {}
  @Header('Cache-Control','no-store')
  @Get('connect')
  connect(@Res({passthrough:true}) response: Response) {
    const result = this.rideWithGps.createState()
    response.append('Set-Cookie',result.cookie)
    return {authorizationUrl:result.authorizationUrl}
  }
  @Header('Cache-Control','no-store')
  @Get('callback')
  async callback(@Query('code') code: string,@Query('state') state: string,@Query('error') error: string,@Req() request: Request,@Res() response: Response) {
    const target = new URL(this.rideWithGps.getReturnUrl())
    const clear = this.rideWithGps.clearStateCookie()
    response.setHeader('Set-Cookie',clear)
    try {
      if (!this.rideWithGps.verifyState(state,this.rideWithGps.getStateCookie(request.headers.cookie))) throw new UnauthorizedException()
      if (error) target.searchParams.set('rwgps','denied')
      else {
        if (typeof code !== 'string' || !code) throw new UnauthorizedException()
        const session = await this.rideWithGps.exchangeCode(code)
        response.setHeader('Set-Cookie',[session.cookie,clear])
        target.searchParams.set('rwgps','connected')
      }
    } catch { target.searchParams.set('rwgps','failed') }
    return response.redirect(target.toString())
  }
  @Header('Cache-Control','no-store')
  @Get('status')
  status(@Req() request: Request,@Res({passthrough:true}) response: Response) {
    const connected = this.rideWithGps.isConnected(request.headers.cookie)
    if (!connected) response.append('Set-Cookie',this.rideWithGps.clearSessionCookie())
    return {connected}
  }
  @Header('Cache-Control','no-store')
  @Get('identity')
  async identity(@Req() request: Request,@Res({passthrough:true}) response: Response) {
    if (!this.rideWithGps.isConnected(request.headers.cookie)) return {account: null}
    try { return {account: await this.rideWithGps.accountIdentity(request.headers.cookie)} }
    catch (error) { if (error instanceof UnauthorizedException) { response.append('Set-Cookie',this.rideWithGps.clearSessionCookie()); return {account:null} } throw error }
  }
  @Header('Cache-Control','no-store')
  @Get('routes')
  async routes(@Req() request: Request,@Res({passthrough:true}) response: Response,@Query('page') page = '1',@Query('search') search = '',@Query('source') source = 'all',@Query('visibility') visibility = 'all', @Query('pageSize') pageSize?: string, @Query('refresh') refresh = '0') {
    if ((pageSize !== undefined && !['10','25','50','100'].includes(pageSize)) || !['0','1'].includes(refresh)) throw new BadRequestException('Invalid pagination options.')
    try { return await this.rideWithGps.listRoutes(request.headers.cookie,typeof page === 'string' ? Number(page) : NaN,search,source,visibility,pageSize === undefined ? 100 : Number(pageSize),refresh === '1',pageSize !== undefined, typeof request.headers['x-erp-account'] === 'string' ? request.headers['x-erp-account'] : undefined) }
    catch (error) { if (error instanceof UnauthorizedException) { this.rideWithGps.invalidateSnapshots(request.headers.cookie); response.append('Set-Cookie',this.rideWithGps.clearSessionCookie()) } throw error }
  }
  @Header('Cache-Control','no-store')
  @Get('routes/:id')
  async route(@Req() request: Request,@Res({passthrough:true}) response: Response,@Param('id') id: string) {
    await this.rideWithGps.assertWorkspace(request.headers.cookie, typeof request.headers['x-erp-account'] === 'string' ? request.headers['x-erp-account'] : undefined)
    try { return await this.rideWithGps.getRoute(request.headers.cookie,Number(id)) }
    catch (error) { if (error instanceof UnauthorizedException) { this.rideWithGps.invalidateSnapshots(request.headers.cookie); response.append('Set-Cookie',this.rideWithGps.clearSessionCookie()) } throw error }
  }
  @Header('Cache-Control','no-store')
  @Post('disconnect')
  @HttpCode(HttpStatus.OK)
  async disconnect(@Req() request: Request,@Headers('origin') origin: string | undefined,@Headers('x-erp-request') marker: string | undefined,@Res() response: Response) {
    this.rideWithGps.assertTrustedOrigin(origin,marker)
    const cookie = request.headers.cookie
    let revoked = false
    if (this.rideWithGps.isConnected(cookie)) {
      try {
        await this.rideWithGps.assertWorkspace(cookie, typeof request.headers['x-erp-account'] === 'string' ? request.headers['x-erp-account'] : undefined)
        revoked = await this.rideWithGps.revoke(cookie)
      } catch (error) {
        // Do not revoke an account whose identity could not be verified.
        // Preserve explicit account mismatch and other authorization failures.
        if (!(error instanceof HttpException) || ![429, 502, 503, 504].includes(error.getStatus())) throw error
      }
    }
    this.rideWithGps.invalidateSnapshots(cookie)
    response.setHeader('Set-Cookie',this.rideWithGps.clearSessionCookie())
    return response.json({connected:false,revoked})
  }
}
