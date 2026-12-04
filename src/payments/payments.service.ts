import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import {
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  or,
  sql,
  sum,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { today, type IsoDate } from '../common/dates.js';
import type { Env } from '../config.js';
import type { Database } from '../db/database.js';
import {
  memberships,
  paymentMethod,
  payments,
  plans,
  users,
} from '../db/schema.js';
import { PHOTOS_DISK } from '../files/storage.config.js';
import { effectiveStatus } from '../members/membership-view.js';
import { insertPayment } from './record-payment.js';
import type { ListPaymentsQuery, PaymentDetails } from './payments.schemas.js';

export const MAX_EVIDENCE_BYTES = 10 * 1024 * 1024;

const EVIDENCE_TYPES = [
  {
    type: 'application/pdf',
    ext: 'pdf',
    magic: (b: Buffer) => b.subarray(0, 5).toString() === '%PDF-',
  },
  {
    type: 'image/jpeg',
    ext: 'jpg',
    magic: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  },
  {
    type: 'image/png',
    ext: 'png',
    magic: (b: Buffer) => b.subarray(1, 4).toString() === 'PNG',
  },
  {
    type: 'image/webp',
    ext: 'webp',
    magic: (b: Buffer) =>
      b.subarray(0, 4).toString() === 'RIFF' &&
      b.subarray(8, 12).toString() === 'WEBP',
  },
];

const recorder = alias(users, 'recorder');
const voider = alias(users, 'voider');

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly timeZone: string;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    @InjectDisk(PHOTOS_DISK) private readonly disk: StorageDisk,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('GYM_TIMEZONE', { infer: true });
  }

  private today(): IsoDate {
    return today(this.timeZone);
  }

  async record(membershipId: string, details: PaymentDetails, actorId: string) {
    const payment = await this.db.transaction(async (tx) => {
      const [row] = await tx
        .select({ membership: memberships, plan: plans })
        .from(memberships)
        .innerJoin(plans, eq(plans.id, memberships.planId))
        .where(eq(memberships.id, membershipId))
        .for('update', { of: memberships });
      if (!row) throw new NotFoundException('Membership not found.');
      const m = row.membership;
      const status = effectiveStatus(m, this.today());
      if (!['pending', 'active', 'frozen'].includes(status))
        throw new UnprocessableEntityException(
          'Payments can only be recorded for a pending, active or frozen membership.',
        );
      return insertPayment(
        tx,
        m,
        {
          amountMinor: m.priceMinorAtApproval ?? row.plan.priceMinor,
          currency: m.currency ?? row.plan.currency,
        },
        details,
        this.today(),
        actorId,
      );
    });
    this.logger.log(
      `Payment ${payment.id} for membership ${membershipId} recorded by ${actorId}`,
    );
    return this.findOne(payment.id);
  }

  async attachEvidence(paymentId: string, upload: Buffer, actorId: string) {
    const [payment] = await this.db
      .select()
      .from(payments)
      .where(eq(payments.id, paymentId));
    if (!payment) throw new NotFoundException('Payment not found.');
    if (payment.voidedAt)
      throw new UnprocessableEntityException('This payment has been voided.');
    const kind = EVIDENCE_TYPES.find((t) => t.magic(upload));
    if (!kind)
      throw new UnprocessableEntityException(
        'Upload a screenshot (JPEG, PNG or WebP) or a PDF.',
      );

    const key = `payments/${paymentId}/${randomUUID()}.${kind.ext}`;
    await this.disk.put(key, upload, {
      contentType: kind.type,
      contentLength: upload.length,
      cacheControl: 'private, max-age=31536000, immutable',
    });
    try {
      await this.db
        .update(payments)
        .set({ evidenceKey: key, evidenceType: kind.type })
        .where(eq(payments.id, paymentId));
    } catch (error) {
      await this.disk.delete(key).catch(() => undefined);
      throw error;
    }
    if (payment.evidenceKey) {
      await this.disk
        .delete(payment.evidenceKey)
        .catch((e) =>
          this.logger.warn(`Could not delete ${payment.evidenceKey}: ${e}`),
        );
    }
    this.logger.log(`Evidence for payment ${paymentId} uploaded by ${actorId}`);
    return this.findOne(paymentId);
  }

  async void(paymentId: string, reason: string, actorId: string) {
    const [row] = await this.db
      .update(payments)
      .set({ voidedAt: new Date(), voidedBy: actorId, voidReason: reason })
      .where(and(eq(payments.id, paymentId), isNull(payments.voidedAt)))
      .returning({ id: payments.id });
    if (!row) {
      await this.findOne(paymentId);
      throw new UnprocessableEntityException('This payment is already voided.');
    }
    this.logger.log(`Payment ${paymentId} voided by ${actorId}`);
    return this.findOne(paymentId);
  }

  private select() {
    return this.db
      .select({
        payment: payments,
        member: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          memberNo: users.memberNo,
        },
        planName: sql<string>`coalesce(${memberships.planNameAtApproval}, ${plans.name})`,
        recordedBy: {
          id: recorder.id,
          name: sql<string>`${recorder.firstName} || ' ' || ${recorder.lastName}`,
        },
        voidedBy: {
          id: voider.id,
          name: sql<string>`${voider.firstName} || ' ' || ${voider.lastName}`,
        },
      })
      .from(payments)
      .innerJoin(users, eq(users.id, payments.memberId))
      .innerJoin(memberships, eq(memberships.id, payments.membershipId))
      .innerJoin(plans, eq(plans.id, memberships.planId))
      .innerJoin(recorder, eq(recorder.id, payments.recordedBy))
      .leftJoin(voider, eq(voider.id, payments.voidedBy));
  }

  private async view(
    r: Awaited<ReturnType<PaymentsService['select']>>[number],
  ) {
    const p = r.payment;
    return {
      id: p.id,
      membershipId: p.membershipId,
      member: {
        id: r.member.id,
        name: `${r.member.firstName} ${r.member.lastName}`,
        memberNo:
          r.member.memberNo === null
            ? null
            : `FG-${String(r.member.memberNo).padStart(6, '0')}`,
      },
      planName: r.planName,
      amountMinor: p.amountMinor,
      currency: p.currency,
      method: p.method,
      paidOn: p.paidOn,
      reference: p.reference,
      note: p.note,
      evidence: p.evidenceKey
        ? {
            url: await this.disk.signedUrl(p.evidenceKey, {
              expiresIn: '1h',
              disposition: 'inline',
            }),
            contentType: p.evidenceType,
          }
        : null,
      recordedBy: r.recordedBy,
      recordedAt: p.createdAt,
      voided: p.voidedAt
        ? { at: p.voidedAt, by: r.voidedBy, reason: p.voidReason }
        : null,
    };
  }

  async findOne(paymentId: string) {
    const [row] = await this.select().where(eq(payments.id, paymentId));
    if (!row) throw new NotFoundException('Payment not found.');
    return this.view(row);
  }

  async forMember(memberId: string) {
    const rows = await this.select()
      .where(eq(payments.memberId, memberId))
      .orderBy(desc(payments.createdAt));
    return Promise.all(rows.map((r) => this.view(r)));
  }

  private membersMatching(q: string) {
    const term = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    return this.db
      .select({ id: users.id })
      .from(users)
      .where(
        or(
          ilike(sql`${users.firstName} || ' ' || ${users.lastName}`, term),
          ilike(users.email, term),
          ilike(sql`'FG-' || lpad(${users.memberNo}::text, 6, '0')`, term),
        ),
      );
  }

  async forMemberSelf(memberId: string) {
    const rows = await this.select()
      .where(eq(payments.memberId, memberId))
      .orderBy(desc(payments.paidOn), desc(payments.createdAt));
    return rows.map(({ payment: p, planName }) => ({
      id: p.id,
      membershipId: p.membershipId,
      planName,
      amountMinor: p.amountMinor,
      currency: p.currency,
      method: p.method,
      paidOn: p.paidOn,
      reference: p.reference,
      voided: p.voidedAt !== null,
    }));
  }

  async list(query: ListPaymentsQuery) {
    const filters: (SQL | undefined)[] = [
      query.from ? gte(payments.paidOn, query.from) : undefined,
      query.to ? lte(payments.paidOn, query.to) : undefined,
      query.method ? eq(payments.method, query.method) : undefined,
      query.memberId ? eq(payments.memberId, query.memberId) : undefined,
      query.q
        ? inArray(payments.memberId, this.membersMatching(query.q))
        : undefined,
    ];
    const where = and(...filters);
    const live = and(where, isNull(payments.voidedAt));

    const [rows, [{ total }], byMethod] = await Promise.all([
      this.select()
        .where(where)
        .orderBy(desc(payments.paidOn), desc(payments.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db.select({ total: count() }).from(payments).where(where),
      this.db
        .select({
          method: payments.method,
          count: count(),
          amountMinor: sum(payments.amountMinor).mapWith(Number),
        })
        .from(payments)
        .where(live)
        .groupBy(payments.method),
    ]);

    const methods = paymentMethod.enumValues.map((method) => {
      const hit = byMethod.find((b) => b.method === method);
      return {
        method,
        count: hit?.count ?? 0,
        amountMinor: hit?.amountMinor ?? 0,
      };
    });
    return {
      items: await Promise.all(rows.map((r) => this.view(r))),
      page: query.page,
      pageSize: query.pageSize,
      total,
      totals: {
        count: methods.reduce((n, m) => n + m.count, 0),
        amountMinor: methods.reduce((n, m) => n + m.amountMinor, 0),
        byMethod: methods,
      },
    };
  }
}
