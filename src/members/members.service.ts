import {
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  aliasedTable,
  and,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNull,
  lt,
  lte,
  or,
  sql,
  type SQL,
} from 'drizzle-orm';
import { CheckInsService } from '../checkins/checkins.service.js';
import { PhotosService } from '../files/photos.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { isUniqueViolation } from '../auth/auth.service.js';
import { fieldError } from '../common/field-errors.js';
import { addDays, today } from '../common/dates.js';
import type { Env } from '../config.js';
import type { Database, Tx } from '../db/database.js';
import { memberNotes, memberships, plans, users } from '../db/schema.js';
import type {
  CreateMemberInput,
  ListMembersQuery,
  UpdateMemberInput,
} from './members.schemas.js';
import { effectiveStatus, toMembershipView } from './membership-view.js';

const isMember = eq(users.role, 'member');

export function formatMemberNo(n: number | null): string | null {
  return n === null ? null : `FG-${String(n).padStart(6, '0')}`;
}

@Injectable()
export class MembersService {
  private readonly logger = new Logger(MembersService.name);
  private readonly timeZone: string;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly photos: PhotosService,
    private readonly checkIns: CheckInsService,
    private readonly payments: PaymentsService,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('GYM_TIMEZONE', { infer: true });
  }

  today(): string {
    return today(this.timeZone);
  }

  private currentMemberships() {
    return this.db
      .selectDistinctOn([memberships.memberId])
      .from(memberships)
      .where(isNull(memberships.replacedById))
      .orderBy(memberships.memberId, desc(memberships.createdAt))
      .as('current');
  }

  async statusCounts() {
    const current = this.currentMemberships();
    const day = this.today();
    const soon = addDays(day, 7);
    const n = (cond: SQL) =>
      sql<number>`count(*) filter (where ${cond})`.mapWith(Number);
    const [row] = await this.db
      .select({
        all: count(),
        no_plan: n(sql`${current.id} is null`),
        pending: n(sql`${current.status} = 'pending'`),
        active: n(
          sql`${current.status} = 'active' and ${current.endsAt} >= ${day}`,
        ),
        expiring: n(
          sql`${current.status} = 'active' and ${current.endsAt} between ${day} and ${soon}`,
        ),
        expired: n(
          sql`${current.status} = 'expired' or (${current.status} = 'active' and ${current.endsAt} < ${day})`,
        ),
        frozen: n(sql`${current.status} = 'frozen'`),
        cancelled: n(sql`${current.status} = 'cancelled'`),
        rejected: n(sql`${current.status} = 'rejected'`),
      })
      .from(users)
      .leftJoin(current, eq(current.memberId, users.id))
      .where(isMember);
    return row;
  }

  async list(query: ListMembersQuery) {
    const current = this.currentMemberships();
    const day = this.today();
    const filters: (SQL | undefined)[] = [isMember];

    if (query.q) {
      const term = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
      filters.push(
        or(
          ilike(sql`${users.firstName} || ' ' || ${users.lastName}`, term),
          ilike(users.email, term),
          ilike(users.phone, term),
          ilike(sql`'FG-' || lpad(${users.memberNo}::text, 6, '0')`, term),
        ),
      );
    }
    switch (query.status) {
      case 'active':
        filters.push(eq(current.status, 'active'), gte(current.endsAt, day));
        break;
      case 'expiring':
        filters.push(
          eq(current.status, 'active'),
          gte(current.endsAt, day),
          lte(current.endsAt, addDays(day, 7)),
        );
        break;
      case 'expired':
        filters.push(
          or(
            eq(current.status, 'expired'),
            and(eq(current.status, 'active'), lt(current.endsAt, day)),
          ),
        );
        break;
      case 'no_plan':
        filters.push(isNull(current.id));
        break;
      case undefined:
        break;
      default:
        filters.push(eq(current.status, query.status));
    }
    const where = and(...filters);

    const base = this.db
      .select({
        user: users,
        membership: {
          id: current.id,
          status: current.status,
          endsAt: current.endsAt,
          planNameAtApproval: current.planNameAtApproval,
          planId: current.planId,
          createdAt: current.createdAt,
        },
        planName: plans.name,
      })
      .from(users)
      .leftJoin(current, eq(current.memberId, users.id))
      .leftJoin(plans, eq(plans.id, current.planId))
      .where(where);

    const [rows, [{ total }]] = await Promise.all([
      base
        .orderBy(desc(users.createdAt))
        .limit(query.pageSize)
        .offset((query.page - 1) * query.pageSize),
      this.db
        .select({ total: count() })
        .from(users)
        .leftJoin(current, eq(current.memberId, users.id))
        .where(where),
    ]);

    const photoUrls = await Promise.all(
      rows.map((r) => this.photos.url(r.user.photoKey)),
    );
    return {
      items: rows.map((r, i) => ({
        id: r.user.id,
        memberNo: formatMemberNo(r.user.memberNo),
        firstName: r.user.firstName,
        lastName: r.user.lastName,
        email: r.user.email,
        phone: r.user.phone,
        photoUrl: photoUrls[i],
        status: r.membership?.id
          ? effectiveStatus(r.membership, day)
          : ('no_plan' as const),
        membership: r.membership?.id
          ? {
              id: r.membership.id,
              status: effectiveStatus(r.membership, day),
              planName: r.membership.planNameAtApproval ?? r.planName ?? '',
              endsAt: r.membership.endsAt,
              planId: r.membership.planId,
              requestedAt: r.membership.createdAt,
            }
          : null,
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async findOne(memberId: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, memberId), isMember));
    if (!user) throw new NotFoundException('Member not found.');

    const approver = aliasedTable(users, 'approver');
    const periods = await this.db
      .select({ membership: memberships, planName: plans.name, approver })
      .from(memberships)
      .innerJoin(plans, eq(plans.id, memberships.planId))
      .leftJoin(approver, eq(approver.id, memberships.approvedBy))
      .where(eq(memberships.memberId, memberId))
      .orderBy(desc(memberships.createdAt));

    const day = this.today();
    const payments = await this.payments.forMember(memberId);
    const views = periods.map((p) => ({
      ...toMembershipView(p.membership, p.planName, p.approver, day),
      paymentId:
        payments.find(
          (pay) => pay.membershipId === p.membership.id && !pay.voided,
        )?.id ?? null,
    }));
    const currentMembership =
      views[periods.findIndex((p) => p.membership.replacedById === null)] ??
      null;
    return {
      status: currentMembership?.status ?? ('no_plan' as const),
      id: user.id,
      memberNo: formatMemberNo(user.memberNo),
      email: user.email,
      hasPassword: user.passwordHash !== null,
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone,
      dob: user.dob,
      photoUrl: await this.photos.url(user.photoKey),
      emergencyContactName: user.emergencyContactName,
      emergencyContactPhone: user.emergencyContactPhone,
      memberSince: user.createdAt,
      currentMembership,
      memberships: views,
      payments,
      checkIns: await this.checkIns.recent(user.id),
      stats: {
        ...(await this.checkIns.stats(user.id)),
        memberSince: user.createdAt,
      },
    };
  }

  async create(input: CreateMemberInput, actorId: string) {
    try {
      const memberId = await this.db.transaction(async (tx) => {
        const { planId, ...details } = input;
        const [user] = await tx
          .insert(users)
          .values({
            ...details,
            role: 'member',
            memberNo: sql`nextval('member_no_seq')`,
          })
          .returning();
        if (planId) await this.requestPlan(tx, user.id, planId);
        return user.id;
      });
      this.logger.log(`Member ${memberId} registered by ${actorId}`);
      return this.findOne(memberId);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw fieldError(
          HttpStatus.CONFLICT,
          'An account with this email already exists.',
          [{ field: 'email', code: 'email_taken' }],
        );
      }
      throw error;
    }
  }

  async updateProfile(
    memberId: string,
    input: UpdateMemberInput,
    actorId: string,
  ) {
    try {
      await this.db.transaction(async (tx) => {
        const [member] = await tx
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.id, memberId), isMember))
          .for('update');
        if (!member) throw new NotFoundException('Member not found.');
        if (Object.keys(input).length === 0) return;
        await tx.update(users).set(input).where(eq(users.id, memberId));
      });
      this.logger.log(`Member ${memberId} updated by ${actorId}`);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw fieldError(
          HttpStatus.CONFLICT,
          'An account with this email already exists.',
          [{ field: 'email', code: 'email_taken' }],
        );
      }
      throw error;
    }
  }

  async requestMembership(memberId: string, planId: string) {
    const membership = await this.db.transaction((tx) =>
      this.requestPlan(tx, memberId, planId),
    );
    this.logger.log(
      `Member ${memberId} requested plan ${planId} (membership ${membership.id})`,
    );
    return this.findOne(memberId);
  }

  private async requestPlan(tx: Tx, memberId: string, planId: string) {
    const [plan] = await tx
      .select({ id: plans.id })
      .from(plans)
      .where(and(eq(plans.id, planId), eq(plans.isActive, true)));
    if (!plan)
      throw new UnprocessableEntityException('That plan is not available.');

    const [member] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, memberId), isMember))
      .for('update');
    if (!member) throw new NotFoundException('Member not found.');
    const [current] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.memberId, memberId),
          isNull(memberships.replacedById),
        ),
      )
      .orderBy(desc(memberships.createdAt))
      .limit(1);

    const status = current ? effectiveStatus(current, this.today()) : null;
    if (status === 'active' || status === 'frozen') {
      throw new ConflictException(
        'You already have a membership. Ask the front desk to change plan.',
      );
    }
    if (current && status === 'pending') {
      const [updated] = await tx
        .update(memberships)
        .set({ planId: plan.id })
        .where(eq(memberships.id, current.id))
        .returning();
      return updated;
    }
    const [created] = await tx
      .insert(memberships)
      .values({ memberId, planId: plan.id })
      .returning();
    return created;
  }

  async listNotes(memberId: string) {
    return this.db
      .select({
        id: memberNotes.id,
        body: memberNotes.body,
        createdAt: memberNotes.createdAt,
        author: {
          id: users.id,
          name: sql<string>`${users.firstName} || ' ' || ${users.lastName}`,
        },
      })
      .from(memberNotes)
      .innerJoin(users, eq(users.id, memberNotes.authorId))
      .where(eq(memberNotes.memberId, memberId))
      .orderBy(desc(memberNotes.createdAt));
  }

  async addNote(memberId: string, body: string, authorId: string) {
    const [exists] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, memberId), isMember));
    if (!exists) throw new NotFoundException('Member not found.');
    const [note] = await this.db
      .insert(memberNotes)
      .values({ memberId, authorId, body })
      .returning();
    const [author] = await this.db
      .select({ firstName: users.firstName, lastName: users.lastName })
      .from(users)
      .where(eq(users.id, authorId));
    return {
      id: note.id,
      body: note.body,
      createdAt: note.createdAt,
      author: { id: authorId, name: `${author.firstName} ${author.lastName}` },
    };
  }
}
