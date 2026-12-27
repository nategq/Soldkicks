export type MarketplaceSort = 'featured' | 'price-asc' | 'price-desc' | 'size-asc';

export type MarketplaceFilters = {
  brand: string | null;
  size: number | null;
  condition: string | null;
  minPriceCents: number | null;
  maxPriceCents: number | null;
  sort: MarketplaceSort;
};

export type MarketplaceFilterInput = {
  brand?: string | null;
  size?: string | number | null;
  condition?: string | null;
  /** Dollars, as carried by the minPrice URL parameter. */
  minPrice?: string | number | null;
  /** Dollars, as carried by the maxPrice URL parameter. */
  maxPrice?: string | number | null;
  minPriceCents?: number | null;
  maxPriceCents?: number | null;
  sort?: string | null;
};

export type MarketplacePagination = {
  totalCount: number | null;
  page: number;
  pageSize: number;
  pageCount: number | null;
  offset: number;
  hasPreviousPage: boolean;
  hasNextPage: boolean | null;
};

export const marketplaceSorts: ReadonlyArray<readonly [MarketplaceSort, string]>;
export const marketplaceConditions: readonly string[];
export const marketplaceMaxPriceCents: number;

export function normalizeMarketplaceSort(value: unknown): MarketplaceSort;
export function normalizeMarketplaceBrand(value: unknown): string | null;
export function normalizeMarketplaceCondition(value: unknown): string | null;
export function normalizeMarketplaceSize(value: unknown): number | null;
export function marketplacePriceParamToCents(value: unknown): number | null;
export function marketplaceCentsToPriceParam(cents: number | null | undefined): string | null;
export function normalizeMarketplaceFilters(input?: MarketplaceFilterInput): MarketplaceFilters;
export function hasMarketplaceFilters(filters?: MarketplaceFilterInput): boolean;
export function marketplacePageCount(totalCount: number | null | undefined, pageSize: number): number;
export function marketplacePagination(
  totalCount: number | null | undefined,
  page?: number,
  pageSize?: number,
): MarketplacePagination;

export function marketplaceFilterOptions<T extends {brand?: string; us_size?: number; condition?: string}>(
  items: T[],
): {brands: string[]; sizes: number[]; conditions: string[]};
export function applyMarketplaceFilters<T extends {
  brand?: string; us_size?: number; condition?: string;
  price_cents?: number | null; high_bid_cents?: number | null;
}>(
  items: T[],
  filters?: {
    brand?: string; size?: string | number; condition?: string; sort?: string;
    minPriceCents?: number | null; maxPriceCents?: number | null;
  },
): T[];
