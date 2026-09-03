import { z } from 'zod';
import { fetchProductAvailability, fetchProductStock } from '../services/alko-api.js';
import { getFirestoreService } from '../services/firestore.js';
import { ensureData } from '../services/data-sync.js';
import { logger } from '../utils/logger.js';
import type { AvailabilityResult } from '../types/index.js';

/**
 * Get availability tool schema
 */
export const getAvailabilitySchema = z.object({
  productId: z.string().describe('The Alko product ID (e.g., "906458")'),
  city: z.string().optional().describe('Filter by city name (e.g., "Helsinki", "Tampere")'),
});

export type GetAvailabilityInput = z.infer<typeof getAvailabilitySchema>;

/**
 * Get store availability for a product.
 *
 * Alko's availability endpoint returns exact bottle counts per outlet, so this
 * is two plain requests and no browser: one for the shelves, one for the
 * product record's webshop fields.
 */
export async function getAvailability(input: GetAvailabilityInput): Promise<AvailabilityResult | null> {
  // Ensure seed data is loaded if Firestore is empty
  await ensureData();

  logger.info('Getting availability', { productId: input.productId, city: input.city });

  const firestore = getFirestoreService();

  const [product, stores, stock] = await Promise.all([
    firestore.getProduct(input.productId),
    fetchProductAvailability(input.productId, input.city),
    fetchProductStock(input.productId),
  ]);

  // A product Alko has never heard of has no availability to report; one that
  // exists but sits in no store legitimately returns an empty list.
  if (!stock && stores.length === 0) {
    return null;
  }

  stores.sort((a, b) => a.storeName.localeCompare(b.storeName, 'fi'));

  logger.info('Availability resolved', {
    productId: input.productId,
    stores: stores.length,
    bottles: stores.reduce((sum, store) => sum + (store.quantity ?? 0), 0),
  });

  return {
    productId: input.productId,
    productName: product?.name ?? input.productId,
    stores,
    onlineAvailability: stock?.onlineAvailability ?? false,
    webshopStock: stock?.webshopStock ?? null,
    checkedAt: new Date(),
    fromCache: false,
  };
}
