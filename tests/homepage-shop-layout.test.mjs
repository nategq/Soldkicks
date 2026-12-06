import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {homepageBrand,under150PriceFilter} from '../src/lib/discovery-filters.ts';

const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
test('home browse order keeps members-only chat first and existing news/library placement',()=>{
  const home=read('src/app/page.tsx');
  const sequence=['className="market-hero"','communityEnabled()&&await viewer()&&<Community/>','<LiveFeed','<HomeSneakers initial={official}','<HomeSneakers initial={listings}','id="browse-by-brand"','id="home-seller-tools-title"','id="dropwatch"','<HomeFootwearLibrary/>','<DropNews/>'];
  assert.ok(sequence.every((marker,index)=>home.indexOf(marker)>=(index?home.indexOf(sequence[index-1])+1:0)));
  assert.match(home,/href="\/marketplace\?shop=official"/);
  assert.match(home,/href="\/sell\/tools"/);
});
test('brand and budget filtering is scoped to existing eligible listings before pagination',()=>{
  assert.equal(homepageBrand('New Balance'),'New Balance');
  assert.equal(homepageBrand('ASICS,price_cents.lt.0'),undefined);
  assert.equal(under150PriceFilter,'high_bid_cents.lt.15000,and(high_bid_cents.is.null,price_cents.lt.15000)');
  const query=read('src/lib/inventory-feed.ts');
  assert.match(query,/if\(brand\) query.ilike\('brand',brand\);/);
  assert.match(query,/if\(budget==='under-150'\) query.or\(under150PriceFilter\);/);
  assert.ok(query.indexOf('query.or(under150PriceFilter)')<query.indexOf('.range(from,from+marketPageSize)'));
});
test('Ending Soon scopes the existing timed auctions query to future deadlines',()=>{
  const query=read('src/lib/inventory-feed.ts');
  assert.match(query,/if\(sort==='ending'\) query.gt\('ends_at',now\).order\('ends_at',\{ascending:true\}\)/);
  assert.match(read('src/components/MarketplaceBrowse.tsx'),/view==='auctions'\|\|params.type==='timed_auction'/);
});
