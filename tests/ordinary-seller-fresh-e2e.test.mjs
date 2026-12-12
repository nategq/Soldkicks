import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import ts from 'typescript';
import {PGlite} from '@electric-sql/pglite';

const sellerId='01234567-0123-4000-8000-000000000001';
const listingId='01234567-0123-4000-8000-000000000002';
const otherId='01234567-0123-4000-8000-000000000003';
const origin='https://soldkicks-isolated.test';
const ownedPhoto=sellerId+'/shoe.jpg';

test('ordinary signed-in seller completes test setup and publishes a verified photo, size and price into Fresh without taking payment',async()=>{
  const sql = new PGlite(), state = {actor:null,liveOnly:false,provider:null,photos:new Set(),calls:[]};
  const env = {STRIPE_MODE:'test',VERCEL_ENV:'preview',NEXT_PUBLIC_APP_URL:origin,NEXT_PUBLIC_SUPABASE_URL:'https://isolated.test',NEXT_PUBLIC_SUPABASE_ANON_KEY:'fixture-anon',SUPABASE_SERVICE_ROLE_KEY:'fixture-service',STRIPE_SECRET_KEY:'sk_test_fixture'};
  const priorEnv=Object.fromEntries(Object.keys(env).map(k=>[k,process.env[k]]));
  Object.assign(process.env,env);
  try {
    await sql.exec(`
      create role anon; create role authenticated; create role service_role;
      create table public.marketplace_profiles(id uuid primary key,username text,is_top_seller boolean not null default false,
        seller_verified boolean not null default false,stripe_account_id text,stripe_preview_account_id text,
        stripe_account_country text,stripe_preview_country text);
      create table public.sneaker_listings(
        id uuid primary key,seller_id uuid not null, listing_type text,status text,
        created_at timestamptz not null default statement_timestamp(), is_official boolean default false,
        moderated_at timestamptz,live_moderated_at timestamptz,variant_quantity integer,storefront_starts_at timestamptz,
        storefront_duration_seconds integer,ends_at timestamptz,high_bid_cents integer,brand text,model_name text,
        photo_urls text[],price_cents integer,us_size numeric,size_system text,footwear_sizing text,
        product_category text default 'sneakers',apparel_size text
      );
      create function public.storefront_start_is_suppressed(uuid) returns bool language sql stable as 'select false';
      create function public.marketplace_listing_seller_visible(uuid) returns bool language sql stable as 'select true';
      grant select on marketplace_profiles,sneaker_listings to anon;
    `);
    await sql.exec(readFileSync(new URL('../supabase/migrations/20261212070000_home_fresh_seller_feed.sql',import.meta.url),'utf8'));
    const row=async(id)=> (await sql.query('select * from marketplace_profiles where id=$1',[id])).rows[0];
    const db={
      auth:{getUser:async()=>({data:{user:state.actor}})},
      rpc:async (name)=>{assert.ok(['marketplace_account_is_banned','marketplace_user_trade_restricted'].includes(name));return {data:false};},
      from(table){
        let conditions=[],changes=null,entry=null;
        const match=async()=>{let profile=await row(state.actor.id);return profile&&conditions.every(([k,v])=>profile[k]===v)?profile:null;};
        const query={
          eq:(field,v)=>{conditions.push([field,v]);return query;},
          is:(field,v)=>{conditions.push([field,v]);return query;},
          select:()=>query,
          update:v=>{changes=v;return query;},
          insert:v=>{entry=v;return query;},
          maybeSingle:async()=>{
            const profile=await match();
            if(table!=='marketplace_profiles'||!profile)return {data:null};
            if(changes)for(const [k,v] of Object.entries(changes)){
              assert.ok(['stripe_account_country','stripe_account_id','seller_verified'].includes(k));
              await sql.query('update marketplace_profiles set '+k+'=$1 where id=$2',[v,profile.id]);
            }
            return {data:await row(profile.id)};
          },
          single:async()=>{
            if(table==='marketplace_profiles')return {data:await match()};
            assert.equal(table,'sneaker_listings');
            await sql.query(`insert into sneaker_listings(id,seller_id,listing_type,status,brand,model_name,photo_urls,price_cents,us_size,size_system,footwear_sizing)
                values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[listingId,entry.seller_id,entry.listing_type,entry.status,entry.brand,entry.model_name,
                  entry.photo_urls,entry.price_cents,entry.us_size,entry.size_system,entry.footwear_sizing]);
            return {data:{id:listingId}};
          },
        };
        return query;
      },
      storage:{from(name){assert.equal(name,'sneaker-photos');return {exists:async path=>({data:state.photos.has(path)}),
          getPublicUrl:path=>({data:{publicUrl:origin+'/fixture-storage/'+path}})};}},
    };
    class Stripe {
      accounts={
        create:async input=>{state.calls.push('connect-account');state.provider={id:'acct_fixture',country:'US',metadata:input.metadata,charges_enabled:false,payouts_enabled:false};return state.provider;},
        retrieve:async id=>{assert.equal(id,state.provider?.id);state.calls.push('connect-status');return state.provider;},
      };
      accountLinks={create:async()=>{state.calls.push('connect-link');return {url:'https://connect.stripe.test/seller-fixture'};}};
      paymentIntents={create:async()=>{throw Error('No charge permitted');}};
    }
    const z=(await import('zod')).z;
    const key=Symbol.for('soldkicks.ordinary-local.fixture');
    globalThis[key]={db,Stripe,state,shipping:z.object({})};
    const wire=(code)=>({shortCircuit:true,url:'data:text/javascript,'+encodeURIComponent('const f=globalThis[Symbol.for("soldkicks.ordinary-local.fixture")];'+code)});
    const hooks=registerHooks({resolve(specifier,context,next){
      if(specifier==='@supabase/supabase-js')return wire('export const createClient=()=>f.db;');
      if(specifier==='@supabase/ssr')return wire('export const createServerClient=()=>f.db;');
      if(specifier==='next/headers')return wire('export const cookies=async()=>({getAll:()=>[]});');
      if(specifier==='stripe')return wire('export default f.Stripe;');
      if(specifier==='@/lib/live-auction-payment')return wire('export const liveBidShipping=f.shipping,startLiveCardSetup=()=>{throw Error("unreachable")};');
      if(specifier==='@/lib/soldkicks-multi-seller-auction-live-browser-runtime')return wire('export const approvedMultiSellerCanHost=async()=>f.state.liveOnly;');
      if((specifier.startsWith('@/')||specifier.startsWith('.'))&&context.parentURL?.startsWith('file:')){
        const url=specifier.startsWith('@/')?new URL('../src/'+specifier.slice(2),import.meta.url):new URL(specifier,context.parentURL);
        for(const candidate of [url,new URL(url.href+'.ts'),new URL(url.href+'.mjs')])if(existsSync(fileURLToPath(candidate))&&!candidate.pathname.endsWith('/'))return {shortCircuit:true,url:candidate.href};
      }
      return next(specifier,context);
    },load(url,context,next){
      if(url.endsWith('/src/lib/server.ts'))return {format:'module',shortCircuit:true,source:ts.transpileModule(
        readFileSync(fileURLToPath(url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ESNext}}).outputText};
      return next(url,context);
    }});
    try{
      const onboard=await import('../src/app/api/stripe/onboard/route.ts');
      const listings=await import('../src/app/api/listings/route.ts');
      const make=(path,body)=>new Request(origin+path,body?{method:'POST',headers:{origin},body:JSON.stringify(body)}:{});
      const post=(overrides)=>listings.POST(make('/api/listings',{
        brand:'Fixture Running',model_name:'Uno',listing_type:'buy_now',us_size:10.5,size_system:'US',
        main_color:'Black',condition:'Deadstock',box_status:'Not specified',footwear_sizing:'mens',
        price_cents:8700,authenticity_attested:true,photos:[ownedPhoto],...overrides,
      }));
      assert.equal((await post()).status,401);
      // Simulate the Auth provider's completed, verified registration and profile trigger; no external account exists.
      state.actor={id:sellerId,email_confirmed_at:'2026-12-12T01:00:00Z'};
      await sql.query('insert into marketplace_profiles(id,username) values($1,$2)',[sellerId,'fixture-ordinary']);
      assert.equal((await post()).status,403);
      state.liveOnly=true;
      assert.equal((await post()).status,403);
      state.liveOnly=false;
      process.env.VERCEL_ENV='production';
      const closed=await onboard.POST(make('/api/stripe/onboard',{action:'seller',country:'US'}));
      assert.equal(closed.status,409);
      assert.deepEqual(state.calls,[]);
      process.env.VERCEL_ENV='preview';
      const setup=await onboard.POST(make('/api/stripe/onboard',{action:'seller',country:'US'}));
      assert.equal(setup.status,200);
      assert.equal((await setup.json()).url,'https://connect.stripe.test/seller-fixture');
      assert.equal((await row(sellerId)).seller_verified,false);
      await onboard.GET(make('/api/stripe/onboard'));
      assert.equal((await row(sellerId)).seller_verified,false);
      state.provider.charges_enabled=true;
      state.provider.payouts_enabled=true;
      assert.equal((await onboard.GET(make('/api/stripe/onboard'))).status,303);
      assert.equal((await row(sellerId)).seller_verified,true);
      assert.equal((await post({photos:[otherId+'/shoe.jpg']})).status,400);
      assert.equal((await post()).status,400);
      state.photos.add(ownedPhoto); // Provider storage acceptance; route independently verifies the exact key.
      const callsBefore=state.calls.length;
      const published=await post();
      assert.equal(published.status,200);
      assert.equal((await published.json()).id,listingId);
      assert.equal(state.calls.length,callsBefore,'No provider call during fixed-price publishing');
      await sql.exec('set role anon');
      const cards=(await sql.query('select public.home_fresh_seller_page() as cards')).rows[0].cards;
      assert.equal(cards.length,1);
      assert.equal(cards[0].id,listingId);
      assert.equal(cards[0].seller_id,sellerId);
      assert.equal(cards[0].price_cents,8700);
      assert.equal(Number(cards[0].us_size),10.5);
      assert.deepEqual(cards[0].photo_urls,[origin+'/fixture-storage/'+ownedPhoto]);
    }finally{hooks.deregister();delete globalThis[key];}
  }finally{
    for(const [k,v] of Object.entries(priorEnv))if(v===undefined)delete process.env[k];else process.env[k]=v;
    await sql.close();
  }
});
