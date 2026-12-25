import { describe, it, expect, vi, setSystemTime, beforeEach, afterEach } from 'bun:test';
import {
  fetchAllProducts,
  fetchAllStores,
  fetchProductAvailability,
  fetchProductStock,
  fetchStoreProductIds,
} from '../../src/services/alko-api.js';

/**
 * These cover the seam that broke silently before: the shapes Alko's API
 * returns, and the paging that reads them. The old sync could fail entirely
 * while every test stayed green, because nothing here touched the fetch.
 */

type Json = Record<string, unknown>;

/** A minimal product row, in the shape the search API actually returns. */
function productRow(overrides: Json = {}): Json {
  return {
    id: '000841',
    name: 'Courvoisier VS',
    price: 49.98,
    abv: 40,
    volume: 0.7,
    taste: 'Täyteläinen, hedelmäinen',
    countryName: 'Ranska',
    packageSizes: ['packageSizeId|packageSize_0x70|0,7 l'],
    packageTypes: ['packageTypeId|packageType_lasipullo|lasipullo'],
    closures: ['closureId|closure_korkki|korkki'],
    productGroupName: ['konjakit', 'vs-konjakit'],
    selectionTypes: ['selectionTypeId|selectionType_vakio|vakiovalikoima'],
    foodSymbolId: ['foodSymbol_Seurustelujuoma'],
    storeId: ['2107', '2198'],
    onlineAvailability: true,
    webshopStock: 12,
    ...overrides,
  };
}

function storeRow(overrides: Json = {}): Json {
  return {
    id: '2107',
    name: 'Helsinki Kallio',
    address: 'Helsinginkatu 15',
    postalCode: '00500',
    postOffice: 'HELSINKI',
    city: 'Helsinki',
    outletType: '1',
    longitude: 24.955068,
    latitude: 60.187262,
    openHours: [
      { hours: '9–21', date: '2026-09-03' },
      { hours: 'kiinni', date: '2026-09-04' },
    ],
    ...overrides,
  };
}

/** Stand in for fetch, returning JSON with the headers the code checks. */
function jsonResponse(body: Json) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: { get: () => 'application/json; charset=utf-8' },
    json: async () => body,
  };
}

const originalFetch = globalThis.fetch;
const fetchMock = vi.fn();

/** Bodies the code POSTed, parsed back out of the fetch calls. */
function sentBodies(): Json[] {
  return fetchMock.mock.calls
    .filter((call) => call[1]?.body)
    .map((call) => JSON.parse(call[1].body as string) as Json);
}

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  setSystemTime();
});

describe('fetchAllProducts', () => {
  it('maps an API row onto a Product', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ '@odata.count': 1, value: [productRow()] }));

    // '2198' is not in the directory: a warehouse.
    const [product] = await fetchAllProducts(new Set(['2107', '2300']));

    expect(product).toMatchObject({
      id: '000841',
      storeCount: 1,
      name: 'Courvoisier VS',
      price: 49.98,
      pricePerLiter: 71.4,
      bottleSize: '0,7 l',
      packagingType: 'lasipullo',
      closureType: 'korkki',
      country: 'Ranska',
      alcoholPercentage: 40,
      assortment: 'vakiovalikoima',
      description: 'Täyteläinen, hedelmäinen',
      foodPairings: ['Seurustelujuoma'],
    });
  });

  it('takes the most specific product group as the type', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        '@odata.count': 1,
        value: [productRow({ productGroupName: ['kuohuviinit', 'kuohuviinit ja samppanjat'] })],
      })
    );

    const [product] = await fetchAllProducts(new Set());

    expect(product.type).toBe('kuohuviinit ja samppanjat');
  });

  it('keeps a bag-in-box wine in its wine type', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        '@odata.count': 1,
        value: [productRow({ productGroupName: ['punaviinit', 'punaviinit', 'hanapakkaukset'] })],
      })
    );

    const [product] = await fetchAllProducts(new Set());

    expect(product.type).toBe('punaviinit');
  });

  it('uses the dedicated beer style even when the group only says beer', async () => {
    fetchMock.mockResolvedValue(jsonResponse({
      '@odata.count': 1, value: [productRow({ productGroupName: ['oluet'], beerStyleName: ['ipa'] })],
    }));
    expect((await fetchAllProducts(new Set()))[0].beerType).toBe('ipa');
  });

  it('recognises beer styles as a beer type', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ '@odata.count': 1, value: [productRow({ productGroupName: ['oluet', 'IPA'] })] })
    );

    const [product] = await fetchAllProducts(new Set());

    expect(product.beerType).toBe('IPA');
  });

  it('reads the vintage out of the name, where the API leaves it', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ '@odata.count': 1, value: [productRow({ name: 'Barolo Riserva 2018' })] })
    );

    const [product] = await fetchAllProducts(new Set());

    expect(product.vintage).toBe(2018);
  });

  it('survives rows with no volume', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ '@odata.count': 1, value: [productRow({ volume: null })] })
    );

    const [product] = await fetchAllProducts(new Set());

    expect(product.pricePerLiter).toBe(0);
  });

  it('pages until the catalog is complete, with one seed throughout', async () => {
    const page = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => productRow({ id: `p${start + i}` }));

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ '@odata.count': 1500, value: page(0, 1000) }))
      .mockResolvedValueOnce(jsonResponse({ '@odata.count': 1500, value: page(1000, 500) }));

    const products = await fetchAllProducts(new Set());

    expect(products).toHaveLength(1500);
    expect(new Set(products.map((p) => p.id)).size).toBe(1500);

    // An unseeded run re-serves rows and silently loses a third of the catalog.
    const bodies = sentBodies();
    expect(bodies.map((b) => b.skip)).toEqual([0, 1000]);
    expect(new Set(bodies.map((b) => b.seed)).size).toBe(1);
    expect(bodies[0].seed).toBeDefined();
  });

  it('stops rather than looping when a page comes back empty', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ '@odata.count': 5000, value: [productRow()] }))
      .mockResolvedValue(jsonResponse({ '@odata.count': 5000, value: [] }));

    await expect(fetchAllProducts(new Set())).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('identifies itself as a browser, which the API requires', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ '@odata.count': 0, value: [] }));

    await fetchAllProducts(new Set());

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers['User-Agent']).toMatch(/Mozilla/);
  });

  it('complains when the endpoint stops answering with JSON', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: () => 'text/html' },
      json: async () => ({}),
    });

    // Alko serves its 404 page with a 200, so the status alone proves nothing.
    await expect(fetchAllProducts(new Set())).rejects.toThrow(/instead of JSON/);
  });

  it('reports an HTTP failure', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      headers: { get: () => 'application/json' },
      json: async () => ({}),
    });

    await expect(fetchAllProducts(new Set())).rejects.toThrow(/503/);
  });
});

