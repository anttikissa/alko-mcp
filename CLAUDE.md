# Alko MCP Server

MCP (Model Context Protocol) server for querying the Alko.fi alcohol product catalog. Provides Claude Desktop with tools to search products, check store availability, and get recommendations.

**Note:** All tools return compact JSON (null values stripped) for efficient LLM processing. The LLM formats the response for human display.

## Requirements

- Bun 1.4.4+ with built-in SQLite
- Playwright only for Vivino ratings

## Project Structure

```
alko-mcp/
├── src/
│   ├── server.ts           # MCP server entry point (stdio transport)
│   ├── config.ts           # Configuration and environment variables
│   ├── tools/              # MCP tool implementations
│   │   ├── search-products.ts
│   │   ├── get-product.ts
│   │   ├── get-recommendations.ts
│   │   ├── list-stores.ts
│   │   ├── get-store-hours.ts
│   │   ├── get-availability.ts
│   │   └── get-sync-status.ts
│   ├── services/
│   │   ├── alko-api.ts     # Alko.fi JSON APIs: catalog, stores, availability
│   │   ├── database.ts    # SQLite database operations
│   │   ├── vivino-scraper.ts # Vivino ratings
│   │   ├── cache.ts        # LRU cache for search results
│   │   └── data-sync.ts    # Product and store sync orchestration
│   ├── types/
│   │   └── index.ts        # TypeScript type definitions
│   └── utils/
│       ├── logger.ts       # Pino logger (writes to stderr + /tmp/alko-mcp.log)
│       ├── rate-limiter.ts # Rate limiting for scraping
│       └── product-validation.ts # Sanity checks before writing the catalog
├── scripts/
│   ├── sync-data.ts        # Sync products from the Alko search API
│   ├── sync-stores.ts      # Sync stores from the Alko store API
│   └── export-seed-data.ts # Export to seed file with diff
├── data/
│   └── seed-data.json      # Bundled seed data (auto-loaded if SQLite empty)
├── tests/
│   ├── unit/               # Unit tests (alko-api, rate-limiter, search-products)
│   ├── integration/        # Integration tests (tools, store-hours)
│   └── fixtures/           # Test data (6000+ products)

```

## Available MCP Tools

### 1. `search_products`
Search the Alko product catalog with filters.

**Parameters:**
- `query` (string, optional): Text search in product name/producer/country/description (supports multi-word queries)
- `type` (string, optional): Product type (e.g., "punaviinit", "valkoviinit", "oluet")
- `country` (string, optional): Country of origin
- `region` (string or list, optional): Region(s), e.g. "Bourgogne". Regions are only a search API facet, so they are resolved live
- `grapes`, `foodPairings`, `tasteStyles`, `closure` (string or list, optional): Any of these values; case, accents and separators are ignored
- `minSize` / `maxSize` (number, optional): Package size in liters; 1 and 1 give one-liter packages
- `packaging` (string or list, optional): lasipullo, muovipullo, tölkki, kartonkitölkki, hanapakkaus, viinipussi, muu
- `certificates` (string or list, optional): All of these, e.g. "Luomu", "Vegaaneille soveltuva tuote"; `isOrganic`, `isVegan` and `specialGroup` add to it
- `producer` (string, optional), `vintage` (number, optional)
- `minPrice` / `maxPrice` (number, optional): Price range in EUR
- `minAlcohol` / `maxAlcohol` (number, optional): Alcohol percentage range
- `storeId` (string or list, optional): Only products any of the given stores currently stocks (e.g., "2107"). Resolved live against the search API, so it reflects today's shelves rather than the last sync
- `limit` (number, default 20): Max results to return

### 2. `get_product`
Get detailed information about a specific product.

**Parameters:**
- `productId` (string, required): Alko product ID (e.g., "004246")
- `includeEnrichedData` (boolean, default false): If true, fetches product details from the API:
  - `tasteProfile`: Detailed taste description
  - `usageTips`: Usage and pairing tips
  - `servingSuggestion`: Serving temperature and suggestions
  - `foodPairings`: Array of food pairing symbols (e.g., "seurustelujuoma", "tulinen ruoka")
  - `certificates`: Array of certification labels (e.g., "Luomu", "Vegaaneille soveltuva tuote", "Työolot", "Tuotanto", "Viljely")
  - `ingredients`: Producer declared ingredients (Tuottajan ilmoittamat ainesosat)
  - Enriched data is cached to SQLite after the first request

