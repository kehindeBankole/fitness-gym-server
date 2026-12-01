import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';

export interface Place {
  name: string;
  address: string;
  lat: number;
  lng: number;
}

interface NominatimResult {
  name?: string;
  display_name: string;
  lat: string;
  lon: string;
}

const NOMINATIM = 'https://nominatim.openstreetmap.org';
const USER_AGENT =
  'FitnessGymAPI/1.0 (+https://github.com/kehindeBankole/fitness-gym-server)';
const MIN_INTERVAL_MS = 1100;

function toPlace(r: NominatimResult): Place {
  return {
    name: r.name || r.display_name.split(',')[0],
    address: r.display_name,
    lat: Number(r.lat),
    lng: Number(r.lon),
  };
}

@Injectable()
export class PlacesService {
  private readonly logger = new Logger(PlacesService.name);
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  private lastCall = 0;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async search(
    query: string,
    near?: { lat: number; lng: number },
  ): Promise<Place[]> {
    const url = new URL(`${NOMINATIM}/search`);
    url.search = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      limit: '5',
      countrycodes: 'ng',
    }).toString();
    if (near) {
      const d = 0.5;
      url.searchParams.set(
        'viewbox',
        `${near.lng - d},${near.lat + d},${near.lng + d},${near.lat - d}`,
      );
    }
    const results = await this.request<NominatimResult[]>(
      url,
      `search|${query.toLowerCase()}|${near?.lat ?? ''}|${near?.lng ?? ''}`,
    );
    return results.map(toPlace);
  }

  async reverse(lat: number, lng: number): Promise<Place | null> {
    const url = new URL(`${NOMINATIM}/reverse`);
    url.search = new URLSearchParams({
      lat: String(lat),
      lon: String(lng),
      format: 'jsonv2',
      zoom: '18',
    }).toString();
    const result = await this.request<NominatimResult & { error?: string }>(
      url,
      `reverse|${lat.toFixed(5)}|${lng.toFixed(5)}`,
    );
    return result.error ? null : { ...toPlace(result), lat, lng };
  }

  // Nominatim's usage policy: at most one request per second, with an identifying User-Agent.
  private async request<T>(url: URL, cacheKey: string): Promise<T> {
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.at < 86_400_000) return cached.value as T;

    const wait = this.lastCall + MIN_INTERVAL_MS - Date.now();
    this.lastCall = Date.now() + Math.max(0, wait);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));

    try {
      const res = await this.fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const value = (await res.json()) as T;
      this.cache.set(cacheKey, { at: Date.now(), value });
      return value;
    } catch (error) {
      this.logger.warn(
        `Place lookup failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException(
        'Place search is unavailable right now. Type the address instead.',
      );
    }
  }
}
