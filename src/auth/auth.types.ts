export type Role = 'admin' | 'staff' | 'member';

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  mustChangePassword: boolean;
}

declare module '@nestjs/authentication' {
  interface AuthenticationTypes {
    user: AuthUser;
    sessionExtra: { user: AuthUser | null };
  }
}
