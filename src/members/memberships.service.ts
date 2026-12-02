import {
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq } from 'drizzle-orm';
import {
  addDays,
  daysBetween,
  periodEnd,
  today,
  type IsoDate,
} from '../common/dates.js';
import { fieldError } from '../common/field-errors.js';
import type { Env } from '../config.js';
import type { Database, Tx } from '../db/database.js';
import {
  memberships,
  plans,
  type Membership,
  type Plan,
} from '../db/schema.js';
import { insertPayment, livePayment } from '../payments/record-payment.js';
import type { PaymentDetails } from '../payments/payments.schemas.js';
import { effectiveStatus } from './membership-view.js';

export type CancelReason = NonNullable<Membership['cancelReason']>;

const invalid = (message: string) => new UnprocessableEntityException(message);

@Injectable()
export class MembershipsService {
  private readonly logger = new Logger(MembershipsService.name);
  private readonly timeZone: string;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('GYM_TIMEZONE', { infer: true });
  }

  private today(): IsoDate {
    return today(this.timeZone);
  }

  private async lock(tx: Tx, id: string): Promise<Membership> {
    const [row] = await tx
      .select()
      .from(memberships)
      .where(eq(memberships.id, id))
      .for('update');
    if (!row) throw new NotFoundException('Membership not found.');
    return row;
  }

  private async plan(tx: Tx, id: string): Promise<Plan> {
    const [plan] = await tx.select().from(plans).where(eq(plans.id, id));
    if (!plan) throw invalid('That plan does not exist.');
    return plan;
  }

  private snapshot(plan: Plan) {
    return {
      planId: plan.id,
      planNameAtApproval: plan.name,
      priceMinorAtApproval: plan.priceMinor,
      currency: plan.currency,
    };
  }

  private async save(
    tx: Tx,
    before: Membership,
    changes: Partial<Membership>,
    action: string,
    actorId: string,
  ): Promise<Membership> {
    const [after] = await tx
      .update(memberships)
      .set(changes)
      .where(eq(memberships.id, before.id))
      .returning();
    this.logger.log(`Membership ${before.id}: ${action} by ${actorId}`);
    return after;
  }

  approve(
    id: string,
    input: { planId: string; startsAt: IsoDate },
    actorId: string,
    dryRun: boolean,
  ) {
    return this.db.transaction(async (tx) => {
      const m = await this.lock(tx, id);
      if (m.status !== 'pending')
        throw invalid('Only a pending registration can be approved.');
      const plan = await this.plan(tx, input.planId);
      const endsAt = periodEnd(
        input.startsAt,
        plan.durationValue,
        plan.durationUnit,
      );
      if (dryRun) return { newStartsAt: input.startsAt, newEndsAt: endsAt };
      const payment = await livePayment(tx, m.id);
      if (!payment)
        throw new UnprocessableEntityException({
          statusCode: 422,
          code: 'payment_required',
          message: 'Record the payment before approving this membership.',
        });
      if (payment.amountMinor !== plan.priceMinor)
        throw new UnprocessableEntityException({
          statusCode: 422,
          code: 'payment_amount_mismatch',
          message: `The recorded payment does not match the ${plan.name} price. Void it and record the payment again.`,
        });
      return this.save(
        tx,
        m,
        {
          ...this.snapshot(plan),
          status: 'active',
          startsAt: input.startsAt,
          endsAt,
          approvedBy: actorId,
          approvedAt: new Date(),
        },
        'approved',
        actorId,
      );
    });
  }

  reject(id: string, reason: string, actorId: string) {
    return this.db.transaction(async (tx) => {
      const m = await this.lock(tx, id);
      if (m.status !== 'pending')
        throw invalid('Only a pending registration can be rejected.');
      return this.save(
        tx,
        m,
        { status: 'rejected', rejectedReason: reason },
        'rejected',
        actorId,
      );
    });
  }

  freeze(id: string, until: IsoDate, actorId: string, dryRun: boolean) {
    return this.db.transaction(async (tx) => {
      const m = await this.lock(tx, id);
      const day = this.today();
      if (effectiveStatus(m, day) !== 'active')
        throw invalid('Only an active membership can be frozen.');
      if (m.startsAt! > day)
        throw invalid('This membership has not started yet.');
      if (until <= day) throw invalid('"Freeze until" must be after today.');
      const daysAdded = daysBetween(day, until);
      const newEndsAt = addDays(m.endsAt!, daysAdded);
      if (dryRun) return { newEndsAt, daysAdded };
      return this.save(
        tx,
        m,
        { status: 'frozen', frozenAt: day, frozenUntil: until },
        'frozen',
        actorId,
      );
    });
  }

  unfreeze(id: string, actorId: string) {
    return this.db.transaction(async (tx) => {
      const m = await this.lock(tx, id);
      if (m.status !== 'frozen')
        throw invalid('This membership is not frozen.');
      const day = this.today();
      const until = m.frozenUntil! < day ? m.frozenUntil! : day;
      const days = Math.max(0, daysBetween(m.frozenAt!, until));
      return this.save(
        tx,
        m,
        {
          status: 'active',
          endsAt: addDays(m.endsAt!, days),
          frozenDays: m.frozenDays + days,
          frozenAt: null,
          frozenUntil: null,
        },
        'unfrozen',
        actorId,
      );
    });
  }

  cancel(
    id: string,
    input: { reason: CancelReason; details?: string },
    actorId: string,
  ) {
    return this.db.transaction(async (tx) => {
      const m = await this.lock(tx, id);
      const day = this.today();
      const status = effectiveStatus(m, day);
      if (status !== 'active' && status !== 'frozen') {
        throw invalid('Only an active or frozen membership can be cancelled.');
      }
      return this.save(
        tx,
        m,
        {
          status: 'cancelled',
          endsAt: m.endsAt! < day ? m.endsAt : day,
          cancelReason: input.reason,
          cancelDetails: input.details ?? null,
          frozenAt: null,
          frozenUntil: null,
        },
        'cancelled',
        actorId,
      );
    });
  }

  changePlan(
    id: string,
    input: { planId: string; startsAt: IsoDate; payment?: PaymentDetails },
    actorId: string,
    dryRun: boolean,
  ) {
    return this.db.transaction(async (tx) => {
      const m = await this.lock(tx, id);
      const day = this.today();
      if (m.status !== 'active' || m.replacedById)
        throw invalid('Only the current active membership can change plan.');
      if (input.startsAt < day)
        throw invalid('The new plan cannot start in the past.');
      if (input.startsAt <= m.startsAt!)
        throw invalid('The new plan must start after the current one started.');
      const plan = await this.plan(tx, input.planId);
      if (!plan.isActive) throw invalid('That plan is archived.');
      const currentEndsAt = addDays(input.startsAt, -1);
      const newEndsAt = periodEnd(
        input.startsAt,
        plan.durationValue,
        plan.durationUnit,
      );
      if (dryRun)
        return { currentEndsAt, newStartsAt: input.startsAt, newEndsAt };
      if (!input.payment)
        throw fieldError(
          HttpStatus.BAD_REQUEST,
          'Check the highlighted fields.',
          [{ field: 'payment', code: 'required' }],
        );

      const [next] = await tx
        .insert(memberships)
        .values({
          memberId: m.memberId,
          ...this.snapshot(plan),
          status: 'active',
          startsAt: input.startsAt,
          endsAt: newEndsAt,
          approvedBy: actorId,
          approvedAt: new Date(),
        })
        .returning();
      await this.save(
        tx,
        m,
        { endsAt: currentEndsAt, replacedById: next.id },
        `replaced by ${next.id}`,
        actorId,
      );
      const payment = await insertPayment(
        tx,
        next,
        { amountMinor: plan.priceMinor, currency: plan.currency },
        input.payment,
        day,
        actorId,
      );
      return { ...next, paymentId: payment.id };
    });
  }
}
