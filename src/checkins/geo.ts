const EARTH_RADIUS_M = 6_371_000;
const rad = (deg: number) => (deg * Math.PI) / 180;

export function distanceM(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

export const MAX_ACCURACY_M = 150;
export const MAX_ACCURACY_ALLOWANCE_M = 50;

export type LocationVerdict = 'ok' | 'too_far' | 'location_unreliable';

export function checkLocation(
  distance: number,
  accuracy: number,
  radius: number,
): LocationVerdict {
  if (accuracy > MAX_ACCURACY_M) return 'location_unreliable';
  if (distance > radius + Math.min(accuracy, MAX_ACCURACY_ALLOWANCE_M))
    return 'too_far';
  return 'ok';
}
