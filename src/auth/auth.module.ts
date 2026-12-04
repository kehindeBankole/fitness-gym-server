import { Module } from '@nestjs/common';
import { CheckInsModule } from '../checkins/checkins.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { MembersModule } from '../members/members.module.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { DrizzleSessionStore } from './drizzle-session.store.js';
import { MeController } from './me.controller.js';
import { Roles } from './roles.policy.js';
import { BearerAuth } from './bearer-auth.provider.js';

@Module({
  imports: [MembersModule, CheckInsModule, PaymentsModule],
  controllers: [AuthController, MeController],
  providers: [AuthService, DrizzleSessionStore, BearerAuth, Roles],
  exports: [AuthService],
})
export class AuthModule {}
