import { describe, it, expect } from 'bun:test';
import { matchesClientFilters } from '../../src/services/product-filters.js';
import type { Product } from '../../src/types/index.js';

const wine = (bottleSize: string, packagingType: string, extra: Partial<Product> = {}) =>
  ({ bottleSize, packagingType, grapes: 'Pinot Noir', certificates: ['Luomu'], ...extra }) as Product;

describe('matchesClientFilters', () => {
  it('finds one-liter glass bottles, as the alko.fi size and package filters do', () => {
    const f = { minSize: 1, maxSize: 1, packaging: ['lasipullo'] };
    expect(matchesClientFilters(wine('1 l', 'lasipullo'), f)).toBe(true);
    expect(matchesClientFilters(wine('1 l', 'kartonkitölkki'), f)).toBe(false);
    expect(matchesClientFilters(wine('0,75 l', 'lasipullo'), f)).toBe(false);
  });

  it('ignores case and accents, and needs every certificate', () => {
    expect(matchesClientFilters(wine('1 l', 'kartonkitölkki'), { packaging: ['Kartonkitolkki'], grapes: ['pinot'] })).toBe(true);
    expect(matchesClientFilters(wine('1 l', 'lasipullo'), { certificates: ['luomu', 'Vegaaneille soveltuva tuote'] })).toBe(false);
  });
});

describe('CacheService search keys', () => {
  it('keeps searches with different nested filters apart', async () => {
    const { CacheService } = await import('../../src/services/cache.js');
    const cache = new CacheService();
    const result = { products: [], total: 1, limit: 20, offset: 0, hasMore: false };
    cache.setSearchResults({ live: [{ field: 'storeId', value: ['2141'] }] }, result);
    expect(cache.getSearchResults({ live: [{ field: 'storeId', value: ['2198'] }] })).toBeUndefined();
    expect(cache.getSearchResults({ live: [{ field: 'storeId', value: ['2141'] }] })).toEqual(result);
  });
});
