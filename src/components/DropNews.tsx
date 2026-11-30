import Parser from 'rss-parser';

const publisher = 'https://sneakernews.com';
const parser = new Parser();

async function getHeadlines() {
  const response = await fetch(publisher + '/feed/', {
    next: {revalidate: 3600},
    signal: AbortSignal.timeout(5000),
    headers: {Accept: 'application/rss+xml, application/xml'},
  });
  if (!response.ok) throw new Error('Feed unavailable');
  const feed = await parser.parseString(await response.text());
  const stories = new Map<string, {title: string; date?: string}>();
  for (const item of feed.items) {
    const title = item.title?.trim();
    if (!title || !item.link || !URL.canParse(item.link)) continue;
    const url = new URL(item.link);
    if (url.origin !== publisher || url.username || url.password) continue;
    const timestamp = Date.parse(item.pubDate ?? '');
    stories.set(url.href, {title, date: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : undefined});
    if (stories.size === 3) break;
  }
  return Array.from(stories);
}

export default async function DropNews() {
  const stories = await getHeadlines().catch(() => []);
  return <section aria-labelledby="drop-news" className="border-t border-zinc-800 pt-8">
    <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
      <h2 id="drop-news">Sneaker drop news</h2>
      <a className="text-sm text-zinc-300 underline underline-offset-4" href={publisher}>More from Sneaker News</a>
    </div>
    {stories.length ? <ul className="grid gap-3 md:grid-cols-3">
      {stories.map(([href, story]) => <li key={href}>
        <a href={href} className="block h-full rounded-2xl border border-zinc-800 bg-zinc-900 p-5 transition hover:border-red-500 focus-visible:outline-red-500">
          <span className="text-xs font-semibold uppercase tracking-wider text-red-400">Sneaker News</span>
          <h3 className="my-3 text-xl font-bold leading-tight">{story.title}</h3>
          {story.date && <time className="text-sm text-zinc-400" dateTime={story.date}>
            {new Intl.DateTimeFormat('en-US', {dateStyle:'medium', timeZone:'America/New_York'}).format(new Date(story.date))}
          </time>}
        </a>
      </li>)}
    </ul> : <p className="muted">Headlines are temporarily unavailable. Visit Sneaker News for the latest drops.</p>}
  </section>;
}
