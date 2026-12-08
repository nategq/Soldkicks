import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
const source=readFileSync(new URL('../src/lib/buyer-feed.ts',import.meta.url),'utf8')
  .replace("'./localized-footwear'",JSON.stringify(new URL('../src/lib/localized-footwear.ts',import.meta.url).href));
const {parseFeedPreference,prioritizeBuyerFeed}=await import('data:text/javascript;base64,'+Buffer.from(stripTypeScriptTypes(source)).toString('base64'));

test('feed preferences accept half sizes within the correct category and no hidden size on All',()=>{
  assert.deepEqual(parseFeedPreference('kids','6.5',false),{category:'kids',size:6.5,trackStores:false});
  assert.equal(parseFeedPreference('kids','8',true),null);
  assert.equal(parseFeedPreference('all','10',true),null);
  assert.equal(parseFeedPreference('women','9.25',true),null);
  assert.equal(parseFeedPreference('women','17',true),null);
});

test('feed sorts matching sizes, then category, then preserves remaining order',()=>{
  const items=[
    {id:'men',brand:'Nike',us_size:10,size_system:'US',footwear_category:'men'},
    {id:'different-women-size',brand:'Nike',us_size:8,size_system:'US',footwear_category:'women'},
    {id:'matching-eu-size',brand:'Nike',us_size:41,size_system:'EU',footwear_category:'women'},
    {id:'unisex',brand:'Nike',us_size:8,size_system:'US',footwear_category:'unisex',footwear_sizing:'mens'},
    {id:'gs',brand:'Nike',us_size:6.5,size_system:'US',footwear_category:'kids'},
  ];
  assert.deepEqual(prioritizeBuyerFeed(items,{category:'women',size:9.5,trackStores:true}).map(item=>item.id),
    ['matching-eu-size','unisex','different-women-size','men','gs']);
  assert.deepEqual(prioritizeBuyerFeed(items,{category:null,size:null,trackStores:true}),items);
});

test('buyer pages do not render seller studio, inventory, or admin paths inside the buyer surface',()=>{
  const profile=readFileSync(new URL('../src/app/profile/page.tsx',import.meta.url),'utf8');
  const buyer=profile.split('return <BuyerDashboardSurface>')[1].split('</BuyerDashboardSurface>')[0];
  const studioGate=/href=\{role\?\.seller_verified\?'\/sell':'\/profile\?view=seller'\}/g;
  assert.equal([...buyer.matchAll(studioGate)].length,1,'one role-gated Seller Studio link');
  assert.match(profile,/rpc\('my_marketplace_profile'\)/,'the seller role is loaded for the signed-in profile');
  assert.doesNotMatch(buyer.replace(studioGate,''),/\/sell\b/,'no other direct seller paths');
  for(const control of [/<SellerTools/,/\/admin\b/,/\/refund-review/]) assert.doesNotMatch(buyer,control);
  assert.match(buyer,/Favorite Sellers|BuyerShops/);
});

test('buyer dashboard and personalization cannot activate on main or another Supabase project', async()=>{
  const {buyerDashboardPreview}=await import(new URL('../src/lib/buyer-dashboard-rollout.ts',import.meta.url).href);
  const isolated='https://uorfkmptxsgwdkezacyc.supabase.co';
  assert.ok(buyerDashboardPreview({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:isolated+'/'}));
  assert.equal(buyerDashboardPreview({VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:isolated}),false);
  assert.equal(buyerDashboardPreview({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}),false);
  assert.equal(buyerDashboardPreview({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:isolated,BUYER_DASHBOARD_PREVIEW_DISABLED:'true'}),false);
});
