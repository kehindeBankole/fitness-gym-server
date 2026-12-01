import { HttpStatus, Injectable } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import type { Database } from '../db/database.js';
import { fieldError } from '../common/field-errors.js';
import { normaliseOneTimePassword } from './one-time-password.js';
import { users } from '../db/schema.js';
import { CONSENT_VERSION, type SignupInput } from './auth.schemas.js';
import type { AuthUser } from './auth.types.js';

const UNIQUE_VIOLATION = '23505';

export function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === UNIQUE_VIOLATION || e?.cause?.code === UNIQUE_VIOLATION;
}

@Injectable()
export class AuthService {
  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly hasher: PasswordHasher,
  ) {}

  async signup(input: SignupInput): Promise<AuthUser> {
    const passwordHash = await this.hasher.hash(input.password);
    try {
      const [user] = await this.db
        .insert(users)
        .values({
          email: input.email,
          passwordHash,
          role: 'member',
          firstName: input.firstName,
          lastName: input.lastName,
          phone: input.phone,
          memberNo: sql`nextval('member_no_seq')`,
          consentAt: new Date(),
          consentVersion: CONSENT_VERSION,
        })
        .returning();
      return {
        id: user.id,
        email: user.email,
        role: user.role,
        mustChangePassword: user.mustChangePassword,
      };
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

  async verifyCredentials(
    email: string,
    password: string,
  ): Promise<AuthUser | null> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email));
    const valid = await this.passwordMatches(password, user);
    if (!valid || !user || user.status !== 'active') return null;
    await this.db
      .update(users)
      .set({ lastLoginAt: new Date() })
      .where(eq(users.id, user.id));
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
    };
  }

  private passwordMatches(
    input: string,
    user?: { passwordHash: string | null; mustChangePassword: boolean },
  ) {
    const candidate = user?.mustChangePassword
      ? normaliseOneTimePassword(input)
      : input;
    return this.hasher.verify(candidate, user?.passwordHash);
  }

  async changePassword(
    userId: string,
    current: string,
    next: string,
  ): Promise<boolean> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(eq(users.id, userId));
    if (!(await this.passwordMatches(current, user))) return false;
    await this.db
      .update(users)
      .set({
        passwordHash: await this.hasher.hash(next),
        mustChangePassword: false,
      })
      .where(eq(users.id, userId));
    return true;
  }
}
