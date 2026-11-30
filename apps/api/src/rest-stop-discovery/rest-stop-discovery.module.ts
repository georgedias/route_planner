import { Module } from '@nestjs/common'
import { RestStopDiscoveryController } from './rest-stop-discovery.controller'
import { RestStopDiscoveryService } from './rest-stop-discovery.service'

@Module({
  controllers: [RestStopDiscoveryController],
  providers: [RestStopDiscoveryService],
})
export class RestStopDiscoveryModule {}
