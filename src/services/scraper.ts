import { chromium, Browser, BrowserContext, Page } from 'playwright';
import { LRUCache } from 'lru-cache';
import { Timestamp } from '@google-cloud/firestore';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { RateLimiter, ExponentialBackoff } from '../utils/rate-limiter.js';
import type { StoreAvailability, AvailabilityResult } from '../types/index.js';

/**
 * Enriched product data scraped from product page
 */
export interface EnrichedProductData {
  tasteProfile: string | null;
  usageTips: string | null;
  servingSuggestion: string | null;
  foodPairings: string[];
  certificates: string[];
  ingredients: string | null;
  smokiness: number | null;
  smokinessLabel: string | null;
}
import { getFirestoreService } from './firestore.js';

/**
 * Response item from Alko's availability API:
 * GET /api/product-api/availability/{productId}
 */
export interface AvailabilityApiResponse {
  id: string;           // Store ID (e.g., "2224")
  count: number;        // Exact stock quantity
  storeName: string;    // Store name (e.g., "Mynämäki")
  outletType: string;   // "1" = store
  address: string;      // Street address
  latitude: number;
  longitude: number;
  openHours: Array<{ hours: string; date: string }>;
  city: string;
  postalCode: string;
  open: boolean;        // Whether store is currently open
}

/**
 * Parse the availability API response into StoreAvailability entities.
 * Exported for testing.
 */
export function parseAvailabilityApiResponse(
  productId: string,
  apiData: AvailabilityApiResponse[]
): StoreAvailability[] {
  if (!Array.isArray(apiData)) {
    return [];
  }

  return apiData
    .filter((item) => item.count > 0)
    .map((item) => {
      const quantity = item.count;
      return {
        id: `${productId}_${item.id}`,
        productId,
        storeId: item.id,
        storeName: item.storeName,
        storeLink: `/fi/myymalat-palvelut/${item.id}`,
        quantity,
        status: (quantity > 5 ? 'in_stock' : quantity > 0 ? 'low_stock' : 'out_of_stock') as StoreAvailability['status'],
        lastUpdated: '',
        checkedAt: Timestamp.now(),
      };
    });
}

/**
 * Alko website scraper for store availability
 * Uses Playwright to bypass Incapsula bot protection
 */
export class AlkoScraper {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private sessionEstablished = false;
  private rateLimiter: RateLimiter;
  private backoff: ExponentialBackoff;
  private cache: LRUCache<string, AvailabilityResult>;
  private firestore = getFirestoreService();

  constructor() {
    this.rateLimiter = new RateLimiter(config.scrapeRateLimitMs);
    this.backoff = new ExponentialBackoff();
    this.cache = new LRUCache<string, AvailabilityResult>({
      max: 1000,
      ttl: config.scrapeCacheTtlMs,
    });
  }

  /**
   * Initialize the browser
   */
  async init(): Promise<void> {
    if (this.browser) {
      return;
    }

    logger.info('Initializing Playwright browser');

    this.browser = await chromium.launch({
      headless: true,
      args: [
        // Anti-detection
        '--disable-blink-features=AutomationControlled',
        '--disable-features=IsolateOrigins,site-per-process',
        // Required for Cloud Run / Docker
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',  // Use /tmp instead of /dev/shm (limited in containers)
        '--disable-gpu',             // No GPU in Cloud Run
        '--no-zygote',               // Disable zygote process (reduces memory)
        '--single-process',          // Run in single process (more stable in containers)
        // Performance optimizations
        '--disable-extensions',
        '--disable-background-networking',
        '--disable-default-apps',
        '--disable-sync',
        '--disable-translate',
        '--metrics-recording-only',
        '--no-first-run',
        '--safebrowsing-disable-auto-update',
        // Memory optimizations
        '--js-flags=--max-old-space-size=512',
      ],
    });

    this.context = await this.browser.newContext({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      viewport: { width: 1920, height: 1080 },
      locale: 'fi-FI',
      timezoneId: 'Europe/Helsinki',
    });

    this.page = await this.context.newPage();

    // Inject stealth script to avoid detection
    // Note: This runs in browser context so window/navigator are available
    await this.page.addInitScript(`
      Object.defineProperty(navigator, 'webdriver', {
        get: () => undefined,
      });
      window.chrome = { runtime: {} };
    `);

    logger.info('Browser initialized');
  }

