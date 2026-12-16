import assert from 'node:assert/strict';
import test from 'node:test';
import {officialFirstSaleCardOnly,officialFirstSaleCents,officialFirstSaleListing,officialFirstSaleShipping,officialFirstSaleShippingDigest} from '../src/lib/official-first-sale.mjs';
const buyerId='11111111-1111-4111-8111-111111111111';
const address={name:'Test',borough:'QUEENS',line1:'1 Test St',city:'Queens',state:'NY',country:'US',postal_code:'11373',nyc_verified_zip:'11373'};
const env={OFFICIAL_FIRST_SALE_TAX_CLEARANCE:'verified_nyc_total_4900',OFFICIAL_FIRST_SALE_BUYER_ID:buyerId,OFFICIAL_FIRST_SALE_VERIFIED_ADDRESS:JSON.stringify(address)};
const input={listingId:officialFirstSaleListing,buyerId,item:{is_official:true,listing_type:'buy_now',style_code_sku:'KI6822',price_cents:officialFirstSaleCents,status:'active'}};
test('server-verified destination rejects wrong borough, ZIP, or state without scope widening',()=>{
  assert.equal(officialFirstSaleShipping(env,input).address.postal_code,'11373');
  for(const wrong of [{borough:'NASSAU'},{postal_code:'11530'},{state:'NJ'},{country:'CA'},{line1:''}]){
    assert.equal(officialFirstSaleShipping({...env,OFFICIAL_FIRST_SALE_VERIFIED_ADDRESS:JSON.stringify({...address,...wrong})},input),null);
  }
});
test('private address digest binds each shipping field and detects a changed Stripe address',()=>{
  const pinned=officialFirstSaleShipping(env,input);
  assert.match(officialFirstSaleShippingDigest(pinned),/^[0-9a-f]{64}$/);
  for(const replacement of [{line1:'2 Test St'},{postal_code:'11375'},{line2:'5A'},{city:'Bronx'}]){
    assert.notEqual(officialFirstSaleShippingDigest({...pinned,address:{...pinned.address,...replacement}}),officialFirstSaleShippingDigest(pinned));
  }
});

test('provider must report exactly one accepted method and it must be card',()=>{
  assert.equal(officialFirstSaleCardOnly(['card']),true);
  for(const methods of [undefined,null,'card',[],['link'],['card','link'],['klarna','card'],['card','us_bank_account'],['card','card']]){
    assert.equal(officialFirstSaleCardOnly(methods),false);
  }
});
