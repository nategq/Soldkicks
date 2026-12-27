import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const exists=path=>existsSync(new URL('../'+path,import.meta.url));

// Public pages that must stay indexable with a self-canonical and a sitemap
// entry. Search Console was excluding several of these because they had no
// canonical and were missing from the sitemap.
const publicPages=[
  ['/about','src/app/about/content.tsx'],
  ['/auction-rules','src/app/auction-rules/content.tsx'],
  ['/authenticity','src/app/authenticity/content.tsx'],
  ['/buyer-protection','src/app/buyer-protection/content.tsx'],
  ['/community-guidelines','src/app/community-guidelines/content.tsx'],
  ['/contact','src/app/contact/page.tsx'],
  ['/faq','src/app/faq/content.tsx'],
  ['/members','src/app/members/page.tsx'],
  ['/policies','src/app/policies/page.tsx'],
  ['/privacy','src/app/privacy/content.tsx'],
  ['/seller-agreement','src/app/seller-agreement/content.tsx'],
  ['/seller-tools','src/app/seller-tools/page.tsx'],
  ['/terms','src/app/terms/content.tsx'],
];

test('public pages carry a self-canonical and appear in the sitemap',()=>{
  const sitemap=source('src/app/sitemap.ts');
  for(const [path,file] of publicPages){
    assert.match(source(file),new RegExp(`canonical:\\s*'${path}'`),file);
    assert.ok(sitemap.includes(`'${path}'`),path+' in sitemap');
    assert.doesNotMatch(source(file),/index:\s*false/,file+' must stay indexable');
  }
  // Brand release calendars are public and indexable too.
  assert.match(sitemap,/calendarBrands\.map\(brand=>'\/releases\/'\+brand\.slug\)/);
  assert.match(source('src/app/releases/[id]/page.tsx'),/canonical:'\/releases\/'\+brand\.slug/);
});

test('sitemap and robots never expose private, admin or sandbox routes',()=>{
  const sitemap=source('src/app/sitemap.ts');
  for(const path of ['/admin','/profile','/sell','/orders','/cart','/login','/community','/checkout','/account','/refund-review','/official-auction-sandbox','/official-grouped-sandbox','/official-variant-sandbox','/scan/photo','/releases/alerts']){
    assert.ok(!sitemap.includes(`'${path}'`),path+' must stay out of the sitemap');
  }
  // Footwear Library stays gated: sitemap/robots include it only when the
  // indexing gate is enabled.
  assert.match(sitemap,/footwearLibraryIndexable\(\)\?\[footwearLibraryPath\]/);
  const robots=source('src/app/robots.ts');
  assert.match(robots,/allow:'\/',disallow:\['\/api\/'\]/);
  assert.match(robots,/footwearLibraryIndexable\(\)/);
});

test('unknown URLs return a real 404 instead of a streamed soft 404',()=>{
  // A root loading.tsx wraps every page in a Suspense boundary, so Next
  // streams a 200 before notFound() runs. Loading skeletons are scoped to
  // segments that cannot 404 instead.
  assert.equal(exists('src/app/loading.tsx'),false);
  for(const segment of ['marketplace','auctions','live-rooms']){
    assert.match(source(`src/app/${segment}/loading.tsx`),/PageLoading/);
  }
  const notFound=source('src/app/not-found.tsx');
  assert.match(notFound,/index:false,follow:true/);
  assert.match(notFound,/href="\/marketplace"/);
});

test('private noindex and auth protections remain in place',()=>{
  const proxy=source('src/proxy.ts');
  assert.match(proxy,/'\/admin','\/profile','\/sell','\/orders','\/refund-review','\/account','\/checkout','\/releases\/alerts','\/scan\/photo','\/community'/);
  assert.match(proxy,/X-Robots-Tag','noindex, nofollow'/);
  assert.match(proxy,/status:403/);
  assert.match(source('src/app/cart/page.tsx'),/index:false/);
  assert.match(source('src/app/community/page.tsx'),/index:false,follow:false/);
});

test('member reviews and live rooms self-canonicalize',()=>{
  assert.match(source('src/app/members/[username]/page.tsx'),/canonical:'\/members\/'\+encodeURIComponent\(username\)/);
  assert.match(source('src/app/live/[streamId]/page.tsx'),/canonical:'\/live\/'\+encodeURIComponent\(streamId\)/);
});
