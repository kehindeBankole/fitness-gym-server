import {
  Body,
  Delete,
  Controller,
  Get,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import type { Response } from 'express';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { Roles } from '../auth/roles.policy.js';
import { GymService, type GymUpdate } from './gym.service.js';
import { PlacesService } from './places.service.js';

const updateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    locationName: z.string().trim().min(1).max(200).optional(),
    radiusM: z.number().int().min(50).max(300).optional(),
  })
  .refine((v) => (v.lat === undefined) === (v.lng === undefined), {
    message: 'Send lat and lng together.',
  })
  .refine((v) => v.lat === undefined || v.locationName !== undefined, {
    path: ['locationName'],
    message: 'Name the location when you set it.',
  });

@Controller('gym')
export class GymController {
  constructor(
    private readonly gym: GymService,
    private readonly places: PlacesService,
  ) {}

  @Can(Roles, 'admin')
  @Get('places')
  async searchPlaces(
    @Query({
      schema: z.object({
        q: z.string().trim().min(3).max(200),
        lat: z.coerce.number().min(-90).max(90).optional(),
        lng: z.coerce.number().min(-180).max(180).optional(),
      }),
    })
    query: {
      q: string;
      lat?: number;
      lng?: number;
    },
  ) {
    const near =
      query.lat !== undefined && query.lng !== undefined
        ? { lat: query.lat, lng: query.lng }
        : undefined;
    return this.places.search(query.q, near);
  }

  @Can(Roles, 'admin')
  @Get('places/reverse')
  reversePlace(
    @Query({
      schema: z.object({
        lat: z.coerce.number().min(-90).max(90),
        lng: z.coerce.number().min(-180).max(180),
      }),
    })
    query: {
      lat: number;
      lng: number;
    },
  ) {
    return this.places.reverse(query.lat, query.lng);
  }

  @Public()
  @Get('info')
  async info() {
    const g = await this.gym.get();
    return { name: g.name };
  }

  @Can(Roles, 'admin')
  @Get()
  async get() {
    const g = await this.gym.get();
    return {
      name: g.name,
      lat: g.lat,
      lng: g.lng,
      locationName: g.locationName,
      radiusM: g.radiusM,
      checkInReady: g.lat !== null && g.lng !== null,
      doorCode: await this.gym.doorCode(),
    };
  }

  @Can(Roles, 'admin')
  @Patch()
  async update(
    @Body({ schema: updateSchema }) body: GymUpdate,
    @CurrentUser() user: AuthUser,
  ) {
    await this.gym.update(body, user.id);
    return this.get();
  }

  @Can(Roles, 'admin')
  @Delete('location')
  async resetLocation(@CurrentUser() user: AuthUser) {
    await this.gym.update(
      { lat: null, lng: null, locationName: null },
      user.id,
    );
    return this.get();
  }

  @Can(Roles, 'admin')
  @Get('door-code')
  async doorCode(
    @Query({
      schema: z.object({
        format: z.enum(['json', 'svg', 'png']).default('json'),
      }),
    })
    query: { format: 'json' | 'svg' | 'png' },
    @Res({ passthrough: true }) res: Response,
  ) {
    if (query.format === 'json') return this.gym.doorCode();
    const { version } = await this.gym.doorCode();
    const image = await this.gym.doorCodeImage(query.format);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(Buffer.from(image), {
      type: query.format === 'svg' ? 'image/svg+xml' : 'image/png',
      disposition: `inline; filename="fitness-gym-door-code-v${version}.${query.format}"`,
    });
  }

  @Can(Roles, 'admin')
  @Post('door-code/rotate')
  rotate(@CurrentUser() user: AuthUser) {
    return this.gym.rotateDoorCode(user.id);
  }
}
