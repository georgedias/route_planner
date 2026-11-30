import { Body, Controller, Header, Post } from '@nestjs/common'
import { RestStopDiscoveryService, type RestStopSearchRequest } from './rest-stop-discovery.service'

@Controller('rest-stops')
export class RestStopDiscoveryController {
  constructor(private readonly discovery: RestStopDiscoveryService) {}

  @Header('Cache-Control', 'no-store')
  @Post('search')
  search(@Body() body: RestStopSearchRequest) {
    return this.discovery.search(body)
  }
}
