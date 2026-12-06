import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseBuyerReviewForm} from '../src/lib/verified-buyer-review.ts';

const make=(rating,body,...tags)=>{
  const form=new FormData();
  form.set('rating',rating);form.set('body',body);
  for(const tag of tags)form.append('tags',tag);
  return form;
};
test('ratings with no comment and the four known tags are supported',()=>{
  assert.deepEqual(parseBuyerReviewForm(make('5','','as-described','fast-shipping','great-packaging','smooth-chat')),{
    rating:5,comment:'',tags:['as-described','fast-shipping','great-packaging','smooth-chat'],
  });
  assert.equal(parseBuyerReviewForm(make('1','  Shoe matched the listing.  ')).comment,'Shoe matched the listing.');
});
test('rejects invalid, duplicated and private-contact review inputs',()=>{
  for(const form of [
    make('0',''),make('6',''),make('1.5',''),make('3','A'.repeat(1201)),make('5','','fake'),
    make('5','','smooth-chat','smooth-chat'),make('5','name@example.com'),make('5','(555) 555-5555'),make('5','https://example.com'),
  ])assert.equal(parseBuyerReviewForm(form),null);
});
test('public reviews are scoped by seller and channel, and do not project private order or buyer fields',()=>{
  const migration=readFileSync(new URL('../supabase/migrations/20261206141000_delivered_buyer_reviews.sql',import.meta.url),'utf8');
  assert.match(migration,/o\.status='delivered'/);
  assert.match(migration,/o\.buyer_id=actor/);
  assert.match(migration,/r\.test_purchase is false/);
  assert.match(migration,/on conflict\(order_id\) do nothing/);
  assert.match(migration,/r\.seller_id=p_seller and o\.is_official is false/);
  assert.match(migration,/p_seller is null and o\.is_official is true/);
  const json=migration.match(/jsonb_agg\(jsonb_build_object\(([\s\S]*?)\) order/)[1];
  assert.doesNotMatch(json,/buyer_id|order_id|seller_id|username|email|shipping_address/);
});
