import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  isNull,
  lte,
  sql,
  type SQL,
} from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { today } from '../common/dates.js';
import { RetryLaterException } from '../common/retry-later.js';
import type { Env } from '../config.js';
import type { Database, Tx } from '../db/database.js';
import {
  checkIns,
  memberships,
  users,
  type CheckIn,
  type Membership,
} from '../db/schema.js';
import { PhotosService } from '../files/photos.service.js';
import { verifyDoorCode } from './door-code.js';
import { checkLocation, distanceM } from './geo.js';
import { GymService } from './gym.service.js';

export const DUPLICATE_WINDOW_HOURS = 4;

export type CheckInResult = CheckIn['result'];
export type ManualReason = NonNullable<CheckIn['manualReason']>;

export interface DoorCheckInInput {
  doorCode: string;
  lat: number;
  lng: number;
  accuracyM: number;
}

export interface CheckInListQuery {
  date?: string;
  since?: string;
  memberId?: string;
  source?: CheckIn['source'];
  result?: CheckInResult;
  page: number;
  pageSize: number;
}

const membershipReason: Record<Membership['status'], string> = {
  pending: 'membership_pending',
  frozen: 'membership_frozen',
  cancelled: 'membership_cancelled',
  rejected: 'membership_rejected',
  expired: 'membership_expired',
  active: 'membership_expired',
};

