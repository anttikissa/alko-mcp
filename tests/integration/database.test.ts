import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseService } from '../../src/services/database.js';
import { testProducts } from '../fixtures/products.js';

test('opening a database refreshes search text written by older code', () => {
  const dir = mkdtempSync(join(tmpdir(), 'alko-search-'));
  const path = join(dir, 'test.sqlite');
  try {
    const product = { ...testProducts[0], id: '500327', name: 'Ackerman Crémant de Loire' };
    let db = new DatabaseService(path);
    db.upsertProducts([product, testProducts[1]]);
    db.close();
    const raw = new DatabaseSync(path);
    const rows = () => raw.prepare('SELECT * FROM products ORDER BY id').all();
    const current = rows();
    raw.prepare('UPDATE products SET search = ? WHERE id = ?').run(product.name.toLowerCase(), product.id);
    for (let i = 0; i < 2; i++) {
      db = new DatabaseService(path);
      expect(db.searchProducts({ query: 'cremant' }).products).toEqual([product]);
      expect(db.searchProducts({ query: '500327' }).products).toEqual([product]);
      expect(rows()).toEqual(current);
      db.close();
    }
    raw.close();
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('city filter ignores accents', () => {
  const db = new DatabaseService(':memory:');
  db.upsertStores([{ id: '1', name: 'Jyväskylä Seppälä', city: 'JYVÄSKYLÄ' } as never]);
  for (const city of ['Jyväskylä', 'jyvaskyla']) expect(db.listStores(city)).toHaveLength(1);
  expect(db.listStores('Jyvas')).toHaveLength(0);
  db.close();
});

test('catalog refresh preserves enrichment and replaces searchable text', () => {
  const db = new DatabaseService(':memory:');
  const product = testProducts[0];
  db.upsertProducts([product]);
  db.updateProduct(product.id, { ingredients: 'grapes' });
  db.upsertProducts([{ ...product, name: 'Updated', createdAt: 'later' }]);
  expect(db.searchProducts({ query: product.name }).total).toBe(0);
  expect(db.searchProducts({ query: 'updated' }).products[0]).toMatchObject({
    id: product.id, ingredients: 'grapes', createdAt: product.createdAt,
  });
  db.close();
});

test('a failed batch rolls back earlier writes', () => {
  const db = new DatabaseService(':memory:');
  const product = testProducts[0];
  expect(() => db.upsertProducts([product, { ...product, price: BigInt(1) as never }])).toThrow();
  expect(db.getProductCount()).toBe(0);
  db.close();
});

test('only listed spirits without saved details wait for a details request', async () => {
  const db = new DatabaseService(':memory:');
  const spirit = (id: string, updatedAt: string, type = 'mallasviskit') => ({ ...testProducts[0], id, type, updatedAt });
  const log = await db.createSyncLog('product_sync', 'test');
  await db.completeSyncLog(log, { productsProcessed: 0, productsAdded: 0, productsUpdated: 0, errors: [] });
  db.upsertProducts([
    spirit('1', '2099-01-01'), spirit('2', '2099-01-01'), spirit('3', '2000-01-01'), spirit('4', '2099-01-01', 'punaviinit'),
  ]);
  db.updateProduct('2', { updatedAt: '2099-01-01' }, { data: {} });
  expect(db.productsWithoutDetails(/viski/)).toEqual(['1']);
  db.close();
});
