import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { fold } from '../utils/text.js';
import type { Product, Store, StoreAvailability } from '../types/index.js';

/**
 * Alko.fi product search API.
 *
 * Replaces the old Excel price list, whose Intershop URL was removed when Alko
 * migrated off Intershop. The site's own search is backed by this endpoint; it
 * needs no authentication and returns richer data than the spreadsheet did.
 */

/** Alko blocks requests that arrive without a browser-shaped User-Agent. */
export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36';

const PAGE_SIZE = 1000;

/**
 * The API randomises result order per request, so paging without a fixed seed
 * re-serves rows already seen and silently drops ~35% of the catalog. Any
 * constant works; it only has to stay the same across one paged run.
 */
const PAGE_SEED = 20250101;

/** Raw row as returned by the search API. */
interface AlkoApiProduct {
  id: string;
  name: string;
  price: number;
  abv: number;
  volume: number;
  taste?: string;
  additionalInfo?: string;
  countryName?: string;
  producer?: string;
  /** Pipe-encoded, e.g. "certificateId|certificate_001|Luomu". */
  certificateClass?: string[];
  grapes?: string[];
  closures?: string[];
  packageSizes?: string[];
  packageTypes?: string[];
  productGroupName?: string[];
  beerStyleName?: string[];
  selectionTypes?: string[];
  tasteStyles?: string[];
  foodSymbolId?: string[];
  imageUrl?: string;
  /** Ids of the stores that currently stock the product. */
  storeId?: string[];
  onlineAvailability?: boolean;
  webshopStock?: number;
}

/**
 * Facet values arrive pipe-encoded as `facetId|key|label`, e.g.
 * "packageSizeId|packageSize_0x75|0,75 l". The label is the last segment.
 */
function label(encoded: string | undefined): string | null {
  if (!encoded) return null;
  const parts = encoded.split('|').filter((p) => p.length > 0);
  return parts.length > 0 ? parts[parts.length - 1] : null;
}

function firstLabel(values: string[] | undefined): string | null {
  return values && values.length > 0 ? label(values[0]) : null;
}

/** Beer styles carry their own product group; everything else has none. */
const BEER_TYPES = new Set([
  'ipa',
  'lager',
  'ale',
  'stout & porter',
  'vehnäolut',
  'erikoisuus',
  'vahva lager',
  'pils',
  'tumma lager',
]);

/**
 * productGroupName holds several increasingly specific labels, e.g.
 * ["kuohuviinit", "samppanjat", "kuohuviinit ja samppanjat"]. The longest is
 * the closest match to the old spreadsheet's Tyyppi column.
 */
function productType(groups: string[] | undefined): string {
  // "hanapakkaukset" is a packaging collection, not a type: a bag-in-box red
  // is still "punaviinit", as alko.fi's type filter treats it.
  const types = groups?.filter((g) => g !== 'hanapakkaukset');
  if (!types || types.length === 0) return groups?.[0] ?? 'muu';
  return types.reduce((a, b) => (b.length > a.length ? b : a));
}

function beerType(groups: string[] | undefined): string | null {
  if (!groups) return null;
  return groups.find((g) => BEER_TYPES.has(g.toLowerCase())) ?? null;
}

/** Vintages are not a separate field any more; they are part of the name. */
function vintage(name: string): number | null {
  const match = name.match(/\b(19|20)\d{2}\b/);
  if (!match) return null;
  const year = parseInt(match[0], 10);
  return year >= 1900 && year <= new Date().getFullYear() + 1 ? year : null;
}

function toProduct(raw: AlkoApiProduct, shops: Set<string>): Product {
  const now = new Date().toISOString();
  const volume = typeof raw.volume === 'number' ? raw.volume : 0;
  const groups = raw.productGroupName;

  return {
    id: String(raw.id),
    name: raw.name,
    producer: raw.producer ?? '',
    // Not exposed by the search API - the old Excel had this column.
    ean: '',

    price: raw.price,
    pricePerLiter: volume > 0 ? Math.round((raw.price / volume) * 100) / 100 : 0,

    bottleSize: firstLabel(raw.packageSizes) ?? (volume > 0 ? `${volume} l` : ''),
    packagingType: firstLabel(raw.packageTypes),
    closureType: firstLabel(raw.closures),

    type: productType(groups),
    subtype: firstLabel(raw.tasteStyles),
    specialGroup: null,
    beerType: firstLabel(raw.beerStyleName) ?? beerType(groups),
    sortCode: 0,

    country: raw.countryName ?? '',
    region: null,

    vintage: vintage(raw.name),
    grapes: raw.grapes?.map((g) => label(g)).filter(Boolean).join(', ') || null,
    labelNotes: null,

    description: raw.taste || null,
    notes: raw.additionalInfo || null,

    tasteProfile: null,
    usageTips: null,
    servingSuggestion: null,
    foodPairings: raw.foodSymbolId?.map((s) => s.replace(/^foodSymbol_/, '')) ?? null,
    certificates: raw.certificateClass?.map((c) => label(c)).filter((c): c is string => !!c) ?? null,
    ingredients: null,

    smokiness: null,
    smokinessLabel: null,

    alcoholPercentage: typeof raw.abv === 'number' ? raw.abv : 0,
    acids: null,
    sugar: null,
    energy: null,

    originalGravity: null,
    colorEBC: null,
    bitternessEBU: null,

    assortment: firstLabel(raw.selectionTypes) ?? 'vakiovalikoima',
    // storeId also lists warehouses, so count only the stores in the directory.
    storeCount: raw.storeId?.filter((id) => shops.has(id)).length ?? 0,
    isNew: false,

    updatedAt: now,
    createdAt: now,
  };
}

