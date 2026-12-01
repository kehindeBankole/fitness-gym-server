import { ServiceUnavailableException } from '@nestjs/common';
import { PlacesService } from './places.service.js';

const result = {
  name: 'Fitness Gym',
  display_name: 'Fitness Gym, Admiralty Way, Lekki Phase 1, Lagos, Nigeria',
  lat: '6.4474',
  lon: '3.4553',
};

describe('PlacesService', () => {
  it('maps results, sends an identifying User-Agent, limits to Nigeria, and caches', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify([result])));
    const places = new PlacesService(fetchMock as unknown as typeof fetch);

    expect(await places.search('fitness gym lekki')).toEqual([
      {
        name: 'Fitness Gym',
        address: result.display_name,
        lat: 6.4474,
        lng: 3.4553,
      },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('countrycodes=ng');
    expect(init.headers['User-Agent']).toMatch(/^FitnessGymAPI/);

    await places.search('Fitness Gym Lekki');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('turns coordinates into an address', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(result)));
    const places = new PlacesService(fetchMock as unknown as typeof fetch);
    expect(await places.reverse(6.44741, 3.45529)).toEqual({
      name: 'Fitness Gym',
      address: result.display_name,
      lat: 6.44741,
      lng: 3.45529,
    });
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/reverse?lat=6.44741',
    );
  });

  it('returns null when there is no address at that point', async () => {
    const places = new PlacesService(
      vi
        .fn()
        .mockResolvedValue(
          new Response(JSON.stringify({ error: 'Unable to geocode' })),
        ) as unknown as typeof fetch,
    );
    expect(await places.reverse(0, 0)).toBeNull();
  });

  it('reports the provider being down as 503', async () => {
    const places = new PlacesService(
      vi
        .fn()
        .mockResolvedValue(
          new Response('', { status: 429 }),
        ) as unknown as typeof fetch,
    );
    await expect(places.search('anything')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
