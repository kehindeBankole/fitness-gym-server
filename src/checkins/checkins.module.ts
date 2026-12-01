import { Module } from '@nestjs/common';
import { CheckInsController } from './checkins.controller.js';
import { CheckInsService } from './checkins.service.js';
import { GymController } from './gym.controller.js';
import { GymService } from './gym.service.js';
import { PlacesService } from './places.service.js';

@Module({
  controllers: [CheckInsController, GymController],
  providers: [
    CheckInsService,
    GymService,
    { provide: PlacesService, useFactory: () => new PlacesService() },
  ],
  exports: [CheckInsService],
})
export class CheckInsModule {}
