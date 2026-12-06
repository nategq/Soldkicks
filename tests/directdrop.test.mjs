import assert from 'node:assert/strict';
import test from 'node:test';
import {directDropDestination, directDropLaunchOpen, verifiedReleaseDestination} from '../src/lib/directdrop.ts';

const release={brand:'Air Jordan',status:'confirmed',style_code_sku:'CT8012-900',
  source_url:'https://www.nike.com/launch/t/air-jordan-11-retro-og-space-jam-black-and-varsity-royal'};
test('in-stock SoldKicks pairs outrank even an official brand launch page',()=>{
  assert.deepEqual(directDropDestination(release,[{id:'in-stock'}]),{
    kind:'soldkicks',url:'#shop-release',label:'Shop on SoldKicks',
  });
  assert.equal(directDropDestination(release,[]),null);
  assert.deepEqual(directDropDestination(release,[],true),{kind:'external',url:release.source_url,label:'Shop with Nike SNKRS'});
  assert.equal(directDropDestination(release,null),null);
});
test('rejects news, calendars, lookalikes, and links that can redirect via query',()=>{
  for(const source_url of ['https://about.nike.com/en/newsroom/releases/new-jordan',
    'https://sneakernews.com/air-jordan-11','https://www.nike.com/launch/',
    'https://www.nike.com.bad.example/launch/t/jordan','https://user@www.nike.com/launch/t/jordan',
    'http://www.nike.com/launch/t/jordan','https://www.nike.com/launch/t/jordan?redirect=example',
    'https://www.footlocker.com/search?query=jordan','https://www.adidas.com/us/release-dates']){
    assert.equal(verifiedReleaseDestination({...release,source_url}),null,source_url);
  }
  assert.equal(verifiedReleaseDestination({...release,status:'rumored'}),null);
  assert.equal(verifiedReleaseDestination({...release,brand:'Nike',source_url:'https://www.adidas.com/us/shoe/IH5564.html'}),null);
});
test('approved retailers need an exact SKU product page, never a guessed link',()=>{
  const source_url='https://www.footlocker.com/product/jordan-retro-11/CT8012900.html';
  assert.equal(verifiedReleaseDestination({...release,source_url})?.label,'Foot Locker');
  assert.equal(verifiedReleaseDestination({...release,source_url,style_code_sku:'CT8012-901'}),null);
});

test('the external fallback opens at an exact launch or the start of its announced Eastern date',()=>{
  const scheduled={...release,release_date:'2026-12-07',release_at:'2026-12-07T15:00:00Z'};
  assert.equal(directDropLaunchOpen(scheduled,new Date('2026-12-07T14:59:59.999Z'),'2026-12-07'),false);
  assert.equal(directDropLaunchOpen(scheduled,new Date('2026-12-07T15:00:00Z'),'2026-12-07'),true);
  const dateOnly={...scheduled,release_at:null};
  assert.equal(directDropLaunchOpen(dateOnly,new Date('2026-12-07T04:59:59Z'),'2026-12-06'),false);
  assert.equal(directDropLaunchOpen(dateOnly,new Date('2026-12-07T05:00:00Z'),'2026-12-07'),true);
  assert.equal(directDropLaunchOpen({...dateOnly,status:'rumored'},new Date('2026-12-08T05:00:00Z'),'2026-12-08'),false);
  assert.equal(directDropLaunchOpen(release,new Date('2026-12-08T05:00:00Z'),'2026-12-08'),false);
});
