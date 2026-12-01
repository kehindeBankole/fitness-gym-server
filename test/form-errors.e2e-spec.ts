import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, resetDatabase, sessionCookie } from './helpers.js';

describe('Field-level form errors', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  const member = {
    email: 'ngozi@example.com',
    password: 'member-pass-1',
    firstName: 'Ngozi',
    lastName: 'Eze',
    phone: '+2348055555555',
    consent: true,
  };

  beforeAll(async () => {
    const db = await resetDatabase();
    await db.$client.end();
    app = await createApp();
    http = request(app.getHttpServer());
  });

  afterAll(() => app.close());

  it('maps sign-up validation to fields and codes', async () => {
    const res = await http
      .post('/auth/signup')
      .send({
        email: 'not-an-email',
        password: 'short',
        firstName: '',
        phone: '12',
        consent: false,
      })
      .expect(400);
    const codes = Object.fromEntries(
      res.body.errors.map((e: { field: string; code: string }) => [
        e.field,
        e.code,
      ]),
    );
    expect(codes).toEqual({
      email: 'email_invalid',
      password: 'password_too_short',
      firstName: 'required',
      lastName: 'required',
      phone: 'phone_invalid',
      consent: 'consent_required',
    });
  });

  it('flags a taken email on the email field', async () => {
    await http.post('/auth/signup').send(member).expect(201);
    const res = await http.post('/auth/signup').send(member).expect(409);
    expect(res.body.errors).toEqual([{ field: 'email', code: 'email_taken' }]);
  });

  it('gives login one generic code', async () => {
    const wrong = await http
      .post('/auth/login')
      .send({ email: member.email, password: 'nope-nope' })
      .expect(401);
    const unknown = await http
      .post('/auth/login')
      .send({ email: 'who@example.com', password: 'nope-nope' })
      .expect(401);
    expect(wrong.body.code).toBe('invalid_credentials');
    expect(unknown.body).toEqual(wrong.body);
  });

  it('flags a wrong current password on its field', async () => {
    const res = await http
      .post('/auth/login')
      .send({ email: member.email, password: member.password })
      .expect(200);
    const auth = sessionCookie(res);
    const wrong = await http
      .post('/me/password')
      .set('Authorization', auth)
      .send({ currentPassword: 'wrong-one', newPassword: 'member-pass-2' })
      .expect(403);
    expect(wrong.body.errors).toEqual([
      { field: 'currentPassword', code: 'current_password_wrong' },
    ]);
    const short = await http
      .post('/me/password')
      .set('Authorization', auth)
      .send({ currentPassword: member.password, newPassword: 'short' })
      .expect(400);
    expect(short.body.errors[0]).toMatchObject({
      field: 'newPassword',
      code: 'password_too_short',
    });
  });
});
