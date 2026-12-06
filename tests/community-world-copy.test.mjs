import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('community is easy to find without turning a public browse into seller access',()=>{
  const home=read('src/app/page.tsx');
  const navbar=read('src/components/SiteNavigation.tsx');
  const studio=read('src/components/DashboardStudio.tsx');
  const seller=read('src/app/sell/studio/page.tsx');
  const listings=read('src/app/api/listings/route.ts');
  assert.match(home,/Sign in to talk kicks and share pickups in Community Chat/);
  assert.match(navbar,/key==='live'&&signedIn&&community\?\[\.\.\.group\.items,/);
  assert.match(navbar,/label:'Live Selling Streams',href:'\/live-rooms'/);
  assert.match(studio,/modules\.some\(module=>module\.id==='chat'\).*href="\/community"/);
  assert.match(studio,/href="\/live-rooms"/);
  assert.match(seller,/if\(!seller\.seller_verified\)/);
  assert.match(listings,/if \(!user\.seller_verified\)/);
});

test('public copy explains Timed, Live, and Preview without promising real seller payments',()=>{
  const faq=read('src/app/faq/content.tsx');
  const auction=read('src/app/auctions/page.tsx');
  const live=read('src/app/live-rooms/page.tsx');
  const listing=read('src/components/SneakerListingDetails.tsx');
  assert.match(faq,/A regular member account is enough to chat, but it doesn’t unlock seller hosting or posting/);
  assert.match(faq,/independent seller onboarding, live checkout, and payouts remain on hold/);
  assert.match(auction,/Preview auctions don’t accept real payments/);
  assert.match(live,/Verified sellers can host through Seller Studio/);
  assert.match(listing,/!item\.is_official&&item\.listing_type!=='buy_now'/);
});
