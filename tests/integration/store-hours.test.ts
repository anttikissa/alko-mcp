import { describe, it, expect, vi, mock, beforeEach } from 'bun:test';
import type { Store } from '../../src/types/index.js';
// Mock stores with different city casings
const mockStores: Store[] = [
  {
    id: '2135',
    name: 'Alko Helsinki Kontula',
    city: 'HELSINKI', // Uppercase as scraped from website
    address: 'Ostostie 4',
    postalCode: '00940',
    coordinates: null,
    storeLink: '/myymalat-palvelut/2135',
    phone: null,
    email: null,
    openingHoursToday: '9-21',
    openingHoursTomorrow: '9-18',
    updatedAt: new Date().toISOString(),
  },
  {
    id: '2102',
    name: 'Alko Helsinki keskusta Arkadia',
    city: 'HELSINKI',
    address: 'Arkadiankatu 10',
    postalCode: '00100',
    coordinates: null,
    storeLink: '/myymalat-palvelut/2102',
    phone: null,
    email: null,
    openingHoursToday: '9-21',
    openingHoursTomorrow: 'SULJETTU',
    updatedAt: new Date().toISOString(),
  },
  {
    id: '3001',
    name: 'Alko Tampere Koskikeskus',
    city: 'TAMPERE',
    address: 'Hatanpään valtatie 1',
    postalCode: '33100',
    coordinates: null,
    storeLink: '/myymalat-palvelut/3001',
    phone: null,
    email: null,
    openingHoursToday: '10-20',
    openingHoursTomorrow: '10-18',
    updatedAt: new Date().toISOString(),
  },
];

const mockDatabaseService = {
  getStore: vi.fn(),
  listStores: vi.fn(),
  getProductCount: vi.fn().mockResolvedValue(1000), // Mock non-empty database
};

const mockDataSyncService = {
  syncStores: vi.fn(),
};

mock.module('../../src/services/database.js', () => ({
  getDatabase: vi.fn(() => mockDatabaseService),
}));

mock.module('../../src/services/data-sync.js', () => ({
  getDataSyncService: vi.fn(() => mockDataSyncService),
  ensureData: vi.fn().mockResolvedValue(undefined),
}));

// Import after mocking
const { getStoreHours } = await import('../../src/tools/get-store-hours.js');

const { findNearbyStores, findNearbyStoresSchema } = await import('../../src/tools/find-nearby-stores.js');

