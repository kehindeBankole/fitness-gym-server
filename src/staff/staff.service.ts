import {
  ConflictException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PasswordHasher, SessionService } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, asc, count, eq, inArray, ne } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { isUniqueViolation } from '../auth/auth.service.js';
import {
  normaliseOneTimePassword,
  oneTimePassword,
} from '../auth/one-time-password.js';
import { fieldError } from '../common/field-errors.js';
import type { Database } from '../db/database.js';
import { users } from '../db/schema.js';

export type StaffRole = 'staff' | 'admin';

const staffRoles = inArray(users.role, ['staff', 'admin']);

@Injectable()
export class StaffService {
  private readonly logger = new Logger(StaffService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly hasher: PasswordHasher,
    private readonly sessions: SessionService,
  ) {}

  async list() {
    const creator = alias(users, 'creator');
    const roleSetter = alias(users, 'role_setter');
    const deactivator = alias(users, 'deactivator');
    const rows = await this.db
      .select({
        user: users,
        creatorFirst: creator.firstName,
        creatorLast: creator.lastName,
        setterFirst: roleSetter.firstName,
        setterLast: roleSetter.lastName,
        deactivatorFirst: deactivator.firstName,
        deactivatorLast: deactivator.lastName,
      })
      .from(users)
      .leftJoin(creator, eq(creator.id, users.createdBy))
      .leftJoin(roleSetter, eq(roleSetter.id, users.roleSetBy))
      .leftJoin(deactivator, eq(deactivator.id, users.deactivatedBy))
      .where(staffRoles)
      .orderBy(asc(users.firstName), asc(users.lastName));
    return rows.map((r) => ({
      id: r.user.id,
      firstName: r.user.firstName,
      lastName: r.user.lastName,
      email: r.user.email,
      role: r.user.role,
      status: r.user.status,
      mustChangePassword: r.user.mustChangePassword,
      lastLoginAt: r.user.lastLoginAt,
      createdAt: r.user.createdAt,
      createdBy: r.user.createdBy
        ? { id: r.user.createdBy, name: `${r.creatorFirst} ${r.creatorLast}` }
        : null,
      roleSetBy: r.user.roleSetBy
        ? { id: r.user.roleSetBy, name: `${r.setterFirst} ${r.setterLast}` }
        : null,
      roleSetAt: r.user.roleSetAt,
      deactivatedBy: r.user.deactivatedBy
        ? {
            id: r.user.deactivatedBy,
            name: `${r.deactivatorFirst} ${r.deactivatorLast}`,
          }
        : null,
      deactivatedAt: r.user.deactivatedAt,
    }));
  }

  async create(
    input: {
      firstName: string;
      lastName: string;
      email: string;
      role: StaffRole;
    },
    actorId: string,
  ) {
    const password = oneTimePassword();
    try {
      const [user] = await this.db
        .insert(users)
        .values({
          ...input,
          passwordHash: await this.hasher.hash(
            normaliseOneTimePassword(password),
          ),
          mustChangePassword: true,
          createdBy: actorId,
          roleSetBy: actorId,
          roleSetAt: new Date(),
        })
        .returning({ id: users.id });
      this.logger.log(`${input.role} ${user.id} created by ${actorId}`);
      return { staff: await this.get(user.id), temporaryPassword: password };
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

  async setRole(id: string, role: StaffRole, actorId: string) {
    if (id === actorId)
      throw new UnprocessableEntityException(
        'You cannot change your own role.',
      );
    const target = await this.find(id);
    if (target.role === 'admin' && role === 'staff')
      await this.assertAnotherAdmin(id);
    await this.db
      .update(users)
      .set({ role, roleSetBy: actorId, roleSetAt: new Date() })
      .where(eq(users.id, id));
    await this.sessions.revokeAll(id);
    this.logger.log(`${id} role set to ${role} by ${actorId}`);
    return this.get(id);
  }

  async resetPassword(id: string, actorId: string) {
    await this.find(id);
    const password = oneTimePassword();
    await this.db
      .update(users)
      .set({
        passwordHash: await this.hasher.hash(
          normaliseOneTimePassword(password),
        ),
        mustChangePassword: true,
      })
      .where(eq(users.id, id));
    await this.sessions.revokeAll(id);
    this.logger.log(`Password reset for ${id} by ${actorId}`);
    return { temporaryPassword: password };
  }

  async setActive(id: string, active: boolean, actorId: string) {
    if (id === actorId)
      throw new UnprocessableEntityException(
        'You cannot remove your own access.',
      );
    const target = await this.find(id);
    if (!active && target.role === 'admin') await this.assertAnotherAdmin(id);
    await this.db
      .update(users)
      .set({
        status: active ? 'active' : 'disabled',
        deactivatedBy: active ? null : actorId,
        deactivatedAt: active ? null : new Date(),
      })
      .where(eq(users.id, id));
    if (!active) await this.sessions.revokeAll(id);
    this.logger.log(
      `${id} ${active ? 'reactivated' : 'access removed'} by ${actorId}`,
    );
    return this.get(id);
  }

  private async get(id: string) {
    const staff = (await this.list()).find((s) => s.id === id);
    if (!staff) throw new NotFoundException('Staff member not found.');
    return staff;
  }

  private async find(id: string) {
    const [user] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, id), staffRoles));
    if (!user) throw new NotFoundException('Staff member not found.');
    return user;
  }

  private async assertAnotherAdmin(exceptId: string) {
    const [{ admins }] = await this.db
      .select({ admins: count() })
      .from(users)
      .where(
        and(
          eq(users.role, 'admin'),
          eq(users.status, 'active'),
          ne(users.id, exceptId),
        ),
      );
    if (admins === 0)
      throw new ConflictException('The gym needs at least one active admin.');
  }
}
