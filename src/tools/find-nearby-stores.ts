import { z } from 'zod';
import { getStoreHours } from './get-store-hours.js';

export const findNearbyStoresSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  radiusKm: z.number().min(0.5).max(500).default(25),
  openNow: z.boolean().optional(),
  includePickupPoints: z.boolean().default(false),
  limit: z.number().int().min(1).max(50).default(10),
});

export async function findNearbyStores(input: z.infer<typeof findNearbyStoresSchema>) {
  const { stores, currentTime, refreshError } = await getStoreHours({ openNow: input.openNow, limit: Infinity });
  const { latitude, longitude, radiusKm } = input;
  const rad = Math.PI / 180;
  const nearby = stores.flatMap(store => {
    if (!store.coordinates || (!input.includePickupPoints && store.outletType === 'pickup')) return [];
    const { lat, lng } = store.coordinates;
    const a = Math.sin((lat - latitude) * rad / 2) ** 2 + Math.cos(latitude * rad) * Math.cos(lat * rad)
      * Math.sin((lng - longitude) * rad / 2) ** 2;
    const distanceKm = 2 * 6371 * Math.asin(Math.sqrt(a));
    return distanceKm <= radiusKm ? [{ ...store, distanceKm }] : [];
  }).sort((a, b) => a.distanceKm - b.distanceKm);
  return {
    stores: nearby.slice(0, input.limit).map(s => ({ ...s, distanceKm: Number(s.distanceKm.toFixed(2)) })),
    totalWithinRadius: nearby.length, radiusKm, currentTime, refreshError,
  };
}
