import { Module } from '@nestjs/common';
import { CheckInsController } from './checkins.controller.js';
import { CheckInsService } from './checkins.service.js';
import { GymController } from './gym.controller.js';
import { GymService } from './gym.service.js';

@Module({
  controllers: [CheckInsController, GymController],
  providers: [CheckInsService, GymService],
  exports: [CheckInsService],
})
export class CheckInsModule {}
