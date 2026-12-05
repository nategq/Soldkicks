import test from 'node:test';
import assert from 'node:assert/strict';
import {
  sellerCatalogHref,sellerCatalogOptions,sellerCategoryFilter,sellerCategoryMatches,
} from '../src/lib/seller-catalog-navigation.ts';

test('category URLs preserve shop, chosen listing, pagination and catalog anchor',()=>{
  const href=sellerCatalogHref('/marketplace?shop=official','p',2,'catalog');
  assert.equal(sellerCatalogOptions(href,'kids',true),'/marketplace?shop=official&listing=p&page=2&footwear=kids&swipe=1#seller-catalog');
  assert.equal(sellerCatalogOptions('/@shop?footwear=men&swipe=1#seller-catalog','all'),'/@shop#seller-catalog');
});

test('only supported categories can be queried and unisex remains visible to both adult filters',()=>{
  assert.equal(sellerCategoryFilter(['men']),'all');
  assert.equal(sellerCategoryFilter('unisex'),'all');
  assert.equal(sellerCategoryFilter('kids'),'kids');
  for(const filter of ['men','women']) assert.equal(sellerCategoryMatches(filter,'unisex'),true);
  assert.equal(sellerCategoryMatches('kids','unisex'),false);
  assert.equal(sellerCategoryMatches('kids','kids'),true);
  assert.equal(sellerCategoryMatches('men',null),false);
  assert.equal(sellerCategoryMatches('all',null),true);
});
