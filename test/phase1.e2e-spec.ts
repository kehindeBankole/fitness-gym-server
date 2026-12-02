import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, periodEnd, today } from '../src/common/dates.js';
import {
  createApp,
  createStaffUser,
  login,
  resetDatabase,
  sessionCookie,
} from './helpers.js';

const ADMIN = { email: 'ada@fitnessgym.test', password: 'admin-pass-1' };
const STAFF = { email: 'sam@fitnessgym.test', password: 'staff-pass-1' };
const day = () => today('Africa/Lagos');

const member = (overrides: Record<string, unknown> = {}) => ({
  email: 'Tola@Example.com',
  password: 'member-pass-1',
  firstName: 'Tola',
  lastName: 'Ade',
  phone: '+2348012345678',
  consent: true,
  ...overrides,
});

describe('Phase 1: auth, plans, members, memberships', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: string;
  let staff: string;
  let monthly: { id: string };
  let archivedId: string;
  let quarterly: { id: string };

  beforeAll(async () => {
    const db = await resetDatabase();
    await db.$client.end();
    await createStaffUser('admin', ADMIN.email, ADMIN.password);
    await createStaffUser('staff', STAFF.email, STAFF.password);
    app = await createApp();
    http = request(app.getHttpServer());
    admin = await login(app, ADMIN.email, ADMIN.password);
    staff = await login(app, STAFF.email, STAFF.password);
  });

  afterAll(() => app.close());

  it('serves health without a session and refuses anonymous API calls', async () => {
    await http.get('/health').expect(200, { status: 'ok' });
    await http.get('/me').expect(401);
    await http.get('/members').expect(401);
  });

  it('lets only admins create plans, and lists active ones publicly', async () => {
    const plan = {
      name: 'Monthly',
      durationValue: 1,
      durationUnit: 'month',
      priceMinor: 2_500_000,
    };
    await http
      .post('/plans')
      .set('Authorization', staff)
      .send(plan)
      .expect(403);
    monthly = (
      await http
        .post('/plans')
        .set('Authorization', admin)
        .send(plan)
        .expect(201)
    ).body;
    quarterly = (
      await http
        .post('/plans')
        .set('Authorization', admin)
        .send({
          ...plan,
          name: 'Quarterly',
          durationValue: 3,
          priceMinor: 6_500_000,
        })
        .expect(201)
    ).body;
    const archived = (
      await http
        .post('/plans')
        .set('Authorization', admin)
        .send({ ...plan, name: 'Old', isActive: false })
        .expect(201)
    ).body;

    const list = await http.get('/plans').expect(200);
    expect(list.body.map((p: { name: string }) => p.name)).toEqual([
      'Monthly',
      'Quarterly',
    ]);
    await http.get('/plans?includeArchived=true').expect(401);
    const all = await http
      .get('/plans?includeArchived=true')
      .set('Authorization', admin)
      .expect(200);
    expect(all.body).toHaveLength(3);

    archivedId = archived.id;
  });

  let memberCookie: string;
  let membershipId: string;
  let memberId: string;

  it('signs a member up with no plan and lets them straight in', async () => {
    await http
      .post('/auth/signup')
      .send(member({ consent: false }))
      .expect(400);
    await http
      .post('/auth/signup')
      .send(member({ password: 'short' }))
      .expect(400);

    const res = await http.post('/auth/signup').send(member()).expect(201);
    expect(res.body.user).toMatchObject({
      email: 'tola@example.com',
      role: 'member',
    });
    memberCookie = sessionCookie(res);

    const me = await http
      .get('/me')
      .set('Authorization', memberCookie)
      .expect(200);
    expect(me.body.member).toMatchObject({
      memberNo: 'FG-000001',
      status: 'no_plan',
      currentMembership: null,
    });
    memberId = me.body.member.id;

    const noPlan = await http
      .get('/members?status=no_plan')
      .set('Authorization', staff)
      .expect(200);
    expect(noPlan.body.items).toEqual([
      expect.objectContaining({ id: memberId, status: 'no_plan' }),
    ]);

    await http.post('/auth/signup').send(member()).expect(409);
  });

  it('lets the member pick a plan after sign-up, and change it while pending', async () => {
    const request = (planId: string) =>
      http
        .post('/me/membership-request')
        .set('Authorization', memberCookie)
        .send({ planId });
    await request(archivedId).expect(422);
    await http
      .post('/me/membership-request')
      .set('Authorization', staff)
      .send({ planId: monthly.id })
      .expect(403);

    const first = await request(quarterly.id).expect(200);
    expect(first.body).toMatchObject({
      status: 'pending',
      currentMembership: { status: 'pending', planName: 'Quarterly' },
    });
    const changed = await request(monthly.id).expect(200);
    expect(changed.body.memberships).toHaveLength(1);
    expect(changed.body.currentMembership).toMatchObject({
      status: 'pending',
      planName: 'Monthly',
    });
    membershipId = changed.body.currentMembership.id;
  });

  it('keeps members out of staff and admin routes', async () => {
    await http.get('/members').set('Authorization', memberCookie).expect(403);
    await http
      .post(`/memberships/${membershipId}/approve`)
      .set('Authorization', memberCookie)
      .send({ planId: monthly.id, startsAt: day() })
      .expect(403);
  });

  it('lets staff search and filter members, but only admins approve', async () => {
    const pending = await http
      .get('/members?status=pending')
      .set('Authorization', staff)
      .expect(200);
    expect(pending.body.total).toBe(1);
    expect(pending.body.items[0]).toMatchObject({
      memberNo: 'FG-000001',
      membership: {
        status: 'pending',
        planId: monthly.id,
        requestedAt: expect.any(String),
      },
    });
    for (const q of ['tola ade', 'EXAMPLE.com', '8012345', 'FG-000001']) {
      const found = await http
        .get(`/members?q=${encodeURIComponent(q)}`)
        .set('Authorization', staff)
        .expect(200);
      expect(found.body.total).toBe(1);
    }
    await http
      .get('/members?q=nobody')
      .set('Authorization', staff)
      .expect(200, { items: [], page: 1, pageSize: 25, total: 0 });
    await http
      .post(`/memberships/${membershipId}/approve`)
      .set('Authorization', staff)
      .send({ planId: monthly.id, startsAt: day() })
      .expect(403);
  });

  it('previews then approves a registration, copying the plan name and price', async () => {
    const startsAt = day();
    const expectedEnd = periodEnd(startsAt, 1, 'month');
    const preview = await http
      .post(`/memberships/${membershipId}/approve?dryRun=true`)
      .set('Authorization', admin)
      .send({ planId: monthly.id, startsAt })
      .expect(200);
    expect(preview.body).toEqual({
      newStartsAt: startsAt,
      newEndsAt: expectedEnd,
    });
    const still = await http
      .get(`/members/${memberId}`)
      .set('Authorization', admin)
      .expect(200);
    expect(still.body.currentMembership.status).toBe('pending');

    const unpaid = await http
      .post(`/memberships/${membershipId}/approve`)
      .set('Authorization', admin)
      .send({ planId: monthly.id, startsAt })
      .expect(422);
    expect(unpaid.body.code).toBe('payment_required');
    await http
      .post(`/memberships/${membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'cash' })
      .expect(201);
    await http
      .post(`/memberships/${membershipId}/approve`)
      .set('Authorization', admin)
      .send({ planId: monthly.id, startsAt })
      .expect(200);
    await http
      .post(`/memberships/${membershipId}/approve`)
      .set('Authorization', admin)
      .send({ planId: monthly.id, startsAt })
      .expect(422);

    await http
      .patch(`/plans/${monthly.id}`)
      .set('Authorization', admin)
      .send({ name: 'Monthly Plus' })
      .expect(200);
    const detail = await http
      .get(`/members/${memberId}`)
      .set('Authorization', staff)
      .expect(200);
    expect(detail.body.currentMembership).toMatchObject({
      status: 'active',
      planName: 'Monthly',
      priceMinor: 2_500_000,
      startsAt,
      endsAt: expectedEnd,
      approvedBy: { name: 'Ada Admin' },
    });
    const active = await http
      .get('/members?status=active')
      .set('Authorization', staff)
      .expect(200);
    expect(active.body.total).toBe(1);

    await http
      .post('/me/membership-request')
      .set('Authorization', memberCookie)
      .send({ planId: quarterly.id })
      .expect(409);
  });

  it('freezes with a server-side preview, then unfreezes', async () => {
    const until = addDays(day(), 10);
    const before = (
      await http.get(`/members/${memberId}`).set('Authorization', admin)
    ).body.currentMembership;
    const preview = await http
      .post(`/memberships/${membershipId}/freeze?dryRun=true`)
      .set('Authorization', admin)
      .send({ until })
      .expect(200);
    expect(preview.body).toEqual({
      newEndsAt: addDays(before.endsAt, 10),
      daysAdded: 10,
    });

    await http
      .post(`/memberships/${membershipId}/freeze`)
      .set('Authorization', admin)
      .send({ until: day() })
      .expect(422);
    await http
      .post(`/memberships/${membershipId}/freeze`)
      .set('Authorization', admin)
      .send({ until })
      .expect(200);
    const frozen = await http
      .get('/members?status=frozen')
      .set('Authorization', staff)
      .expect(200);
    expect(frozen.body.total).toBe(1);

    const res = await http
      .post(`/memberships/${membershipId}/unfreeze`)
      .set('Authorization', admin)
      .expect(200);
    expect(res.body).toMatchObject({
      status: 'active',
      endsAt: before.endsAt,
      frozenDays: 0,
    });
  });

  it('previews a plan change; real changes and cancellation keep history', async () => {
    const startsAt = addDays(day(), 5);
    const preview = await http
      .post(`/memberships/${membershipId}/change-plan?dryRun=true`)
      .set('Authorization', admin)
      .send({ planId: quarterly.id, startsAt })
      .expect(200);
    expect(preview.body).toEqual({
      currentEndsAt: addDays(startsAt, -1),
      newStartsAt: startsAt,
      newEndsAt: periodEnd(startsAt, 3, 'month'),
    });

    const noPayment = await http
      .post(`/memberships/${membershipId}/change-plan`)
      .set('Authorization', admin)
      .send({ planId: quarterly.id, startsAt })
      .expect(400);
    expect(noPayment.body.errors[0].field).toBe('payment');
    const next = await http
      .post(`/memberships/${membershipId}/change-plan`)
      .set('Authorization', admin)
      .send({ planId: quarterly.id, startsAt, payment: { method: 'transfer' } })
      .expect(200);
    expect(next.body.paymentId).toEqual(expect.any(String));
    const detail = await http
      .get(`/members/${memberId}`)
      .set('Authorization', admin)
      .expect(200);
    expect(detail.body.memberships).toHaveLength(2);
    expect(detail.body.currentMembership).toMatchObject({
      id: next.body.id,
      planName: 'Quarterly',
    });

    await http
      .post(`/memberships/${next.body.id}/cancel`)
      .set('Authorization', admin)
      .send({ reason: 'bored' })
      .expect(400);
    const cancelled = await http
      .post(`/memberships/${next.body.id}/cancel`)
      .set('Authorization', admin)
      .send({ reason: 'moved_away', details: 'Relocating to Abuja' })
      .expect(200);
    expect(cancelled.body).toMatchObject({
      status: 'cancelled',
      cancelReason: 'moved_away',
    });
  });

  it('registers a walk-in, rejects it with a reason, and keeps append-only notes', async () => {
    const created = await http
      .post('/members')
      .set('Authorization', staff)
      .send({
        email: 'walkin@example.com',
        firstName: 'Kemi',
        lastName: 'Bello',
        phone: '+2348011111111',
        planId: monthly.id,
      })
      .expect(201);
    expect(created.body).toMatchObject({
      memberNo: expect.stringMatching(/^FG-\d{6}$/),
      hasPassword: false,
    });

    const pendingId = created.body.currentMembership.id;
    await http
      .post(`/memberships/${pendingId}/reject`)
      .set('Authorization', admin)
      .send({ reason: '' })
      .expect(400);
    await http
      .post(`/memberships/${pendingId}/reject`)
      .set('Authorization', admin)
      .send({ reason: 'Payment not received at the desk.' })
      .expect(200);
    const rejected = await http
      .get('/members?status=rejected')
      .set('Authorization', staff)
      .expect(200);
    expect(rejected.body.items[0].firstName).toBe('Kemi');

    const detail = await http
      .get(`/members/${created.body.id}`)
      .set('Authorization', staff)
      .expect(200);
    expect(detail.body).toMatchObject({
      status: 'rejected',
      currentMembership: {
        rejectedReason: 'Payment not received at the desk.',
      },
    });
    const counts = await http
      .get('/members/status-counts')
      .set('Authorization', staff)
      .expect(200);
    expect(counts.body).toMatchObject({ all: 2, rejected: 1, no_plan: 0 });
    await http
      .get('/members/status-counts')
      .set('Authorization', memberCookie)
      .expect(403);

    const added = await http
      .post(`/members/${created.body.id}/notes`)
      .set('Authorization', staff)
      .send({ body: 'Prefers mornings.' })
      .expect(201);
    expect(added.body.author.name).toBe('Sam Staff');
    const notes = await http
      .get(`/members/${created.body.id}/notes`)
      .set('Authorization', admin)
      .expect(200);
    expect(notes.body).toEqual([
      expect.objectContaining({
        body: 'Prefers mornings.',
        author: expect.objectContaining({ name: 'Sam Staff' }),
      }),
    ]);
  });

  it('lets a member edit their details but not their email', async () => {
    const res = await http
      .patch('/me')
      .set('Authorization', memberCookie)
      .send({ phone: '+2348000000000', email: 'new@example.com' })
      .expect(200);
    expect(res.body).toMatchObject({
      phone: '+2348000000000',
      email: 'tola@example.com',
    });
  });

  it('changes the password and signs out every other device', async () => {
    const second = await login(app, 'tola@example.com', 'member-pass-1');
    await http
      .post('/me/password')
      .set('Authorization', memberCookie)
      .send({ currentPassword: 'wrong-password', newPassword: 'member-pass-2' })
      .expect(403);
    await http
      .post('/me/password')
      .set('Authorization', memberCookie)
      .send({ currentPassword: 'member-pass-1', newPassword: 'member-pass-2' })
      .expect(204);

    await http.get('/me').set('Authorization', second).expect(401);
    await http.get('/me').set('Authorization', memberCookie).expect(200);
    await http
      .post('/auth/login')
      .send({ email: 'tola@example.com', password: 'member-pass-1' })
      .expect(401);

    await http
      .post('/auth/logout')
      .set('Authorization', memberCookie)
      .expect(204);
    await http.get('/me').set('Authorization', memberCookie).expect(401);
  });

  it('accepts the token from any web origin and rejects bad tokens', async () => {
    await http
      .post(`/members/${memberId}/notes`)
      .set('Authorization', staff)
      .set('Origin', 'https://fitness-gym-admin.pages.dev')
      .send({ body: 'from a preview deploy' })
      .expect(201);
    await http
      .get('/me')
      .set('Authorization', 'Bearer not-a-real-token')
      .expect(401);
    await http
      .get('/me')
      .set('Authorization', staff.replace('Bearer ', 'Basic '))
      .expect(401);
  });
});
