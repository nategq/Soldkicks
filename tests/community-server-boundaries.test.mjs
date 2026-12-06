import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {communityPreviewEnabled} from '../src/lib/community-environment.ts';
import {communityAction,communityTextAllowed} from '../src/lib/community-contract.ts';

const on={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks-community-preview',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:'placeholder',SOLDKICKS_COMMUNITY_PREVIEW:'enabled'};

test('community feature cannot be accidentally enabled in production or a different preview',()=>{
  assert.equal(communityPreviewEnabled(on),true);
  for(const overrides of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'soldkicks-smartscan-autoscan'},
    {SOLDKICKS_COMMUNITY_PREVIEW:'true'},{NEXT_PUBLIC_SUPABASE_ANON_KEY:undefined},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'}]){
    assert.equal(communityPreviewEnabled({...on,...overrides}),false);
  }
});
test('ordinary mentions and SKU text pass, but URLs and obvious contact info do not',()=>{
  for(const text of ['@sneakerfan What do you think about KJ3051?','Jordan 4 in US 9.5, size 10 available?','I wear a 10 ½'])assert.equal(communityTextAllowed(text),true);
  for(const text of ['https://example.com','Ｄｉｓｃｏｒｄ．ｇｇ','example.org','someone@domain.net','(555) 123-4567','up\u200bdate'])
    assert.equal(communityTextAllowed(text),false);
});
test('typed actions do not accept client-supplied author, price, photo URL or a payment field',()=>{
  assert.equal(communityAction.safeParse({action:'send',body:'hello',price:123}).success,false);
  assert.equal(communityAction.safeParse({action:'send',body:'hello',userId:'attacker'}).success,false);
  assert.equal(communityAction.safeParse({action:'react',messageId:'9007199254740999',emoji:'👟',active:true}).success,false);
  assert.equal(communityAction.safeParse({action:'react',messageId:'51',emoji:'👟',active:true}).success,true);
});
test('community GET uses private no-store and session RPC; moderation requires exact private admin gate',()=>{
  const source=readFileSync(new URL('../src/lib/community-server.ts',import.meta.url),'utf8');
  assert.match(source,/private, no-store/);
  assert.match(source,/client\.auth\.getUser\(\)/);
  assert.match(source,/moderating&&\(!isCommunityAdministrator\(user\)\|\|!communityAdminConfigured\(\)\)/);
  assert.match(source,/community_can_receive/);
  assert.doesNotMatch(source,/stripe\(|billing|shipping_address|email_address|phone_number/);
});
