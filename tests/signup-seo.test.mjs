import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const source=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');

test('public signup has a clean canonical, sitemap and seller guide links, using existing signup form',()=>{
  const page=source('src/app/signup/page.tsx');
  assert.match(page,/canonical:'\/signup'/);
  assert.match(page,/LoginForm hasLinkError=\{false\} startSellerSignUp/);
  assert.match(page,/does not grant seller approval/i);
  assert.match(source('src/app/sitemap.ts'),/'\/signup'/);
  assert.match(source('src/app/seller-guide/content.tsx'),/href="\/signup"/);
  assert.doesNotMatch(page,/buyNowSellerEntry|ordinarySellerEntry|signUp\(/);
});

test('private, callback, recovery and preview listing noindex protections remain in place',()=>{
  assert.match(source('src/proxy.ts'),/matches\('\/login'\) \|\| matches\('\/auth'\)/);
  assert.match(source('src/lib/auth-link-response.ts'),/'X-Robots-Tag':'noindex, nofollow'/);
  assert.match(source('src/app/account/reset-password/page.tsx'),/index:false,follow:false/);
  const listing=source('src/lib/sneaker-search-metadata.ts');
  assert.match(listing,/eq\('status','active'\)\.eq\('listing_type','buy_now'\)/);
  assert.match(listing,/is\('moderated_at',null\)\.is\('live_moderated_at',null\)/);
  assert.match(listing,/storefront_starts_at\.lte/);
  assert.match(listing,/metadata\(path\+'\?listing='\+id,title,description,false,photo\)/);
  assert.doesNotMatch(listing,/SUPABASE_SERVICE_ROLE_KEY|timed_auction|live_auction/);
});
