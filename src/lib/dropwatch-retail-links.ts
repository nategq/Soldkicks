export type RetailRelease = {
  brand: string;
  model_name: string;
  style_code_sku?: string | null;
  source_url?: string | null;
};

export type DropWatchOutboundLink = { label: string; href: string };

type RetailTarget = {
  label: string;
  url: string;
  param?: string;
};

// Search targets and their query keys are kept separate so approved affiliate
// parameters can be added per retailer later, without changing the UI.
const RETAILERS: readonly RetailTarget[] = [
  { label: "Foot Locker", url: "https://www.footlocker.com/search", param: "query" },
  { label: "Champs Sports", url: "https://www.champssports.com/search", param: "query" },
  { label: "JD Sports / Finish Line", url: "https://www.jdsports.com/store/search", param: "searchTerm" },
];

const OFFICIAL: Record<string, readonly RetailTarget[]> = {
  jordan: [{ label: "Nike SNKRS", url: "https://www.nike.com/launch" }, { label: "Nike.com", url: "https://www.nike.com/w", param: "q" }],
  nike: [{ label: "Nike SNKRS", url: "https://www.nike.com/launch" }, { label: "Nike.com", url: "https://www.nike.com/w", param: "q" }],
  adidas: [{ label: "adidas CONFIRMED", url: "https://www.adidas.com/us/confirmed" }, { label: "adidas.com", url: "https://www.adidas.com/us/search", param: "q" }],
  "new balance": [{ label: "New Balance", url: "https://www.newbalance.com/search/", param: "q" }],
  asics: [{ label: "ASICS", url: "https://www.asics.com/us/en-us/search/", param: "q" }],
  reebok: [{ label: "Reebok", url: "https://www.reebok.com/search", param: "q" }],
  gucci: [{ label: "Gucci", url: "https://www.gucci.com/us/en/" }],
};

const SOURCE_HOSTS: Record<string, readonly string[]> = {
  jordan: ["nike.com", "www.nike.com", "jordan.com", "www.jordan.com"],
  nike: ["nike.com", "www.nike.com"],
  adidas: ["adidas.com", "www.adidas.com"],
  "new balance": ["newbalance.com", "www.newbalance.com"],
  asics: ["asics.com", "www.asics.com"],
  reebok: ["reebok.com", "www.reebok.com"],
  gucci: ["gucci.com", "www.gucci.com"],
};

function officialSource(source: string | null | undefined, brand: string) {
  if (!source) return null;
  try {
    const url = new URL(source);
    return url.protocol === "https:" && !url.port && !url.username && !url.password &&
      SOURCE_HOSTS[brand]?.includes(url.hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function outboundLink(target: RetailTarget, terms: string): DropWatchOutboundLink {
  const url = new URL(target.url);
  if (target.param && terms) url.searchParams.set(target.param, terms);
  return { label: target.label, href: url.href };
}

export function releaseRetailLinks(drop: RetailRelease): DropWatchOutboundLink[] {
  const brandText = drop.brand.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ");
  const brand = brandText === "air jordan" || brandText === "jordan brand" ? "jordan" : brandText;
  const sku = drop.style_code_sku?.trim() ?? "";
  const model = drop.model_name.trim();
  const terms = sku && !model.toUpperCase().includes(sku.toUpperCase())
    ? [sku, model].filter(Boolean).join(" ")
    : model || sku;
  const source = officialSource(drop.source_url, brand);
  const links = [
    ...(source ? [{ label: "Official brand release page", href: source }] : []),
    ...(Object.prototype.hasOwnProperty.call(OFFICIAL, brand) ? OFFICIAL[brand] : []).map((target) => outboundLink(target, terms)),
    ...RETAILERS.map((target) => outboundLink(target, terms)),
  ];
  return links.filter((link, index) => links.findIndex((candidate) => candidate.href === link.href) === index);
}

const STORE_LOCATORS = [
  { label: "Foot Locker store locator", href: "https://stores.footlocker.com/" },
  { label: "JD Sports store locator", href: "https://stores.jdsports.com/" },
  { label: "Nike store locator", href: "https://www.nike.com/retail" },
];

type StoreLocation = { zip?: string | null; latitude?: number; longitude?: number };

export function releaseLocalStoreLinks(location: StoreLocation = {}): DropWatchOutboundLink[] {
  const zip = location.zip?.trim();
  const { latitude, longitude } = location;
  const area = zip && /^\d{5}$/.test(zip) ? zip + ", United States" :
    typeof latitude === "number" && typeof longitude === "number" &&
    Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
      ? latitude.toFixed(2) + "," + longitude.toFixed(2)
      : "";
  const maps = (label: string, what: string) => {
    const url = new URL("https://www.google.com/maps/search/");
    url.searchParams.set("api", "1");
    url.searchParams.set("query", what + " near " + (area || "me"));
    return { label, href: url.href };
  };
  return [
    ...(area ? [
      maps("Foot Locker nearby", "Foot Locker"),
      maps("JD Sports nearby", "JD Sports"),
      maps("Nike stores nearby", "Nike stores"),
    ] : []),
    maps("Local sneaker shops", "sneaker stores"),
    ...STORE_LOCATORS,
  ];
}
