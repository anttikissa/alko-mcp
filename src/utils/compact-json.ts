/**
 * Convert data to compact JSON for LLM consumption.
 * Removes null values to minimize token usage.
 */
export function toCompactJson(data: unknown): string {
  // The replacer below strips nulls. At the root that would make
  // JSON.stringify return undefined, which breaks the MCP text content block
  // for tools that legitimately return null (e.g. unknown product id).
  if (data === null || data === undefined) {
    return 'null';
  }
  return JSON.stringify(data, (_key, value) => {
    // Skip null values
    if (value === null) return undefined;
    return value;
  });
}
