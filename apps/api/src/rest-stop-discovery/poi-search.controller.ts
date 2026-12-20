/** HTTP adapter only: strict request errors, no-store response, disconnect cancellation. */
import { BadRequestException, Body, Controller, Header, HttpCode, Post, Res } from '@nestjs/common'
import type { Response } from 'express'
import { PoiSearchService } from './poi-search.service'

@Controller('pois')
export class PoiSearchController {
  constructor(private readonly discovery:PoiSearchService){}
  @Header('Cache-Control','no-store')
  @HttpCode(200)
  @Post('search')
  async search(@Body() body:unknown,@Res({passthrough:true}) response:Response){
    const abort=new AbortController()
    const close=()=>{if(!response.writableEnded)abort.abort()}
    response.once('close',close)
    try{return await this.discovery.search(body,abort.signal)}
    catch{throw new BadRequestException('Invalid POI discovery request.')}
    finally{response.off('close',close)}
  }
}
