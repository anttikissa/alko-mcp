import { DatabaseSync } from 'node:sqlite';
import { config } from '../config.js';
import { matchesClientFilters } from './product-filters.js';
import { fold, searchText } from '../utils/text.js';
import type {
  Product,
  ProductSearchFilters,
  ProductSearchOptions,
  ProductSearchResult,
  Store,
  StoredVivinoRating,
  SyncLog,
} from '../types/index.js';

function searchable(p: Product): string {
  return searchText([p.id, p.name, p.producer, p.country, p.region, p.type, p.subtype, p.description, p.grapes]
    .filter(Boolean).join(' '));
}

/**
 * Calculate relevance score for a product against a search query.
 * Higher scores = better matches. The phrase and words must come from searchText().
 *
 * Scoring:
 * - 120: Product ID
 * - 100: Exact phrase match in name
 * - 80: All words appear in name (not necessarily as phrase)
 * - 60: Exact phrase match in producer
 * - 50: All words in producer
 * - 40: Exact phrase in any other single field
 * - 30: All words in any other single field
 * - 20: Words found across multiple fields (baseline match)
 */
export function calculateRelevanceScore(product: Product, phrase: string, queryWords: string[]): number {
  if (product.id === phrase) {
    return 120;
  }

  const name = searchText(product.name || '');
  const producer = searchText(product.producer || '');

  // Check exact phrase match in name
  if (name.includes(phrase)) {
    return 100;
  }

  // Check all words in name
  if (queryWords.every(word => name.includes(word))) {
    return 80;
  }

  // Check exact phrase in producer
  if (producer.includes(phrase)) {
    return 60;
  }

  // Check all words in producer
  if (queryWords.every(word => producer.includes(word))) {
    return 50;
  }

  // Check other fields for exact phrase or all words in single field
  const otherFields = [
    product.country,
    product.region,
    product.type,
    product.subtype,
    product.description,
    product.grapes,
  ].filter(Boolean).map(f => searchText(f!));

  for (const field of otherFields) {
    if (field.includes(phrase)) {
      return 40;
    }
    if (queryWords.every(word => field.includes(word))) {
      return 30;
    }
  }

  // Baseline: words found across multiple fields
  return 20;
}

export class DatabaseService {
  private db: DatabaseSync;

