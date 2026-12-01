import {
  Module,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_PIPE } from '@nestjs/core';
import { RequestLoggerMiddleware } from './common/request-logger.middleware.js';
import { validationError } from './common/field-errors.js';
import { RetryLaterFilter } from './common/retry-later.js';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import { AuthorizationModule } from '@nestjs/authorization';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { CheckInsModule } from './checkins/checkins.module.js';
import { validateEnv, type Env } from './config.js';
import { DbModule } from './db/db.module.js';
import { FilesModule } from './files/files.module.js';
import { storageModule } from './files/storage.config.js';
import { MembersModule } from './members/members.module.js';
import { PlansController } from './plans/plans.controller.js';
import { StaffModule } from './staff/staff.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DbModule,
    ThrottlerModule.forRoot({
      throttlers: [{ ttl: 60_000, limit: 300 }],
      // The e2e suite signs up many members from one IP.
      skipIf: () => process.env.NODE_ENV === 'test',
    }),
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        session: { absoluteTtl: '30d', idleTtl: '7d' },
        password:
          config.get('NODE_ENV', { infer: true }) === 'test'
            ? { logN: 10 }
            : undefined,
      }),
    }),
    AuthorizationModule.forRoot(),
    storageModule,
    FilesModule,
    AuthModule,
    MembersModule,
    CheckInsModule,
    StaffModule,
  ],
  controllers: [AppController, PlansController],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: RetryLaterFilter },
    {
      provide: APP_PIPE,
      useValue: new StandardSchemaValidationPipe({
        exceptionFactory: validationError,
      }),
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestLoggerMiddleware).exclude('health').forRoutes('*');
  }
}
