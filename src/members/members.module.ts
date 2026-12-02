import { Module } from '@nestjs/common';
import { CheckInsModule } from '../checkins/checkins.module.js';
import { PaymentsModule } from '../payments/payments.module.js';
import { MembersController } from './members.controller.js';
import { MembersService } from './members.service.js';
import { MembershipsController } from './memberships.controller.js';
import { MembershipsService } from './memberships.service.js';

@Module({
  imports: [CheckInsModule, PaymentsModule],
  controllers: [MembersController, MembershipsController],
  providers: [MembersService, MembershipsService],
  exports: [MembersService],
})
export class MembersModule {}
