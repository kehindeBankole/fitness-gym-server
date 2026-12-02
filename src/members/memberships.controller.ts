import { Body, Controller, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { Roles } from '../auth/roles.policy.js';
import { cancelReason } from '../db/schema.js';
import { paymentDetails } from '../payments/payments.schemas.js';
import { MembershipsService } from './memberships.service.js';

const id = { schema: z.uuid() };
const dryRunQuery = {
  schema: z
    .object({ dryRun: z.enum(['true', 'false']).optional() })
    .transform((q) => q.dryRun === 'true'),
};
const planStart = z.object({ planId: z.uuid(), startsAt: z.iso.date() });
const changePlanBody = planStart.extend({ payment: paymentDetails.optional() });

@Can(Roles, 'admin')
@Controller('memberships/:id')
export class MembershipsController {
  constructor(private readonly memberships: MembershipsService) {}

  @HttpCode(200)
  @Post('approve')
  approve(
    @Param('id', id) membershipId: string,
    @Body({ schema: planStart }) body: z.infer<typeof planStart>,
    @Query(dryRunQuery) dryRun: boolean,
    @CurrentUser() user: AuthUser,
  ) {
    return this.memberships.approve(membershipId, body, user.id, dryRun);
  }

  @HttpCode(200)
  @Post('reject')
  reject(
    @Param('id', id) membershipId: string,
    @Body({ schema: z.object({ reason: z.string().trim().min(1).max(500) }) })
    body: { reason: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.memberships.reject(membershipId, body.reason, user.id);
  }

  @HttpCode(200)
  @Post('freeze')
  freeze(
    @Param('id', id) membershipId: string,
    @Body({ schema: z.object({ until: z.iso.date() }) })
    body: { until: string },
    @Query(dryRunQuery) dryRun: boolean,
    @CurrentUser() user: AuthUser,
  ) {
    return this.memberships.freeze(membershipId, body.until, user.id, dryRun);
  }

  @HttpCode(200)
  @Post('unfreeze')
  unfreeze(
    @Param('id', id) membershipId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.memberships.unfreeze(membershipId, user.id);
  }

  @HttpCode(200)
  @Post('cancel')
  cancel(
    @Param('id', id) membershipId: string,
    @Body({
      schema: z.object({
        reason: z.enum(cancelReason.enumValues),
        details: z.string().trim().max(1000).optional(),
      }),
    })
    body: {
      reason: (typeof cancelReason.enumValues)[number];
      details?: string;
    },
    @CurrentUser() user: AuthUser,
  ) {
    return this.memberships.cancel(membershipId, body, user.id);
  }

  @HttpCode(200)
  @Post('change-plan')
  changePlan(
    @Param('id', id) membershipId: string,
    @Body({ schema: changePlanBody }) body: z.infer<typeof changePlanBody>,
    @Query(dryRunQuery) dryRun: boolean,
    @CurrentUser() user: AuthUser,
  ) {
    return this.memberships.changePlan(membershipId, body, user.id, dryRun);
  }
}
