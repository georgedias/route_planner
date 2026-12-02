import { Controller, Get, Optional, ServiceUnavailableException } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

@Controller('health')
export class HealthController {
  constructor(
    @Optional() @InjectDataSource() private readonly dataSource?: DataSource,
  ) {}

  /** Reports API status and, when configured, PostgreSQL/PostGIS availability. */
  @Get()
  async getHealth() {
    if (!this.dataSource) {
      return {
        status: 'ok',
        service: 'endurance-route-planner-api',
        database: 'not_configured',
        postgis: null,
      }
    }

    try {
      const [database] = await this.dataSource.query(
        'SELECT PostGIS_Full_Version() AS postgis_version',
      )
      return {
        status: 'ok',
        service: 'endurance-route-planner-api',
        database: 'connected',
        postgis: Boolean(database?.postgis_version),
      }
    } catch {
      throw new ServiceUnavailableException({
        status: 'unavailable',
        service: 'endurance-route-planner-api',
        database: 'unavailable',
      })
    }
  }
}
