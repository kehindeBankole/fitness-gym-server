import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from '@nestjs/common';
import {
  CurrentSession,
  CurrentUser,
  Public,
  SessionService,
  type SessionRecord,
} from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { Throttle } from '@nestjs/throttler';
import { loginSchema, signupSchema, type SignupInput } from './auth.schemas.js';
import { AuthService } from './auth.service.js';
import type { AuthUser } from './auth.types.js';
import { Roles } from './roles.policy.js';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('signup')
  async signup(
    @Body({ schema: signupSchema }) body: SignupInput,
    @Headers('user-agent') userAgent?: string,
  ) {
    const user = await this.auth.signup(body);
    return { user, ...(await this.issue(user.id, userAgent)) };
  }

  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(200)
  @Post('login')
  async login(
    @Body({ schema: loginSchema }) body: { email: string; password: string },
    @Headers('user-agent') userAgent?: string,
  ) {
    const user = await this.auth.verifyCredentials(body.email, body.password);
    if (!user) {
      throw new UnauthorizedException({
        statusCode: 401,
        code: 'invalid_credentials',
        message: 'Wrong email or password.',
      });
    }
    return { user, ...(await this.issue(user.id, userAgent)) };
  }

  @Can(Roles, 'signedIn')
  @HttpCode(204)
  @Post('logout')
  async logout(
    @CurrentUser() user: AuthUser,
    @CurrentSession() session: SessionRecord,
  ) {
    await this.sessions.revoke(session.id, { userId: user.id });
  }

  private async issue(userId: string, userAgent?: string) {
    const { token, session } = await this.sessions.create(userId, {
      metadata: { userAgent: userAgent ?? null },
    });
    return { token, expiresAt: session.expiresAt };
  }
}
