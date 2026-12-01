import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { Roles } from '../auth/roles.policy.js';
import { checkInResult, checkInSource, manualReason } from '../db/schema.js';
import { CheckInsService, type CheckInListQuery } from './checkins.service.js';

const doorSchema = z.object({
  doorCode: z.string().trim().min(1).max(200),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyM: z.number().min(0).max(100_000),
});

const manualSchema = z
  .object({
    memberId: z.uuid(),
    manualReason: z.enum(manualReason.enumValues),
    manualNote: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.manualReason !== 'other' || !!v.manualNote, {
    path: ['manualNote'],
    message: 'Add a note when the reason is "other".',
  });

const listSchema = z.object({
  date: z.union([z.literal('today'), z.iso.date()]).optional(),
  since: z.iso.datetime({ offset: true }).optional(),
  memberId: z.uuid().optional(),
  source: z.enum(checkInSource.enumValues).optional(),
  result: z.enum(checkInResult.enumValues).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

@Controller('check-ins')
export class CheckInsController {
  constructor(private readonly checkIns: CheckInsService) {}

  @Can(Roles, 'member')
  @HttpCode(200)
  @Post()
  door(
    @CurrentUser() user: AuthUser,
    @Body({ schema: doorSchema }) body: z.infer<typeof doorSchema>,
  ) {
    return this.checkIns.doorCheckIn(user.id, body);
  }

  @Can(Roles, 'staff')
  @HttpCode(200)
  @Post('manual')
  manual(
    @CurrentUser() user: AuthUser,
    @Body({ schema: manualSchema }) body: z.infer<typeof manualSchema>,
  ) {
    return this.checkIns.manualCheckIn(user.id, body);
  }

  @Can(Roles, 'staff')
  @Get()
  list(@Query({ schema: listSchema }) query: CheckInListQuery) {
    return this.checkIns.list(query);
  }
}