export interface ProductDetails {
  productId: string;
  imageUrl?: string;
  adjectives?: string[];
  marketingUsage?: string;
  ingredientsList?: string;
  ingredients?: string;
  scales?: { title: string; value: number; label: string }[];
  classifications?: { symbolId: string }[];
  communicationCertificates?: { names: { name: string }[] }[];
  characteristics?: { type: string }[];
  certificates?: { organic?: boolean; cultivation?: boolean; production?: boolean; ethical?: boolean };
}

export async function fetchProductDetails(id: string) {
  const response = await fetch(`https://www.alko.fi/api/product-api/products/${encodeURIComponent(id)}`, {
    headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
    throw new Error(`Alko product details returned ${response.status} ${response.headers.get('content-type')}`);
  }
  const raw = await response.json() as { data: ProductDetails };
  if (raw.data?.productId !== id) throw new Error(`Missing details for ${id}`);
  return { raw, fields: detailFields(raw.data) };
}

export function detailFields(data: ProductDetails) {
  const smoke = data.scales?.find(s => s.title === 'Savuisuus');
  const certificates = new Set(data.communicationCertificates?.flatMap(c => c.names.map(n => n.name)));
  if (data.characteristics?.some(c => c.type === 'vegan')) certificates.add('Vegaaneille soveltuva tuote');
  if (data.certificates?.organic) certificates.add('Luomu');
  if (data.certificates?.cultivation) certificates.add('Viljely');
  if (data.certificates?.production) certificates.add('Tuotanto');
  if (data.certificates?.ethical) certificates.add('Työolot');
  return {
    tasteProfile: data.adjectives?.join(', ') || null,
    usageTips: data.marketingUsage?.trim() || null,
    ingredients: data.ingredientsList?.trim() || data.ingredients?.trim() || null,
    foodPairings: data.classifications?.map(c => c.symbolId.replace(/^foodSymbol_/, '')) ?? [],
    certificates: [...certificates],
    smokiness: smoke?.value ?? null,
    smokinessLabel: smoke?.label ?? null,
  };
}

/** A filter clause the search API understands. */
export interface ApiFilter {
  field: string;
  value: string[];
  method: 'eq';
}

async function search(
  body: Record<string, unknown>
): Promise<{ rows: AlkoApiProduct[]; total: number }> {
  const response = await fetch(config.alkoProductApiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': BROWSER_USER_AGENT,
      Accept: 'application/json',
    },
    body: JSON.stringify({ search: '*', includeFacets: false, ...body }),
  });

  if (!response.ok) {
    throw new Error(`Alko API returned ${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(`Alko API returned ${contentType} instead of JSON - the endpoint may have moved`);
  }

  const payload = (await response.json()) as { '@odata.count'?: number; value?: AlkoApiProduct[] };
  const rows = payload.value ?? [];

  return { rows, total: payload['@odata.count'] ?? rows.length };
}

async function fetchPage(
  skip: number,
  top: number,
  shops: Set<string>
): Promise<{ products: Product[]; total: number }> {
  const { rows, total } = await search({ top, skip, seed: PAGE_SEED });
  return { products: rows.map((row) => toProduct(row, shops)), total };
}

/**
 * Fetch the full Alko catalog, one page at a time. `shops` holds the ids of
 * the real stores, for the store counts.
 */
export async function fetchAllProducts(shops: Set<string>): Promise<Product[]> {
  logger.info('Fetching product catalog from Alko API');

  const first = await fetchPage(0, PAGE_SIZE, shops);
  const total = first.total;
  const products = [...first.products];

  logger.info(`Catalog reports ${total} products; fetched ${products.length}`);

  while (products.length < total) {
    const page = await fetchPage(products.length, PAGE_SIZE, shops);
    if (page.products.length === 0) {
      logger.warn(`API returned an empty page at skip=${products.length}; stopping early`);
      break;
    }
    products.push(...page.products);
    logger.info(`Fetched ${products.length}/${total} products`);
  }

  const unique = new Map(products.map((p) => [p.id, p]));
  if (unique.size < total) {
    logger.warn(`Collected ${unique.size} unique products but the API reports ${total} - paging may be unstable`);
  }

  return [...unique.values()];
}

/**
 * Alko.fi store directory.
 *
 * Replaces the Playwright scrape of the store finder page, which broke when
 * the page became client-rendered. The endpoint the page itself calls returns
 * every outlet in one request, with coordinates and eleven days of opening
 * hours - more than the scrape ever recovered, and without a browser.
 */

/** Raw row as returned by the store API. Swedish `_sv` twins are ignored. */
interface AlkoApiStore {
  id: string;
  name: string;
  address: string;
  postalCode: string;
  postOffice: string;
  city: string;
  openHours?: Array<{ hours: string; date: string }>;
  openHoursException?: AlkoApiStore['openHours'];
  unobstructured?: string;
  /** "1" for an Alko store, "2" for a pickup point (Noutopiste). */
  outletType: string;
  longitude: number;
  latitude: number;
}

/**
 * Hours come as "9–21" with an en dash, or "kiinni" when shut. Normalise to
 * the "9-21"/"SULJETTU" shapes the store-hours tool already parses.
 */
function normalizeHours(hours: string | undefined): string | null {
  if (!hours) return null;
  const trimmed = hours.trim();
  if (!trimmed || /^(kiinni|suljettu)$/i.test(trimmed)) return 'SULJETTU';
  return trimmed.replace(/[–—]/g, '-');
}

/** Local date in Helsinki as YYYY-MM-DD, to match the API's date keys. */
const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Helsinki' });
export function helsinkiDate(when = new Date()): string {
  return localDate.format(when);
}

function schedule(rows: AlkoApiStore['openHours']) {
  return (rows ?? []).map(({ date, hours }) => ({ date, hours: normalizeHours(hours) }));
}

function toStore(raw: AlkoApiStore): Store {
  const isPickup = raw.outletType === '2';
  const holidayExceptions = schedule(raw.openHoursException);
  const weeklyHours = schedule(raw.openHours).map(day => holidayExceptions.find(h => h.date === day.date) ?? day);
  const today = helsinkiDate();
  const tomorrow = new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
  const hoursOn = (date: string) => [...holidayExceptions, ...weeklyHours].find(h => h.date === date)?.hours ?? null;

  return {
    id: String(raw.id),
    // Pickup points are already named "Noutopiste X"; only shops need the prefix.
    name: isPickup ? raw.name : `Alko ${raw.name}`,
    city: raw.city,
    address: raw.address,
    postalCode: raw.postalCode,
    coordinates:
      typeof raw.latitude === 'number' && typeof raw.longitude === 'number'
        ? { lat: raw.latitude, lng: raw.longitude }
        : null,
    storeLink: `/fi/myymalat-palvelut/${raw.id}`,
    // Not exposed by the store API; the old per-store scrape had these.
    phone: null,
    email: null,
    outletType: isPickup ? 'pickup' : 'store',
    accessibility: raw.unobstructured?.trim() || undefined,
    weeklyHours,
    holidayExceptions,
    openingHoursToday: hoursOn(today),
    openingHoursTomorrow: hoursOn(tomorrow),
    updatedAt: new Date().toISOString(),
  };
}

/** Fetch every Alko outlet: shops and pickup points alike. */
export async function fetchAllStores(save?: (body: unknown) => void): Promise<Store[]> {
  logger.info('Fetching store directory from Alko API');

  const response = await fetch(config.alkoStoresApiUrl, {
    headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Alko store API returned ${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(`Alko store API returned ${contentType} instead of JSON - the endpoint may have moved`);
  }

  const body = (await response.json()) as { data?: AlkoApiStore[]; totalAmount?: number };
  save?.(body);
  const rows = body.data ?? [];

  if (rows.length === 0) {
    throw new Error('Alko store API returned no stores');
  }

  if (body.totalAmount !== undefined && rows.length !== body.totalAmount) throw new Error('Incomplete store directory');
  logger.info(`Fetched ${rows.length} outlets`);

  return rows.map(toStore);
}

/** What the search API knows about where a product can be had. */
export interface ProductStock {
  /**
   * Ids of the stores stocking it. A few ids in here are not physical outlets
   * - they are Alko's own web stock - and simply do not resolve against the
   * store directory.
   */
  storeIds: string[];
  onlineAvailability: boolean;
  webshopStock: number | null;
}

/**
 * Look up where a single product is stocked.
 *
 * Every product record carries the ids of the stores holding it, so this is
 * one request with no browser - where the old path drove Playwright through
 * the product page. What is lost is the quantity band the page showed
 * ("6-10"); the API reports presence only.
 */
export async function fetchProductStock(productId: string): Promise<ProductStock | null> {
  const { rows } = await search({
    top: 1,
    skip: 0,
    filters: [{ field: 'id', value: [productId], method: 'eq' }],
  });

  const row = rows[0];
  if (!row) {
    logger.warn(`Alko API has no product ${productId}`);
    return null;
  }

  return {
    storeIds: row.storeId ?? [],
    onlineAvailability: row.onlineAvailability ?? false,
    webshopStock: typeof row.webshopStock === 'number' ? row.webshopStock : null,
  };
}

/**
 * Ids of every product a given store currently stocks.
 *
 * A large store carries a few thousand products, so this pages like the full
 * catalog fetch does, with the same fixed seed.
 */
export async function fetchStoreProductIds(storeId: string): Promise<Set<string>> {
  return fetchProductIds([{ field: 'storeId', value: [storeId], method: 'eq' }]);
}

/**
 * Ids of every product matching live search API filters, e.g. several stores
 * or a region. Filters on different fields combine with AND, values within one
 * field with OR - the same as the alko.fi filter panel.
 */
export async function fetchProductIds(filters: ApiFilter[]): Promise<Set<string>> {
  const ids = new Set<string>();
  let skip = 0;

  for (;;) {
    const { rows, total } = await search({ top: PAGE_SIZE, skip, seed: PAGE_SEED, filters });
    if (rows.length === 0) break;

    for (const row of rows) ids.add(String(row.id));
    skip += rows.length;

    if (skip >= total) {
      if (ids.size < total) {
        logger.warn(`Filter ${JSON.stringify(filters)} reports ${total} products but only ${ids.size} were unique`);
      }
      break;
    }
  }

  logger.info(`Filter ${JSON.stringify(filters)} matches ${ids.size} products`);
  return ids;
}

/**
 * Region ids ("FRA_bourgogne") whose name part matches the given region
 * names. The search API exposes regions only as filter facets, never as a
 * product field, so they are resolved here and filtered live.
 */
export async function fetchRegionIds(names: string[]): Promise<string[]> {
  const response = await fetch(config.alkoProductApiUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
    body: JSON.stringify({ search: '*', top: 0, includeFacets: true }),
  });
  if (!response.ok) throw new Error(`Alko API returned ${response.status} ${response.statusText}`);
  const payload = (await response.json()) as { '@search.facets'?: { regionId?: { value: string }[] } };
  const all = (payload['@search.facets']?.regionId ?? []).map((f) => f.value);
  const wanted = names.map(fold);
  return all.filter((id) => wanted.some((w) => fold(id.slice(id.indexOf('_') + 1)).includes(w)));
}

/**
 * One outlet's stock for a product, from
 * GET /api/product-api/availability/{productId}.
 */
export interface AvailabilityApiResponse {
  id: string;           // Store ID (e.g., "2224")
  count: number;        // Exact stock quantity
  storeName: string;    // Store name (e.g., "Mynämäki")
  outletType: string;   // "1" = store, "2" = pickup point
  address: string;      // Street address
  latitude: number;
  longitude: number;
  openHours: Array<{ hours: string; date: string }>;
  city: string;         // Reported in upper case ("HELSINKI")
  postalCode: string;
  open: boolean;        // Whether the store is open right now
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

  const checkedAt = new Date().toISOString();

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
        status: (quantity > 5 ? 'in_stock' : 'low_stock') as StoreAvailability['status'],
        // The product page used to show a "last counted" date; the API has no
        // equivalent field.
        lastUpdated: null,
        checkedAt,
      };
    });
}

/**
 * Exact per-store stock for one product.
 *
 * Alko's own availability endpoint answers this directly, with bottle counts
 * the search API's storeId array cannot give. It needs no browser - only a
 * browser-shaped User-Agent, like every other alko.fi API.
 */
export async function fetchProductAvailability(
  productId: string,
  city?: string
): Promise<StoreAvailability[]> {
  const url = `${config.alkoAvailabilityApiUrl}/${encodeURIComponent(productId)}`;

  const response = await fetch(url, {
    headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`Alko availability API returned ${response.status} ${response.statusText}`);
  }

  // Alko serves its 404 page with HTTP 200, so the status alone proves nothing.
  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(
      `Alko availability API returned ${contentType} instead of JSON - the endpoint may have moved`
    );
  }

  const rows = (await response.json()) as AvailabilityApiResponse[];
  const wanted = city
    ? (Array.isArray(rows) ? rows : []).filter(
        (row) => fold(row.city || '') === fold(city)
      )
    : rows;

  return parseAvailabilityApiResponse(productId, wanted);
}
