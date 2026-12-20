/**
 * Store opening hours for a single day
 */
export interface OpeningHours {
  day: string;             // Day name or "today"/"tomorrow"
  open: string;            // Opening time "09:00" or "SULJETTU" (closed)
  close: string;           // Closing time "20:00" or ""
  isClosed: boolean;       // True if closed
}

/**
 * Store entity stored in SQLite
 */
export interface Store {
  id: string;              // Store ID from URL (e.g., "2736")
  name: string;            // Store name - "Alko Varkaus"
  city: string;            // City - "Varkaus"
  address: string;         // Full address
  postalCode: string;      // Postal code
  coordinates: {
    lat: number;
    lng: number;
  } | null;
  storeLink: string;       // URL path - "/fi/myymalat-palvelut/2736"
  phone: string | null;    // Phone number
  email: string | null;    // Email address
  outletType: 'store' | 'pickup';  // Full Alko shop, or a "Noutopiste" pickup point
  accessibility?: string;
  weeklyHours?: Array<{ date: string; hours: string | null }>;
  holidayExceptions?: Store['weeklyHours'];
  openingHoursToday: string | null;    // e.g., "9-20" or "SULJETTU"
  openingHoursTomorrow: string | null; // e.g., "9-18" or "SULJETTU"
  updatedAt: string;
}

/**
 * Store search filters
 */
export interface StoreSearchFilters {
  city?: string;
  name?: string;
}

/**
 * Store search options
 */
export interface StoreSearchOptions {
  limit?: number;
  offset?: number;
}
