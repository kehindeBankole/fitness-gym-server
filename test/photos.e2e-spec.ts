import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import {
  createApp,
  createStaffUser,
  login,
  resetDatabase,
  sessionCookie,
} from './helpers.js';

async function phonePhoto(): Promise<Buffer> {
  return sharp({
    create: { width: 1200, height: 800, channels: 3, background: '#c6f432' },
  })
    .jpeg()
    .withExif({
      IFD0: { Make: 'TestPhone' },
      IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '6/1 27/1 0/1' },
    })
    .toBuffer();
}

const pathOf = (url: string) => {
  const u = new URL(url);
  return u.pathname + u.search;
};

describe('Member photos', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let staff: string;
  let member: string;
  let memberId: string;

  beforeAll(async () => {
    const db = await resetDatabase();
    await db.$client.end();
    await createStaffUser('staff', 'sam@fitnessgym.test', 'staff-pass-1');
    app = await createApp();
    http = request(app.getHttpServer());
    staff = await login(app, 'sam@fitnessgym.test', 'staff-pass-1');
    const res = await http
      .post('/auth/signup')
      .send({
        email: 'ife@example.com',
        password: 'member-pass-1',
        firstName: 'Ife',
        lastName: 'Ola',
        phone: '+2348022222222',
        consent: true,
      })
      .expect(201);
    member = sessionCookie(res);
    memberId = res.body.user.id;
  });

  afterAll(() => app.close());

  it('stores a square, metadata-free WebP and returns a working signed link', async () => {
    const res = await http
      .post('/me/photo')
      .set('Authorization', member)
      .attach('photo', await phonePhoto(), 'me.jpg')
      .expect(200);
    expect(res.body.photoUrl).toMatch(/^http:\/\/localhost:3001\/files\?/);

    const file = await http
      .get(pathOf(res.body.photoUrl))
      .buffer(true)
      .expect(200);
    expect(file.headers['content-type']).toBe('image/webp');
    const meta = await sharp(file.body as Buffer).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 512, height: 512 });
    expect(meta.exif).toBeUndefined();

    const me = await http.get('/me').set('Authorization', member).expect(200);
    expect(me.body.member.photoUrl).toMatch(
      /^http:\/\/localhost:3001\/files\?/,
    );
  });

  it('replaces the old photo, and the old link stops working', async () => {
    const before = (await http.get('/me').set('Authorization', member)).body
      .member.photoUrl;
    await http
      .post('/me/photo')
      .set('Authorization', member)
      .attach('photo', await phonePhoto(), 'new.jpg')
      .expect(200);
    await http.get(pathOf(before)).expect(404);
  });

  it('refuses links that were tampered with', async () => {
    const url = (await http.get('/me').set('Authorization', member)).body.member
      .photoUrl as string;
    await http
      .get(pathOf(url).replace(/signature=[^&]+/, 'signature=forged'))
      .expect(403);
  });

  it('rejects files that are not photos, and missing files', async () => {
    await http
      .post('/me/photo')
      .set('Authorization', member)
      .attach('photo', Buffer.from('%PDF-1.7 not an image'), 'doc.pdf')
      .expect(422);
    await http
      .post('/me/photo')
      .set('Authorization', member)
      .field('nothing', 'here')
      .expect(400);
  });

  it("lets staff set a walk-in photo; members cannot set anyone else's", async () => {
    const res = await http
      .post(`/members/${memberId}/photo`)
      .set('Authorization', staff)
      .attach('photo', await phonePhoto(), 'desk.jpg')
      .expect(200);
    expect(res.body.photoUrl).toBeTruthy();
    const list = await http
      .get('/members')
      .set('Authorization', staff)
      .expect(200);
    expect(list.body.items[0].photoUrl).toMatch(
      /^http:\/\/localhost:3001\/files\?/,
    );

    await http
      .post(`/members/${memberId}/photo`)
      .set('Authorization', member)
      .attach('photo', await phonePhoto(), 'x.jpg')
      .expect(403);
    await http
      .post('/me/photo')
      .attach('photo', await phonePhoto(), 'x.jpg')
      .expect(401);
  });
});
