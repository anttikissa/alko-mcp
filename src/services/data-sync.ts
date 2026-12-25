import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { validateProducts } from '../utils/product-validation.js';
import { getDatabase } from './database.js';
import { fetchAllProducts, fetchAllStores, fetchProductDetails } from './alko-api.js';
import type { SeedData, SeedProduct, SeedStore } from '../types/index.js';
import type { Product, Store } from '../types/index.js';
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SEED_DATA_PATH = path.join(__dirname, '..', '..', 'data', 'seed-data.json');

// Track if we've already checked/loaded seed data this session
let seedDataChecked = false;
let seedDataLoading: Promise<void> | null = null;

const SPIRIT_TYPE = /viski|konjak|brandy|rommi|vodka|viinat|liköör|katker/i;

/**
 * Data synchronization service for Alko product catalog
 */
export class DataSyncService {
  private database = getDatabase();

  /**
   * Sync the product catalog from Alko's search API
   */
  async syncProducts(): Promise<{
    success: boolean;
    productsProcessed: number;
    productsAdded: number;
    productsUpdated: number;
    errors: string[];
  }> {
    const syncLogId = await this.database.createSyncLog('product_sync', config.alkoProductApiUrl);
    const errors: string[] = [];

    try {
      // Fetch the catalog from Alko's product search API
      const shops = this.database.listStores(undefined, Infinity).filter((s) => s.outletType === 'store');
      const products = await fetchAllProducts(new Set(shops.map((s) => s.id)));
      logger.info(`Fetched ${products.length} products`);

      // Validate products
      const { valid, invalid } = validateProducts(products);
      logger.info(`Valid products: ${valid.length}, Invalid: ${invalid.length}`);

      for (const { product, errors: productErrors } of invalid) {
        errors.push(`Product ${product.id}: ${productErrors.join(', ')}`);
      }

      // Upsert to SQLite
      logger.info('Upserting products to SQLite');
      const { added, updated } = await this.database.upsertProducts(valid);

      const result = {
        success: true,
        productsProcessed: valid.length,
        productsAdded: added,
        productsUpdated: updated,
        errors,
      };

      await this.database.completeSyncLog(syncLogId, result);
      logger.info(`Sync completed: ${added} added, ${updated} updated`);

      return result;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(`Sync failed: ${errorMessage}`);
      await this.database.failSyncLog(syncLogId, errorMessage);

      return {
        success: false,
        productsProcessed: 0,
        productsAdded: 0,
        productsUpdated: 0,
        errors: [errorMessage],
      };
    }
  }

  /**
   * Save Alko's details (smoke, region, sugar, gift box) for listed spirits
   * that lack them. Slow on purpose: Alko blocks fast clients.
   */
  async syncSpiritDetails(pauseMs = 1500) {
    let saved = 0;
    for (const id of this.database.productsWithoutDetails(SPIRIT_TYPE)) {
      try {
        const { raw, fields } = await fetchProductDetails(id);
        this.database.updateProduct(id, fields, raw);
        saved++;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/returned (403|429)/.test(message)) throw error;
        logger.warn(`No details for ${id}, trying again on the next sync: ${message}`);
      }
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
    logger.info(`Saved details for ${saved} spirits`);
  }

  /**
   * Sync the store directory from Alko's store API
   */
  async syncStores(): Promise<{
    success: boolean;
    storesProcessed: number;
    errors: string[];
  }> {
    const syncLogId = await this.database.createSyncLog('store_sync', config.alkoStoresApiUrl);
    const errors: string[] = [];

    try {
      logger.info('Starting store sync');

      const stores = await fetchAllStores(body => this.database.saveResponse(config.alkoStoresApiUrl, body));
      this.database.upsertStores(stores, true);

      logger.info(`Synced ${stores.length} stores`);

      const result = {
        success: true,
        storesProcessed: stores.length,
        errors,
      };

      await this.database.completeSyncLog(syncLogId, {
        productsProcessed: stores.length,
        productsAdded: stores.length,
        productsUpdated: 0,
        errors,
      });

      return result;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      logger.error(`Store sync failed: ${errorMessage}`);
      await this.database.failSyncLog(syncLogId, errorMessage);

      return {
        success: false,
        storesProcessed: 0,
        errors: [errorMessage],
      };
    }
  }

