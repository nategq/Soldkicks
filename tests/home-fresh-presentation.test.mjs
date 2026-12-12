import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');

test('homepage loads dedicated guest Fresh feed without changing Official Drops loader',()=>{
  const home=read('src/app/page.tsx');
  assert.match(home,/loadHomeFreshSellerPage\(\),/);
  assert.match(home,/homeSneakers\(client,true,homePageSize,undefined,preference\),/);
  const hero=home.indexOf('className="market-hero"');
  const chat=home.indexOf('<Community/>');
  const fresh=home.indexOf('<HomeIndependentSneakers initial=');
  assert.ok(hero>=0&&hero<fresh&&fresh<chat&&chat<home.indexOf('<LiveFeed initial='));
});

test('public Fresh cards are independently navigable and progressively reveal one seller each',()=>{
  const component=read('src/components/HomeIndependentSneakers.tsx');
  assert.match(component,/<details open/);
  assert.match(component,/const showStep=12/);
  assert.match(component,/seenSellers\.has\(item.seller_id\)/);
  assert.match(component,/filtered.slice\(0,requested\)/);
  assert.match(component,/current=>current\+showStep/);
  assert.match(component,/firstNewCard\.current=visible.length/);
  assert.match(component,/querySelector<HTMLElement>\('\[data-exposure=listing\]'\)\?\.focus\(\)/);
  assert.match(component,/href=\{shop\+'\?listing='\+encodeURIComponent\(item.id\)\} exposure="listing"/);
  assert.match(component,/href=\{shop\}[^>]+data-exposure="storefront"/);
  assert.match(component,/href="\/marketplace"/);
});

test('the Fresh panel separates eligible inventory, active filter, and fetch failures',()=>{
  const component=read('src/components/HomeIndependentSneakers.tsx');
  assert.match(component,/No independent seller listings are eligible to be featured right now/);
  assert.match(component,/No featured listings match this brand/);
  assert.match(component,/Featured listings are temporarily unavailable/);
  assert.match(component,/if\(!response.ok\)throw new Error/);
  assert.match(component,/Clear filter/);
});

test('Fresh invites buyers to view fixed-price listings without implying disabled checkout is live',()=>{
  const card=read('src/components/HomeIndependentSneakers.tsx');
  const loader=read('src/lib/home-fresh-server.ts');
  assert.match(card,/View listing · Checkout unavailable/);
  assert.match(card,/:'Fixed price'/);
  assert.doesNotMatch(card,/'Buy Now'/);
  assert.match(loader,/VERCEL_ENV==='production'\|\|process.env.STRIPE_MODE==='live'/);
});
