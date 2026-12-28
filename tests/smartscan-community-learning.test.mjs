import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {readFileSync} from 'node:fs';

// Next resolves extensionless TS relative imports; mirror that rule in the
// repository's native Node test runner without extra test dependencies.
const hook=registerHooks({resolve(specifier,context,next){
  return next(/^(\.\/public-smartscan|\.\/smartscan-visual-policy)$/.test(specifier)?specifier+'.ts':specifier,context);
}});
const {applyCommunityVisualRank,issueVisualScanToken,readCommunityScanToken,smartScanCommunityEnabled,visualFingerprintBands}
  =await import('../src/lib/smartscan-community.ts');
const {issueScanToken}=await import('../src/lib/public-smartscan.ts');
hook.deregister();
const near=[{catalog_id:'wrong',similarity:.927},{catalog_id:'verified',similarity:.882}];

test('only bounded validated community evidence changes an existing visual shortlist',()=>{
  assert.equal(applyCommunityVisualRank(near,[],true),'wrong');
  assert.equal(applyCommunityVisualRank(near,[{catalog_id:'unrelated',positives:50,negatives:0}],true),'wrong');
  assert.equal(applyCommunityVisualRank(near,[{catalog_id:'verified',positives:2,negatives:0}],true),'wrong');
  assert.equal(applyCommunityVisualRank(near,[{catalog_id:'wrong',positives:0,negatives:50}],true),null);
  assert.equal(applyCommunityVisualRank(near,[{catalog_id:'wrong',positives:0,negatives:50},
    {catalog_id:'verified',positives:50,negatives:0}],true),'verified');
  assert.equal(applyCommunityVisualRank([{catalog_id:'wrong',similarity:.91},{catalog_id:'verified',similarity:.85}],
    [{catalog_id:'wrong',positives:0,negatives:50},{catalog_id:'verified',positives:50,negatives:0}],true),null);
});

test('visual evidence is signed, keyed, repeatable, low-detail and bound to the requester',()=>{
  const vector=Array.from({length:512},(_,i)=>Math.sin(i*.032));
  const bands=visualFingerprintBands('test-key',vector);
  assert.equal(bands.length,8);
  assert.equal(new Set(bands).size,8);
  assert.deepEqual(visualFingerprintBands('test-key',vector.map(x=>x*2)),bands);
  assert.notDeepEqual(visualFingerprintBands('other-key',vector),bands);
  const now=1_235_000;
  const token=issueVisualScanToken('sign-key','requester','canonical',bands,now);
  assert.ok(token.length<1000);
  assert.deepEqual(readCommunityScanToken('sign-key',token,'requester',now)?.bands,bands);
  assert.equal(readCommunityScanToken('sign-key',token,'someone-else',now),null);
  assert.equal(readCommunityScanToken('sign-key',token.replace(bands[0],'ZZZZZZZZZZZZZZ'),'requester',now),null);
  assert.equal(readCommunityScanToken('sign-key',token,'requester',now+16*60_000),null);
  assert.deepEqual(readCommunityScanToken('sign-key',issueScanToken('sign-key','requester','canonical',true,now),'requester',now)?.bands,[]);
});

test('community learning is scoped to Sandbox unless separately activated on production',()=>{
  assert.equal(smartScanCommunityEnabled({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co'}),true);
  assert.equal(smartScanCommunityEnabled({VERCEL_ENV:'preview',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}),false);
  assert.equal(smartScanCommunityEnabled({VERCEL_ENV:'production',NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}),false);
});

test('existing exact lookup is authoritative and customer images are not stored by community SQL',()=>{
  const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
  const route=read('src/app/api/smartscan/public/route.ts');
  assert.match(route,/const exact=Boolean\(matched\);[\s\S]+if\(!matched&&vectors\.length\)/);
  assert.match(route,/applyCommunityVisualRank\(data,learned.data/);
  const migration=read('supabase/sandbox-migrations/20261205101500_smartscan_community_learning.sql');
  assert.doesNotMatch(migration,/alter table public\.sneaker_catalog|update public\.sneaker_catalog|delete from|drop table|image_embedding|bytea/i);
  assert.match(migration,/count\(distinct v.client_key\)/);
});
