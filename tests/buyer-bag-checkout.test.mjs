import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const get=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');

test('the shopping bag cannot charge across stores, split groups or enable independent checkout',()=>{
 const cart=get('src/app/api/cart/checkout/route.ts');
 assert.ok(cart.indexOf('stores.size!==1')<cart.indexOf('const response=await checkoutOne'));
 assert.ok(cart.indexOf('data.some(item=>!item.is_official)')<cart.indexOf('const response=await checkoutOne'));
 assert.ok(cart.indexOf('items[0].quantity!==1')<cart.indexOf('const response=await checkoutOne'));
 assert.match(cart,/listing_type!=='buy_now'/);
 assert.match(cart,/requireListingTradeAccess/);
 assert.match(cart,/Origin:request.headers.get\('origin'\)/);
 assert.match(cart,/return payload/);
});

test('accepted checkout reuses existing canonical reservation and returns owned order reference',()=>{
 const one=get('src/app/api/checkout/route.ts');
 assert.match(one,/reserve_official_live_checkout/);
 assert.match(one,/success_url:returnOrigin\+'\/checkout\/success\?order='\+encodeURIComponent\(purchase.id\)/);
 assert.match(one,/fromCart\?'\/cart\?checkout=cancelled':'\/profile\?checkout=cancelled'/);
 assert.match(one,/if\(fromCart&&roomId\)throw/);
 assert.match(one,/return \{url:session.url,orderId:purchase.id\}/);
 assert.doesNotMatch(get('src/app/api/cart/checkout/route.ts'),/stripeForMode|sessions\.create/);
});

test('seller quantity remains default one and uses the existing guarded row controls',()=>{
 const getRows=get('src/components/ListingVariantRows.tsx');
 assert.match(getRows,/Available Quantity \(first size\)/);
 assert.match(getRows,/name="initial_variant_units" min=\{1\} max=\{10000\} defaultValue=\{1\}/);
});
