import { Module } from '@nestjs/common'
import { PoiSearchController } from './poi-search.controller'
import { PoiSearchService } from './poi-search.service'
import { RestStopDiscoveryController } from './rest-stop-discovery.controller'
import { RestStopDiscoveryService } from './rest-stop-discovery.service'

@Module({
  controllers: [RestStopDiscoveryController, PoiSearchController],
  providers: [RestStopDiscoveryService, { provide: PoiSearchService, useFactory: () => new PoiSearchService() }],
})
export class RestStopDiscoveryModule {}
