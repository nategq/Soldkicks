import assert from 'node:assert/strict';
import {test} from 'node:test';
import {path,terms,stagedPilotAdoption} from '../src/lib/soldkicks-pilot-adoption-review.mjs';

const actor='00000000-0000-4000-8000-000000000001',sha='b'.repeat(40);
const env={VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/pilot-adoption-review',
  VERCEL_GIT_COMMIT_SHA:sha,SOLDKICKS_PILOT_ADOPTION_REVIEW_SHA:sha,VERCEL_URL:'soldkicks-abcdefghi-extra-a4a9.vercel.app',
  STRIPE_MODE:'test',NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',SOLDKICKS_PILOT_ADOPTION_REVIEW_PREVIEW:'enabled'};
const origin='https://'+env.VERCEL_URL;
function make({p=path,headers={},body={consent:terms}}={}){
 return new Request(origin+p,{method:'POST',headers:{origin,'sec-fetch-site':'same-origin','content-type':'application/json',...headers},body:JSON.stringify(body)});
}
const viewer=async()=>({id:actor,isAnonymous:false,emailVerified:true});
const mayEnroll=async()=>true;

test('Preview accepts one consent record only for the verified session actor',async()=>{
 const writes=[];
 const r=await stagedPilotAdoption({env,viewer,mayEnroll,record:async(...args)=>(writes.push(args),true)})(make());
 assert.equal(r.status,202);
 assert.deepEqual(await r.json(),{state:'review_requested'});
 assert.equal(r.headers.get('Cache-Control'),'private, no-store');
 assert.deepEqual(writes,[[actor,terms]]);
});
test('wrong environment, commit, branch, host, DB or mode is closed',async()=>{
 for(const edit of [{VERCEL_ENV:'production'},{VERCEL_GIT_COMMIT_REF:'main'},{SOLDKICKS_PILOT_ADOPTION_REVIEW_SHA:'c'.repeat(40)},{VERCEL_URL:'wrong.example'},{NEXT_PUBLIC_SUPABASE_URL:'https://aloahvgxogdhyflipppr.supabase.co'},{STRIPE_MODE:'live'},{SOLDKICKS_PILOT_ADOPTION_REVIEW_PREVIEW:undefined}]){
  const r=await stagedPilotAdoption({env:{...env,...edit},viewer:async()=>assert.fail('must not authenticate off scope')})(make());
  assert.equal(r.status,404);
 }
});
test('fails closed against spoofed actors, request origins, unverified profiles and unresolved writes',async()=>{
 const bad=()=>assert.fail('must not write');
 const h=stagedPilotAdoption({env,viewer,mayEnroll,record:bad});
 for (const req of [make({p:path+'?seller=other'}),make({headers:{origin:'https://other.example'}}),make({headers:{'sec-fetch-site':'cross-site'}})])assert.equal((await h(req)).status,404);
 for (const body of [{consent:terms,account:'acct_Injected'},{consent:terms,actor},{consent:'old'},{consent:'a'.repeat(400)}])assert.equal((await h(make({body}))).status,400);
 for (const user of [null,{id:actor,isAnonymous:true,emailVerified:true},{id:actor,isAnonymous:false,emailVerified:false}])
  assert.equal((await stagedPilotAdoption({env,viewer:async()=>user,mayEnroll,record:bad})(make())).status,404);
 assert.equal((await stagedPilotAdoption({env,viewer,mayEnroll:async()=>false,record:bad})(make())).status,404);
 for (const record of [async()=>false,async()=>{throw new Error('no mount');}])
  assert.equal((await stagedPilotAdoption({env,viewer,mayEnroll,record})(make())).status,404);
});
