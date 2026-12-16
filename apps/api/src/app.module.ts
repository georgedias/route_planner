import { RoutingController } from './routing/routing.controller'
import { VersionController } from './version/version.controller'
import { Module } from '@nestjs/common'
import { ConfigModule, ConfigService } from '@nestjs/config'
import { TypeOrmModule } from '@nestjs/typeorm'
import { HealthModule } from './health/health.module'
import { RideWithGpsModule } from './ride-with-gps/ride-with-gps.module'
import { RestStopDiscoveryModule } from './rest-stop-discovery/rest-stop-discovery.module'

// ConfigModule.forRoot loads .env files synchronously. Register TypeORM only
// after configuration has been loaded so DATABASE_URL can remain optional.
const configModule = ConfigModule.forRoot({
  isGlobal: true,
  envFilePath: ['.env', 'apps/api/.env'],
})

const databaseModules = process.env.DATABASE_URL
  ? [
      TypeOrmModule.forRootAsync({
        inject: [ConfigService],
        useFactory: (config: ConfigService) => ({
          type: 'postgres' as const,
          url: config.getOrThrow<string>('DATABASE_URL'),
          ssl:
            config.get<string>('DATABASE_SSL') === 'true'
              ? { rejectUnauthorized: false }
              : false,
          autoLoadEntities: true,
          synchronize: false,
          retryAttempts: 5,
          retryDelay: 3000,
          extra: { max: 10 },
        }),
      }),
    ]
  : []

@Module({
  controllers: [VersionController, RoutingController],
  imports: [
    configModule,
    ...databaseModules,
    HealthModule,
    RideWithGpsModule,
    RestStopDiscoveryModule,
  ],
})
export class AppModule {}
