import assert from 'node:assert/strict';
import test from 'node:test';
import {listingMatchFromRelease,releaseActionLinks} from '../src/lib/dropwatch-release-actions.ts';

const release={id:'6a4efe9f-1c65-4151-b1c3-0099f48249d0',brand:'Jordan',model_name:'Air Jordan 11 Retro OG',colorway:'Black / Varsity Royal',style_code_sku:'CT8012-900'};
test('drop actions search exact SKU and carry only release identity into post',()=>{
  const links=releaseActionLinks(release);
  const search=new URL(links.marketplace,'https://soldkicks.com');
  const sell=new URL(links.sell,'https://soldkicks.com');
  assert.equal(search.pathname,'/marketplace');
  assert.equal(search.searchParams.get('tab'),'sneakers');
  assert.equal(search.searchParams.get('q'),'CT8012-900');
  assert.deepEqual(Array.from(sell.searchParams.entries()),[['release',release.id]]);
  assert.equal(links.nearby,'/releases/'+release.id+'#where-to-buy');
  assert.equal(links.alerts,'/releases/'+release.id+'#drop-alerts');
});
test('a missing SKU falls back to an encoded public model search',()=>{
  const links=releaseActionLinks({...release,style_code_sku:'',model_name:'Retro & OG'});
  const search=new URL(links.marketplace,'https://soldkicks.com');
  assert.equal(search.searchParams.get('q'),'Jordan Retro & OG');
  assert.equal(search.searchParams.size,2);
});
test('release listing prefill never assumes condition, retail or asking price',()=>{
  assert.deepEqual(listingMatchFromRelease(release),{
    brand:'Jordan',model:'Air Jordan 11 Retro OG',styleCode:'CT8012-900',colorway:'Black / Varsity Royal',description:null,retailPrice:null,
  });
});
