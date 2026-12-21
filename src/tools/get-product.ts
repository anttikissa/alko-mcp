import { z } from 'zod';
import { getDatabase } from '../services/database.js';
import { getCacheService } from '../services/cache.js';
import { fetchProductDetails } from '../services/alko-api.js';
import { ensureData } from '../services/data-sync.js';
import { logger } from '../utils/logger.js';
import type { Product } from '../types/index.js';

/**
 * Get product tool schema
 */
export const getProductSchema = z.object({
  productId: z.string().describe('The Alko product ID (e.g., "906458")'),
  includeEnrichedData: z
    .boolean()
    .optional()
    .default(false)
    .describe(
      'Include imageUrl, productUrl, taste, usage tips, ingredients, food pairings, certificates and smokiness when available.'
    ),
});

export type GetProductInput = z.infer<typeof getProductSchema>;

/**
 * Get detailed information about a specific product
 */
export async function getProduct(input: GetProductInput): Promise<(Product & { imageUrl?: string; productUrl?: string }) | null> {
  // Ensure seed data is loaded if SQLite is empty
  await ensureData();

  logger.info('Getting product', { productId: input.productId, includeEnrichedData: input.includeEnrichedData });

  const cache = getCacheService();
  const database = getDatabase();

  // Check cache first
  const cached = cache.getProduct(input.productId);
  if (cached && !input.includeEnrichedData) {
    logger.debug('Cache hit for product');
    return cached;
  }

  // Query SQLite
  let product = await database.getProduct(input.productId);

  if (!product) {
    return null;
  }

  let details = input.includeEnrichedData ? database.getProductDetails(input.productId) : null;
  if (input.includeEnrichedData && !details) {
    try {
      const { fields, raw } = await fetchProductDetails(input.productId);
      details = raw;
      const updates = {
        ...fields,
        foodPairings: fields.foodPairings.length ? fields.foodPairings : product.foodPairings,
        certificates: [...new Set([...(product.certificates ?? []), ...fields.certificates])],
      };
      product = { ...product, ...updates };
      await database.updateProduct(input.productId, updates, raw);
      cache.clearSearches();
    } catch (error) {
      logger.warn('Failed to enrich product', { productId: input.productId, error });
    }
  }

  // Cache the result
  cache.setProduct(input.productId, product);

  logger.info('Product retrieved', { productId: input.productId, found: !!product, name: product?.name });

  if (!input.includeEnrichedData) return product;
  return {
    ...product,
    imageUrl: details?.data.imageUrl,
    productUrl: 'https://www.alko.fi/fi/tuotteet/' + encodeURIComponent(product.id),
  };
}

