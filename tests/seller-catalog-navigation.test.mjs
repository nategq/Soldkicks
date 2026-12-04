import assert from 'node:assert/strict';
import test from 'node:test';
import {sellerCatalogHref,sellerCatalogPage,sellerCatalogPageSize,sellerCatalogWindow} from '../src/lib/seller-catalog-navigation.ts';

test('seller pagination keeps the current product while jumping to the catalog',()=>{
  assert.equal(sellerCatalogHref('/marketplace','shoe-id',2,'catalog'),'/marketplace?listing=shoe-id&page=2#seller-catalog');
  assert.equal(sellerCatalogHref('/@Extra24','shoe-id',1,'catalog'),'/@Extra24?listing=shoe-id#seller-catalog');
  assert.equal(sellerCatalogHref('/@Extra24',null,2,'catalog'),'/@Extra24?page=2#seller-catalog');
  assert.equal(sellerCatalogHref('/marketplace?shop=official',null,2,'catalog'),'/marketplace?shop=official&page=2#seller-catalog');
});

test('new selection starts on the first catalog page and jumps to the full product',()=>{
  assert.equal(sellerCatalogHref('/marketplace','different-id',1,'featured'),'/marketplace?listing=different-id#featured-listing');
  assert.equal(sellerCatalogHref('/@Extra24','different-id',1,'featured'),'/@Extra24?listing=different-id#featured-listing');
});

test('page limits retain one look-ahead result; list of last two has no Next',()=>{
  for(const input of [null,'0','-5','2x','9328323832',[]])assert.equal(sellerCatalogPage(input),1);
  assert.equal(sellerCatalogPage('2'),2);
  assert.deepEqual(sellerCatalogWindow(1),{start:0,end:24});
  assert.deepEqual(sellerCatalogWindow(2),{start:24,end:48});
  const others=['second-shoe','third-shoe'];
  assert.deepEqual(others.slice(0,sellerCatalogPageSize),others);
  assert.equal(others.length>sellerCatalogPageSize,false);
});
