import { expect, test } from 'bun:test';
import { DatabaseService } from '../../src/services/database.js';
import { testProducts } from '../fixtures/products.js';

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
