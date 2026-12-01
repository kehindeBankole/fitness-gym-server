import type { INestApplication } from '@nestjs/common';
import request from 'supertest';

describe('Door check-in throttle', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let cookie: string;

  beforeAll(async () => {
    // Config is read when the app module is imported, so set this before importing it.
    process.env.CHECKIN_THROTTLE_SECONDS = '10';
    const { createApp, createStaffUser, login, resetDatabase, sessionCookie } =
      await import('./helpers.js');
    const db = await resetDatabase();
    await db.$client.end();
    await createStaffUser('admin', 'ada@fitnessgym.test', 'admin-pass-1');
    app = await createApp();
    http = request(app.getHttpServer());
    const admin = await login(app, 'ada@fitnessgym.test', 'admin-pass-1');
    await http
      .patch('/gym')
      .set('Authorization', admin)
      .send({ lat: 6.4474, lng: 3.4553, locationName: 'Test gym' })
      .expect(200);
    const res = await http
      .post('/auth/signup')
      .send({
        email: 'fast@example.com',
        password: 'member-pass-1',
        firstName: 'Fast',
        lastName: 'Finger',
        phone: '+2348044444444',
        consent: true,
      })
      .expect(201);
    cookie = sessionCookie(res);
  });

  afterAll(() => app.close());

  it('answers a retry within 10 s with 429 and an exact Retry-After', async () => {
    const attempt = {
      doorCode: 'v1.x.1.y',
      lat: 6.4474,
      lng: 3.4553,
      accuracyM: 10,
    };
    await http
      .post('/check-ins')
      .set('Authorization', cookie)
      .send(attempt)
      .expect(200);
    const again = await http
      .post('/check-ins')
      .set('Authorization', cookie)
      .send(attempt)
      .expect(429);
    const wait = Number(again.headers['retry-after']);
    expect(wait).toBeGreaterThanOrEqual(9);
    expect(wait).toBeLessThanOrEqual(10);
    expect(again.body).toMatchObject({
      statusCode: 429,
      retryAfterSeconds: wait,
    });
  });
});
