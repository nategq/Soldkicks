export const marketplaceSorts: ReadonlyArray<readonly [string, string]>;
export function marketplaceFilterOptions<T extends {brand?: string; us_size?: number; condition?: string}>(
  items: T[],
): {brands: string[]; sizes: number[]; conditions: string[]};
export function applyMarketplaceFilters<T extends {
  brand?: string; us_size?: number; condition?: string;
  price_cents?: number | null; high_bid_cents?: number | null;
}>(
  items: T[],
  filters?: {brand?: string; size?: string; condition?: string; sort?: string; maxPriceCents?: number | null},
): T[];
