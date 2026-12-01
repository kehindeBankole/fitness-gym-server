import { createHmac, timingSafeEqual } from 'node:crypto';

function sign(secret: string, gymId: string, version: number): string {
  return createHmac('sha256', secret)
    .update(`${gymId}|${version}`)
    .digest()
    .subarray(0, 16)
    .toString('base64url');
}

export function makeDoorCode(
  secret: string,
  gymId: string,
  version: number,
): string {
  return `v1.${gymId}.${version}.${sign(secret, gymId, version)}`;
}

export function verifyDoorCode(
  secret: string,
  code: string,
  gymId: string,
  currentVersion: number,
): boolean {
  const parts = code.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  const [, id, versionText, signature] = parts;
  if (id !== gymId || versionText !== String(currentVersion)) return false;
  const expected = Buffer.from(sign(secret, gymId, currentVersion));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