describe('Store Hours Tool - Bug Fixes', () => {
  it('filters before limiting and rounds only after sorting and checking the radius', async () => {
    const outlet = (id: string, lat: number, outletType = 'store') => ({
      ...mockStores[0], id, coordinates: { lat, lng: 25 }, outletType,
    });
    mockDatabaseService.listStores.mockResolvedValue([
      mockStores[0], outlet('outside', 60.0045), outlet('pickup', 60, 'pickup'),
      outlet('farther', 60.00201), outlet('nearest', 60.002),
    ]);
    const args = findNearbyStoresSchema.parse({ latitude: 60, longitude: 25, radiusKm: 0.5, limit: 1 });
    const result = await findNearbyStores(args);
    expect(result.totalWithinRadius).toBe(2);
    expect(result.stores[0].id).toBe('nearest');
    expect((await findNearbyStores({ ...args, includePickupPoints: true })).stores[0].id).toBe('pickup');
  });

  it('reports failed sync results and never shows stale hours', async () => {
    mockDatabaseService.listStores.mockResolvedValue([{ ...mockStores[0], updatedAt: '2020-01-01' }]);
    mockDataSyncService.syncStores.mockResolvedValue({ success: false, errors: ['Unavailable'] });
    const result = await getStoreHours({ limit: 1 });
    expect(result.refreshError).toContain('Unavailable');
    expect(result.stores[0].openingHoursToday).toBeNull();
  });
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('Case-insensitive city matching (BUG FIX)', () => {
    it('should find stores when city is lowercase but data is uppercase', async () => {
      // Bug: City stored as "HELSINKI" but query used "helsinki"
      mockDatabaseService.listStores.mockResolvedValue(
        mockStores.filter((s) => s.city.toLowerCase() === 'helsinki')
      );

      const result = await getStoreHours({ city: 'helsinki', limit: 20 });

      expect(result.stores.length).toBeGreaterThan(0);
      expect(result.stores.every((s) => s.city.toUpperCase() === 'HELSINKI')).toBe(true);
    });

    it('should find stores when city is capitalized but data is uppercase', async () => {
      // Bug: City stored as "HELSINKI" but query used "Helsinki"
      mockDatabaseService.listStores.mockResolvedValue(
        mockStores.filter((s) => s.city.toLowerCase() === 'helsinki')
      );

      const result = await getStoreHours({ city: 'Helsinki', limit: 20 });

      expect(result.stores.length).toBeGreaterThan(0);
      expect(result.stores[0].name).toContain('Helsinki');
    });

    it('should find stores when city is uppercase and data is uppercase', async () => {
      mockDatabaseService.listStores.mockResolvedValue(
        mockStores.filter((s) => s.city === 'HELSINKI')
      );

      const result = await getStoreHours({ city: 'HELSINKI', limit: 20 });

      expect(result.stores.length).toBeGreaterThan(0);
    });
  });

  describe('Store name partial matching', () => {
    it('should find store by partial name match', async () => {
      mockDatabaseService.listStores.mockResolvedValue(mockStores);

      const result = await getStoreHours({ storeName: 'Kontula', limit: 20 });

      expect(result.stores.length).toBe(1);
      expect(result.stores[0].name).toBe('Alko Helsinki Kontula');
    });

    it('should find store by partial name match case-insensitively', async () => {
      mockDatabaseService.listStores.mockResolvedValue(mockStores);

      const result = await getStoreHours({ storeName: 'kontula', limit: 20 });

      expect(result.stores.length).toBe(1);
      expect(result.stores[0].name).toBe('Alko Helsinki Kontula');
    });

    it('should combine city and storeName filters', async () => {
      // Bug: { city: "Helsinki", storeName: "Kontula" } returned no results
      mockDatabaseService.listStores.mockResolvedValue(
        mockStores.filter((s) => s.city.toLowerCase() === 'helsinki')
      );

      const result = await getStoreHours({ city: 'Helsinki', storeName: 'Kontula', limit: 20 });

      expect(result.stores.length).toBe(1);
      expect(result.stores[0].name).toBe('Alko Helsinki Kontula');
      expect(result.stores[0].id).toBe('2135');
    });
  });

  describe('Opening hours status', () => {
    it('should correctly identify open stores during business hours', async () => {
      mockDatabaseService.listStores.mockResolvedValue([mockStores[0]]);

      const result = await getStoreHours({ limit: 20 });

      // Store has hours 9-21, check isOpenNow is calculated
      expect(result.stores[0]).toHaveProperty('isOpenNow');
      expect(typeof result.stores[0].isOpenNow).toBe('boolean');
    });

    it('should identify closed stores with SULJETTU status', async () => {
      const closedStore: Store = {
        ...mockStores[0],
        openingHoursToday: 'SULJETTU',
      };
      mockDatabaseService.listStores.mockResolvedValue([closedStore]);

      const result = await getStoreHours({ limit: 20 });

      expect(result.stores[0].isOpenNow).toBe(false);
    });

    it('should filter to only open stores when openNow is true', async () => {
      mockDatabaseService.listStores.mockResolvedValue(mockStores);

      const result = await getStoreHours({ openNow: true, limit: 20 });

      // All returned stores should be open
      expect(result.stores.every((s) => s.isOpenNow)).toBe(true);
    });
  });

  describe('Store ordering (BUG FIX)', () => {
    it('should preserve alphabetical order from listStores', async () => {
      // Bug: SQLite returns documents in undefined order, so Kontula was missing
      // when limit was applied before alphabetical sorting.
      // Fix: listStores now sorts alphabetically before returning.
      // This test verifies the tool preserves the sorted order from listStores.
      const sortedStores = [...mockStores].sort((a, b) => a.name.localeCompare(b.name, 'fi'));
      mockDatabaseService.listStores.mockResolvedValue(sortedStores);

      const result = await getStoreHours({ limit: 20 });

      // Verify stores remain in alphabetical order
      const names = result.stores.map((s) => s.name);
      const expectedNames = sortedStores.map((s) => s.name);
      expect(names).toEqual(expectedNames);
    });
  });

  describe('Stale data auto-refresh (BUG FIX)', () => {
    it('should auto-refresh when store data is from a previous day', async () => {
      // Bug: openingHoursToday and openingHoursTomorrow were only valid
      // for the day they were scraped, but were returned even days later
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);

      const staleStore: Store = {
        ...mockStores[0],
        updatedAt: yesterday.toISOString(),
      };

      // First call returns stale data, second call (after refresh) returns fresh data
      mockDatabaseService.listStores
        .mockResolvedValueOnce([staleStore])
        .mockResolvedValueOnce(mockStores);
      mockDataSyncService.syncStores.mockResolvedValue({ success: true, storesProcessed: 3, errors: [] });

      const result = await getStoreHours({ limit: 20 });

      // Should have triggered refresh
      expect(mockDataSyncService.syncStores).toHaveBeenCalled();
      expect(result.refreshed).toBe(true);
      expect(result.refreshError).toBeNull();
      // After refresh, hours should be available
      expect(result.stores[0].openingHoursToday).not.toBeNull();
    });

    it('should not refresh when data is from today', async () => {
      // Data updated today is fresh
      mockDatabaseService.listStores.mockResolvedValue(mockStores);

      const result = await getStoreHours({ limit: 20 });

      expect(mockDataSyncService.syncStores).not.toHaveBeenCalled();
      expect(result.refreshed).toBe(false);
      expect(result.refreshError).toBeNull();
      // Hours should be present
      expect(result.stores[0].openingHoursToday).not.toBeNull();
    });

    it('should return refreshError when refresh fails', async () => {
      const yesterday = new Date();
      yesterday.setDate(yesterday.getDate() - 1);

      const staleStore: Store = {
        ...mockStores[0],
        updatedAt: yesterday.toISOString(),
      };

      // Return stale data both before and after failed refresh
      mockDatabaseService.listStores.mockResolvedValue([staleStore]);
      mockDataSyncService.syncStores.mockRejectedValue(new Error('Network error'));

      const result = await getStoreHours({ limit: 20 });

      expect(mockDataSyncService.syncStores).toHaveBeenCalled();
      expect(result.refreshed).toBe(false);
      expect(result.refreshError).toContain('Failed to refresh store data');
      expect(result.refreshError).toContain('Network error');
      // Hours should be null since refresh failed and data is still stale
      expect(result.stores[0].openingHoursToday).toBeNull();
      expect(result.stores[0].isOpenNow).toBe(false);
    });

    it('should include dataAsOf field showing when data was last updated', async () => {
      mockDatabaseService.listStores.mockResolvedValue(mockStores);

      const result = await getStoreHours({ limit: 20 });

      expect(result.dataAsOf).not.toBeNull();
      // dataAsOf should be in YYYY-MM-DD format
      expect(result.dataAsOf).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

});
