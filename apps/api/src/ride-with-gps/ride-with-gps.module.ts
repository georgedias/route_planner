import { Module } from '@nestjs/common'
import { RideWithGpsController } from './ride-with-gps.controller'
import { RideWithGpsService } from './ride-with-gps.service'

@Module({
  controllers: [RideWithGpsController],
  providers: [RideWithGpsService],
})
export class RideWithGpsModule {}