  constructor(path = config.databasePath) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS products (id TEXT PRIMARY KEY, data TEXT NOT NULL, search TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS stores (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS syncLogs (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS vivinoRatings (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS productDetails (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS apiResponses (request TEXT NOT NULL, data TEXT NOT NULL, UNIQUE(request, data));
    `);
    this.refreshSearchText();
  }

  /** Rows keep the search text of the code that wrote them, so bring them up to date with searchable(). */
  private refreshSearchText() {
    const stale: string[][] = [];
    for (const row of this.db.prepare('SELECT data, search, id FROM products').iterate()) {
      const search = searchable(JSON.parse(row.data as string));
      if (search !== row.search) stale.push([search, row.id as string, row.data as string]);
    }
    if (!stale.length) return;
    // Another process may have rewritten a row since it was read.
    const update = this.db.prepare('UPDATE products SET search = ? WHERE id = ? AND data = ?');
    this.transaction(() => {
      for (const row of stale) update.run(...row);
    });
  }

  close() {
    this.db.close();
  }

  private transaction<T>(write: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = write();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private get<T>(table: string, id: string): T | null {
    const row = this.db.prepare(`SELECT data FROM ${table} WHERE id = ?`).get(id);
    return row ? JSON.parse(row.data as string) : null;
  }

  getProduct(id: string) {
    return this.get<Product>('products', id);
  }

  searchProducts(
    filters: ProductSearchFilters,
    options: ProductSearchOptions = {}
  ): ProductSearchResult {
    const { sortBy = 'name', sortOrder = 'asc', limit = 20, offset = 0 } = options;
    const conditions: string[] = [];
    const params: (string | number)[] = [];
    for (const key of ['type', 'country', 'beerType'] as const) {
      const wanted = filters[key];
      if (wanted) {
        const values = this.catalogValues(key).filter(value => fold(value) === fold(wanted));
        conditions.push(`data ->> '$.${key}' IN (${values.map(() => '?')})`);
        params.push(...values);
      }
    }
    for (const key of ['assortment', 'specialGroup'] as const) {
      if (filters[key]) {
        conditions.push(`data ->> '$.${key}' = ?`);
        params.push(filters[key]);
      }
    }
    if (filters.isNew !== undefined) {
      conditions.push("data ->> '$.isNew' = ?");
      params.push(Number(filters.isNew));
    }
    for (const [field, min, max] of [
      ['price', filters.minPrice, filters.maxPrice],
      ['alcoholPercentage', filters.minAlcohol, filters.maxAlcohol],
      ['smokiness', filters.minSmokiness, filters.maxSmokiness],
    ] as const) {
      if (min !== undefined) {
        conditions.push(`data ->> '$.${field}' >= ?`);
        params.push(min);
      }
      if (max !== undefined) {
        conditions.push(`data ->> '$.${field}' <= ?`);
        params.push(max);
      }
    }
    const phrase = searchText(filters.query ?? '');
    const queryWords = phrase.split(' ').filter(Boolean);
    // A query of punctuation alone matches nothing, not the whole catalog.
    if (filters.query?.trim() && !phrase) conditions.push('0');
    for (const word of queryWords) {
      conditions.push('instr(search, ?) > 0');
      params.push(word);
    }
    const field = { name: 'name', price: 'price', pricePerLiter: 'pricePerLiter', alcohol: 'alcoholPercentage' }[sortBy];
    const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
    const direction = sortOrder === 'desc' ? 'DESC' : 'ASC';
    const rows = this.db.prepare(`SELECT id, data FROM products ${where}
      ORDER BY data ->> '$.${field}' ${direction}, id ${direction}`);
    let products: Product[] = [];
    let total = 0;
    for (const row of rows.iterate(...params)) {
      if (filters.productIds && !filters.productIds.has(row.id as string)) continue;
      const product: Product = JSON.parse(row.data as string);
      if (!matchesClientFilters(product, filters)) continue;
      if (phrase || (total >= offset && total < offset + limit)) products.push(product);
      total++;
    }
    if (phrase) {
      // Sort by relevance score (highest first), then by name for stable ordering
      products = products
        .map(p => ({ product: p, score: calculateRelevanceScore(p, phrase, queryWords) }))
        .sort((a, b) => {
          if (b.score !== a.score) {
            return b.score - a.score;
          }
          // Secondary sort by name for stable ordering
          return a.product.name.localeCompare(b.product.name, 'fi');
        })
        .slice(offset, offset + limit)
        .map(item => item.product);
    }
    return { products, total, limit, offset, hasMore: total > offset + limit };
  }

  upsertProducts(products: Product[]) {
    const find = this.db.prepare('SELECT data FROM products WHERE id = ?');
    const put = this.db.prepare('INSERT OR REPLACE INTO products VALUES (?, ?, ?)');
    return this.transaction(() => {
      let added = 0;
      for (const product of products) {
        const existing = find.get(product.id);
        const next = { ...product };
        if (existing) {
          const old: Product = JSON.parse(existing.data as string);
          next.createdAt = old.createdAt;
          for (const key of ['tasteProfile', 'usageTips', 'servingSuggestion', 'ingredients', 'smokinessLabel'] as const) {
            next[key] ??= old[key];
          }
          next.smokiness ??= old.smokiness;
          next.foodPairings ??= old.foodPairings;
          next.certificates ??= old.certificates;
        } else {
          added++;
        }
        put.run(next.id, JSON.stringify(next), searchable(next));
      }
      return { added, updated: products.length - added };
    });
  }

  getProductDetails(id: string) {
    return this.get<{ data: import('./alko-api.js').ProductDetails }>('productDetails', id);
  }

  /** Products of the matching types from the last completed sync that have no saved details. */
  productsWithoutDetails(type: RegExp): string[] {
    return this.db.prepare(`SELECT id, data ->> 'type' AS type FROM products
      WHERE id NOT IN (SELECT id FROM productDetails) AND data ->> 'updatedAt' >= (
        SELECT max(data ->> 'startedAt') FROM syncLogs
        WHERE data ->> 'type' = 'product_sync' AND data ->> 'status' = 'completed')`)
      .all().filter(row => type.test(row.type as string)).map(row => row.id as string);
  }

  updateProduct(id: string, updates: Partial<Product>, details?: unknown) {
    this.transaction(() => {
      const product = this.getProduct(id);
      if (!product) throw new Error('Unknown product: ' + id);
      const next = { ...product, ...updates, updatedAt: new Date().toISOString() };
      this.db.prepare('UPDATE products SET data = ?, search = ? WHERE id = ?')
        .run(JSON.stringify(next), searchable(next), id);
      if (details) this.db.prepare('INSERT OR REPLACE INTO productDetails VALUES (?, ?)').run(id, JSON.stringify(details));
    });
  }

  getProductCount(): number {
    return this.db.prepare('SELECT count(*) AS n FROM products').get()!.n as number;
  }

  saveResponse(request: string, data: unknown) {
    this.db.prepare('INSERT OR IGNORE INTO apiResponses VALUES (?, ?)').run(request, JSON.stringify(data));
  }

  catalogValues(field: 'type' | 'beerType' | 'country') {
    return this.db.prepare(`SELECT DISTINCT data ->> '$.${field}' AS value FROM products WHERE value IS NOT NULL ORDER BY value`)
      .all().map(row => row.value as string);
  }

  getStore(id: string) {
    return this.get<Store>('stores', id);
  }

  listStores(city?: string, limit = 50): Store[] {
    let stores: Store[] = this.db.prepare('SELECT data FROM stores').all().map(row => JSON.parse(row.data as string));
    if (city) stores = stores.filter(s => fold(s.city) === fold(city));

    // Sort alphabetically by name for consistent results
    stores.sort((a, b) => a.name.localeCompare(b.name, 'fi'));

    return stores.slice(0, limit);
  }

  upsertStores(stores: Store[], replaceDirectory = false) {
    const put = this.db.prepare('INSERT OR REPLACE INTO stores VALUES (?, ?)');
    this.transaction(() => {
      if (replaceDirectory) {
        const active = new Set(stores.map(s => s.id));
        for (const previous of this.listStores(undefined, Infinity)) {
          if (active.has(previous.id)) continue;
          this.saveResponse('retired-store', previous);
          this.db.prepare('DELETE FROM stores WHERE id = ?').run(previous.id);
        }
      }
      for (const store of stores) put.run(store.id, JSON.stringify(store));
    });
  }

  createSyncLog(type: SyncLog['type'], sourceUrl: string) {
    const id = crypto.randomUUID();
    const log = {
      type,
      status: 'started',
      productsProcessed: 0,
      productsAdded: 0,
      productsUpdated: 0,
      errors: [],
      startedAt: new Date().toISOString(),
      completedAt: null,
      sourceUrl,
    };
    this.db.prepare('INSERT INTO syncLogs VALUES (?, ?)').run(id, JSON.stringify(log));
    return id;
  }

  private finishSync(id: string, update: Partial<SyncLog>) {
    const log = this.get<SyncLog>('syncLogs', id);
    this.db.prepare('UPDATE syncLogs SET data = ? WHERE id = ?')
      .run(JSON.stringify({ ...log, ...update, completedAt: new Date().toISOString() }), id);
  }

  completeSyncLog(id: string, result: Pick<SyncLog, 'productsProcessed' | 'productsAdded' | 'productsUpdated' | 'errors'>) {
    this.finishSync(id, { ...result, status: 'completed' });
  }

  failSyncLog(id: string, error: string) {
    this.finishSync(id, { status: 'failed', errors: [error] });
  }

  getRecentSyncLogs(limit = 10): SyncLog[] {
    return this.db.prepare("SELECT id, data FROM syncLogs ORDER BY data ->> '$.startedAt' DESC, rowid DESC LIMIT ?")
      .all(limit).map(row => ({ id: row.id, ...JSON.parse(row.data as string) }));
  }

  getVivinoRating(cacheKey: string) {
    return this.get<StoredVivinoRating>('vivinoRatings', cacheKey);
  }

  setVivinoRating(cacheKey: string, rating: Omit<StoredVivinoRating, 'cacheKey' | 'fetchedAt'>) {
    const data = { ...rating, cacheKey, fetchedAt: new Date().toISOString() };
    this.db.prepare('INSERT OR REPLACE INTO vivinoRatings VALUES (?, ?)').run(cacheKey, JSON.stringify(data));
  }
}

let database: DatabaseService | undefined;

export function getDatabase() {
  return database ??= new DatabaseService();
}
