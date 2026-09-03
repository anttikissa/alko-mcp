import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { Timestamp } from '@google-cloud/firestore';
import type { Product } from '../types/index.js';

/**
 * Alko.fi product search API.
 *
 * Replaces the old Excel price list, whose Intershop URL was removed when Alko
 * migrated off Intershop. The site's own search is backed by this endpoint; it
 * needs no authentication and returns richer data than the spreadsheet did.
 */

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
  grapes?: string[];
  closures?: string[];
  packageSizes?: string[];
  packageTypes?: string[];
  productGroupName?: string[];
  selectionTypes?: string[];
  tasteStyles?: string[];
  foodSymbolId?: string[];
  imageUrl?: string;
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
  if (!groups || groups.length === 0) return 'muu';
  return groups.reduce((a, b) => (b.length > a.length ? b : a));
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

function toProduct(raw: AlkoApiProduct): Product {
  const now = Timestamp.now();
  const volume = typeof raw.volume === 'number' ? raw.volume : 0;
  const groups = raw.productGroupName;

  return {
    id: String(raw.id),
    name: raw.name,
    // Not exposed by the search API - the old Excel had these columns.
    producer: '',
    ean: '',

    price: raw.price,
    pricePerLiter: volume > 0 ? Math.round((raw.price / volume) * 100) / 100 : 0,

    bottleSize: firstLabel(raw.packageSizes) ?? (volume > 0 ? `${volume} l` : ''),
    packagingType: firstLabel(raw.packageTypes),
    closureType: firstLabel(raw.closures),

    type: productType(groups),
    subtype: firstLabel(raw.tasteStyles),
    specialGroup: null,
    beerType: beerType(groups),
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
    certificates: null,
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
    isNew: false,

    updatedAt: now,
    createdAt: now,
  };
}

async function fetchPage(skip: number, top: number): Promise<{ products: Product[]; total: number }> {
  const response = await fetch(config.alkoProductApiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/151.0.0.0 Safari/537.36',
      Accept: 'application/json',
    },
    body: JSON.stringify({ top, skip, search: '*', seed: PAGE_SEED, includeFacets: false }),
  });

  if (!response.ok) {
    throw new Error(`Alko API returned ${response.status} ${response.statusText}`);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(`Alko API returned ${contentType} instead of JSON - the endpoint may have moved`);
  }

  const body = (await response.json()) as { '@odata.count'?: number; value?: AlkoApiProduct[] };
  const rows = body.value ?? [];

  return {
    products: rows.map(toProduct),
    total: body['@odata.count'] ?? rows.length,
  };
}

/**
 * Fetch the full Alko catalog, one page at a time.
 */
export async function fetchAllProducts(): Promise<Product[]> {
  logger.info('Fetching product catalog from Alko API');

  const first = await fetchPage(0, PAGE_SIZE);
  const total = first.total;
  const products = [...first.products];

  logger.info(`Catalog reports ${total} products; fetched ${products.length}`);

  while (products.length < total) {
    const page = await fetchPage(products.length, PAGE_SIZE);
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
