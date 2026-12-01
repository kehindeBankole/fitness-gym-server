import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createApp, createStaffUser, login, resetDatabase } from './helpers.js';

describe('Staff accounts', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let ada: string;

  beforeAll(async () => {
    const db = await resetDatabase();
    await db.$client.end();
    await createStaffUser('admin', 'ada@fitnessgym.test', 'admin-pass-1');
    app = await createApp();
    http = request(app.getHttpServer());
    ada = await login(app, 'ada@fitnessgym.test', 'admin-pass-1');
  });

  afterAll(() => app.close());

  it('lets an admin create staff with a one-time password that must be changed', async () => {
    const res = await http
      .post('/staff')
      .set('Authorization', ada)
      .send({ firstName: 'Femi', lastName: 'Desk', email: 'Femi@Example.com' })
      .expect(201);
    expect(res.body.staff).toMatchObject({
      email: 'femi@example.com',
      role: 'staff',
      mustChangePassword: true,
      createdBy: { name: 'Ada Admin' },
    });
    expect(res.body.temporaryPassword).toMatch(
      /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/,
    );
    const typedLoosely = res.body.temporaryPassword
      .replaceAll('-', ' ')
      .toLowerCase();
    const femi = await login(app, 'femi@example.com', typedLoosely);
    const me = await http.get('/me').set('Authorization', femi).expect(200);
    expect(me.body.user.mustChangePassword).toBe(true);

    await http
      .post('/me/password')
      .set('Authorization', femi)
      .send({
        currentPassword: res.body.temporaryPassword,
        newPassword: 'femi-own-pass',
      })
      .expect(204);
    expect(
      (await http.get('/me').set('Authorization', femi)).body.user
        .mustChangePassword,
    ).toBe(false);
    await http.get('/members').set('Authorization', femi).expect(200);
    await http.get('/staff').set('Authorization', femi).expect(403);
  });

  it('records who promoted someone to admin, and logs them out so the new role applies', async () => {
    const created = await http
      .post('/staff')
      .set('Authorization', ada)
      .send({ firstName: 'Bayo', lastName: 'Lead', email: 'bayo@example.com' })
      .expect(201);
    const bayoId = created.body.staff.id;
    const bayo = await login(
      app,
      'bayo@example.com',
      created.body.temporaryPassword,
    );

    const promoted = await http
      .patch(`/staff/${bayoId}/role`)
      .set('Authorization', ada)
      .send({ role: 'admin' })
      .expect(200);
    expect(promoted.body).toMatchObject({
      role: 'admin',
      roleSetBy: { name: 'Ada Admin' },
      roleSetAt: expect.any(String),
    });
    await http.get('/me').set('Authorization', bayo).expect(401);

    const list = await http.get('/staff').set('Authorization', ada).expect(200);
    expect(list.body.map((s: { email: string }) => s.email)).toEqual([
      'ada@fitnessgym.test',
      'bayo@example.com',
      'femi@example.com',
    ]);
  });

  it("protects the last admin and an admin's own account", async () => {
    const list = (await http.get('/staff').set('Authorization', ada)).body;
    const adaId = list.find(
      (s: { email: string }) => s.email === 'ada@fitnessgym.test',
    ).id;
    await http
      .patch(`/staff/${adaId}/role`)
      .set('Authorization', ada)
      .send({ role: 'staff' })
      .expect(422);
    await http
      .post(`/staff/${adaId}/deactivate`)
      .set('Authorization', ada)
      .expect(422);
  });

  it('resets a password and removes or restores access', async () => {
    const femiId = (
      await http.get('/staff').set('Authorization', ada)
    ).body.find((s: { email: string }) => s.email === 'femi@example.com').id;
    const femi = await login(app, 'femi@example.com', 'femi-own-pass');

    const reset = await http
      .post(`/staff/${femiId}/reset-password`)
      .set('Authorization', ada)
      .expect(200);
    await http.get('/me').set('Authorization', femi).expect(401);
    const again = await login(
      app,
      'femi@example.com',
      reset.body.temporaryPassword,
    );

    const off = await http
      .post(`/staff/${femiId}/deactivate`)
      .set('Authorization', ada)
      .expect(200);
    expect(off.body).toMatchObject({
      status: 'disabled',
      deactivatedBy: { name: 'Ada Admin' },
      deactivatedAt: expect.any(String),
    });
    await http.get('/me').set('Authorization', again).expect(401);
    await http
      .post('/auth/login')
      .send({
        email: 'femi@example.com',
        password: reset.body.temporaryPassword,
      })
      .expect(401);

    await http
      .post(`/staff/${femiId}/reactivate`)
      .set('Authorization', ada)
      .expect(200);
    await login(app, 'femi@example.com', reset.body.temporaryPassword);
  });
});
