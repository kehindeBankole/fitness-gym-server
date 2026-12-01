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

const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
const USER_AGENT =
  'FitnessGymAPI/1.0 (+https://github.com/kehindeBankole/fitness-gym-server)';
const MIN_INTERVAL_MS = 1100;

@Injectable()
export class PlacesService {
  private readonly logger = new Logger(PlacesService.name);
  private readonly cache = new Map<string, { at: number; places: Place[] }>();
  private lastCall = 0;

  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  // Nominatim's usage policy: at most one request per second, with an identifying User-Agent.
  async search(
    query: string,
    near?: { lat: number; lng: number },
  ): Promise<Place[]> {
    const key = `${query.toLowerCase()}|${near?.lat ?? ''}|${near?.lng ?? ''}`;
    const cached = this.cache.get(key);
    if (cached && Date.now() - cached.at < 86_400_000) return cached.places;

    const wait = this.lastCall + MIN_INTERVAL_MS - Date.now();
    this.lastCall = Date.now() + Math.max(0, wait);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));

    const url = new URL(NOMINATIM);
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

    let results: NominatimResult[];
    try {
      const res = await this.fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) throw new Error(`status ${res.status}`);
      results = (await res.json()) as NominatimResult[];
    } catch (error) {
      this.logger.warn(
        `Place search failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw new ServiceUnavailableException(
        'Place search is unavailable right now. Type the address instead.',
      );
    }

    const places = results.map((r) => ({
      name: r.name || r.display_name.split(',')[0],
      address: r.display_name,
      lat: Number(r.lat),
      lng: Number(r.lon),
    }));
    this.cache.set(key, { at: Date.now(), places });
    return places;
  }
}
