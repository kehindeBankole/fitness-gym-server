import { Policy } from '@nestjs/authorization';
import type { AuthUser } from './auth.types.js';

@Policy()
export class Roles {
  signedIn(user: AuthUser | null): boolean {
    return user !== null;
  }

  member(user: AuthUser | null): boolean {
    return user?.role === 'member';
  }

  staff(user: AuthUser | null): boolean {
    return user?.role === 'staff' || user?.role === 'admin';
  }

  admin(user: AuthUser | null): boolean {
    return user?.role === 'admin';
  }
}
