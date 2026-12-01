import type { Membership } from '../db/schema.js';
import type { IsoDate } from '../common/dates.js';

export type EffectiveStatus = Membership['status'];

export function effectiveStatus(
  m: Pick<Membership, 'status' | 'endsAt'>,
  today: IsoDate,
): EffectiveStatus {
  if (m.status === 'active' && m.endsAt !== null && m.endsAt < today)
    return 'expired';
  return m.status;
}

export function daysLeft(
  m: Pick<Membership, 'status' | 'endsAt'>,
  today: IsoDate,
): number | null {
  if (effectiveStatus(m, today) !== 'active' || m.endsAt === null) return null;
  const ms =
    Date.parse(`${m.endsAt}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`);
  return Math.round(ms / 86_400_000) + 1;
}

export interface MembershipView {
  id: string;
  planId: string;
  status: EffectiveStatus;
  planName: string;
  priceMinor: number | null;
  currency: string | null;
  startsAt: string | null;
  endsAt: string | null;
  daysLeft: number | null;
  frozenUntil: string | null;
  frozenDays: number;
  approvedBy: { id: string; name: string } | null;
  approvedAt: Date | null;
  rejectedReason: string | null;
  cancelReason: string | null;
  cancelDetails: string | null;
  createdAt: Date;
}

export function toMembershipView(
  m: Membership,
  planName: string,
  approver: { id: string; firstName: string; lastName: string } | null,
  today: IsoDate,
): MembershipView {
  return {
    id: m.id,
    planId: m.planId,
    status: effectiveStatus(m, today),
    planName: m.planNameAtApproval ?? planName,
    priceMinor: m.priceMinorAtApproval,
    currency: m.currency,
    startsAt: m.startsAt,
    endsAt: m.endsAt,
    daysLeft: daysLeft(m, today),
    frozenUntil: m.frozenUntil,
    frozenDays: m.frozenDays,
    approvedBy: approver
      ? { id: approver.id, name: `${approver.firstName} ${approver.lastName}` }
      : null,
    approvedAt: m.approvedAt,
    rejectedReason: m.rejectedReason,
    cancelReason: m.cancelReason,
    cancelDetails: m.cancelDetails,
    createdAt: m.createdAt,
  };
}
