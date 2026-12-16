import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const require=createRequire(new URL('../package.json',import.meta.url));
const {NextRequest}=require('next/server');
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const cookieName='soldkicks_auction_seller_intent';
const fixtures={
  'next/server':require('next/server'),
  '@supabase/ssr':{createServerClient:()=>({auth:{getUser:async()=>({data:{user:null},error:null})}})},
};
function dependencies(name){
  if(name in fixtures)return fixtures[name];
  if(name.endsWith('soldkicks-admin-access.mjs')||name.endsWith('dropwatch-public'))return {};
  if(name.endsWith('dropwatch-listing-intent'))return {
    captureListingIntent:()=>null,releaseIntentId:()=>null,releaseListingResume:()=>null,listingIntentCookie:'release-fixture',
  };
  if(name.endsWith('soldkicks-live-auction-browser-verification.mjs'))return {liveAuctionVerificationRoomId:'unused-fixture'};
  if(name.endsWith('studio-signin'))return {
    studioDestination:()=>'/profile',auctionSellerIntentCookie:cookieName,
    auctionSellerSetupPath:'/sell/auction-onboarding',studioLandingPath:'/auth/studio',
  };
  if(name.endsWith('seller-invite-landing.mjs'))return {privateSellerSetupDestination:()=>null};
  if(name.endsWith('auth-link-response'))return {linkHeaders:{}};
  if(name.endsWith('seller-dashboard-access'))return {sellerDashboardAccess:async()=> 'buyer'};
  if(name==='@/lib/server')return {configured:()=>true,db:async()=>({auth:{getUser:async()=>({data:{user:{id:'fixture'}},error:null})}})};
  throw new Error('Unexpected fixture dependency: '+name);
}

function load(path,vercelEnv){
  const exports={};
  const code=ts.transpileModule(read(path),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText;
  vm.runInNewContext(code,{exports,require:dependencies,process:{env:{
    VERCEL_ENV:vercelEnv,NEXT_PUBLIC_SUPABASE_URL:'https://invalid.example',NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture',
  }},URL});
  return exports;
}

test('seller entry resumes safely after ordinary login and leaves other traffic unchanged',async()=>{
  const cases=[
    ['/profile?view=seller','navigate','production','profile','/profile?view=seller'],
    ['/sell/auction-onboarding','navigate','production','1','/sell/auction-onboarding'],
    ['/profile?view=seller','cors','production',null,'/profile'],
    ['/profile?view=seller','navigate','preview',null,'/profile'],
    ['/profile?view=purchases','navigate','production',null,'/profile'],
    ['/profile?view=https://evil.example','navigate','production',null,'/profile'],
  ];
  for(const [path,mode,environment,expectedIntent,target] of cases){
    const {proxy}=load('src/proxy.ts',environment);
    const {GET}=load('src/app/auth/studio/route.ts',environment);
    const start=await proxy(new NextRequest('https://soldkicks.com'+path,{headers:{'sec-fetch-mode':mode}}));
    assert.equal(start.headers.get('location'),'https://soldkicks.com/login',path);
    const intent=start.cookies.get(cookieName);
    assert.equal(intent?.value??null,expectedIntent,path);
    if(intent)assert.deepEqual([intent.path,intent.httpOnly,intent.secure,intent.sameSite,intent.maxAge],
      ['/auth/studio',true,true,'lax',1800]);
    const finish=await GET(new NextRequest('https://soldkicks.com/auth/studio',intent?
      {headers:{cookie:cookieName+'='+intent.value}}:{}));
    assert.equal(finish.headers.get('location'),target,path);
    if(intent)assert.equal(finish.cookies.get(cookieName).maxAge,0);
  }
});

test('entry CTAs preserve real document navigation without changing signed-in menu behavior',()=>{
  assert.match(read('src/components/SiteNavigation.tsx'),/!signedIn&&item.href===sellerSetupPath\s*\?<a href=\{item.href\}/);
  assert.match(read('src/app/seller-guide/content.tsx'),/<a[^>]+href=\{sellerSetupPath\}>Check my Seller Setup<\/a>/);
});
