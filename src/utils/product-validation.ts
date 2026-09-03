import type { Product } from '../types/index.js';

/**
 * Reject products that would poison the catalog: no id or name to key and
 * display them by, or numbers outside the range they can meaningfully take.
 */
export function validateProducts(products: Product[]): {
  valid: Product[];
  invalid: { product: Product; errors: string[] }[];
} {
  const valid: Product[] = [];
  const invalid: { product: Product; errors: string[] }[] = [];

  for (const product of products) {
    const errors: string[] = [];

    if (!product.id) {
      errors.push('Missing product ID');
    }
    if (!product.name) {
      errors.push('Missing product name');
    }
    if (product.price < 0) {
      errors.push(`Invalid price: ${product.price}`);
    }
    if (product.alcoholPercentage < 0 || product.alcoholPercentage > 100) {
      errors.push(`Invalid alcohol percentage: ${product.alcoholPercentage}`);
    }

    if (errors.length === 0) {
      valid.push(product);
    } else {
      invalid.push({ product, errors });
    }
  }

  return { valid, invalid };
}
