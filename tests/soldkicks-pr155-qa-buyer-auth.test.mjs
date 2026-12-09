import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {buyerAuthCheck,checkPath,qaBuyerCheckScope} from '../src/lib/soldkicks-pr155-qa-buyer-auth.mjs';
const operator='e'.repeat(64), origin='https://soldkicks-abcd1234-extra-a4a9.vercel.app';
const env={NODE_ENV:'production',VERCEL_ENV:'preview',VERCEL_TARGET_ENV:'preview',VERCEL_URL:new URL(origin).host,
 VERCEL_GIT_COMMIT_REF:'soldkicks-open-seller-auctions',VERCEL_GIT_COMMIT_SHA:'a'.repeat(40),
 NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',STRIPE_MODE:'test',SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX:'enabled',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PLATFORM:'acct_1UhOA1LgC2aFSiLC',
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_STRIPE_KEY:'rk_test_'+'a'.repeat(24),
 SOLDKICKS_MULTI_SELLER_AUCTION_SANDBOX_PUBLISHABLE_KEY:'pk_test_'+'a'.repeat(24),
 SOLDKICKS_PR155_QA_OPERATOR_SHA256:createHash('sha256').update(operator).digest('hex')};
const ids=['a0c5507c-c9ee-41c2-a75a-e9203b673dc6','af95767d-7e30-4074-b15b-e8c9cddefd1a'];
function deps({wrong=false,failOTP=false}={}){
 let claims=0,links=0,revoked=0;
 const email=i=>'nategq+soldkicks-preview-buyer-'+(i?'b':'a')+'@gmail.com';
 return {env,counts:()=>[claims,links,revoked],
  claimOnce:async()=>++claims===1,
  makeAdmin:()=>({
    getUserById:async id=>({data:{user:{id,email:wrong?'wrong@example.invalid':email(ids.indexOf(id)),email_confirmed_at:'confirmed',is_anonymous:false}}}),
    generateLink:async ({email:e})=>({data:{user:{id:ids[links++]},properties:{hashed_token:'hiddenToken'+e}}})
  }),
  makeBuyer:()=>{const id=ids[links-1];return{
    verifyOtp:async()=>failOTP&&links===2?{error:new Error('hiddenToken')}:{data:{user:{id},session:{access_token:'hiddenToken'}}},
    getUser:async()=>({data:{user:{id}}}),signOut:async()=>{revoked++;return{};}
  };}
 };
}
const req=(code=operator,source=origin)=>new Request(origin+checkPath,{method:'POST',
 headers:{origin:source,'Content-Type':'application/x-www-form-urlencoded'},body:'code='+code});
test('only Vercel Preview, exact test branch, isolated DB and test keys pass scope',()=>{
 assert.ok(qaBuyerCheckScope(env));
 for(const x of [{VERCEL_ENV:'production'},{VERCEL_TARGET_ENV:'production'},{VERCEL_URL:'soldkicks.com'},
  {VERCEL_GIT_COMMIT_REF:'main'},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},
  {STRIPE_MODE:'live'},{STRIPE_SECRET_KEY:'sk_live_synthetic'},{SOLDKICKS_PR155_QA_OPERATOR_SHA256:''}])
   assert.equal(qaBuyerCheckScope({...env,...x}),null);
});
test('runs once after same-origin proof, verifies fixed buyers, and redacts and closes sessions',async()=>{
 const d=deps();
 for(const r of [req('bad'),req(operator,'https://other.invalid')])assert.equal((await buyerAuthCheck(r,d)).status,404);
 assert.deepEqual(d.counts(),[0,0,0]);
 const p=await buyerAuthCheck(req(),d);assert.equal(p.status,200);
 assert.deepEqual(await p.json(),{state:'buyer_sessions_verified',buyersVerified:2,sessionsRevoked:2,fullRehearsalPassed:false});
 assert.equal((await buyerAuthCheck(req(),d)).status,409);
 assert.deepEqual(d.counts(),[2,2,2]);
});
test('identity mismatch mints no links; a failed OTP is redacted and cleans up',async()=>{
 const bad=deps({wrong:true});assert.equal((await buyerAuthCheck(req(),bad)).status,502);assert.deepEqual(bad.counts(),[1,0,0]);
 const partial=deps({failOTP:true});const r=await buyerAuthCheck(req(),partial);
 assert.equal(r.status,502);assert.doesNotMatch(await r.text(),/hiddenToken|nategq/);assert.deepEqual(partial.counts(),[1,2,2]);
});

test('operator may establish just one fixed browser buyer session and revoke that session',async()=>{
 const d=deps();
 const claimed=new Set();
 let who=null,revoked=0;
 const run=(slot)=>buyerAuthCheck(new Request(origin+checkPath,{method:'POST',
  headers:{origin,'Content-Type':'application/x-www-form-urlencoded'},body:'code='+operator+'&slot='+slot}),{
    ...d,claimBrowserOnce:async(_scope,s)=>{if(claimed.has(s))return false;claimed.add(s);return true;},
    makeBrowserBuyer:async()=>({
      verifyOtp:async()=>{who={id:ids[0]};return {data:{user:who,session:{access_token:'not-to-be-disclosed'}}};},
      getUser:async()=>({data:{user:who}}),
      signOut:async()=>{who=null;revoked++;return{};}
    }),
 });
 const p=await run('a');
 assert.equal(p.status,200);assert.deepEqual(await p.json(),{state:'sandbox_browser_buyer_signed_in',buyer:'a',fullRehearsalPassed:false});
 assert.equal(revoked,0);
 assert.equal((await run('b')).status,409);
 assert.equal((await run('logout')).status,200);assert.equal(revoked,1);
 assert.equal((await run('a')).status,409);
});