### 3. `get_recommendations`
Get product recommendations based on criteria. Uses Alko's official food pairing data when `foodPairing` is specified.

**Parameters:**
- `occasion` (string, optional): e.g., "dinner party", "gift", "celebration", "nightcap"
- `foodPairing` (string, optional): Food to pair with. Supports Finnish or English:
  - Finnish: "äyriäiset", "kana", "nauta", "sushi", "pasta"
  - English: "seafood", "chicken", "steak", "salmon", "pizza"
  - Uses the official pairings from the synced catalog
- `preferredTypes` (array, optional): e.g., ["punaviinit", "viskit"]
- `priceRange` (object, optional): `{ min, max }`
- `preferOrganic` / `preferVegan` (boolean, optional)
- `country` (string, optional): Preferred country of origin
- `limit` (number, default 5)

**Returns:**
- `recommendations`: Array of matching products
- `reasoning`: Explanation of the recommendation criteria
- `foodSymbol`: The matched food category (if foodPairing was used)
- `availableFoodSymbols`: List of valid food categories (if no match found)

**Available Food Pairings (33 categories):**
Aperitiivi, Blinit, Grilliruoka, Itämainen ruoka, Kana/kalkkuna, Keitot, Lammas, Makea jälkiruoka, Maksa, Marjat ja hedelmät, Mausteiset makkarat, Miedot juustot, Miedot makkarat, Nauta, Nautiskelujuoma, Noutopöytä, Pasta ja pizza, Pataruoka, Pikkusuolaiset, Porsas, Rasvainen kala, Riista, Riistalinnut, Salaatit/kasvisruoka, Seurustelujuoma, Sienet, Simpukat ja osterit, Sushi, Tapas ja antipasti, Tulinen ruoka, Vähärasvainen kala, Voimakkaat juustot, Äyriäiset

### 4. `list_stores`
List Alko stores, optionally filtered by city. Includes today's opening hours.

**Parameters:**
- `city` (string, optional): Filter by city name (case-insensitive)
- `limit` (number, default 50): Maximum stores to return

### 5. `get_store_hours`
Get opening hours for Alko stores. Shows current status (open/closed) and hours for today/tomorrow.

**Parameters:**
- `storeId` (string, optional): Get hours for a specific store by ID
- `storeName` (string, optional): Search by store name (e.g., "Kamppi", "Kontula")
- `city` (string, optional): Filter by city name (case-insensitive)
- `openNow` (boolean, optional): Only show stores that are currently open
- `limit` (number, default 20): Maximum stores to return

**Returns:**
- `stores`: Array of store objects with hours
- `currentTime`: Current time in HH:MM format
- `dataAsOf`: Date when store data was last synced (YYYY-MM-DD)
- `refreshed`: True if data was refreshed during this call
- `refreshError`: Error message if refresh failed

**Note:** Opening hours are only valid for the day they were fetched. If store data is stale (from a previous day), it is automatically refreshed from the store API. If the refresh fails, `openingHoursToday` and `openingHoursTomorrow` will be null.

### 6. `get_availability`
Check which stores currently stock a product, and how many bottles each holds.
Two JSON requests; no browser.

**Parameters:**
- `productId` (string, required): Product ID to check
- `city` (string, optional): Filter results by city

**Returns:**
- `stores`: Stores stocking the product, with an exact `quantity` per store and
  a `status` of `in_stock` (>5) or `low_stock` (1-5)
- `onlineAvailability` / `webshopStock`: Whether it can be ordered online, and how many bottles the webshop reports

**Note:** Counts are read live and never cached - stock moves in minutes, and a
stale count reads as fact in a way "unknown" does not. Stores holding none are
left out entirely.

### 7. `sync_products`
Trigger a manual sync of the product catalog from the Alko search API.

### 8. `get_sync_status`
Get information about data freshness and sync status.

