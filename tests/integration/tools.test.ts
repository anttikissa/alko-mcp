import { describe, it, expect, vi, mock, beforeEach } from 'bun:test';
import type { Product, ProductSearchResult } from '../../src/types/index.js';

// Mock the database service before importing tools
mock.module('../../src/services/database.js', () => ({
  getDatabase: vi.fn(() => mockDatabaseService),
}));

mock.module('../../src/services/cache.js', () => ({
  getCacheService: vi.fn(() => mockCacheService),
}));


const mockProducts: Product[] = [
  {
    id: '906458',
    name: 'Fair & Square Red 2024',
    producer: 'La Riojana',
    ean: '7350084980013',
    price: 11.98,
    pricePerLiter: 11.98,
    bottleSize: '1 l',
    packagingType: 'kartonkitölkki',
    closureType: 'muovisuljin',
    type: 'punaviinit',
    subtype: 'Mehevä & Hilloinen',
    specialGroup: null,
    beerType: null,
    sortCode: 110,
    country: 'Argentiina',
    region: 'La Rioja',
    vintage: 2024,
    grapes: 'Syrah',
    labelNotes: 'Famatina Valley',
    description: 'Sinipunainen, täyteläinen, pehmeä, kypsän marjaisa',
    notes: 'Vegaaneille soveltuva tuote',
    tasteProfile: null,
    usageTips: null,
    servingSuggestion: null,
    foodPairings: null,
    certificates: null,
    ingredients: null,
    smokiness: null,
    smokinessLabel: null,
    alcoholPercentage: 13.0,
    acids: 5.2,
    sugar: 4.0,
    energy: 80.0,
    originalGravity: null,
    colorEBC: null,
    bitternessEBU: null,
    assortment: 'vakiovalikoima',
    isNew: false,
    updatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  },
  {
    id: '123456',
    name: 'Barolo Classico 2019',
    producer: 'Piedmont Wines',
    ean: '1234567890123',
    price: 45.0,
    pricePerLiter: 60.0,
    bottleSize: '0.75 l',
    packagingType: 'lasipullo',
    closureType: 'korkki',
    type: 'punaviinit',
    subtype: 'Vivahteikas & Kehittynyt',
    specialGroup: null,
    beerType: null,
    sortCode: 100,
    country: 'Italia',
    region: 'Piemonte',
    vintage: 2019,
    grapes: 'Nebbiolo',
    labelNotes: null,
    description: 'Tiilenpunainen, täyteläinen, tanniininen',
    notes: null,
    tasteProfile: null,
    usageTips: null,
    servingSuggestion: null,
    foodPairings: null,
    certificates: null,
    ingredients: null,
    smokiness: null,
    smokinessLabel: null,
    alcoholPercentage: 14.0,
    acids: 5.5,
    sugar: 2.0,
    energy: 85.0,
    originalGravity: null,
    colorEBC: null,
    bitternessEBU: null,
    assortment: 'vakiovalikoima',
    isNew: false,
    updatedAt: new Date().toISOString(),
    createdAt: new Date().toISOString(),
  },
];

const mockProductWithEnrichedData: Product = {
  ...mockProducts[0],
  id: '004246',
  name: 'Hannibal',
  tasteProfile: 'Punainen, keskitäyteläinen, makea',
  usageTips: 'Sopii seurusteluun',
  servingSuggestion: 'Tarjoile 16-18 asteisena',
  foodPairings: ['seurustelujuoma', 'miedot juustot'],
  certificates: ['Luomu'],
  ingredients: 'Viinirypäleet, sulfiitit',
};


const mockDatabaseService = {
  searchProducts: vi.fn(),
  getProduct: vi.fn(),
  getProductCount: vi.fn().mockResolvedValue(1000), // Mock non-empty database
  getProductDetails: vi.fn(() => null),
  updateProduct: vi.fn(),
};


const mockCacheService = {
  getSearchResults: vi.fn(() => undefined),
  setSearchResults: vi.fn(),
  clearSearches: vi.fn(),
  getProduct: vi.fn(() => undefined),
  setProduct: vi.fn(),
};

// Import after mocking
const { searchProducts } = await import('../../src/tools/search-products.js');
const { getProduct } = await import('../../src/tools/get-product.js');