  /**
   * Get sync status
   */
  async getSyncStatus(): Promise<{
    lastSync: Date | null;
    lastSyncStatus: string | null;
    productCount: number;
  }> {
    const recentLogs = await this.database.getRecentSyncLogs(1);
    const productCount = await this.database.getProductCount();

    if (recentLogs.length === 0) {
      return {
        lastSync: null,
        lastSyncStatus: null,
        productCount,
      };
    }

    const lastLog = recentLogs[0];
    return {
      lastSync: new Date(lastLog.startedAt),
      lastSyncStatus: lastLog.status,
      productCount,
    };
  }
}

// Singleton instance
let dataSyncService: DataSyncService | null = null;

export function getDataSyncService(): DataSyncService {
  if (!dataSyncService) {
    dataSyncService = new DataSyncService();
  }
  return dataSyncService;
}

/**
 * Convert SeedProduct to Product (add Timestamps)
 */
function seedProductToProduct(sp: SeedProduct): Product {
  const now = new Date().toISOString();
  return {
    ...sp,
    updatedAt: now,
    createdAt: now,
  };
}

/**
 * Convert SeedStore to Store (add Timestamps)
 */
function seedStoreToStore(ss: SeedStore): Store {
  return {
    ...ss,
    // Seed files written before pickup points were distinguished have no type.
    outletType: ss.outletType ?? 'store',
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Load seed data from bundled JSON file
 */
function loadSeedData(): SeedData | null {
  if (!fs.existsSync(SEED_DATA_PATH)) {
    logger.debug('No seed data file found', { path: SEED_DATA_PATH });
    return null;
  }

  try {
    const content = fs.readFileSync(SEED_DATA_PATH, 'utf-8');
    const data = JSON.parse(content) as SeedData;
    logger.debug('Loaded seed data', {
      version: data.version,
      products: data.products.length,
      stores: data.stores.length,
    });
    return data;
  } catch (error) {
    logger.error('Failed to load seed data', { error });
    return null;
  }
}

/**
 * Ensure SQLite has data, loading from bundled seed if empty.
 * This function is idempotent - it only loads data once per session
 * and only if the database is empty.
 *
 * Call this at the start of any tool that queries data.
 */
export async function ensureData(): Promise<void> {
  // Fast path: already checked this session
  if (seedDataChecked) {
    return;
  }

  // Prevent concurrent loading
  if (seedDataLoading) {
    return seedDataLoading;
  }

  seedDataLoading = (async () => {
    try {
      const database = getDatabase();
      const productCount = await database.getProductCount();

      if (productCount > 0) {
        logger.debug('SQLite already has data', { productCount });
        seedDataChecked = true;
        return;
      }

      // Database is empty, try to load seed data
      logger.info('SQLite is empty, attempting to load seed data...');

      const seedData = loadSeedData();
      if (!seedData) {
        logger.warn('No seed data available. Run "bun run sync-data" to populate the database.');
        seedDataChecked = true;
        return;
      }

      if (seedData.products.length === 0 && seedData.stores.length === 0) {
        logger.warn('Seed data file is empty. Run "bun run export-seed" to update it.');
        seedDataChecked = true;
        return;
      }

      // Load products
      if (seedData.products.length > 0) {
        logger.info('Loading seed products...', { count: seedData.products.length });
        const products = seedData.products.map(seedProductToProduct);
        await database.upsertProducts(products);
        logger.info('Loaded seed products', { count: products.length });
      }

      // Load stores
      if (seedData.stores.length > 0) {
        logger.info('Loading seed stores...', { count: seedData.stores.length });
        database.upsertStores(seedData.stores.map(seedStoreToStore));
        logger.info('Loaded seed stores', { count: seedData.stores.length });
      }

      logger.info('Seed data loaded successfully', {
        version: seedData.version,
        products: seedData.products.length,
        stores: seedData.stores.length,
      });

      seedDataChecked = true;
    } catch (error) {
      logger.error('Failed to ensure data', { error });
      // Mark as checked to avoid repeated failures
      seedDataChecked = true;
      throw error;
    } finally {
      seedDataLoading = null;
    }
  })();

  return seedDataLoading;
}
