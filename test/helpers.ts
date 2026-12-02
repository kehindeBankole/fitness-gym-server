import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { PasswordHasher } from '@nestjs/authentication';
import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { users } from '../src/db/schema.js';

export async function createApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleRef.createNestApplication();
  await app.init();
  return app;
}

export async function resetDatabase() {
  const db = drizzle(process.env.DATABASE_URL!, { casing: 'snake_case' });
  await db.execute(
    sql`TRUNCATE check_ins, gym, member_notes, payments, memberships, plans, sessions, users RESTART IDENTITY CASCADE; ALTER SEQUENCE member_no_seq RESTART`,
  );
  return db;
}

export async function createStaffUser(
  role: 'admin' | 'staff',
  email: string,
  password: string,
) {
  const db = drizzle(process.env.DATABASE_URL!, { casing: 'snake_case' });
  const passwordHash = await new PasswordHasher({ logN: 10 }).hash(password);
  await db.insert(users).values({
    email,
    passwordHash,
    role,
    firstName: role === 'admin' ? 'Ada' : 'Sam',
    lastName: role === 'admin' ? 'Admin' : 'Staff',
  });
  await db.$client.end();
}

export function sessionCookie(res: request.Response): string {
  const token = res.body?.token as string | undefined;
  if (!token) throw new Error(`No token in: ${JSON.stringify(res.body)}`);
  return `Bearer ${token}`;
}

export async function login(
  app: INestApplication,
  email: string,
  password: string,
) {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(200);
  return sessionCookie(res);
}