describe('MCP Tools', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('searchProducts', () => {
    it('should search products with query filter', async () => {
      const searchResult: ProductSearchResult = {
        products: [mockProducts[1]],
        total: 1,
        limit: 20,
        offset: 0,
        hasMore: false,
      };
      mockDatabaseService.searchProducts.mockResolvedValue(searchResult);

      const result = await searchProducts({ query: 'barolo', limit: 10 });

      expect(result.products).toHaveLength(1);
      expect(result.products[0].name).toBe('Barolo Classico 2019');
      expect(mockDatabaseService.searchProducts).toHaveBeenCalled();
    });

    it('should search products with type and country filters', async () => {
      const searchResult: ProductSearchResult = {
        products: mockProducts,
        total: 2,
        limit: 20,
        offset: 0,
        hasMore: false,
      };
      mockDatabaseService.searchProducts.mockResolvedValue(searchResult);

      const result = await searchProducts({
        type: 'punaviinit',
        country: 'Italia',
        limit: 10,
      });

      expect(mockDatabaseService.searchProducts).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'punaviinit',
          country: 'Italia',
        }),
        expect.any(Object)
      );
    });

    it('should search products with price range', async () => {
      const searchResult: ProductSearchResult = {
        products: [mockProducts[0]],
        total: 1,
        limit: 20,
        offset: 0,
        hasMore: false,
      };
      mockDatabaseService.searchProducts.mockResolvedValue(searchResult);

      const result = await searchProducts({
        minPrice: 10,
        maxPrice: 20,
        limit: 10,
      });

      expect(mockDatabaseService.searchProducts).toHaveBeenCalledWith(
        expect.objectContaining({
          minPrice: 10,
          maxPrice: 20,
        }),
        expect.any(Object)
      );
    });

    it('should return result with product count', async () => {
      const searchResult: ProductSearchResult = {
        products: mockProducts,
        total: 2,
        limit: 20,
        offset: 0,
        hasMore: false,
      };
      mockDatabaseService.searchProducts.mockResolvedValue(searchResult);

      const result = await searchProducts({ limit: 10 });

      expect(result.products).toHaveLength(2);
      expect(result.total).toBe(2);
      expect(result.products[0].name).toBe('Fair & Square Red 2024');
      expect(result.products[1].name).toBe('Barolo Classico 2019');
    });

    it('should return empty results when no products found', async () => {
      const searchResult: ProductSearchResult = {
        products: [],
        total: 0,
        limit: 20,
        offset: 0,
        hasMore: false,
      };
      mockDatabaseService.searchProducts.mockResolvedValue(searchResult);

      const result = await searchProducts({ limit: 10 });

      expect(result.products).toHaveLength(0);
      expect(result.total).toBe(0);
    });
  });

  describe('getProduct', () => {
    it('should get product by ID', async () => {
      mockDatabaseService.getProduct.mockResolvedValue(mockProducts[0]);

      const result = await getProduct({ productId: '906458' });

      expect(result).not.toBeNull();
      expect(result?.id).toBe('906458');
      expect(result?.name).toBe('Fair & Square Red 2024');
    });

    it('should return null for non-existent product', async () => {
      mockDatabaseService.getProduct.mockResolvedValue(null);

      const result = await getProduct({ productId: 'nonexistent' });

      expect(result).toBeNull();
    });
  });

  describe('getProduct - enriched data', () => {
    it('fetches details even when the catalog already has certificates and pairings', async () => {
      mockDatabaseService.getProduct.mockResolvedValue({ ...mockProducts[0], certificates: ['Luomu'], foodPairings: ['Nauta'] });
      const imageUrl = 'https://images.alko.fi/images/t_pdp/cdn/906458/test.jpg';
      const raw = { data: { imageUrl, productId: '906458', ingredientsList: 'Grapes', extra: 'preserved' } };
      const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(raw));
      try {
        const result = await getProduct({ productId: '906458', includeEnrichedData: true });
        expect(mockCacheService.clearSearches).toHaveBeenCalled();
        expect(result?.imageUrl).toBe(imageUrl);
        expect(result?.productUrl).toBe('https://www.alko.fi/fi/tuotteet/906458');
        expect(result?.ingredients).toBe('Grapes');
        expect(result?.foodPairings).toEqual(['Nauta']);
        expect(result?.certificates).toEqual(['Luomu']);
        expect(mockDatabaseService.updateProduct).toHaveBeenCalledWith('906458', expect.anything(), raw);
      } finally {
        request.mockRestore();
      }
    });

    it('reuses saved details', async () => {
      mockDatabaseService.getProduct.mockResolvedValue(mockProductWithEnrichedData);
      const imageUrl = 'https://images.alko.fi/images/t_pdp/cdn/004246/test.jpg';
      mockDatabaseService.getProductDetails.mockReturnValueOnce({ data: { imageUrl } });
      const result = await getProduct({ productId: '004246', includeEnrichedData: true });

      expect(result?.imageUrl).toBe(imageUrl);
      expect(result?.productUrl).toBe('https://www.alko.fi/fi/tuotteet/004246');
      expect(mockDatabaseService.updateProduct).not.toHaveBeenCalled();

      // Result should still have the existing enriched data
      expect(result?.tasteProfile).toBe(mockProductWithEnrichedData.tasteProfile);
      expect(result?.foodPairings).toEqual(mockProductWithEnrichedData.foodPairings);
    });

    it('skips the details lookup by default', async () => {
      mockDatabaseService.getProduct.mockResolvedValue(mockProducts[0]);
      const result = await getProduct({ productId: '906458', includeEnrichedData: false });
      expect(result).not.toHaveProperty('imageUrl');
      expect(result).not.toHaveProperty('productUrl');
      expect(mockDatabaseService.getProductDetails).not.toHaveBeenCalled();
    });

    it('does not cache a 200 HTML error page as product details', async () => {
      mockDatabaseService.getProduct.mockResolvedValue(mockProducts[0]);
      const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('<html>404</html>'));

      try {
        const result = await getProduct({ productId: '906458', includeEnrichedData: true });
        expect(result?.id).toBe('906458');
        expect(mockDatabaseService.updateProduct).not.toHaveBeenCalled();
      } finally {
        request.mockRestore();
      }
    });
  });
});
