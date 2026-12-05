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
export type DropwatchRssIdentity = {styleCode:string; brand:string; model:string; colorway:string|null};
export type DropwatchRssPhotoCandidate = {
  imageUrl: string; articleUrl: string; publisher: string;
  evidence: 'image-sku' | 'article-sku' | 'model-colorway';
};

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

function words(value:string) {
  return readable(value).normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/&amp;|&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
}

function productPhrase(identity:DropwatchRssIdentity) {
  // Catalog display names sometimes append a quoted nickname. The colorway field
  // remains mandatory, so removing the nickname never downgrades to a model-only match.
  const model=words(identity.model.replace(/\s+[“"][^”"]+[”"]\s*$/u,''));
  const color=words(identity.colorway??'');
  const brand=words(identity.brand);
  if(model.split(' ').length<2||color.length<4||/^(?:black|white|gray|grey|blue|green|pink|orange|silver|gold)$/u.test(color)||!brand)return null;
  return {model:model.includes(brand)?model:brand+' '+model,color};
}

function hasProductPhrase(value:string,phrase:NonNullable<ReturnType<typeof productPhrase>>) {
  const normalized=' '+words(value)+' ';
  return ['', ' in',' colorway',' in the'].some(joiner=>normalized.includes(' '+phrase.model+joiner+' '+phrase.color+' '));
}

function conflictingSku(value:string,sku:string,requested:readonly string[]) {
  if(requested.some(other=>other!==sku&&hasSku(value,other)))return true;
  const text=readable(value);
  const explicit=Array.from(text.matchAll(/\b(?:sku|style(?:[\s-]+code)?)\s*[:=]\s*([A-Z0-9][A-Z0-9._/-]{3,29})\b/gi),match=>match[1]);
  const productCodes=Array.from(text.matchAll(/(?:^|[^A-Z0-9])([A-Z]{1,4}\d{3,7}[-_]\d{2,4})(?![A-Z0-9])/gi),match=>match[1]);
  const comparable=(code:string)=>code.toUpperCase().replace(/[^A-Z0-9]/g,'');
  return [...explicit,...productCodes].some(code=>comparable(code)!==comparable(sku));
}

// Parses only the public feed. It intentionally does not treat a URL as permission to republish.
export async function extractDropwatchRssPhotos(xml: string, publisher: string, styleCodes: readonly string[], identities: readonly DropwatchRssIdentity[] = []) {
  const source = sources.find(item => item.publisher === publisher);
  const results = new Map<string, DropwatchRssPhotoCandidate>();
  if (!source || xml.length > maxFeedBytes || /<!DOCTYPE|<!ENTITY/i.test(xml)) return results;
  const requested = [...new Set(styleCodes.map(normalizeSku))].filter(sku =>
    /^[A-Z0-9][A-Z0-9 ._-]{3,29}$/.test(sku) && /\d/.test(sku)
  );
  if (!requested.length) return results;
  const phrases=identities.flatMap(identity=>{
    const sku=normalizeSku(identity.styleCode);
    const phrase=productPhrase(identity);
    return phrase?[{sku,phrase}]:[];
  });
  const priorities=new Map<string,number>();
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
    const title=item.title??'';
    const articlePhrases=phrases.filter(({phrase})=>hasProductPhrase(title,phrase)||hasProductPhrase(article.pathname,phrase));
    for (const sku of requested) {
      if (priorities.get(sku)===3) continue;
      const matches = [...unique.values()].filter(({url, hint}) =>
        hasSku(url.pathname + ' ' + hint, sku) &&
        !conflictingSku(url.pathname+' '+hint,sku,requested)
      );
      // SKU-bearing images take precedence. Use an otherwise unlabelled lead image only for a single-SKU article and a single usable candidate.
      const single = !isRoundup && anchored.length === 1 && anchored[0] === sku && unique.size === 1
        && !requested.some(other => other !== sku && hasSku(body, other));
      const lead=single?unique.values().next().value:undefined;
      const safeLead=lead&&!conflictingSku(lead.url.pathname+' '+lead.hint,sku,requested)?lead:undefined;
      const fallback=!isRoundup&&!/\b(?:versus|vs\.?|comparison|on feet)\b/i.test(title)
        &&articlePhrases.length===1&&articlePhrases[0].sku===sku&&!conflictingSku(articleText,sku,requested)&&!conflictingSku(body,sku,requested)
        ? [...unique.values()].find(({url,hint})=>
          !conflictingSku(url.pathname+' '+hint,sku,requested)
          &&[url.pathname,hint].some(value=>{
            const assetPhrases=phrases.filter(({phrase})=>hasProductPhrase(value,phrase));
            return assetPhrases.length===1&&assetPhrases[0].sku===sku;
          })
        ):undefined;
      const photo=matches[0]??safeLead??fallback;
      const rank=matches.length?3:safeLead?2:fallback?1:0;
      if(photo&&rank>(priorities.get(sku)??0)){
        priorities.set(sku,rank);
        results.set(sku,{imageUrl:photo.url.href,articleUrl:article.href,publisher:source.publisher,
          evidence:matches.length?'image-sku':safeLead?'article-sku':'model-colorway'});
      }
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

export async function getDropwatchRssPhotoCandidates(styleCodes: readonly string[], preferredPublishers: readonly string[] = [], identities: readonly DropwatchRssIdentity[] = []) {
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
      return await extractDropwatchRssPhotos(await boundedResponseText(response), source.publisher, styleCodes, identities);
    } catch {
      // Unavailable feeds should not affect the release calendar or approved photos.
      return new Map<string, DropwatchRssPhotoCandidate>();
    }
  }));
  for (const feed of feeds) for (const [sku, candidate] of feed) if (!results.has(sku)) results.set(sku, candidate);
  return results;
}
