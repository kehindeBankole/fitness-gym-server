import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { addDays, today } from '../src/common/dates.js';
import {
  createApp,
  createStaffUser,
  login,
  resetDatabase,
  sessionCookie,
} from './helpers.js';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

describe('Payments', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: string;
  let staff: string;
  let planId: string;
  let otherPlanId: string;

  async function pendingMember(email: string, plan = planId) {
    const res = await http
      .post('/auth/signup')
      .send({
        email,
        password: 'member-pass-1',
        firstName: 'Ife',
        lastName: email.split('@')[0],
        phone: '+2348055555555',
        consent: true,
      })
      .expect(201);
    const cookie = sessionCookie(res);
    const req = await http
      .post('/me/membership-request')
      .set('Authorization', cookie)
      .send({ planId: plan })
      .expect(200);
    return {
      cookie,
      id: res.body.user.id as string,
      membershipId: req.body.currentMembership.id as string,
    };
  }

  beforeAll(async () => {
    const db = await resetDatabase();
    await db.$client.end();
    await createStaffUser('admin', 'ada@fitnessgym.test', 'admin-pass-1');
    await createStaffUser('staff', 'sam@fitnessgym.test', 'staff-pass-1');
    app = await createApp();
    http = request(app.getHttpServer());
    admin = await login(app, 'ada@fitnessgym.test', 'admin-pass-1');
    staff = await login(app, 'sam@fitnessgym.test', 'staff-pass-1');
    const plan = (body: object) =>
      http.post('/plans').set('Authorization', admin).send(body).expect(201);
    planId = (
      await plan({
        name: 'Monthly',
        durationValue: 1,
        durationUnit: 'month',
        priceMinor: 2_500_000,
      })
    ).body.id;
    otherPlanId = (
      await plan({
        name: 'Weekly',
        durationValue: 1,
        durationUnit: 'week',
        priceMinor: 800_000,
      })
    ).body.id;
  });

  afterAll(() => app.close());

  it('lets staff record the full plan price, once per membership', async () => {
    const m = await pendingMember('tobi@example.com');
    await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', m.cookie)
      .send({ method: 'cash' })
      .expect(403);
    await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'cheque' })
      .expect(400);
    const future = await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'cash', paidOn: addDays(today('Africa/Lagos'), 1) })
      .expect(400);
    expect(future.body.errors[0]).toMatchObject({
      field: 'paidOn',
      code: 'future_date',
    });

    const paid = await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({
        method: 'transfer',
        reference: 'GTB-12345',
        note: 'Paid by sister',
      })
      .expect(201);
    expect(paid.body).toMatchObject({
      membershipId: m.membershipId,
      member: { id: m.id, memberNo: expect.stringMatching(/^FG-\d{6}$/) },
      planName: 'Monthly',
      amountMinor: 2_500_000,
      currency: 'NGN',
      method: 'transfer',
      paidOn: today('Africa/Lagos'),
      reference: 'GTB-12345',
      evidence: null,
      recordedBy: { name: 'Sam Staff' },
      voided: null,
    });

    const twice = await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', admin)
      .send({ method: 'cash' })
      .expect(422);
    expect(twice.body.code).toBe('already_paid');
  });

  it('stores optional evidence: screenshots and PDFs only', async () => {
    const m = await pendingMember('kemi@example.com');
    const paid = await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'pos' })
      .expect(201);
    await http
      .post(`/payments/${paid.body.id}/evidence`)
      .set('Authorization', staff)
      .attach('evidence', Buffer.from('not a file'), 'x.txt')
      .expect(422);
    const png = await http
      .post(`/payments/${paid.body.id}/evidence`)
      .set('Authorization', staff)
      .attach('evidence', PNG, 'receipt.png')
      .expect(200);
    expect(png.body.evidence).toMatchObject({
      url: expect.any(String),
      contentType: 'image/png',
    });
    const pdf = await http
      .post(`/payments/${paid.body.id}/evidence`)
      .set('Authorization', staff)
      .attach('evidence', Buffer.from('%PDF-1.4\n%%EOF'), 'receipt.pdf')
      .expect(200);
    expect(pdf.body.evidence.contentType).toBe('application/pdf');
  });

  it('blocks approval until paid, and when the paid amount is for another plan', async () => {
    const m = await pendingMember('femi@example.com');
    const startsAt = today('Africa/Lagos');
    await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'cash' })
      .expect(201);
    const mismatch = await http
      .post(`/memberships/${m.membershipId}/approve`)
      .set('Authorization', admin)
      .send({ planId: otherPlanId, startsAt })
      .expect(422);
    expect(mismatch.body.code).toBe('payment_amount_mismatch');
    await http
      .post(`/memberships/${m.membershipId}/approve`)
      .set('Authorization', admin)
      .send({ planId, startsAt })
      .expect(200);

    const detail = await http
      .get(`/members/${m.id}`)
      .set('Authorization', staff)
      .expect(200);
    expect(detail.body.currentMembership.paymentId).toBe(
      detail.body.payments[0].id,
    );
  });

  it('lets only admins void, with a reason, and then allows a new record', async () => {
    const m = await pendingMember('bayo@example.com');
    const paid = await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'cash' })
      .expect(201);
    await http
      .post(`/payments/${paid.body.id}/void`)
      .set('Authorization', staff)
      .send({ reason: 'Wrong member' })
      .expect(403);
    await http
      .post(`/payments/${paid.body.id}/void`)
      .set('Authorization', admin)
      .send({})
      .expect(400);
    const voided = await http
      .post(`/payments/${paid.body.id}/void`)
      .set('Authorization', admin)
      .send({ reason: 'Wrong member' })
      .expect(200);
    expect(voided.body.voided).toMatchObject({
      by: { name: 'Ada Admin' },
      reason: 'Wrong member',
    });
    await http
      .post(`/payments/${paid.body.id}/void`)
      .set('Authorization', admin)
      .send({ reason: 'again' })
      .expect(422);
    await http
      .post(`/payments/${paid.body.id}/evidence`)
      .set('Authorization', staff)
      .attach('evidence', PNG, 'receipt.png')
      .expect(422);
    const unpaid = await http
      .post(`/memberships/${m.membershipId}/approve`)
      .set('Authorization', admin)
      .send({ planId, startsAt: today('Africa/Lagos') })
      .expect(422);
    expect(unpaid.body.code).toBe('payment_required');
    await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'cash' })
      .expect(201);
  });

  it('shows members only their own, live payments, without staff-only fields', async () => {
    const m = await pendingMember('ada.member@example.com');
    const first = await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'cash', note: 'Staff-only note' })
      .expect(201);
    await http
      .post(`/payments/${first.body.id}/void`)
      .set('Authorization', admin)
      .send({ reason: 'Counted twice' })
      .expect(200);
    const live = await http
      .post(`/memberships/${m.membershipId}/payment`)
      .set('Authorization', staff)
      .send({ method: 'transfer', reference: 'REF-1', note: 'Staff-only note' })
      .expect(201);
    await http
      .post(`/payments/${live.body.id}/evidence`)
      .set('Authorization', staff)
      .attach('evidence', PNG, 'receipt.png')
      .expect(200);

    const mine = await http
      .get('/me/payments')
      .set('Authorization', m.cookie)
      .expect(200);
    expect(mine.body).toEqual([
      {
        id: live.body.id,
        membershipId: m.membershipId,
        planName: 'Monthly',
        amountMinor: 2_500_000,
        currency: 'NGN',
        method: 'transfer',
        paidOn: today('Africa/Lagos'),
        reference: 'REF-1',
        voided: false,
      },
      expect.objectContaining({ id: first.body.id, voided: true }),
    ]);
    expect(Object.keys(mine.body[1])).not.toContain('voidReason');
    const me = await http.get('/me').set('Authorization', m.cookie).expect(200);
    expect(me.body.member.payments).toBeUndefined();
    await http.get('/me/payments').set('Authorization', staff).expect(403);
    await http.get('/payments').set('Authorization', m.cookie).expect(403);

    await http
      .post(`/payments/${live.body.id}/void`)
      .set('Authorization', admin)
      .send({ reason: 'cleanup' })
      .expect(200);
  });

  it('lists payments with filters and totals that leave out voided ones', async () => {
    const all = await http
      .get('/payments')
      .set('Authorization', staff)
      .expect(200);
    expect(all.body.total).toBe(7);
    expect(all.body.totals).toMatchObject({
      count: 4,
      amountMinor: 4 * 2_500_000,
    });
    expect(all.body.totals.byMethod).toEqual([
      { method: 'cash', count: 2, amountMinor: 5_000_000 },
      { method: 'transfer', count: 1, amountMinor: 2_500_000 },
      { method: 'pos', count: 1, amountMinor: 2_500_000 },
    ]);
    const pos = await http
      .get(`/payments?method=pos&from=${today('Africa/Lagos')}`)
      .set('Authorization', staff)
      .expect(200);
    expect(pos.body.items).toHaveLength(1);
    const none = await http
      .get(`/payments?to=${addDays(today('Africa/Lagos'), -1)}`)
      .set('Authorization', staff)
      .expect(200);
    expect(none.body.total).toBe(0);

    const byName = await http
      .get('/payments?q=ife%20kemi')
      .set('Authorization', staff)
      .expect(200);
    expect(byName.body.items).toHaveLength(1);
    expect(byName.body.totals.amountMinor).toBe(2_500_000);
    const memberNo = byName.body.items[0].member.memberNo.toLowerCase();
    const byNo = await http
      .get(`/payments?q=${memberNo}&method=pos`)
      .set('Authorization', staff)
      .expect(200);
    expect(byNo.body.total).toBe(1);
    const byEmail = await http
      .get('/payments?q=BAYO@EXAMPLE')
      .set('Authorization', staff)
      .expect(200);
    expect(byEmail.body.total).toBe(2);
    expect(byEmail.body.totals.count).toBe(1);
    const noMatch = await http
      .get('/payments?q=100%25')
      .set('Authorization', staff)
      .expect(200);
    expect(noMatch.body.total).toBe(0);
  });
});