### 9. `get_vivino_rating`
Get Vivino wine rating for a product. Searches Vivino.com and scrapes rating data.

**Parameters:**
- `wineName` (string, optional): Wine name to search for on Vivino
- `winery` (string, optional): Winery/producer name to help narrow search
- `vivinoUrl` (string, optional): Direct Vivino URL if known

**Returns:**
- `found`: Whether a matching wine was found with ratings
- `rating`: Rating data (if found):
  - `wineName`: Wine name on Vivino
  - `winery`: Producer name
  - `averageRating`: Rating (1.0 - 5.0)
  - `ratingsCount`: Number of ratings
  - `vivinoUrl`: Direct link to wine page
- `error`: Error message if wine not found or has insufficient ratings
- `fromCache`: Whether result came from cache

**Caching:** Vivino ratings use two-tier caching:
- **L1 (memory):** 1 hour TTL for fast repeated lookups within a session
- **L2 (SQLite):** Persistent cache (no expiration)

**Notes:**
- This tool is separate from Alko data and scrapes Vivino.com directly
- Some wines exist on Vivino but don't have enough ratings yet - these return `found: false` with error "Wine found on Vivino but does not have enough ratings yet"

### 10. `find_nearby_stores`
Search by latitude and longitude, radiusKm, openNow and includePickupPoints. Filter and sort before rounding or limiting distances.

### 11. `sync_stores`
Refresh the full directory, including dated hours. Only replace a complete directory. Use `get_store_hours` with date or includeWeekly to see schedules and holiday exceptions.

### 12. `search_recipes`
Search official recipes and articles by query, type, drinkType and locale. Keep full responses in SQLite.

## Data Sources

All Alko data comes from the JSON APIs the
alko.fi front end calls itself. They need no authentication, no cookies and no
browser - but they do refuse requests without a browser-shaped `User-Agent`.

### Product Catalog
- **Source:** `POST https://www.alko.fi/api/search/product?lang=fi` (Azure Cognitive Search; OData response with `@odata.count` and `value`)
- **Sync command:** `bun run sync-data`
- **Contains:** ~11,000 products with price, alcohol %, origin, type, taste description
- **Not exposed:** producer and EAN, which the old Excel price list had

### Store List
- **Source:** `GET https://www.alko.fi/api/stores` → `{ data: [...], totalAmount: N }`
- **Sync command:** `bun run sync-stores`
- **Contains:** 458 outlets - 359 shops and 99 "Noutopiste" pickup points - with:
  - Name, address, city, postal code, coordinates
  - Eleven days of dated opening hours
- **Not exposed:** phone and email

### Store Availability
- **Source:** `GET https://www.alko.fi/api/product-api/availability/{productId}`
- **Format:** one row per outlet with an exact `count`, plus name, address,
  coordinates, city (upper case) and dated opening hours
- **Also available:** the `storeId` array inside each product record from the
  search API answers presence for every store in one request. It carries two
  extra ids (`2016`, `5016`) that are Alko's own web stock, not outlets;
  `search_products`'s `storeId` filter uses this path, as
  `filters: [{ field: "storeId", value: ["2107"], method: "eq" }]`

## Product details

`GET /api/product-api/products/{id}` supplies the full product record. Keep the raw response and mapped fields in one transaction. Only a saved detail response proves a cache hit: the catalog already contains pairings and certificates.

## Database (SQLite)

Tables:
- `products` - Product catalog (keyed by product ID)
- `productDetails` - Full product API responses
- `stores` - Store information (keyed by store ID)
- `syncLogs` - Sync operation history

Availability is no longer stored: it is one live API request, and cached stock
is worse than none.

See [Self-hosting](LOCAL-SETUP.md).
## Configuration

Environment variables:
- `ALKO_DB` - SQLite file (default: `alko.sqlite` in the project directory)
- `LOG_LEVEL` - Pino log level (default: "info")
- `MCP_TRANSPORT` - "stdio" (default) or "http"
- `PORT` - HTTP server port (default: 8080)
- `API_TOKEN` - Bearer token for HTTP authentication. If set, all requests (except `/health`) require `Authorization: Bearer <token>` header. If not set, no authentication required (local dev mode).

## Development Commands

