/**
 * Filters that Firestore cannot express (list fields, substrings, sizes kept
 * as text), applied to products in memory - the alko.fi filter panel's
 * package, grape, food, taste style and certificate choices.
 */
import type { Product, ProductSearchFilters } from '../types/index.js';
import { fold } from './alko-api.js';

/** "0,75 l" -> 0.75; null when the size is unknown. */
export function liters(bottleSize: string): number | null {
  const value = parseFloat(bottleSize.replace(',', '.'));
  return Number.isFinite(value) ? value : null;
}

/** True when the text contains any of the wanted values, ignoring case, accents and separators. */
function containsAny(text: string | null | undefined, wanted: string[]): boolean {
  const folded = fold(text ?? '');
  return wanted.some((w) => folded.includes(fold(w)));
}

export function hasClientFilters(f: ProductSearchFilters): boolean {
  return (
    f.minSize !== undefined ||
    f.maxSize !== undefined ||
    !!f.packaging?.length ||
    !!f.closure?.length ||
    !!f.grapes?.length ||
    !!f.foodPairings?.length ||
    !!f.tasteStyles?.length ||
    !!f.certificates?.length ||
    !!f.producer ||
    f.vintage !== undefined
  );
}

export function matchesClientFilters(p: Product, f: ProductSearchFilters): boolean {
  if (f.minSize !== undefined || f.maxSize !== undefined) {
    const size = liters(p.bottleSize);
    if (size === null) return false;
    if (f.minSize !== undefined && size < f.minSize) return false;
    if (f.maxSize !== undefined && size > f.maxSize) return false;
  }
  if (f.packaging?.length && !f.packaging.some((w) => fold(w) === fold(p.packagingType ?? ''))) return false;
  if (f.closure?.length && !containsAny(p.closureType, f.closure)) return false;
  if (f.grapes?.length && !containsAny(p.grapes, f.grapes)) return false;
  if (f.foodPairings?.length && !(p.foodPairings ?? []).some((food) => containsAny(food, f.foodPairings!))) return false;
  if (f.tasteStyles?.length && !containsAny(p.subtype, f.tasteStyles)) return false;
  if (f.certificates?.length && !f.certificates.every((c) => (p.certificates ?? []).some((pc) => fold(pc) === fold(c)))) return false;
  if (f.producer && !containsAny(p.producer, [f.producer])) return false;
  if (f.vintage !== undefined && p.vintage !== f.vintage) return false;
  return true;
}
