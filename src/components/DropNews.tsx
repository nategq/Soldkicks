import NewsPhoto from './NewsPhoto';
import Parser from 'rss-parser';

const sources = [
  {origin: 'https://sneakernews.com', label: 'Sneaker News'},
  {origin: 'https://www.nicekicks.com', label: 'Nice Kicks'},
  {origin: 'https://justfreshkicks.com', label: 'Just Fresh Kicks', feed: 'https://justfreshkicks.com/feed/'},
  {origin: 'https://sneakerbardetroit.com', label: 'Sneaker Bar Detroit'},
];
const sameHost = (url: URL, origin: string) => url.protocol === 'https:' && url.hostname.replace(/^www\./, '') === new URL(origin).hostname.replace(/^www\./, '');
const parser = new Parser();

function safePhoto(value: string, origin: string) {
  try {
    const url = new URL(value.replace(/&amp;/g, '&'), origin);
    if ((sameHost(url, origin) || (origin === 'https://hypebeast.com' && url.hostname === 'image-cdn.hypb.st' && url.protocol === 'https:') || (origin.includes('nicekicks.com') && url.hostname.endsWith('.nicekicks.com') && url.protocol === 'https:')) && !url.username && !url.password && (/\.(?:jpe?g|png|webp|avif)$/i.test(url.pathname) || url.pathname.startsWith('/wp-content/uploads/'))) return url.href;
  } catch { /* Ignore malformed URLs. */ }
}
function articlePhoto(html: string, origin: string) {
  for (const tag of html.matchAll(/<img\b[^>]*>/gi)) {
    for (const attr of ['data-src', 'data-lazy-src', 'src']) {
      const value = tag[0].match(new RegExp('\\s' + attr + '=["\']([^"\']+)["\']', 'i'))?.[1];
      const photo = value && safePhoto(value, origin);
      if (photo) return photo;
    }
  }
}
async function pagePhoto(href: string, origin: string) {
  try {
    const response = await fetch(href, {next: {revalidate: 3600}, redirect: 'error', signal: AbortSignal.timeout(3500)});
    if (!response.ok) return;
    const html = await response.text();
    for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
      if (!/\s(?:property|name)=["'](?:og:image(?::secure_url)?|twitter:image)["']/i.test(tag[0])) continue;
      const value = tag[0].match(/\scontent=["']([^"']+)["']/i)?.[1];
      const photo = value && safePhoto(value, origin);
      if (photo) return photo;
    }
  } catch { /* Keep cards available if the publisher is unavailable. */ }
}

async function getHeadlines(origin: string, label: string, limit: number, feedUrl?: string) {
  const response = await fetch(feedUrl ?? origin + '/feed/', {
    next: {revalidate: 3600},
    signal: AbortSignal.timeout(5000),
    headers: {Accept: 'application/rss+xml, application/xml'},
  });
  if (!response.ok) throw new Error('Feed unavailable');
  const feed = await parser.parseString(await response.text());
  const stories = new Map<string, {title: string; date?: string; image?: string; source: string}>();
  for (const item of feed.items) {
    const title = item.title?.trim();
    if (!title || !item.link || !URL.canParse(item.link)) continue;
    const url = new URL(item.link);
    if (!sameHost(url, origin) || url.username || url.password) continue;
    const timestamp = Date.parse(item.pubDate ?? '');
    stories.set(url.href, {title, source: label, image: (item.enclosure?.url && safePhoto(item.enclosure.url, origin)) || articlePhoto(item['content:encoded'] ?? '', origin) || articlePhoto(item.content ?? '', origin), date: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined});
    if (stories.size === limit) break;
  }
  return Promise.all(Array.from(stories, async ([href, story]) => [href, {...story, image: story.image || await pagePhoto(href, origin)}] as const));
}

export default async function DropNews() {
  const feeds = await Promise.all(sources.map(source => getHeadlines(source.origin, source.label, 5, source.feed).catch(() => [])));
  const normalized = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const seen = new Set<string>();
  const stories = feeds.flatMap(feed => {
    const candidates = feed.filter(([, story]) => !seen.has(normalized(story.title)));
    const selected = candidates.find(([, story]) => story.image) ?? candidates[0];
    if (!selected) return [];
    seen.add(normalized(selected[1].title));
    return [selected];
  });
  return <section aria-labelledby="drop-news" className="border-t border-zinc-800 pt-8">
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="drop-news" className="scroll-mt-40 md:scroll-mt-24">Sneaker drop news</h2>
      <div className="flex flex-wrap gap-3">{sources.map(source => <a key={source.origin} className="text-sm text-zinc-300 underline underline-offset-4" href={source.origin}>{source.label}</a>)}</div>
    </div>
    {stories.length ? <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {stories.map(([href, story]) => <li key={href}>
        <a href={href} className="block h-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 transition hover:border-red-500 focus-visible:outline-red-500">
          <NewsPhoto src={story.image} />
          <div className="p-5">
          <span className="text-xs font-semibold uppercase tracking-wider text-red-400">{story.source}</span>
          <h3 className="my-3 text-xl font-bold leading-tight">{story.title}</h3>

          {story.date && <time className="text-sm text-zinc-400" dateTime={story.date}>
            {new Intl.DateTimeFormat('en-US', {dateStyle:'medium', timeZone:'America/New_York'}).format(new Date(story.date))}
          </time>}
          </div>
        </a>
      </li>)}
    </ul> : <p className="muted">Headlines are temporarily unavailable. Visit the publishers above for the latest drops.</p>}
  </section>;
}
