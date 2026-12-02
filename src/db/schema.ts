import {
  boolean,
  doublePrecision,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgSequence,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const createdAt = () =>
  timestamp({ withTimezone: true }).notNull().defaultNow();

export const userRole = pgEnum('user_role', ['admin', 'staff', 'member']);
export const userStatus = pgEnum('user_status', ['active', 'disabled']);
export const durationUnit = pgEnum('duration_unit', ['day', 'week', 'month']);
export const membershipStatus = pgEnum('membership_status', [
  'pending',
  'active',
  'frozen',
  'expired',
  'cancelled',
  'rejected',
]);
export const checkInSource = pgEnum('check_in_source', ['door', 'manual']);
export const checkInResult = pgEnum('check_in_result', [
  'granted',
  'denied',
  'duplicate',
  'invalid',
]);
export const manualReason = pgEnum('manual_reason', [
  'no_signal',
  'phone_unavailable',
  'app_problem',
  'other',
]);
export const cancelReason = pgEnum('cancel_reason', [
  'moved_away',
  'not_using',
  'health_or_injury',
  'other_gym',
  'other',
]);

export const paymentMethod = pgEnum('payment_method', [
  'cash',
  'transfer',
  'pos',
]);

export const memberNoSeq = pgSequence('member_no_seq');

export const users = pgTable('users', {
  id: uuid().primaryKey().defaultRandom(),
  email: text().notNull().unique(),
  passwordHash: text(),
  role: userRole().notNull(),
  status: userStatus().notNull().default('active'),
  firstName: text().notNull(),
  lastName: text().notNull(),
  memberNo: integer().unique(),
  phone: text(),
  dob: date(),
  photoKey: text(),
  emergencyContactName: text(),
  emergencyContactPhone: text(),
  consentAt: timestamp({ withTimezone: true }),
  consentVersion: text(),
  lastLoginAt: timestamp({ withTimezone: true }),
  mustChangePassword: boolean().notNull().default(false),
  createdBy: uuid(),
  roleSetBy: uuid(),
  roleSetAt: timestamp({ withTimezone: true }),
  deactivatedBy: uuid(),
  deactivatedAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
});

export const sessions = pgTable(
  'sessions',
  {
    id: text().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp({ withTimezone: true }).notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    lastActiveAt: timestamp({ withTimezone: true }).notNull(),
    mfa: text(),
    metadata: jsonb().$type<Record<string, unknown>>(),
  },
  (t) => [index().on(t.userId), index().on(t.expiresAt)],
);

export const plans = pgTable('plans', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  durationValue: integer().notNull(),
  durationUnit: durationUnit().notNull(),
  description: text(),
  visitLimit: integer(),
  priceMinor: integer().notNull(),
  currency: text().notNull().default('NGN'),
  isActive: boolean().notNull().default(true),
  createdAt: createdAt(),
});

export const memberships = pgTable(
  'memberships',
  {
    id: uuid().primaryKey().defaultRandom(),
    memberId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    status: membershipStatus().notNull().default('pending'),
    planNameAtApproval: text(),
    priceMinorAtApproval: integer(),
    currency: text(),
    startsAt: date(),
    endsAt: date(),
    frozenAt: date(),
    frozenUntil: date(),
    frozenDays: integer().notNull().default(0),
    approvedBy: uuid().references(() => users.id),
    approvedAt: timestamp({ withTimezone: true }),
    rejectedReason: text(),
    cancelReason: cancelReason(),
    cancelDetails: text(),
    replacedById: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.memberId), index().on(t.status)],
);

export const memberNotes = pgTable(
  'member_notes',
  {
    id: uuid().primaryKey().defaultRandom(),
    memberId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    authorId: uuid()
      .notNull()
      .references(() => users.id),
    body: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.memberId)],
);

export type User = typeof users.$inferSelect;
export type Plan = typeof plans.$inferSelect;
export type Membership = typeof memberships.$inferSelect;

export const gym = pgTable('gym', {
  id: uuid().primaryKey().defaultRandom(),
  singleton: boolean().notNull().default(true).unique(),
  name: text().notNull().default('Fitness Gym'),
  lat: doublePrecision(),
  lng: doublePrecision(),
  locationName: text(),
  radiusM: integer().notNull().default(100),
  doorCodeVersion: integer().notNull().default(1),
  updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

export const checkIns = pgTable(
  'check_ins',
  {
    id: uuid().primaryKey().defaultRandom(),
    memberId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    membershipId: uuid().references(() => memberships.id),
    source: checkInSource().notNull(),
    result: checkInResult().notNull(),
    reason: text(),
    lat: doublePrecision(),
    lng: doublePrecision(),
    accuracyM: integer(),
    distanceM: integer(),
    checkedInBy: uuid().references(() => users.id),
    manualReason: manualReason(),
    manualNote: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.memberId, t.createdAt.desc()),
    index().on(t.createdAt.desc()),
  ],
);

export type Gym = typeof gym.$inferSelect;
export type CheckIn = typeof checkIns.$inferSelect;

export const payments = pgTable(
  'payments',
  {
    id: uuid().primaryKey().defaultRandom(),
    membershipId: uuid()
      .notNull()
      .references(() => memberships.id, { onDelete: 'cascade' }),
    memberId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    amountMinor: integer().notNull(),
    currency: text().notNull(),
    method: paymentMethod().notNull(),
    paidOn: date().notNull(),
    reference: text(),
    note: text(),
    evidenceKey: text(),
    evidenceType: text(),
    recordedBy: uuid()
      .notNull()
      .references(() => users.id),
    voidedBy: uuid().references(() => users.id),
    voidedAt: timestamp({ withTimezone: true }),
    voidReason: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.memberId),
    index().on(t.paidOn),
    uniqueIndex('payments_one_live_per_membership')
      .on(t.membershipId)
      .where(sql`voided_at is null`),
  ],
);

export type Payment = typeof payments.$inferSelect;
