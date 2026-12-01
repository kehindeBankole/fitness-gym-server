import {
  Body,
  Controller,
  Get,
  Logger,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { Authenticate, CurrentUser } from '@nestjs/authentication';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { Roles } from '../auth/roles.policy.js';
import type { Database } from '../db/database.js';
import { durationUnit, plans } from '../db/schema.js';

const planSchema = z.object({
  name: z.string().trim().min(1).max(80),
  durationValue: z.number().int().min(1).max(365),
  durationUnit: z.enum(durationUnit.enumValues),
  description: z.string().trim().max(500).nullable().optional(),
  visitLimit: z.number().int().min(1).nullable().optional(),
  priceMinor: z.number().int().min(0),
  currency: z.string().length(3).toUpperCase().default('NGN'),
  isActive: z.boolean().default(true),
});
type PlanInput = z.infer<typeof planSchema>;
const updatePlanSchema = planSchema.partial();

@Controller('plans')
export class PlansController {
  private readonly logger = new Logger(PlansController.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly authorization: AuthorizationService,
  ) {}

  @Authenticate({ optional: true })
  @Can.Anyone()
  @Get()
  async list(
    @Query({
      schema: z.object({
        includeArchived: z.enum(['true', 'false']).optional(),
      }),
    })
    query: { includeArchived?: 'true' | 'false' },
    @CurrentUser() user: AuthUser | null,
  ) {
    const all = query.includeArchived === 'true';
    if (all) await this.authorization.authorize(Roles, 'admin', user);
    const q = this.db.select().from(plans).orderBy(asc(plans.priceMinor));
    return all ? q : q.where(eq(plans.isActive, true));
  }

  @Can(Roles, 'admin')
  @Post()
  async create(
    @Body({ schema: planSchema }) body: PlanInput,
    @CurrentUser() user: AuthUser,
  ) {
    const [plan] = await this.db.insert(plans).values(body).returning();
    this.logger.log(`Plan ${plan.id} created by ${user.id}`);
    return plan;
  }

  @Can(Roles, 'admin')
  @Patch(':id')
  async update(
    @Param('id', { schema: z.uuid() }) id: string,
    @Body({ schema: updatePlanSchema }) body: Partial<PlanInput>,
    @CurrentUser() user: AuthUser,
  ) {
    const [plan] = await this.db
      .update(plans)
      .set(body)
      .where(eq(plans.id, id))
      .returning();
    if (!plan) throw new NotFoundException('Plan not found.');
    this.logger.log(`Plan ${id} updated by ${user.id}`);
    return plan;
  }
}
