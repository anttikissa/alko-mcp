import { z } from 'zod';
import { getFirestoreService } from '../services/firestore.js';
import { getCacheService } from '../services/cache.js';
import { ensureData } from '../services/data-sync.js';
import { fetchProductIds, fetchRegionIds, type ApiFilter } from '../services/alko-api.js';
import { logger } from '../utils/logger.js';
import type { ProductSearchFilters, ProductSearchOptions } from '../types/index.js';

/**
 * Search products tool schema
 */
export const searchProductsSchema = z.object({
  query: z.string().optional().describe('Text search query for product name, producer, or description'),
  type: z.string().optional().describe('Product type (e.g., "punaviinit", "oluet", "viskit")'),
  country: z.string().optional().describe('Country of origin (e.g., "Ranska", "Italia", "Suomi")'),
  region: z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : [v].flat())).describe('Region(s) within country, any of (e.g., "Bordeaux", "Toscana")'),
  minPrice: z.number().optional().describe('Minimum price in EUR'),
  maxPrice: z.number().optional().describe('Maximum price in EUR'),
  minAlcohol: z.number().optional().describe('Minimum alcohol percentage'),
  maxAlcohol: z.number().optional().describe('Maximum alcohol percentage'),
  assortment: z
    .enum(['vakiovalikoima', 'tilausvalikoima', 'erikoiserä', 'kausituote'])
    .optional()
    .describe('Assortment type: vakiovalikoima (in stores), tilausvalikoima (order only)'),
  specialGroup: z.string().optional().describe('Certificate, same as certificates (e.g., "Luomu")'),
  minSize: z.number().optional().describe('Minimum package size in liters (e.g., 1 with maxSize 1 for one-liter packages)'),
  maxSize: z.number().optional().describe('Maximum package size in liters'),
  packaging: z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : [v].flat())).describe('Packaging type(s), any of: lasipullo (glass bottle), muovipullo, tölkki (can), kartonkitölkki (carton), hanapakkaus (bag-in-box), viinipussi, muu'),
  closure: z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : [v].flat())).describe('Closure(s), any of: luonnonkorkki, synteettinen korkki, metallinen kierrekapseli, kruunukorkki, muovisuljin'),
  grapes: z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : [v].flat())).describe('Grape(s), any of (e.g., "Pinot Noir", "Riesling")'),
  foodPairings: z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : [v].flat())).describe('Food pairing(s), any of (e.g., "Nauta", "Pasta ja pizza", "Äyriäiset")'),
  tasteStyles: z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : [v].flat())).describe('Taste style(s), any of (e.g., "Mehevä & Hilloinen", "Pehmeä & Hedelmäinen")'),
  certificates: z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : [v].flat())).describe('Certificates, all of: Luomu, Vegaaneille soveltuva tuote, Biodynaaminen, Alkuviini, Gluteeniton, Jälkiruokaviini'),
  producer: z.string().optional().describe('Producer name or part of it'),
  vintage: z.number().optional().describe('Vintage year'),
  beerType: z.string().optional().describe('Beer type for beer products (e.g., "ipa", "lager", "stout & porter")'),
  isNew: z.boolean().optional().describe('Filter for new products only'),
  storeId: z.union([z.string(), z.array(z.string())]).optional().transform((v) => (v === undefined ? undefined : [v].flat())).describe('Only products currently stocked by any of these stores (e.g., "2107" for Alko Helsinki Kallio)'),
  isOrganic: z.boolean().optional().describe('Filter for organic products only'),
  isVegan: z.boolean().optional().describe('Filter for vegan-suitable products only'),
  minSmokiness: z.number().min(0).max(4).optional().describe('Minimum smokiness level (0-4, for whiskeys: 0=ei savuinen, 4=voimakkaan savuinen)'),
  maxSmokiness: z.number().min(0).max(4).optional().describe('Maximum smokiness level (0-4, for whiskeys: 0=ei savuinen, 4=voimakkaan savuinen)'),
  sortBy: z
    .enum(['price', 'name', 'alcohol', 'pricePerLiter'])
    .default('name')
    .describe('Field to sort by'),
  sortOrder: z.enum(['asc', 'desc']).default('asc').describe('Sort order'),
  limit: z.number().min(1).max(100).default(20).describe('Maximum number of results to return'),
  offset: z.number().min(0).default(0).describe('Number of results to skip for pagination'),
});

export type SearchProductsInput = z.infer<typeof searchProductsSchema>;

/**
 * Search products in the Alko catalog
 */
export async function searchProducts(input: SearchProductsInput) {
  // Ensure seed data is loaded if Firestore is empty
  await ensureData();

  logger.info('Searching products', { input });

  const cache = getCacheService();
  const firestore = getFirestoreService();

  // Build filters
  const filters: ProductSearchFilters = {
    query: input.query,
    type: input.type,
    country: input.country,
    minPrice: input.minPrice,
    maxPrice: input.maxPrice,
    minAlcohol: input.minAlcohol,
    maxAlcohol: input.maxAlcohol,
    assortment: input.assortment,
    beerType: input.beerType,
    isNew: input.isNew,
    minSmokiness: input.minSmokiness as 0 | 1 | 2 | 3 | 4 | undefined,
    maxSmokiness: input.maxSmokiness as 0 | 1 | 2 | 3 | 4 | undefined,
    minSize: input.minSize,
    maxSize: input.maxSize,
    packaging: input.packaging,
    closure: input.closure,
    grapes: input.grapes,
    foodPairings: input.foodPairings,
    tasteStyles: input.tasteStyles,
    producer: input.producer,
    vintage: input.vintage,
  };

  const certificates = [
    ...(input.certificates ?? []),
    ...(input.specialGroup ? [input.specialGroup] : []),
    ...(input.isOrganic ? ['Luomu'] : []),
    ...(input.isVegan ? ['Vegaaneille soveltuva tuote'] : []),
  ];
  if (certificates.length) filters.certificates = certificates;

  // Build options
  const options: ProductSearchOptions = {
    sortBy: input.sortBy,
    sortOrder: input.sortOrder,
    limit: input.limit,
    offset: input.offset,
  };

  // Store stock and regions need the live catalog: Firestore holds the product
  // data, but which store has what changes daily, and regions are not a
  // product field.
  const live: ApiFilter[] = [];
  if (input.storeId?.length) live.push({ field: 'storeId', value: input.storeId, method: 'eq' });
  if (input.region?.length) live.push({ field: 'regionId', value: await fetchRegionIds(input.region), method: 'eq' });
  if (live.some((f) => f.value.length === 0)) filters.productIds = new Set();
  else if (live.length) filters.productIds = await fetchProductIds(live);

  // Check cache first. Set values do not survive the cache key's JSON encoding,
  // so the live filters stand in for the id set.
  const cacheKey = { ...filters, productIds: live, ...options };
  const cached = cache.getSearchResults(cacheKey);
  if (cached) {
    logger.debug('Cache hit for search');
    return { ...cached, fromCache: true };
  }

  // Query Firestore
  const result = await firestore.searchProducts(filters, options);

  // Cache the results
  cache.setSearchResults(cacheKey, result);

  logger.info('Search completed', { found: result.products.length, total: result.total, hasMore: result.hasMore });

  return {
    ...result,
    fromCache: false,
  };
}

