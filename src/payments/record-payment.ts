import { HttpStatus, UnprocessableEntityException } from '@nestjs/common';
import { and, eq, isNull } from 'drizzle-orm';
import { fieldError } from '../common/field-errors.js';
import type { IsoDate } from '../common/dates.js';
import type { Tx } from '../db/database.js';
import { payments, type Membership, type Payment } from '../db/schema.js';
import type { PaymentDetails } from './payments.schemas.js';

export async function livePayment(
  tx: Tx,
  membershipId: string,
): Promise<Payment | undefined> {
  const [row] = await tx
    .select()
    .from(payments)
    .where(
      and(eq(payments.membershipId, membershipId), isNull(payments.voidedAt)),
    );
  return row;
}

// Full payment only: the amount is always the price of the plan for that period.
export async function insertPayment(
  tx: Tx,
  membership: Pick<Membership, 'id' | 'memberId'>,
  price: { amountMinor: number; currency: string },
  details: PaymentDetails,
  today: IsoDate,
  actorId: string,
): Promise<Payment> {
  const paidOn = details.paidOn ?? today;
  if (paidOn > today)
    throw fieldError(HttpStatus.BAD_REQUEST, 'Check the highlighted fields.', [
      { field: 'paidOn', code: 'future_date' },
    ]);
  if (await livePayment(tx, membership.id))
    throw new UnprocessableEntityException({
      statusCode: 422,
      code: 'already_paid',
      message: 'A payment is already recorded for this membership.',
    });
  const [row] = await tx
    .insert(payments)
    .values({
      membershipId: membership.id,
      memberId: membership.memberId,
      ...price,
      method: details.method,
      paidOn,
      reference: details.reference || null,
      note: details.note || null,
      recordedBy: actorId,
    })
    .returning();
  return row;
}
