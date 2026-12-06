import test from 'node:test';
import assert from 'node:assert/strict';
import {boutiqueColor,boutiqueLayout,publicSocialLinks,socialLink,ownedStorefrontAsset,sellerShopHandle} from '../src/lib/storefront-boutique.ts';

test('customization only accepts hex pigments and known seller layouts',()=>{
  assert.equal(boutiqueColor('#Ff72AA'),'#ff72aa');
  assert.equal(boutiqueColor('url(https://example.com)'),null);
  assert.equal(boutiqueColor('#123'),null);
  assert.equal(boutiqueLayout('live'),'live');
  assert.equal(boutiqueLayout('unknown'),null);
});
test('social links may only target matching HTTPS profile URLs',()=>{
  assert.equal(socialLink('Instagram','https://instagram.com/seller.1'),'https://instagram.com/seller.1');
  assert.equal(socialLink('TikTok','https://www.tiktok.com/@seller'),'https://www.tiktok.com/@seller');
  for(const url of ['https://instagram.com.evil.net/seller','https://evil.net@instagram.com/seller','http://instagram.com/seller','https://instagram.com/seller?next=https://evil.net','https://instagram.com/evil/seller','https://instagram.com:8090/seller'])assert.equal(socialLink('Instagram',url),null);
  assert.deepEqual(publicSocialLinks({Facebook:'javascript:alert(1)',Instagram:'https://instagram.com/seller'}),[{network:'Instagram',href:'https://instagram.com/seller'}]);
});
test('seller aliases cannot intercept Official Drops or redirect off-site',()=>{
  assert.equal(sellerShopHandle('Official'),null);
  assert.equal(sellerShopHandle('@official'),null);
  assert.equal(sellerShopHandle('all'),null);
  assert.equal(sellerShopHandle('@shop_owner'),'shop_owner');
  assert.equal(sellerShopHandle('https://soldkicks.com'),null);
  assert.equal(sellerShopHandle('x/../../login'),null);
});
test('uploaded media paths must belong to the storefront owner',()=>{
  const owner='12345678-1111-2222-3333-001122334455', other='12345678-1111-2222-3333-001122334466';
  const filename='00000000-0000-0000-0000-000000000001';
  assert.equal(ownedStorefrontAsset(owner+'/storefront/'+filename+'.webp',owner),true);
  assert.equal(ownedStorefrontAsset(other+'/storefront/'+filename+'.webp',owner),false);
  assert.equal(ownedStorefrontAsset(owner+'/storefront/../'+filename+'.png',owner),false);
  assert.equal(ownedStorefrontAsset(owner+'/storefront/'+filename+'.svg',owner),false);
});
