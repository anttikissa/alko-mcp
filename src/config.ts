import type { AppConfig } from './types/index.js';
import { fileURLToPath } from 'node:url';

export const config: AppConfig = {
  port: parseInt(process.env.PORT || '8080', 10),
  host: process.env.HOST || '0.0.0.0',
  nodeEnv: (process.env.NODE_ENV || 'development') as AppConfig['nodeEnv'],
  databasePath: process.env.ALKO_DB || fileURLToPath(new URL('../alko.sqlite', import.meta.url)),
  alkoProductApiUrl: process.env.ALKO_PRODUCT_API_URL || 'https://www.alko.fi/api/search/product?lang=fi',
  alkoStoresApiUrl: process.env.ALKO_STORES_API_URL || 'https://www.alko.fi/api/stores',
  alkoAvailabilityApiUrl:
    process.env.ALKO_AVAILABILITY_API_URL || 'https://www.alko.fi/api/product-api/availability',
  scrapeRateLimitMs: parseInt(process.env.SCRAPE_RATE_LIMIT_MS || '2000', 10),
  scrapeCacheTtlMs: parseInt(process.env.SCRAPE_CACHE_TTL_MS || '3600000', 10),
  syncCronSchedule: process.env.SYNC_CRON_SCHEDULE || '0 2 * * *',
  apiToken: process.env.API_TOKEN,
};

/**
 * Validate configuration
 */
export function validateConfig(): void {
  if (config.port < 1 || config.port > 65535) {
    throw new Error(`Invalid PORT: ${config.port}`);
  }
  if (config.scrapeRateLimitMs < 1000) {
    throw new Error('SCRAPE_RATE_LIMIT_MS must be at least 1000ms');
  }
}