describe('fetchAllStores', () => {
  beforeEach(() => {
    // A Wednesday, matching the dated hours in storeRow().
    setSystemTime(new Date('2026-09-03T09:00:00Z'));
  });

  it('maps an outlet onto a Store', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ totalAmount: 1, data: [storeRow()] }));

    const [store] = await fetchAllStores();

    expect(store).toMatchObject({
      id: '2107',
      name: 'Alko Helsinki Kallio',
      city: 'Helsinki',
      address: 'Helsinginkatu 15',
      postalCode: '00500',
      coordinates: { lat: 60.187262, lng: 24.955068 },
      storeLink: '/fi/myymalat-palvelut/2107',
      outletType: 'store',
    });
  });

  it('picks hours by date and normalises them', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ totalAmount: 1, data: [storeRow()] }));

    const [store] = await fetchAllStores();

    // "9–21" arrives with an en dash; "kiinni" is what get_store_hours reads
    // as SULJETTU.
    expect(store.openingHoursToday).toBe('9-21');
    expect(store.openingHoursTomorrow).toBe('SULJETTU');
  });

  it('applies holiday exceptions to both dated and relative hours', async () => {
    const openHoursException = [{ date: '2026-09-03', hours: 'kiinni' }];
    fetchMock.mockResolvedValue(jsonResponse({ data: [storeRow({ openHoursException })] }));
    const [store] = await fetchAllStores();
    expect(store.openingHoursToday).toBe('SULJETTU');
    expect(store.weeklyHours).toContainEqual({ date: '2026-09-03', hours: 'SULJETTU' });
  });

  it('leaves hours null for a day the API does not cover', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ totalAmount: 1, data: [storeRow({ openHours: [] })] })
    );

    const [store] = await fetchAllStores();

    expect(store.openingHoursToday).toBeNull();
    expect(store.openingHoursTomorrow).toBeNull();
  });

  it('keeps pickup points apart from shops', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        totalAmount: 1,
        data: [storeRow({ id: '329030', name: 'Noutopiste Ametistikauppa', outletType: '2' })],
      })
    );

    const [store] = await fetchAllStores();

    // Their own names already say what they are, so no "Alko" prefix.
    expect(store.name).toBe('Noutopiste Ametistikauppa');
    expect(store.outletType).toBe('pickup');
  });

  it('refuses an empty directory rather than wiping the store list', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ totalAmount: 0, data: [] }));

    await expect(fetchAllStores()).rejects.toThrow(/no stores/);
  });
});

