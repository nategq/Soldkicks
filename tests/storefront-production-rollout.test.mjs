import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {productionStorefrontEnabled} from '../src/lib/storefront-production-rollout.mjs';
import {buyerDashboardPreview} from '../src/lib/buyer-dashboard-rollout.ts';
import {footwearLibraryEnabled,footwearLibraryIndexable,footwearLibrarySuggestionsEnabled} from '../src/lib/footwear-library-rollout.ts';
import {listingVariantBrowsingEnabled,listingVariantSandbox,listingVariantsPreview} from '../src/lib/listing-variant-rollout.ts';
import {checkoutRoute} from '../src/lib/official-checkout-policy.ts';
import {independentSellerOnboardingEnabled} from '../src/lib/seller-country.ts';
import {loadMarketplaceCards,marketplaceHref,parseMarketplaceParams} from '../src/lib/marketplace-browse.ts';

const live={
  VERCEL_ENV:'production',SOLDKICKS_STOREFRONT_ROLLOUT:'enabled',STRIPE_MODE:'test',
  NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co',
  OFFICIAL_LIVE_CHECKOUT_ENABLED:'true',
};
const sandbox='https://uorfkmptxsgwdkezacyc.supabase.co';
const item={is_official:true,listing_type:'buy_now'};

test('storefront production opt-in requires this live project and does not cross payment boundaries',()=>{
  assert.ok(productionStorefrontEnabled(live));
  for(const change of [
    {SOLDKICKS_STOREFRONT_ROLLOUT:undefined},{SOLDKICKS_STOREFRONT_ROLLOUT:'true'},
    {NEXT_PUBLIC_SUPABASE_URL:sandbox},{VERCEL_ENV:'preview'},{STRIPE_MODE:'live'},
    {LIVE_AUCTION_AUTOPAY_ENABLED:'true'},
  ])assert.equal(productionStorefrontEnabled({...live,...change}),false);
  assert.equal(checkoutRoute(live,item),'official-live');
  assert.equal(checkoutRoute(live,{...item,is_official:false}),'preview');
  assert.equal(checkoutRoute(live,{...item,listing_type:'live_auction'}),'unavailable');
  assert.equal(independentSellerOnboardingEnabled(live),false);
});

test('Library, dashboard and variant read flags do not enable Sandbox writes or grouped purchase',()=>{
  assert.equal(buyerDashboardPreview(live),true);
  assert.equal(footwearLibraryEnabled(live),true);
  assert.equal(footwearLibraryIndexable(live),false);
  assert.equal(footwearLibrarySuggestionsEnabled(live),false);
  assert.equal(footwearLibraryIndexable({...live,SOLDKICKS_LIBRARY_INDEXING:'enabled'}),true);
  const browse={...live,SOLDKICKS_VARIANT_BROWSING:'enabled'};
  assert.equal(listingVariantBrowsingEnabled(browse),true);
  assert.equal(listingVariantsPreview(browse),false);
  assert.equal(listingVariantSandbox(browse),false);
  const checkout=readFileSync(new URL('../src/app/api/checkout/route.ts',import.meta.url),'utf8');
  assert.match(checkout,/listingVariantSandbox\(\)\|\|productionStorefrontEnabled\(\)/);
  assert.match(checkout,/grouped\.data\?\.listing_group_id\)throw new RequestError/);
});

test('only the independent live build preflight skips Stripe for the storefront-only release',()=>{
  const vars={...live,STRIPE_LIVE_PREFLIGHT:'acct_testguard',PATH:process.env.PATH};
  const url=new URL('../scripts/stripe-live-preflight.mjs',import.meta.url);
  // No Stripe credential passed; failing this guard exits before network.
  const run=(env)=>spawnSync(process.execPath,[url.pathname],{env,encoding:'utf8'});
  const skipped=run(vars);
  assert.equal(skipped.status,0,skipped.stderr);
  assert.match(skipped.stdout,/independent Connect preflight remains off/);
  const block=run({...vars,SOLDKICKS_STOREFRONT_ROLLOUT:'disabled'});
  assert.equal(block.status,1);
  assert.match(block.stderr,/verify-config/);
  const official=readFileSync(new URL('../scripts/stripe-official-live-preflight.mjs',import.meta.url),'utf8');
  assert.doesNotMatch(official,/STOREFRONT_ROLLOUT|productionStorefrontEnabled/);
  const boundary=new URL('../scripts/stripe-production-boundary.mjs',import.meta.url).pathname;
  const build=(env)=>spawnSync(process.execPath,[boundary],{env,encoding:'utf8'});
  assert.equal(build(vars).status,0);
  const misconfigured=build({...vars,NEXT_PUBLIC_SUPABASE_URL:sandbox});
  assert.equal(misconfigured.status,1);
  assert.match(misconfigured.stderr,/requires the original live database/);
});

test('production category filter scopes the approved marketplace query and pagination',async()=>{
  const chosen=parseMarketplaceParams({footwear:'women',page:'2',q:'Nike'},true);
  assert.equal(chosen.tab,'sneakers');
  assert.equal(chosen.footwear,'women');
  assert.equal(marketplaceHref(chosen),'/marketplace?tab=sneakers&footwear=women&q=Nike&page=2');
  assert.equal(marketplaceHref({...chosen,category:'streetwear'}).includes('footwear='),false);
  assert.equal(parseMarketplaceParams({footwear:'bogus'},true).footwear,'all');
  const client={rpc(name,args){
    assert.equal(name,'production_marketplace_category_items');
    assert.deepEqual(args,{p_footwear_category:'women',p_type:'all',p_search:'Nike',p_limit:25,p_offset:24});
    return {data:[],error:null};
  }};
  assert.deepEqual(await loadMarketplaceCards(client,chosen),[]);
});
