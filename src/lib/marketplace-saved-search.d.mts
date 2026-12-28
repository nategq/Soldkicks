export const SAVED_SEARCH_GATE: string;
export const savedSearchListingTypes: readonly ['buy_now', 'timed_auction'];
export const SAVED_SEARCH_ENDING_SOON_MS: number;
export const SAVED_SEARCH_PRICE_DROP_RATIO: number;
export const SAVED_SEARCH_PRICE_DROP_MIN_CENTS: number;
export const SAVED_SEARCH_DEFAULT_DAILY_CAP: number;
export const SAVED_SEARCH_MAX_DAILY_CAP: number;
export const SAVED_SEARCH_MAX_QUERY_LENGTH: number;

export type SavedSearchListingType = 'buy_now' | 'timed_auction';

export type SavedSearchInput = {
  id?: string | null;
  ownerId?: string | null;
  query?: string | null;
  brand?: string | null;
  size?: string | number | null;
  condition?: string | null;
  minPrice?: string | number | null;
  maxPrice?: string | number | null;
  minPriceCents?: number | null;
  maxPriceCents?: number | null;
  listingTypes?: string[] | null;
  dailyCap?: number | null;
  paused?: boolean | null;
};

export type SavedSearch = {
  id: string | null;
  ownerId: string | null;
  query: string | null;
  brand: string | null;
  size: number | null;
  condition: string | null;
  minPriceCents: number | null;
  maxPriceCents: number | null;
  listingTypes: SavedSearchListingType[];
  dailyCap: number;
  paused: boolean;
  usable: boolean;
};

export type SavedSearchListing = {
  id?: string;
  seller_id?: string | null;
  brand?: string | null;
  model_name?: string | null;
  colorway?: string | null;
  main_color?: string | null;
  style_code_sku?: string | null;
  condition?: string | null;
  us_size?: number | null;
  price_cents?: number | null;
  high_bid_cents?: number | null;
  listing_type?: string | null;
  status?: string | null;
  moderated_at?: string | null;
  ends_at?: string | null;
};

export type SavedSearchMatch = {
  score: number;
  reasons: string[];
  effectivePriceCents: number | null;
  endingSoon: boolean;
};

export function savedSearchAlertsEnabled(env?: Record<string, string | undefined>): boolean;
export function normalizeSavedSearchQuery(value: unknown): string | null;
export function normalizeSavedSearch(input?: SavedSearchInput): SavedSearch;
export function savedSearchEffectivePriceCents(listing?: SavedSearchListing): number | null;
export function matchSavedSearch(
  listing?: SavedSearchListing,
  search?: SavedSearchInput,
  now?: number,
): SavedSearchMatch | null;
export function savedSearchAlertKey(searchId: unknown, listingId: unknown): string | null;
export function shouldAlertSavedSearch(input?: {
  env?: Record<string, string | undefined>;
  match?: SavedSearchMatch | null;
  lastAlertedPriceCents?: number | null;
  alertsToday?: number;
  dailyCap?: number | null;
}): { alert: boolean; reason: string };
export function rankSavedSearchMatches<T extends { match: SavedSearchMatch | null }>(rows?: T[]): T[];