describe('fetchProductStock', () => {
  it('returns where a product is stocked', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ '@odata.count': 1, value: [productRow()] }));

    await expect(fetchProductStock('000841')).resolves.toEqual({
      storeIds: ['2107', '2198'],
      onlineAvailability: true,
      webshopStock: 12,
    });

    const [body] = sentBodies();
    expect(body.filters).toEqual([{ field: 'id', value: ['000841'], method: 'eq' }]);
  });

  it('returns null for a product the API does not have', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ '@odata.count': 0, value: [] }));

    await expect(fetchProductStock('999999')).resolves.toBeNull();
  });

  it('treats missing stock fields as unknown rather than zero', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        '@odata.count': 1,
        value: [productRow({ storeId: undefined, onlineAvailability: undefined, webshopStock: undefined })],
      })
    );

    await expect(fetchProductStock('000841')).resolves.toEqual({
      storeIds: [],
      onlineAvailability: false,
      webshopStock: null,
    });
  });
});

describe('fetchStoreProductIds', () => {
  it('pages through a store filter and collects ids', async () => {
    const page = (start: number, count: number) =>
      Array.from({ length: count }, (_, i) => productRow({ id: `p${start + i}` }));

    fetchMock
      .mockResolvedValueOnce(jsonResponse({ '@odata.count': 1600, value: page(0, 1000) }))
      .mockResolvedValueOnce(jsonResponse({ '@odata.count': 1600, value: page(1000, 600) }));

    const ids = await fetchStoreProductIds('2107');

    expect(ids.size).toBe(1600);
    expect(ids.has('p0')).toBe(true);
    expect(ids.has('p1599')).toBe(true);

    for (const body of sentBodies()) {
      expect(body.filters).toEqual([{ field: 'storeId', value: ['2107'], method: 'eq' }]);
    }
  });

  it('stops on an empty page instead of paging forever', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ '@odata.count': 900, value: [] }));

    await expect(fetchStoreProductIds('2107')).resolves.toEqual(new Set());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('fetchProductAvailability', () => {
  /** An outlet row in the shape the availability endpoint returns. */
  const outlet = (overrides: Json = {}): Json => ({
    id: '2107',
    count: 10,
    storeName: 'Helsinki Kallio',
    outletType: '1',
    address: 'Helsinginkatu 15',
    latitude: 60.187,
    longitude: 24.949,
    openHours: [],
    city: 'HELSINKI',
    postalCode: '00500',
    open: true,
    ...overrides,
  });

  it('returns exact counts per store', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([outlet(), outlet({ id: '2108', storeName: 'Helsinki Pasila Tripla', count: 5 })] as unknown as Json)
    );

    const stores = await fetchProductAvailability('198292');

    expect(stores).toHaveLength(2);
    expect(stores[0]).toMatchObject({
      id: '198292_2107',
      productId: '198292',
      storeId: '2107',
      storeName: 'Helsinki Kallio',
      storeLink: '/fi/myymalat-palvelut/2107',
      quantity: 10,
      status: 'in_stock',
      lastUpdated: null,
    });
    expect(stores[1].quantity).toBe(5);
  });

  it('asks the endpoint for the product it was given', async () => {
    fetchMock.mockResolvedValue(jsonResponse([] as unknown as Json));

    await fetchProductAvailability('198292');

    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://www.alko.fi/api/product-api/availability/198292'
    );
  });

  it('identifies itself as a browser, which the API requires', async () => {
    fetchMock.mockResolvedValue(jsonResponse([] as unknown as Json));

    await fetchProductAvailability('198292');

    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers['User-Agent']).toMatch(/Chrome/);
  });

  it('filters by city regardless of case, since the API shouts them', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([outlet(), outlet({ id: '2701', storeName: 'Tampere Koskikeskus', city: 'TAMPERE' })] as unknown as Json)
    );

    const stores = await fetchProductAvailability('198292', 'Helsinki');

    expect(stores.map((s) => s.storeId)).toEqual(['2107']);
  });

  it('leaves out stores that hold none', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse([outlet({ count: 0 }), outlet({ id: '2108', count: 3 })] as unknown as Json)
    );

    const stores = await fetchProductAvailability('198292');

    expect(stores.map((s) => s.storeId)).toEqual(['2108']);
  });

  it('complains when the endpoint stops answering with JSON', async () => {
    // Alko serves its 404 page with HTTP 200, so a body check is the only tell.
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: 'OK',
      headers: { get: () => 'text/html; charset=utf-8' },
      json: async () => ({}),
    });

    await expect(fetchProductAvailability('198292')).rejects.toThrow(/instead of JSON/);
  });

  it('reports an HTTP failure', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
      headers: { get: () => 'text/html' },
      json: async () => ({}),
    });

    await expect(fetchProductAvailability('198292')).rejects.toThrow(/403/);
  });
});
