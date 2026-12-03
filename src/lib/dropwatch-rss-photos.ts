import Parser from 'rss-parser';

const sources = [
  {publisher: 'Sneaker News', host: 'sneakernews.com', feed: 'https://sneakernews.com/feed/', imageHost: 'sneakernews.com'},
  {publisher: 'Nice Kicks', host: 'nicekicks.com', feed: 'https://www.nicekicks.com/feed/', imageHost: 'media.nicekicks.com'},
  {publisher: 'Sneaker Bar Detroit', host: 'sneakerbardetroit.com', feed: 'https://sneakerbardetroit.com/feed/', imageHost: 'sneakerbardetroit.com'},
  {publisher: 'Just Fresh Kicks', host: 'justfreshkicks.com', feed: 'https://justfreshkicks.com/feed/', imageHost: 'justfreshkicks.com'},
] as const;
type Source = typeof sources[number];
type Media = {$?: {url?: string; type?: string; medium?: string}};
type RssFields = {'media:content'?: Media[]; 'content:encoded'?: string};
export type DropwatchRssPhotoCandidate = {imageUrl: string; articleUrl: string; publisher: string};

const parser = new Parser<Record<string, never>, RssFields>({
  customFields: {item: [['media:content', 'media:content', {keepArray: true}], 'content:encoded']},
});

const maxFeedBytes = 2 * 1024 * 1024;
const normalizeHost = (host: string) => host.replace(/^www\./, '');
const normalizeSku = (sku: string) => sku.trim().toUpperCase();
const promoAsset = /(?:^|[/_.-])(?:logo|avatar|banner|placeholder|pixel|tracking|favicon)(?:[/_.-]|$)/i;

function secureUrl(value: string, base?: string) {
  try {
    if (value.length > 2048) return;
    const url = new URL(value.replace(/&amp;/gi, '&'), base);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
    url.hash = '';
    return url;
  } catch { /* Discard malformed URLs. */ }
}

function imageUrl(value: string, source: Source) {
  const url = secureUrl(value, source.feed);
  if (!url) return;
  const host = normalizeHost(url.hostname);
  if (host !== source.host && host !== source.imageHost) return;
  if (!/\.(?:jpe?g|png|webp)$/i.test(url.pathname) || promoAsset.test(url.pathname)) return;
  return url;
}

export function isDropwatchRssPhotoUrl(value: string): boolean {
  return Boolean(secureUrl(value) && sources.some(source => imageUrl(value, source)));
}

function htmlImages(html: string) {
  return Array.from(html.matchAll(/<img\b[^>]*>/gi)).flatMap(([tag]) => {
    const value = (name: string) => tag.match(new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i'))?.slice(1).find(Boolean);
    const url = value('data-src') || value('data-lazy-src') || value('src');
    if (!url) return [];
    return [{url, hint: value('alt') ?? ''}];
  });
}

function readable(value: string) {
  try { return decodeURIComponent(value); } catch { return value; }
}

function hasSku(hint: string, sku: string) {
  // A whole SKU only. ABC123-4567 must not match ABC123-456.
  const escaped = sku.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&');
  return new RegExp('(?:^|[^A-Z0-9])' + escaped + '(?![A-Z0-9])', 'i').test(readable(hint));
}

// Parses only the public feed. It intentionally does not treat a URL as permission to republish.
export async function extractDropwatchRssPhotos(xml: string, publisher: string, styleCodes: readonly string[]) {
  const source = sources.find(item => item.publisher === publisher);
  const results = new Map<string, DropwatchRssPhotoCandidate>();
  if (!source || xml.length > maxFeedBytes || /<!DOCTYPE|<!ENTITY/i.test(xml)) return results;
  const requested = [...new Set(styleCodes.map(normalizeSku))].filter(sku =>
    /^[A-Z0-9][A-Z0-9 ._-]{3,29}$/.test(sku) && /\d/.test(sku)
  );
  if (!requested.length) return results;
  const feed = await parser.parseString(xml);
  for (const item of feed.items.slice(0, 50)) {
    const article = item.link && secureUrl(item.link);
    if (!article || normalizeHost(article.hostname) !== source.host) continue;
    const body = item['content:encoded'] ?? item.content ?? '';
    const content = item['media:content'] ?? [];
    const media = content.flatMap(node => {
      const meta = node.$;
      if (!meta?.url || (meta.medium && meta.medium !== 'image') || (meta.type && !/^image\//i.test(meta.type))) return [];
      return [{url: meta.url, hint: ''}];
    });
    const enclosure = item.enclosure;
    const enclosed = enclosure?.url && (!enclosure.type || /^image\//i.test(enclosure.type)) ? [{url: enclosure.url, hint: ''}] : [];
    const mainImages = htmlImages(body);
    const unique = new Map<string, {url: URL; hint: string}>();
    for (const candidate of [...media, ...enclosed, ...mainImages]) {
      const url = imageUrl(candidate.url, source);
      if (url) unique.set(url.href, {url, hint: (unique.get(url.href)?.hint ?? '') + ' ' + candidate.hint});
    }
    if (!unique.size) continue;
    const articleText = (item.title ?? '') + ' ' + article.pathname;
    const anchored = requested.filter(sku => hasSku(articleText, sku));
    const isRoundup = /\b(?:roundup|round-up|weekly|release dates|multiple|sneakers releasing|sneakers dropping)\b/i.test(item.title ?? '');
    for (const sku of requested) {
      if (results.has(sku)) continue;
      const matches = [...unique.values()].filter(({url, hint}) =>
        hasSku(url.pathname + ' ' + hint, sku) &&
        !requested.some(other => other !== sku && hasSku(url.pathname + ' ' + hint, other))
      );
      // SKU-bearing images take precedence. Use an otherwise unlabelled lead image only for a single-SKU article and a single usable candidate.
      const single = !isRoundup && anchored.length === 1 && anchored[0] === sku && unique.size === 1
        && !requested.some(other => other !== sku && hasSku(body, other));
      const photo = matches[0] ?? (single ? unique.values().next().value : undefined);
      if (photo) results.set(sku, {imageUrl: photo.url.href, articleUrl: article.href, publisher: source.publisher});
    }
  }
  return results;
}

async function boundedResponseText(response: Response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxFeedBytes) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let xml = '';
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return xml + decoder.decode();
      bytes += value.byteLength;
      if (bytes > maxFeedBytes) {
        await reader.cancel();
        return '';
      }
      xml += decoder.decode(value, {stream: true});
    }
  } finally {
    reader.releaseLock();
  }
}

export async function getDropwatchRssPhotoCandidates(styleCodes: readonly string[], preferredPublishers: readonly string[] = []) {
  const results = new Map<string, DropwatchRssPhotoCandidate>();
  if (!styleCodes.length) return results;
  const preference=new Set(preferredPublishers);
  const ordered=[...sources].sort((a,b)=>Number(preference.has(b.publisher))-Number(preference.has(a.publisher)));
  const feeds = await Promise.all(ordered.map(async source => {
    try {
      const response = await fetch(source.feed, {
        redirect: 'error',
        signal: AbortSignal.timeout(5000),
        headers: {Accept: 'application/rss+xml, application/xml, text/xml'},
        next: {revalidate: 3600},
      });
      return await extractDropwatchRssPhotos(await boundedResponseText(response), source.publisher, styleCodes);
    } catch {
      // Unavailable feeds should not affect the release calendar or approved photos.
      return new Map<string, DropwatchRssPhotoCandidate>();
    }
  }));
  for (const feed of feeds) for (const [sku, candidate] of feed) if (!results.has(sku)) results.set(sku, candidate);
  return results;
}
