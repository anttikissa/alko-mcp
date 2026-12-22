import { z } from 'zod';
import { getDatabase } from '../services/database.js';
import { getDataSyncService, ensureData } from '../services/data-sync.js';
import { helsinkiDate } from '../services/alko-api.js';
import { fold } from '../utils/text.js';
import type { Store } from '../types/index.js';

/**
 * Get store hours tool schema
 */
export const getStoreHoursSchema = z.object({
  storeId: z.string().optional().describe('Specific store ID to get hours for'),
  storeName: z.string().optional().describe('Search by store name (partial match, e.g., "Kamppi" or "Helsinki Arkadia")'),
  city: z.string().optional().describe('Filter by city name (e.g., "Helsinki", "Tampere")'),
  date: z.string().date().optional(),
  includeWeekly: z.boolean().optional(),
  openNow: z.boolean().optional().describe('Filter to only show stores currently open'),
  limit: z.number().min(1).max(100).default(20).describe('Maximum number of stores to return'),
});

export type GetStoreHoursInput = z.infer<typeof getStoreHoursSchema>;

function isOpen(hours: string | null, time: string) {
  const match = hours?.match(/^(\d{1,2})(?:[.:](\d{2}))?\s*-\s*(\d{1,2})(?:[.:](\d{2}))?$/);
  if (!match) return false;
  const minutes = (hour: string, minute = '0') => Number(hour) * 60 + Number(minute);
  const now = minutes(time.slice(0, 2), time.slice(3));
  return minutes(match[1], match[2]) <= now && now < minutes(match[3], match[4]);
}

export async function getStoreHours(input: GetStoreHoursInput) {
  await ensureData();
  const db = getDatabase();
  const today = helsinkiDate();
  const stale = (s: Store) => !s.updatedAt || helsinkiDate(new Date(s.updatedAt)) !== today;
  async function load() {
    if (input.storeId) {
      const store = await db.getStore(input.storeId);
      return store ? [store] : [];
    }
    return db.listStores(input.city, Infinity);
  }
  let stores = await load();
  let refreshed = false;
  let refreshError: string | null = null;
  if (stores.some(s => stale(s) || ((input.includeWeekly || input.date) && !s.weeklyHours))) {
    try {
      const result = await getDataSyncService().syncStores();
      if (!result.success) throw new Error(result.errors.join('; '));
      stores = await load();
      refreshed = true;
    } catch (error) {
      refreshError = 'Failed to refresh store data: ' + String(error);
    }
  }
  const name = fold(input.storeName ?? '');
  if (name) stores = stores.filter(s => fold(s.name).includes(name));
  const currentTime = new Date().toLocaleTimeString('en-GB', {
    timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit',
  });
  const oldest = Math.min(...stores.filter(s => s.updatedAt).map(s => Date.parse(s.updatedAt)));
  const results = stores.map(store => {
    const { id, name, city, coordinates, outletType, accessibility } = store;
    const fresh = !stale(store);
    const openingHoursToday = fresh ? store.openingHoursToday : null;
    const { weeklyHours, holidayExceptions } = store;
    const dateEntry = input.date && fresh ? holidayExceptions?.find(h => h.date === input.date)
      ?? weeklyHours?.find(h => h.date === input.date) : undefined;
    return {
      id, name, city, coordinates, outletType, accessibility,
      address: store.address + ', ' + store.postalCode,
      openingHoursToday,
      openingHoursTomorrow: fresh ? store.openingHoursTomorrow : null,
      isOpenNow: isOpen(openingHoursToday, currentTime),
      ...(input.date && { hoursForDate: dateEntry?.hours ?? null }),
      ...(input.includeWeekly && fresh && { weeklyHours, holidayExceptions }),
    };
  }).filter(s => !input.openNow || s.isOpenNow);
  return {
    stores: results.slice(0, input.limit), currentTime, requestedDate: input.date,
    dataAsOf: Number.isFinite(oldest) ? helsinkiDate(new Date(oldest)) : null,
    refreshed, refreshError,
  };
}
