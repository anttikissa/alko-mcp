import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { config } from '../src/config.js';

export async function checkMcp(endpoint?: string) {
  const client = new Client({ name: 'alko-check', version: '1' });
  const transport = endpoint ? new StreamableHTTPClientTransport(new URL(endpoint)) : new StdioClientTransport({
    command: process.execPath, args: ['src/server.ts'], env: { ALKO_DB: config.databasePath, LOG_LEVEL: 'silent' },
  });
  async function call(name: string, args = {}) {
    const result = await client.callTool({ name, arguments: args });
    assert(!result.isError, JSON.stringify(result.content));
    return JSON.parse(result.content[0].text);
  }
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools.map(t => t.name);
    for (const name of ['find_nearby_stores', 'get_store_hours', 'search_recipes', 'sync_stores']) assert(tools.includes(name));
    const rejected = await call('get_vivino_rating', { vivinoUrl: 'https://example.com/wines/123' });
    assert(!rejected.found && rejected.error.includes('Vivino wine URL'));
    assert((await call('sync_stores')).success);
    const point = { latitude: 60.1719, longitude: 24.9414 };
    const { stores } = await call('find_nearby_stores', point);
    assert(stores[0].distanceKm < 2);
    for (const [i, store] of stores.entries()) {
      assert(store.outletType === 'store' && (!i || store.distanceKm >= stores[i - 1].distanceKm));
    }
    console.log(stores[0].name, stores[0].distanceKm, 'km');
    const storeId = stores[0].id;
    const whisky = await call('get_product', { productId: '133727', includeEnrichedData: true });
    assert.equal(whisky.smokiness, 4);
    assert((await call('search_products', { minSmokiness: 4, limit: 1 })).total > 0);
    const schedule = (await call('get_store_hours', { storeId, includeWeekly: true })).stores[0];
    assert(schedule.weeklyHours.length >= 7 && Array.isArray(schedule.holidayExceptions));
    const { date, hours } = schedule.holidayExceptions[0] ?? schedule.weeklyHours[1];
    assert.equal((await call('get_store_hours', { storeId, date })).stores[0].hoursForDate, hours);
    const pickup = (await call('get_store_hours', { storeName: 'Noutopiste' })).stores[0];
    const nearPickup = await call('find_nearby_stores', { latitude: pickup.coordinates.lat, longitude: pickup.coordinates.lng, includePickupPoints: true });
    assert(nearPickup.stores.some(s => s.id === pickup.id && s.distanceKm === 0));
    const drink = (await call('search_recipes', { type: 'drink', query: 'Negroni' })).recipes[0];
    assert(drink.ingredients.length && /negroni/i.test(drink.title));
    assert((await call('search_recipes', { type: 'food', query: 'lohi' })).recipes.length);
    const resources = (await client.listResources()).resources.map(r => r.uri);
    const templates = (await client.listResourceTemplates()).resourceTemplates.map(t => t.uriTemplate);
    for (const uri of ['alko://products/{productId}', 'alko://stores/{storeId}']) assert(templates.includes(uri));
    for (const path of ['types', 'beer-types', 'food-symbols']) {
      const uri = 'alko://catalog/' + path;
      assert(resources.includes(uri));
      assert(JSON.parse((await client.readResource({ uri })).contents[0].text).length);
    }
    for (const uri of ['alko://products/004246', 'alko://stores/' + storeId]) {
      assert.equal(JSON.parse((await client.readResource({ uri })).contents[0].text).id, uri.split('/').pop());
    }
    const prompts = (await client.listPrompts()).prompts.map(p => p.name);
    for (const [name, args] of Object.entries({
      'sommelier-pairing': { dish: 'salmon' }, 'cocktail-shopping-list': { drink: 'Negroni' },
      'party-planner': { occasion: 'birthday', guests: '8' },
    })) {
      assert(prompts.includes(name));
      const result = await client.getPrompt({ name, arguments: { ...args, city: 'Helsinki' } });
      assert(result.messages[0].content.text.includes('Helsinki'));
    }
  } finally {
    await client.close();
  }
}

if (import.meta.main) await checkMcp(process.argv[2]);
