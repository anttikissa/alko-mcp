export * from './product.js';
export * from './store.js';
export * from './availability.js';
export * from './seed-data.js';
export * from './vivino.js';
export * from './food-symbols.js';

/**
 * Sync log for tracking data synchronization
 */
export interface SyncLog {
  id: string;
  type: 'product_sync' | 'availability_sync' | 'store_sync';
  status: 'started' | 'completed' | 'failed';
  productsProcessed: number;
  productsAdded: number;
  productsUpdated: number;
  errors: string[];
  startedAt: string;
  completedAt: string | null;
  sourceUrl: string;
}

/**
 * Application configuration
 */
export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: 'development' | 'production' | 'test';
  databasePath: string;
  alkoProductApiUrl: string;
  alkoStoresApiUrl: string;
  alkoAvailabilityApiUrl: string;
  scrapeRateLimitMs: number;
  scrapeCacheTtlMs: number;
  syncCronSchedule: string;
  apiToken: string | undefined;
}