@Injectable()
export class CheckInsService {
  private readonly timeZone: string;
  private readonly doorSecret: string;
  // Throttled per member, not per IP: everyone on the gym Wi-Fi shares one address.
  private readonly throttleSeconds: number;

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly gymService: GymService,
    private readonly photos: PhotosService,
    config: ConfigService<Env, true>,
  ) {
    this.timeZone = config.get('GYM_TIMEZONE', { infer: true });
    this.doorSecret = config.get('DOOR_CODE_SECRET', { infer: true });
    this.throttleSeconds = config.get('CHECKIN_THROTTLE_SECONDS', {
      infer: true,
    });
  }

  async doorCheckIn(memberId: string, input: DoorCheckInInput) {
    const g = await this.gymService.get();
    if (g.lat === null || g.lng === null) {
      throw new ConflictException({
        statusCode: 409,
        code: 'check_in_not_ready',
        message:
          'Check-in is not set up yet: the gym location is missing. Ask the front desk.',
      });
    }
    const distance = Math.round(distanceM({ lat: g.lat, lng: g.lng }, input));
    const accuracy = Math.round(input.accuracyM);
    const location = {
      distanceM: distance,
      radiusM: g.radiusM,
      accuracyM: accuracy,
    };

    const outcome = await this.db.transaction(async (tx) => {
      await this.lockMember(tx, memberId);
      await this.throttle(tx, memberId);
      const base = {
        memberId,
        source: 'door' as const,
        lat: input.lat,
        lng: input.lng,
        accuracyM: accuracy,
        distanceM: distance,
      };

      if (
        !verifyDoorCode(
          this.doorSecret,
          input.doorCode,
          g.id,
          g.doorCodeVersion,
        )
      ) {
        return this.record(tx, {
          ...base,
          result: 'invalid',
          reason: 'invalid_code',
        });
      }
      const where = checkLocation(distance, accuracy, g.radiusM);
      if (where !== 'ok')
        return this.record(tx, { ...base, result: 'denied', reason: where });
      return this.admit(tx, base);
    });
    return this.respond(outcome, location);
  }

  async manualCheckIn(
    staffId: string,
    input: {
      memberId: string;
      manualReason: ManualReason;
      manualNote?: string;
    },
  ) {
    const outcome = await this.db.transaction(async (tx) => {
      await this.lockMember(tx, input.memberId);
      return this.admit(tx, {
        memberId: input.memberId,
        source: 'manual' as const,
        checkedInBy: staffId,
        manualReason: input.manualReason,
        manualNote: input.manualNote ?? null,
      });
    });
    return this.respond(outcome, null);
  }

  private async admit(
    tx: Tx,
    base: Omit<typeof checkIns.$inferInsert, 'result'>,
  ) {
    const day = today(this.timeZone);
    const [valid] = await tx
      .select()
      .from(memberships)
      .where(
        and(
          eq(memberships.memberId, base.memberId),
          eq(memberships.status, 'active'),
          lte(memberships.startsAt, day),
          gte(memberships.endsAt, day),
        ),
      )
      .orderBy(desc(memberships.startsAt))
      .limit(1);

    if (!valid) {
      const [current] = await tx
        .select()
        .from(memberships)
        .where(
          and(
            eq(memberships.memberId, base.memberId),
            isNull(memberships.replacedById),
          ),
        )
        .orderBy(desc(memberships.createdAt))
        .limit(1);
      const reason = !current
        ? 'no_membership'
        : current.status === 'active' && current.startsAt! > day
          ? 'membership_pending'
          : membershipReason[current.status];
      return this.record(tx, {
        ...base,
        membershipId: current?.id ?? null,
        result: 'denied',
        reason,
      });
    }

    const [previous] = await tx
      .select({ id: checkIns.id, createdAt: checkIns.createdAt })
      .from(checkIns)
      .where(
        and(
          eq(checkIns.memberId, base.memberId),
          eq(checkIns.result, 'granted'),
          gt(
            checkIns.createdAt,
            sql`now() - make_interval(hours => ${DUPLICATE_WINDOW_HOURS})`,
          ),
        ),
      )
      .orderBy(desc(checkIns.createdAt))
      .limit(1);
    if (previous) {
      const dup = await this.record(tx, {
        ...base,
        membershipId: valid.id,
        result: 'duplicate',
      });
      return { ...dup, previous, membership: valid };
    }
    return {
      ...(await this.record(tx, {
        ...base,
        membershipId: valid.id,
        result: 'granted',
      })),
      membership: valid,
    };
  }

  private async record(tx: Tx, values: typeof checkIns.$inferInsert) {
    const [row] = await tx.insert(checkIns).values(values).returning();
    return {
      row,
      previous: null as { id: string; createdAt: Date } | null,
      membership: null as Membership | null,
    };
  }

  private async lockMember(tx: Tx, memberId: string) {
    const [member] = await tx
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.id, memberId), eq(users.role, 'member')))
      .for('update');
    if (!member) throw new NotFoundException('Member not found.');
  }

  private async throttle(tx: Tx, memberId: string) {
    if (this.throttleSeconds === 0) return;
    const [recent] = await tx
      .select({
        waitSeconds:
          sql<number>`ceil(extract(epoch from (${checkIns.createdAt} + make_interval(secs => ${this.throttleSeconds}) - now())))`.mapWith(
            Number,
          ),
      })
      .from(checkIns)
      .where(
        and(
          eq(checkIns.memberId, memberId),
          eq(checkIns.source, 'door'),
          gt(
            checkIns.createdAt,
            sql`now() - make_interval(secs => ${this.throttleSeconds})`,
          ),
        ),
      )
      .orderBy(desc(checkIns.createdAt))
      .limit(1);
    if (recent) {
      throw new RetryLaterException(
        'Wait a few seconds, then try again.',
        Math.max(1, recent.waitSeconds),
      );
    }
  }

  private async respond(
    outcome: {
      row: CheckIn;
      previous: { id: string; createdAt: Date } | null;
      membership: Membership | null;
    },
    location: { distanceM: number; radiusM: number; accuracyM: number } | null,
  ) {
    const { row, previous, membership } = outcome;
    const member =
      row.result === 'invalid'
        ? null
        : await this.db
            .select({
              firstName: users.firstName,
              lastName: users.lastName,
              photoKey: users.photoKey,
            })
            .from(users)
            .where(eq(users.id, row.memberId))
            .then(async ([m]) => ({
              firstName: m.firstName,
              lastName: m.lastName,
              photoUrl: await this.photos.url(m.photoKey),
              membershipEndsAt: membership?.endsAt ?? null,
            }));
    return {
      result: row.result,
      reason: row.reason,
      checkIn:
        row.result === 'duplicate' && previous
          ? { id: previous.id, at: previous.createdAt }
          : row.result === 'granted'
            ? { id: row.id, at: row.createdAt }
            : null,
      previousCheckInAt: previous?.createdAt ?? null,
      member,
      location,
    };
  }

  async list(query: CheckInListQuery) {
    const staff = alias(users, 'staff');
    const filters: (SQL | undefined)[] = [];
    if (query.date) {
      const day = query.date === 'today' ? today(this.timeZone) : query.date;
      filters.push(
        sql`(${checkIns.createdAt} at time zone ${this.timeZone})::date = ${day}::date`,
      );
    }
    if (query.since)
      filters.push(
        // Postgres stores microseconds but the API sends milliseconds; without this the newest row repeats on every poll.
        sql`date_trunc('milliseconds', ${checkIns.createdAt}) > ${new Date(query.since)}`,
      );
    if (query.memberId) filters.push(eq(checkIns.memberId, query.memberId));
    if (query.source) filters.push(eq(checkIns.source, query.source));
    if (query.result) filters.push(eq(checkIns.result, query.result));
    const where = and(...filters);

    const rows = await this.db
      .select({
        checkIn: checkIns,
        member: {
          id: users.id,
          firstName: users.firstName,
          lastName: users.lastName,
          photoKey: users.photoKey,
        },
        staffFirst: staff.firstName,
        staffLast: staff.lastName,
      })
      .from(checkIns)
      .innerJoin(users, eq(users.id, checkIns.memberId))
      .leftJoin(staff, eq(staff.id, checkIns.checkedInBy))
      .where(where)
      .orderBy(desc(checkIns.createdAt))
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);
    const [{ total }] = await this.db
      .select({ total: count() })
      .from(checkIns)
      .where(where);
    const photoUrls = await Promise.all(
      rows.map((r) => this.photos.url(r.member.photoKey)),
    );
    return {
      items: rows.map((r, i) => ({
        id: r.checkIn.id,
        at: r.checkIn.createdAt,
        source: r.checkIn.source,
        result: r.checkIn.result,
        reason: r.checkIn.reason,
        distanceM: r.checkIn.distanceM,
        accuracyM: r.checkIn.accuracyM,
        manualReason: r.checkIn.manualReason,
        manualNote: r.checkIn.manualNote,
        checkedInBy: r.staffFirst ? `${r.staffFirst} ${r.staffLast}` : null,
        member: {
          id: r.member.id,
          firstName: r.member.firstName,
          lastName: r.member.lastName,
          photoUrl: photoUrls[i],
        },
      })),
      page: query.page,
      pageSize: query.pageSize,
      total,
    };
  }

  async stats(memberId: string) {
    const tz = this.timeZone;
    const [row] = await this.db
      .select({
        totalVisits: count(),
        visitsThisMonth:
          sql<number>`count(*) filter (where date_trunc('month', ${checkIns.createdAt} at time zone ${tz}) = date_trunc('month', now() at time zone ${tz}))`.mapWith(
            Number,
          ),
        lastVisitAt: sql<Date | null>`max(${checkIns.createdAt})`.mapWith(
          (v) => (v ? new Date(v) : null),
        ),
      })
      .from(checkIns)
      .where(
        and(eq(checkIns.memberId, memberId), eq(checkIns.result, 'granted')),
      );
    return row;
  }

  async history(memberId: string, page: number, pageSize: number) {
    const where = and(
      eq(checkIns.memberId, memberId),
      eq(checkIns.result, 'granted'),
    );
    const [items, stats] = await Promise.all([
      this.db
        .select({
          id: checkIns.id,
          at: checkIns.createdAt,
          source: checkIns.source,
        })
        .from(checkIns)
        .where(where)
        .orderBy(desc(checkIns.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.stats(memberId),
    ]);
    return {
      items,
      page,
      pageSize,
      total: stats.totalVisits,
      stats: {
        visitsThisMonth: stats.visitsThisMonth,
        totalVisits: stats.totalVisits,
      },
    };
  }

  async recent(memberId: string) {
    return this.db
      .select({
        id: checkIns.id,
        at: checkIns.createdAt,
        source: checkIns.source,
        result: checkIns.result,
        reason: checkIns.reason,
        distanceM: checkIns.distanceM,
        manualReason: checkIns.manualReason,
        manualNote: checkIns.manualNote,
      })
      .from(checkIns)
      .where(eq(checkIns.memberId, memberId))
      .orderBy(desc(checkIns.createdAt))
      .limit(30);
  }
}
