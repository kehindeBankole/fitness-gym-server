import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { today } from '../src/common/dates.js';
import {
  createApp,
  createStaffUser,
  login,
  resetDatabase,
  sessionCookie,
} from './helpers.js';

const GYM = { lat: 6.4474, lng: 3.4553 };
const AT_DOOR = { lat: 6.44745, lng: 3.45532, accuracyM: 12 };
const DOWN_THE_ROAD = { lat: 6.4504, lng: 3.4553, accuracyM: 10 };
const POOR_GPS = { ...AT_DOOR, accuracyM: 400 };

describe('Phase 2: door check-in', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin: string;
  let staff: string;
  let code: string;
  let planId: string;

  async function newMember(email: string) {
    const res = await http
      .post('/auth/signup')
      .send({
        email,
        password: 'member-pass-1',
        firstName: 'Chi',
        lastName: email.split('@')[0],
        phone: '+2348033333333',
        consent: true,
      })
      .expect(201);
    return { cookie: sessionCookie(res), id: res.body.user.id as string };
  }

  async function activeMember(email: string) {
    const m = await newMember(email);
    const req = await http
      .post('/me/membership-request')
      .set('Authorization', m.cookie)
      .send({ planId })
      .expect(200);
    await http
      .post(`/memberships/${req.body.currentMembership.id}/payment`)
      .set('Authorization', staff)
      .send({ method: 'cash' })
      .expect(201);
    await http
      .post(`/memberships/${req.body.currentMembership.id}/approve`)
      .set('Authorization', admin)
      .send({ planId, startsAt: today('Africa/Lagos') })
      .expect(200);
    return m;
  }

  const scan = (cookie: string, where: object, doorCode = code) =>
    http
      .post('/check-ins')
      .set('Authorization', cookie)
      .send({ doorCode, ...where });

  beforeAll(async () => {
    const db = await resetDatabase();
    await db.$client.end();
    await createStaffUser('admin', 'ada@fitnessgym.test', 'admin-pass-1');
    await createStaffUser('staff', 'sam@fitnessgym.test', 'staff-pass-1');
    app = await createApp();
    http = request(app.getHttpServer());
    admin = await login(app, 'ada@fitnessgym.test', 'admin-pass-1');
    staff = await login(app, 'sam@fitnessgym.test', 'staff-pass-1');
    planId = (
      await http
        .post('/plans')
        .set('Authorization', admin)
        .send({
          name: 'Monthly',
          durationValue: 1,
          durationUnit: 'month',
          priceMinor: 2_500_000,
        })
        .expect(201)
    ).body.id;
  });

  afterAll(() => app.close());

  it('refuses check-in until the admin sets the gym location', async () => {
    const m = await activeMember('early@example.com');
    const gym = await http.get('/gym').set('Authorization', admin).expect(200);
    expect(gym.body).toMatchObject({
      name: 'Fitness Gym',
      checkInReady: false,
      radiusM: 100,
    });
    code = gym.body.doorCode.code;
    const notReady = await scan(m.cookie, AT_DOOR).expect(409);
    expect(notReady.body.code).toBe('check_in_not_ready');

    await http.patch('/gym').set('Authorization', staff).send(GYM).expect(403);
    await http
      .patch('/gym')
      .set('Authorization', admin)
      .send({ lat: GYM.lat })
      .expect(400);
    await http
      .patch('/gym')
      .set('Authorization', admin)
      .send({ ...GYM, radiusM: 20 })
      .expect(400);
    const unnamed = await http
      .patch('/gym')
      .set('Authorization', admin)
      .send(GYM)
      .expect(400);
    expect(unnamed.body.errors[0].field).toBe('locationName');
    const set = await http
      .patch('/gym')
      .set('Authorization', admin)
      .send({ ...GYM, locationName: 'Fitness Gym, Admiralty Way, Lekki' })
      .expect(200);
    expect(set.body).toMatchObject({
      checkInReady: true,
      locationName: 'Fitness Gym, Admiralty Way, Lekki',
    });

    const reset = await http
      .delete('/gym/location')
      .set('Authorization', admin)
      .expect(200);
    expect(reset.body).toMatchObject({
      checkInReady: false,
      lat: null,
      lng: null,
      locationName: null,
    });
    await http.delete('/gym/location').set('Authorization', staff).expect(403);
    await http
      .patch('/gym')
      .set('Authorization', admin)
      .send({ ...GYM, locationName: 'Fitness Gym, Admiralty Way, Lekki' })
      .expect(200);
    await http.get('/gym/info').expect(200, { name: 'Fitness Gym' });
  });

  it('serves the printable door QR as SVG and PNG, encoding a link to the member app', async () => {
    const json = await http
      .get('/gym/door-code')
      .set('Authorization', admin)
      .expect(200);
    expect(json.body.url).toBe(
      `http://localhost:3000/app/check-in?code=${encodeURIComponent(code)}`,
    );
    const svg = await http
      .get('/gym/door-code?format=svg')
      .set('Authorization', admin)
      .expect(200);
    expect(svg.headers['content-type']).toContain('image/svg+xml');
    const png = await http
      .get('/gym/door-code?format=png')
      .set('Authorization', admin)
      .buffer(true)
      .expect(200);
    expect((png.body as Buffer).subarray(1, 4).toString()).toBe('PNG');
    await http.get('/gym/door-code').set('Authorization', staff).expect(403);
  });

  it('grants an active member at the door, then flags a second scan as a duplicate', async () => {
    const m = await activeMember('tunde@example.com');
    const first = await scan(m.cookie, AT_DOOR).expect(200);
    expect(first.body).toMatchObject({
      result: 'granted',
      reason: null,
      member: { firstName: 'Chi', membershipEndsAt: expect.any(String) },
      location: { radiusM: 100, accuracyM: 12 },
    });
    expect(first.body.location.distanceM).toBeLessThan(10);

    const second = await scan(m.cookie, AT_DOOR).expect(200);
    expect(second.body).toMatchObject({
      result: 'duplicate',
      checkIn: { id: first.body.checkIn.id },
      previousCheckInAt: first.body.checkIn.at,
    });

    const mine = await http
      .get('/me/check-ins')
      .set('Authorization', m.cookie)
      .expect(200);
    expect(mine.body).toMatchObject({
      total: 1,
      stats: { visitsThisMonth: 1, totalVisits: 1 },
    });
  });

  it('refuses with the right reason: location, code, and membership state', async () => {
    const m = await activeMember('bola@example.com');
    const far = await scan(m.cookie, DOWN_THE_ROAD).expect(200);
    expect(far.body).toMatchObject({
      result: 'denied',
      reason: 'too_far',
      location: { radiusM: 100 },
    });
    expect(far.body.location.distanceM).toBeGreaterThan(300);
    expect((await scan(m.cookie, POOR_GPS).expect(200)).body).toMatchObject({
      result: 'denied',
      reason: 'location_unreliable',
    });
    expect(
      (await scan(m.cookie, AT_DOOR, 'v1.forged.1.AAAA').expect(200)).body,
    ).toMatchObject({
      result: 'invalid',
      reason: 'invalid_code',
      member: null,
    });

    const noPlan = await newMember('noplan@example.com');
    expect((await scan(noPlan.cookie, AT_DOOR).expect(200)).body).toMatchObject(
      { result: 'denied', reason: 'no_membership' },
    );
    await http
      .post('/me/membership-request')
      .set('Authorization', noPlan.cookie)
      .send({ planId })
      .expect(200);
    expect((await scan(noPlan.cookie, AT_DOOR).expect(200)).body).toMatchObject(
      { result: 'denied', reason: 'membership_pending' },
    );

    await scan(staff, AT_DOOR).expect(403);
    await http
      .post('/check-ins')
      .set('Authorization', m.cookie)
      .send({ doorCode: code, lat: 200, lng: 0, accuracyM: 5 })
      .expect(400);
  });

  it('voids the old printed code when the admin rotates it', async () => {
    const m = await activeMember('kola@example.com');
    const rotated = await http
      .post('/gym/door-code/rotate')
      .set('Authorization', admin)
      .expect(201);
    expect(rotated.body.version).toBe(2);
    expect(
      (await scan(m.cookie, AT_DOOR, code).expect(200)).body,
    ).toMatchObject({ result: 'invalid', reason: 'invalid_code' });
    code = rotated.body.code;
    expect((await scan(m.cookie, AT_DOOR).expect(200)).body.result).toBe(
      'granted',
    );
  });

  it('lets staff check a member in by hand, with a reason', async () => {
    const m = await activeMember('dayo@example.com');
    await http
      .post('/check-ins/manual')
      .set('Authorization', staff)
      .send({ memberId: m.id, manualReason: 'other' })
      .expect(400);
    await http
      .post('/check-ins/manual')
      .set('Authorization', m.cookie)
      .send({ memberId: m.id, manualReason: 'no_signal' })
      .expect(403);
    const res = await http
      .post('/check-ins/manual')
      .set('Authorization', staff)
      .send({
        memberId: m.id,
        manualReason: 'phone_unavailable',
        manualNote: 'Phone died',
      })
      .expect(200);
    expect(res.body).toMatchObject({
      result: 'granted',
      location: null,
      member: { lastName: 'dayo' },
    });

    const detail = await http
      .get(`/members/${m.id}`)
      .set('Authorization', staff)
      .expect(200);
    expect(detail.body.stats).toMatchObject({
      visitsThisMonth: 1,
      totalVisits: 1,
      lastVisitAt: expect.any(String),
    });
    expect(detail.body.checkIns[0]).toMatchObject({
      source: 'manual',
      manualReason: 'phone_unavailable',
      manualNote: 'Phone died',
    });
  });

  it('gives staff a Today feed of every attempt, and polls with since', async () => {
    const feed = await http
      .get('/check-ins?date=today')
      .set('Authorization', staff)
      .expect(200);
    expect(feed.body.total).toBeGreaterThanOrEqual(10);
    const manual = feed.body.items.find(
      (i: { source: string }) => i.source === 'manual',
    );
    expect(manual).toMatchObject({
      checkedInBy: 'Sam Staff',
      member: { firstName: 'Chi' },
    });
    expect(
      feed.body.items.some((i: { reason: string }) => i.reason === 'too_far'),
    ).toBe(true);

    const newest = feed.body.items[0].at;
    const empty = await http
      .get(`/check-ins?date=today&since=${encodeURIComponent(newest)}`)
      .set('Authorization', staff)
      .expect(200);
    expect(empty.body.items).toEqual([]);
    const denied = await http
      .get('/check-ins?result=denied')
      .set('Authorization', staff)
      .expect(200);
    expect(
      denied.body.items.every((i: { result: string }) => i.result === 'denied'),
    ).toBe(true);
  });
});
