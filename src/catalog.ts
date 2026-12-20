import { ResourceTemplate, type McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FOOD_SYMBOLS } from './types/food-symbols.js';
import { ensureData } from './services/data-sync.js';
import { getDatabase } from './services/database.js';
import { getProduct, getStoreHours } from './tools/index.js';

const english: Record<string, string> = {
  'punaviinit': 'Red wines',
  'valkoviinit': 'White wines',
  'roseeviinit': 'Rosé wines',
  'kuohuviinit ja samppanjat': 'Sparkling wines and champagnes',
  'jälkiruokaviinit, väkevöidyt ja muut viinit': 'Dessert, fortified, and other wines',
  'hanapakkaukset': 'Bag-in-box wines',
  'viinijuomat': 'Wine-based drinks',
  'oluet': 'Beers',
  'siiderit': 'Ciders',
  'juomasekoitukset': 'Ready-to-drink / mixed drinks',
  'alkoholittomat': 'Non-alcoholic drinks',
  'viskit': 'Whiskies',
  'ginit ja maustetut viinat': 'Gins and flavored spirits',
  'vodkat ja viinat': 'Vodkas and spirits',
  'rommit': 'Rums',
  'konjakit': 'Cognacs',
  'brandyt, armanjakit ja calvadosit': 'Brandies, Armagnacs, and Calvados',
  'liköörit ja katkerot': 'Liqueurs and bitters',
  'lahja- ja juomatarvikkeet': 'Gift and drink accessories',
};

const mimeType = 'application/json';
function resource(uri: URL, value: unknown) {
  return { contents: [{ uri: uri.href, mimeType, text: JSON.stringify(value ?? { error: 'Not found' }) }] };
}

function prompt(task: string, args: Record<string, string | undefined>) {
  const text = task + '\n' + JSON.stringify(args);
  return { messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] };
}

export function registerCatalog(server: McpServer) {
  server.registerResource('catalog-types', 'alko://catalog/types', { mimeType }, async uri => {
    await ensureData();
    return resource(uri, getDatabase().catalogValues('type').map(type => ({ type, english: english[type] })));
  });
  server.registerResource('food-symbols', 'alko://catalog/food-symbols', { mimeType }, uri => resource(uri, FOOD_SYMBOLS));
  server.registerResource('beer-types', 'alko://catalog/beer-types', { mimeType }, async uri => {
    await ensureData();
    return resource(uri, getDatabase().catalogValues('beerType'));
  });
  server.registerResource('product-by-id', new ResourceTemplate('alko://products/{productId}', { list: undefined }),
    { mimeType }, async (uri, { productId }) => resource(uri, await getProduct({ productId: String(productId), includeEnrichedData: true })));
  server.registerResource('store-by-id', new ResourceTemplate('alko://stores/{storeId}', { list: undefined }),
    { mimeType }, async (uri, { storeId }) => resource(uri, (await getStoreHours({ storeId: String(storeId), includeWeekly: true, limit: 1 })).stores[0]));

  const city = z.string().optional();
  const budgetEur = z.string().optional();
  server.registerPrompt('sommelier-pairing', {
    description: 'Pair a dish with drinks from Alko.',
    argsSchema: { dish: z.string(), budgetEur, city, preferences: z.string().optional() },
  }, args => prompt('Use get_recommendations and search_products to pair drinks with the dish within the per-bottle budget. Explain the pairings, verify wine ratings with get_vivino_rating and check local stock with get_availability when a city is given.', args));
  server.registerPrompt('cocktail-shopping-list', {
    description: 'Build a shopping list from an Alko drink recipe.',
    argsSchema: { drink: z.string(), guests: z.string().optional(), city },
  }, args => prompt('Use search_recipes to find and link the official recipe. Scale ingredients to the guest count. Use search_products for bottle sizes and prices, total the cost, check local availability and list groceries separately.', args));
  server.registerPrompt('party-planner', {
    description: 'Plan drinks for an event within a total budget.',
    argsSchema: { occasion: z.string(), guests: z.string(), budgetEur, city },
  }, args => prompt('Plan drinks including alcohol-free choices. Use search_products to calculate bottle counts and total cost within budget. Check get_availability and get_store_hours for local pickup when a city is given.', args));
}
