export function marketplaceServerSearchEnabled(
  env?: Readonly<Record<string, string | undefined>>,
): boolean;
export function marketplaceServerSearchReadiness(
  env?: Readonly<Record<string, string | undefined>>,
): Readonly<{enabled: boolean; reasons: ReadonlyArray<string>}>;
export function homepageBrandHref(brand: string, serverSearch?: boolean): string;
export function homepageBudgetHref(serverSearch?: boolean): string;