```bash
bun run dev
bun run test:run
bun run typecheck    # Type check without emitting
bun run sync-data    # Sync products from the search API
bun run sync-stores  # Sync stores from the store API
```

## Logging

Logs are written to:
- **stderr** - For MCP stdio compatibility
- **/tmp/alko-mcp.log** - File log for debugging

View logs: `tail -f /tmp/alko-mcp.log`

## Key Implementation Notes

1. **MCP Transport:** Uses stdio transport for Claude Desktop integration. The `server.registerTool()` API is used (not the deprecated `server.tool()`).

2. **Logger writes to stderr + file:** Critical for MCP - stdout is reserved for JSON-RPC communication.

3. **Cache immutability:** When filtering cached results, always create copies to avoid mutating the LRU cache.

4. **Product search with relevance scoring:** SQLite searches text prepared by `searchText()`, which removes accents and turns punctuation into spaces. Run queries and any other local text match through the same helpers in `src/utils/text.ts`. Opening the database refreshes rows whose search text is out of date. Multi-word queries match ALL words across product ID, name, producer, country, region, type, subtype, description, and grapes fields. Results are ranked by relevance:
   - Score 120: Product ID
   - Score 100: Exact phrase match in name (e.g., "Suomi Viina" finds product named "Suomi Viina" first)
   - Score 80: All words in name (not as phrase)
   - Score 60: Exact phrase in producer
   - Score 50: All words in producer
   - Score 40: Exact phrase in other field
   - Score 30: All words in other single field
   - Score 20: Words found across multiple fields

5. **Paging the search API needs a fixed `seed`:** result order is randomised per request, so paging without one re-serves rows already seen and silently drops about a third of the catalog. `alko-api.ts` pins `PAGE_SEED`.

6. **Store opening hours:** The store API returns eleven days of dated hours as "9–21" (en dash) or "kiinni". They are normalised to "9-21"/"SULJETTU", and today's and tomorrow's are picked by Helsinki-local date into `openingHoursToday` and `openingHoursTomorrow`.

7. **Alko access:** Use the JSON APIs. Only Vivino uses a browser.

8. **City matching is case-insensitive:** The store API reports cities in mixed case ("Helsinki"), older seed data in uppercase; queries work with any case either way.

9. **Enriched data caching:** When `includeEnrichedData=true`, SQLite stores the full API response and the mapped fields.

10. **Automatic seed data loading:** On first tool call, if SQLite is empty, bundled seed data from `data/seed-data.json` is automatically loaded.

11. **Alko.fi backend:** Next.js App Router in front of Contentful, since the migration off Intershop Commerce Suite. Every `/INTERSHOP/` URL is gone, page URLs now carry a `/fi` prefix, and **the 404 page is served with HTTP 200** - so `response.ok` proves nothing and the content type has to be checked too.

12. **Facet values are pipe-encoded:** `facetId|key|label`, e.g. `packageSizeId|packageSize_0x75|0,75 l`. The label is the last segment.

13. **The `productGroupName` filter is silently ignored** by the search API - it returns unfiltered results rather than an error. Filter product groups client-side.

12. **MCP Tool Annotations:** All tools include MCP spec annotations for better client behavior:
    - `title`: Human-readable name displayed in tool lists
    - `readOnlyHint`: True for read-only tools, false for `sync_products` which writes to SQLite
    - `idempotentHint`: True for all tools (safe to retry)
    - `openWorldHint`: True for tools that scrape external sites (alko.fi, vivino.com), false for local-only tools

## Testing

- **Unit tests:** `tests/unit/` - Alko API mapping, paging and availability (against a stubbed fetch), product validation, rate limiter, search products with relevance scoring, Vivino scraper parsing
- **Integration tests:** `tests/integration/` - Tool handlers with mock SQLite, store hours stale data detection
- **Test fixtures:** `tests/fixtures/products.ts` - Real product data (36 products) + 6000 generated products

Run with: `bun run test:run`

Test the shipped handlers and validators, never test-only copies. Check live catalog filters against nonempty results. Keep the default tests offline. Run `bun scripts/check-live.ts` separately after API changes. The nightly service runs it after the catalog sync.