  /**
   * Establish a session with Alko.fi
   */
  async establishSession(): Promise<void> {
    if (!this.page) {
      await this.init();
    }

    if (this.sessionEstablished) {
      return;
    }

    logger.info('Establishing session with Alko.fi');

    try {
      await this.page!.goto('https://www.alko.fi/', {
        waitUntil: 'domcontentloaded',
        timeout: 60000,
      });

      // Wait for potential challenge scripts to execute
      await this.page!.waitForTimeout(3000);

      // Accept cookies if dialog appears - OneTrust cookie consent
      try {
        const cookieButton = await this.page!.$(
          '#onetrust-accept-btn-handler, button:has-text("Hyväksy kaikki"), button[id*="cookie"], button[class*="cookie"]'
        );
        if (cookieButton) {
          logger.info('Dismissing cookie consent');
          await cookieButton.click();
          await this.page!.waitForTimeout(1000);
        }
      } catch {
        // Cookie dialog may not appear
      }

      this.sessionEstablished = true;
      this.backoff.reset();
      logger.info('Session established successfully');
    } catch (error) {
      logger.error('Failed to establish session', { error });
      throw error;
    }
  }

  /**
   * Get store availability for a product using Alko's availability API.
   * The new alko.fi site exposes /api/product-api/availability/{productId}
   * which returns JSON with store-level stock data.
   */
  async getProductAvailability(
    productId: string,
    productName?: string
  ): Promise<AvailabilityResult> {
    // Check cache first
    const cached = this.cache.get(productId);
    if (cached) {
      logger.debug(`Cache hit for product ${productId}`);
      return { ...cached, fromCache: true };
    }

    // Ensure we have a session
    if (!this.sessionEstablished) {
      await this.init();
      await this.establishSession();
    }

    // Apply rate limiting
    await this.rateLimiter.throttleWithJitter();

    logger.info(`Fetching availability for product ${productId} via API`);

    try {
      // Call the availability API from the browser context (uses session cookies)
      const apiData: AvailabilityApiResponse[] = await this.page!.evaluate(`
        (async () => {
          const resp = await fetch('/api/product-api/availability/${productId}');
          if (!resp.ok) throw new Error('API returned ' + resp.status);
          return resp.json();
        })()
      `);

      // Convert API response to StoreAvailability entities
      const stores: StoreAvailability[] = parseAvailabilityApiResponse(productId, apiData);

      const result: AvailabilityResult = {
        productId,
        productName: productName || productId,
        stores,
        checkedAt: new Date(),
        fromCache: false,
      };

      // Cache the result
      this.cache.set(productId, result);

      // Save to Firestore
      if (stores.length > 0) {
        await this.firestore.upsertAvailability(stores);
      }

      this.backoff.reset();
      logger.info(`Found availability in ${stores.length} stores for product ${productId}`);

      return result;
    } catch (error) {
      logger.error(`Failed to fetch availability for product ${productId}`, { error });

      // Apply exponential backoff
      await this.backoff.wait();

      // Reset session on persistent errors
      if (this.backoff['attempt'] > 3) {
        this.sessionEstablished = false;
      }

      throw error;
    }
  }

  /**
   * Get availability from cache or Firestore (without scraping)
   */
  async getCachedAvailability(productId: string): Promise<AvailabilityResult | null> {
    // Check memory cache
    const cached = this.cache.get(productId);
    if (cached) {
      return { ...cached, fromCache: true };
    }

    // Check Firestore
    const stores = await this.firestore.getAvailability(productId);
    if (stores.length > 0) {
      const result: AvailabilityResult = {
        productId,
        productName: productId,
        stores,
        checkedAt: stores[0].checkedAt.toDate(),
        fromCache: true,
      };

      // Populate memory cache
      this.cache.set(productId, result);

      return result;
    }

    return null;
  }

