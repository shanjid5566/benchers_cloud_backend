import { Controller, Get, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import {
  appConfig,
  authConfig,
  cacheConfig,
  databaseConfig,
  googleDriveConfig,
  mailConfig,
} from './config/app.config';
import { validateEnv } from './config/env.validation';
import { PrismaModule } from './db/prisma.module';
import { CacheModule } from './cache/cache.module';
import { AuthModule } from './modules/auth/auth.module';
import { MailModule } from './modules/mail/mail.module';

// Minimal health controller so we can verify server boot before AuthModule.
@Controller('health')
class HealthController {
  @Get()
  check() {
    return {
      status: 'ok',
      service: 'benchers-cloud-api',
    };
  }
}

// Root NestJS module wiring validated config, Turso/Prisma, and cache layers.
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validate: validateEnv,
      load: [
        appConfig,
        databaseConfig,
        cacheConfig,
        authConfig,
        googleDriveConfig,
        mailConfig,
      ],
    }),
    PrismaModule,
    CacheModule,
    MailModule,
    AuthModule,
  ],
  controllers: [HealthController],
})
export class AppModule {}