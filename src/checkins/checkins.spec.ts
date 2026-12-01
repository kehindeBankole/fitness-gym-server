import { makeDoorCode, verifyDoorCode } from './door-code.js';
import { checkLocation, distanceM } from './geo.js';

const SECRET = 's'.repeat(32);
const GYM = '7f6d3c1e-0000-4000-8000-000000000001';

describe('door code', () => {
  const code = makeDoorCode(SECRET, GYM, 3);

  it('verifies a code for the current version', () => {
    expect(code).toMatch(/^v1\.[0-9a-f-]{36}\.3\.[A-Za-z0-9_-]{22}$/);
    expect(verifyDoorCode(SECRET, code, GYM, 3)).toBe(true);
  });

  it('rejects a voided version, another gym, another secret, or tampering', () => {
    expect(verifyDoorCode(SECRET, code, GYM, 4)).toBe(false);
    expect(verifyDoorCode(SECRET, code, GYM.replace('1', '2'), 3)).toBe(false);
    expect(verifyDoorCode('x'.repeat(32), code, GYM, 3)).toBe(false);
    expect(
      verifyDoorCode(
        SECRET,
        code.slice(0, -1) + (code.endsWith('A') ? 'B' : 'A'),
        GYM,
        3,
      ),
    ).toBe(false);
    expect(verifyDoorCode(SECRET, 'hello', GYM, 3)).toBe(false);
  });
});

describe('location', () => {
  const gym = { lat: 6.4474, lng: 3.4553 };
  const near = { lat: 6.4484, lng: 3.4553 };

  it('measures distance in metres', () => {
    expect(Math.round(distanceM(gym, near))).toBe(111);
    expect(distanceM(gym, gym)).toBe(0);
  });

  it('allows the radius plus some GPS error, and refuses poor readings', () => {
    expect(checkLocation(90, 10, 100)).toBe('ok');
    expect(checkLocation(140, 45, 100)).toBe('ok');
    expect(checkLocation(160, 80, 100)).toBe('too_far');
    expect(checkLocation(10, 151, 100)).toBe('location_unreliable');
  });
});