  /**
   * Scrape enriched product details from product page
   * Includes taste profile, usage tips, serving suggestions, and food pairings
   */
  async scrapeProductDetails(productId: string): Promise<EnrichedProductData | null> {
    // Ensure we have a session
    if (!this.sessionEstablished) {
      await this.init();
      await this.establishSession();
    }

    // Apply rate limiting
    await this.rateLimiter.throttleWithJitter();

    logger.info(`Scraping product details for ${productId}`);

    try {
      await this.page!.goto(`https://www.alko.fi/tuotteet/${productId}`, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });

      await this.page!.waitForTimeout(2000);

      const enrichedData: EnrichedProductData = await this.page!.evaluate(`
        (() => {
          const result = {
            tasteProfile: null,
            usageTips: null,
            servingSuggestion: null,
            foodPairings: [],
            certificates: [],
            ingredients: null,
            smokiness: null,
            smokinessLabel: null,
          };

          const bodyText = document.body.innerText || '';

          // Extract taste profile (the short description under the product name)
          // Format: "Punainen, keskitäyteläinen, vähätanniininen, makea, karhunvatukkainen..."
          // Added Vaaleanruskea for liqueurs like Valhalla Cream
          const tasteMatch = bodyText.match(/^[^\\n]*?((?:Punainen|Valkoinen|Rosee|Kullanvärinen|Meripihkan|Kirkas|Tumma|Vaalea|Vaaleanruskea|Täyteläinen|Keskitäyteläinen|Kevyt|Kuiva|Makea|Puolimakea)[^\\n]{10,200})/m);
          if (tasteMatch) {
            result.tasteProfile = tasteMatch[1].trim();
          }

          // Extract usage tips (KÄYTTÖVINKIT section)
          const vinkkiMatch = bodyText.match(/KÄYTTÖVINKIT\\s*([^]*?)(?=TARJOILU|Tuotteen mahdollisesti|$)/i);
          if (vinkkiMatch) {
            result.usageTips = vinkkiMatch[1].trim().substring(0, 500);
          }

          // Extract serving suggestion (TARJOILU section)
          const tarjoiluMatch = bodyText.match(/TARJOILU\\s*([^]*?)(?=Tuotteen mahdollisesti|Alko Oy|$)/i);
          if (tarjoiluMatch) {
            result.servingSuggestion = tarjoiluMatch[1].trim().substring(0, 500);
          }

          // Extract producer declared ingredients (TUOTTAJAN ILMOITTAMAT AINESOSAT section)
          // Stop at the next uppercase section header (e.g., PAKKAUS, SULJENTA, KÄYTTÖ)
          const ingredientsMatch = bodyText.match(/TUOTTAJAN ILMOITTAMAT AINESOSAT\\n([^]*?)(?=\\n[A-ZÄÖÅÜ][A-ZÄÖÅÜ\\/\\s]{2,}\\n|$)/);
          if (ingredientsMatch) {
            result.ingredients = ingredientsMatch[1].trim().substring(0, 1000);
          }

          // Extract whiskey smokiness level and label
          // Structure: div.smokiness > div.smokiness-label + div.smokiness-icons > div.smokiness-icon.smokey (0-4)
          const smokinessContainer = document.querySelector('.smokiness');
          if (smokinessContainer) {
            // Get label text
            const labelEl = smokinessContainer.querySelector('.smokiness-label');
            if (labelEl) {
              result.smokinessLabel = labelEl.textContent?.trim() || null;
            }

            // Count icons with 'smokey' class (0-4)
            const smokeyIcons = smokinessContainer.querySelectorAll('.smokiness-icon.smokey');
            result.smokiness = smokeyIcons.length;
          }

          // Extract certification labels from ecological certificate elements
          // These have class="ecological certificate link-tooltip" (not food pairings)
          const certElements = document.querySelectorAll('.ecological.certificate.link-tooltip[aria-label]');
          const seenCerts = new Set();

          certElements.forEach(el => {
            const ariaLabel = el.getAttribute('aria-label');
            if (ariaLabel && !seenCerts.has(ariaLabel)) {
              seenCerts.add(ariaLabel);
              result.certificates.push(ariaLabel);
            }
          });

          // Extract food pairing symbols from pdp-symbol-link elements with aria-label
          // Only use aria-label as the source to avoid duplicates from foodSymbol_XXX class names
          // which have slightly different formatting (e.g., "kana kalkkuna" vs "kana, kalkkuna")
          // Exclude elements that are certificates (have .ecological.certificate class)
          const foodSymbols = document.querySelectorAll('a.pdp-symbol-link[aria-label]:not(.ecological.certificate)');
          const seenPairings = new Set();

          foodSymbols.forEach(el => {
            const ariaLabel = el.getAttribute('aria-label');
            if (ariaLabel && !seenPairings.has(ariaLabel)) {
              seenPairings.add(ariaLabel);
              result.foodPairings.push(ariaLabel);
            }
          });

          return result;
        })()
      `);

      this.backoff.reset();
      logger.info(`Scraped product details for ${productId}`, {
        hasTaste: !!enrichedData.tasteProfile,
        hasTips: !!enrichedData.usageTips,
        hasServing: !!enrichedData.servingSuggestion,
        hasIngredients: !!enrichedData.ingredients,
        pairingsCount: enrichedData.foodPairings.length,
        certificatesCount: enrichedData.certificates.length,
        smokiness: enrichedData.smokiness,
        smokinessLabel: enrichedData.smokinessLabel,
      });

      return enrichedData;
    } catch (error) {
      logger.error(`Failed to scrape product details for ${productId}`, { error });
      await this.backoff.wait();

      if (this.backoff['attempt'] > 3) {
        this.sessionEstablished = false;
      }

      return null;
    }
  }

  /**
   * Search products by food symbol (food pairing)
   * Returns an array of product IDs that pair well with the specified food
   */
  async searchByFoodSymbol(
    foodSymbolId: string,
    limit: number = 20
  ): Promise<string[]> {
    // Ensure we have a session
    if (!this.sessionEstablished) {
      await this.init();
      await this.establishSession();
    }

    // Apply rate limiting
    await this.rateLimiter.throttleWithJitter();

    logger.info(`Searching products by food symbol: ${foodSymbolId}`);

    try {
      // Build the search URL with food symbol filter
      // Format: SearchParameter contains URL-encoded query with foodSymbolId
      // Note: ContextCategoryUUID is not required - Intershop search works without it
      const searchParams = `@QueryTerm=*&${foodSymbolId}&OnlineFlag=1`;
      const encodedParams = encodeURIComponent(searchParams);
      const pageSize = Math.min(limit, 48); // Alko max is 48 per page
      const url = `https://www.alko.fi/tuotteet/tuotelistaus?SearchTerm=*&PageSize=${pageSize}&SearchParameter=${encodedParams}`;

      await this.page!.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: 30000,
      });

      await this.page!.waitForTimeout(3000);

      // Extract product IDs from the search results
      // Product tiles have links like /tuotteet/123456
      const productIds: string[] = await this.page!.evaluate(`
        (() => {
          const ids = [];
          const seenIds = new Set();

          // Find all product links
          const productLinks = document.querySelectorAll('a[href*="/tuotteet/"]');

          productLinks.forEach(link => {
            const href = link.getAttribute('href') || '';
            // Extract product ID (6-digit number)
            const match = href.match(/\\/tuotteet\\/(\\d{6})/);
            if (match && !seenIds.has(match[1])) {
              seenIds.add(match[1]);
              ids.push(match[1]);
            }
          });

          return ids;
        })()
      `);

      this.backoff.reset();
      logger.info(`Found ${productIds.length} products for food symbol ${foodSymbolId}`);

      return productIds;
    } catch (error) {
      logger.error(`Failed to search by food symbol ${foodSymbolId}`, { error });
      await this.backoff.wait();

      if (this.backoff['attempt'] > 3) {
        this.sessionEstablished = false;
      }

      throw error;
    }
  }

  /**
   * Close the browser
   */
  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
      this.context = null;
      this.page = null;
      this.sessionEstablished = false;
      logger.info('Browser closed');
    }
  }

  /**
   * Check if the scraper is initialized
   */
  isInitialized(): boolean {
    return this.browser !== null && this.sessionEstablished;
  }
}

// Singleton instance
let scraperInstance: AlkoScraper | null = null;

export function getAlkoScraper(): AlkoScraper {
  if (!scraperInstance) {
    scraperInstance = new AlkoScraper();
  }
  return scraperInstance;
}
