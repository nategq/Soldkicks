import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {issueExposureToken,decodeExposureToken,dailyExposureVisitor,telemetryAllowed,tokenTtlSeconds} from '../src/lib/home-seller-exposure-policy.mjs';

const id=n=>'00000000-0000-4000-8000-00000000000'+n;
const key='test-only-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const now=Date.parse('2026-12-12T16:00:00Z');

test('server-issued token binds one exact seller/listing and expires; browser ids rotate per UTC date',()=>{
 const token=issueExposureToken(id(1),id(2),key,now);
 assert.deepEqual(decodeExposureToken(token,key,now),{listingId:id(1),sellerId:id(2)});
 assert.equal(decodeExposureToken(token,key,now+tokenTtlSeconds*1000),null);
 assert.equal(decodeExposureToken(token,key+'extra',now),null);
 assert.equal(issueExposureToken('invalid',id(2),key,now),null);
 assert.equal(dailyExposureVisitor(id(3),key,'2026-12-12').length,43);
 assert.notEqual(dailyExposureVisitor(id(3),key,'2026-12-12'),dailyExposureVisitor(id(3),key,'2026-12-13'));
});

test('honors browser privacy and excludes obvious bots, speculative requests, and non-first-party traffic',()=>{
 const h=(more={})=>new Headers({'sec-fetch-site':'same-origin','user-agent':'Mozilla/5.0 Safari/605.1.15',...more});
 assert.equal(telemetryAllowed(h()),true);
 for(const values of [{dnt:'1'},{'sec-gpc':'1'},{'sec-purpose':'prefetch;prerender'},
  {'sec-fetch-site':'cross-site'},{'user-agent':'Googlebot'},{'user-agent':''}])assert.equal(telemetryAllowed(h(values)),false);
});

test('private SQL counts real distinct records, excludes Official/mismatched/sold records, and keeps first exposure truthful',async()=>{
 const pg=new PGlite();
 try{
  await pg.exec(`
   create role anon; create role authenticated; create role service_role;
   create table public.marketplace_profiles(id uuid primary key,stripe_account_id text,seller_verified boolean);
   create table public.sneaker_listings(id uuid primary key,seller_id uuid not null,status text not null,is_official boolean,moderated_at timestamptz);
   insert into public.marketplace_profiles values('${id(1)}',null,true),('${id(2)}',null,false),('${id(3)}','acct_example',true),('${id(4)}',null,false);
   insert into public.sneaker_listings values('${id(5)}','${id(1)}','active',false,null),('${id(6)}','${id(2)}','sold',false,null),
    ('${id(7)}','${id(3)}','active',true,null),('${id(8)}','${id(1)}','active',false,now());
  `);
  await pg.exec(readFileSync(new URL('../supabase/release-candidates/soldkicks-home-seller-exposure.sql',import.meta.url),'utf8'));
  const read=async featured=> (await pg.query('select public.soldkicks_admin_home_seller_exposure($1::uuid[]) summary',[featured])).rows[0].summary;
  const write=async(kind,listing=id(5),seller=id(1),hash='A'.repeat(43),day="(statement_timestamp() at time zone 'utc')::date")=>
   (await pg.query(`select public.soldkicks_record_home_seller_exposure(${day},$1,$2,$3,$4) recorded`,[kind,listing,seller,hash])).rows[0].recorded;
  assert.equal((await read([id(1)])).firstObservation,null);
  assert.equal((await read([id(1)])).registered,2);
  assert.equal(await write('impression'),true);
  assert.equal(await write('impression'),false);
  assert.equal(await write('listing_click'),true);
  assert.equal(await write('storefront_visit'),true);
  assert.equal(await write('impression',id(5),id(2)),false);
  assert.equal(await write('impression',id(6),id(2)),false);
  assert.equal(await write('impression',id(7),id(3)),false);
  assert.equal(await write('impression',id(8)),false);
  assert.equal(await write('impression',id(5),id(1),'B'.repeat(43),"'2000-01-01'::date"),false);
  const seen=await read([id(1)]);
  assert.equal(seen.impressions,1);assert.equal(seen.listingClicks,1);assert.equal(seen.storefrontVisits,1);
  assert.equal(seen.newlyFeatured,1);assert.equal(typeof seen.firstObservation,'string');
  assert.equal((await read([id(2)])).newlyFeatured,0);
  await pg.exec('set role anon');
  await assert.rejects(()=>read([]),/permission denied/);
  await assert.rejects(()=>write('impression'),/permission denied/);
  await pg.exec('reset role; set role authenticated');
  await assert.rejects(()=>read([]),/permission denied/);
  await pg.exec('reset role; set role service_role');
  assert.equal((await read([id(1)])).impressions,1);
  await assert.rejects(()=>pg.query('select * from soldkicks_private.home_seller_exposure_dedup'),/permission denied/);
 }finally{await pg.close();}
});

test('homepage observer requires sustained half-card visibility and only counts storefronts after a visible landing',()=>{
 const client=readFileSync(new URL('../src/components/HomeSellerExposure.tsx',import.meta.url),'utf8');
 const site=readFileSync(new URL('../src/app/sellers/[id]/SellerStorefront.tsx',import.meta.url),'utf8');
 assert.match(client,/visibleFraction=0\.5/);
 assert.match(client,/dwellMilliseconds=1000/);
 assert.match(client,/entry.intersectionRatio>=visibleFraction/);
 assert.match(client,/pending.path!==decodeURIComponent\(location.pathname\)/);
 assert.match(site,/!ownsStore&&!selected&&<HomeSellerStorefrontArrival/);
});
