import { describe, it, expect } from 'vitest';
import { toCompactJson } from '../../src/utils/compact-json.js';

describe('toCompactJson', () => {
  it('serializes plain objects', () => {
    expect(toCompactJson({ a: 1, b: 'x' })).toBe('{"a":1,"b":"x"}');
  });

  it('drops null values inside objects to save tokens', () => {
    expect(toCompactJson({ a: 1, b: null })).toBe('{"a":1}');
  });

  it('converts Firestore timestamps to ISO strings', () => {
    expect(toCompactJson({ at: { _seconds: 0, _nanoseconds: 0 } })).toBe('{"at":"1970-01-01T00:00:00.000Z"}');
  });

  it('converts Dates to ISO strings', () => {
    expect(toCompactJson({ at: new Date(0) })).toBe('{"at":"1970-01-01T00:00:00.000Z"}');
  });

  // Tools like get_availability and get_product return null when nothing matches.
  // The MCP content block requires `text` to be a string, so a bare null must
  // still serialize instead of yielding undefined from JSON.stringify.
  it('serializes a top-level null as "null" rather than undefined', () => {
    expect(toCompactJson(null)).toBe('null');
  });
});
