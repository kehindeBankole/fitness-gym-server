import { Injectable, type ExecutionContext } from '@nestjs/common';
import {
  AuthenticationError,
  AuthenticationProvider,
  AuthenticationRegistry,
  SessionService,
  type SessionRecord,
} from '@nestjs/authentication';
import type { AuthUser } from './auth.types.js';

@Injectable()
export class BearerAuth extends AuthenticationProvider<
  AuthUser,
  SessionRecord
> {
  constructor(
    private readonly sessions: SessionService,
    registry: AuthenticationRegistry,
  ) {
    super();
    registry.registerProvider(this);
  }

  async authenticate(context: ExecutionContext) {
    const header = this.header(context, 'authorization');
    if (!header) return null;
    const [scheme, token] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token) return null;

    const session = await this.sessions.validate(token);
    const user = session?.extra?.user;
    if (!session || !user) {
      throw new AuthenticationError(
        'Your session has expired. Sign in again.',
        { challenge: 'Bearer' },
      );
    }
    const { extra: _extra, ...rest } = session;
    return { user, session: rest };
  }

  challenge() {
    return 'Bearer';
  }
}
