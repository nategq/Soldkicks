import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

test('Fresh feed chooses one eligible card from each seller, prioritizes real newcomers, and rotates the excess',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table fixture_clock(at timestamptz not null);
      insert into fixture_clock values ('2026-12-12T09:00:00Z');
      create function public.fresh_fixture_now() returns timestamptz language sql stable as 'select at from public.fixture_clock';
      create table public.marketplace_profiles(id uuid primary key,username text,is_top_seller boolean not null default false);
      create table public.sneaker_listings(
       id uuid primary key,seller_id uuid not null,created_at timestamptz not null,status text not null,
       listing_type text not null,is_official boolean not null default false,moderated_at timestamptz,
       live_moderated_at timestamptz,variant_quantity int,storefront_starts_at timestamptz,ends_at timestamptz,
       storefront_duration_seconds integer,brand text default 'Fixture shoe',model_name text default 'Synthetic',
       photo_urls text[] default array['fixture.webp'],price_cents integer default 10000,us_size integer default 9,
       size_system text default 'US',footwear_sizing text,product_category text default 'sneakers',apparel_size text,
       high_bid_cents integer,hidden boolean default false
      );
      create table fixture_suppression(id uuid primary key);
      create table fixture_banned(id uuid primary key);
      create function public.storefront_start_is_suppressed(n uuid) returns bool language sql stable as
        'select exists(select 1 from public.fixture_suppression where id=n)';
      create function public.marketplace_listing_seller_visible(n uuid) returns bool language sql stable as
        'select not exists(select 1 from public.fixture_banned f join public.sneaker_listings l on l.seller_id=f.id where l.id=n)';
      create function public.fixture_uuid(n integer) returns uuid language sql immutable as
        'select (''01234567-0123-4000-8000-''||lpad(n::text,12,''0''))::uuid';
      grant select on fixture_clock,fixture_suppression,fixture_banned,marketplace_profiles,sneaker_listings to anon,authenticated,service_role;
      alter table sneaker_listings enable row level security;
      create policy fixture_visibility on sneaker_listings for select using (not hidden);
      insert into marketplace_profiles(id,username,is_top_seller)
      select fixture_uuid(n),'seller-'||n,n=1 from generate_series(1,84) n;
      insert into sneaker_listings (id,seller_id,created_at,status,listing_type)
      select fixture_uuid(100+n),fixture_uuid(n),'2026-11-05T00:00:00Z','active','buy_now'
      from generate_series(1,70) n;
      update sneaker_listings set created_at='2026-12-12T05:00:00Z' where seller_id=fixture_uuid(70);
      insert into sneaker_listings (id,seller_id,created_at,status,listing_type)
      select fixture_uuid(100+n),fixture_uuid(n),'2026-12-12T06:00:00Z','active','buy_now'
      from generate_series(71,84) n;
      update sneaker_listings set status='sold' where seller_id=fixture_uuid(72);
      update sneaker_listings set status='queued' where seller_id=fixture_uuid(73);
      update sneaker_listings set variant_quantity=0 where seller_id=fixture_uuid(74);
      update sneaker_listings set storefront_starts_at='2027-01-01' where seller_id=fixture_uuid(75);
      update sneaker_listings set ends_at='2026-12-01' where seller_id=fixture_uuid(76);
      update sneaker_listings set moderated_at=now() where seller_id=fixture_uuid(77);
      update sneaker_listings set live_moderated_at=now() where seller_id=fixture_uuid(78);
      update sneaker_listings set hidden=true where seller_id=fixture_uuid(79);
      update sneaker_listings set is_official=true where seller_id=fixture_uuid(80);
      update sneaker_listings set listing_type='live_auction' where seller_id=fixture_uuid(81);
      insert into fixture_suppression values (fixture_uuid(182));
      insert into fixture_banned values (fixture_uuid(83));
      update sneaker_listings set listing_type='timed_auction' where seller_id=fixture_uuid(84);
      insert into sneaker_listings(id,seller_id,created_at,status,listing_type,storefront_starts_at,ends_at,storefront_duration_seconds)
      values (fixture_uuid(301),fixture_uuid(1),'2026-11-25','active','timed_auction','2026-11-25','2026-12-13T23:00:00Z',3600),
             (fixture_uuid(302),fixture_uuid(2),'2026-11-25','active','timed_auction','2026-11-25','2026-12-13T23:00:00Z',3600);
      insert into sneaker_listings(id,seller_id,created_at,status,listing_type)
      values (fixture_uuid(401),fixture_uuid(3),'2026-11-25','active','buy_now'),
             (fixture_uuid(402),fixture_uuid(71),'2026-11-01','sold','buy_now');
    `);
    const sql=await readFile(new URL('../supabase/migrations/20261212070000_home_fresh_seller_feed.sql',import.meta.url),'utf8');
    // Replace the clock only in this isolated fixture; public RPC has no caller-controlled timestamp.
    await db.exec(sql.replaceAll('statement_timestamp()','public.fresh_fixture_now()'));
    const read=async()=>{
      await db.exec('set role anon');
      try{return (await db.query('select public.home_fresh_seller_page() as cards')).rows[0].cards;}
      finally{await db.exec('reset role');}
    };
    const [one,replay]=[await read(),await read()];
    assert.deepEqual(one,replay);
    assert.equal(one.length,50);
    assert.equal(new Set(one.map(x=>x.seller_id)).size,50);
    assert.equal(one[0].seller.username,'seller-70');
    assert.ok(one.slice(1).every(x=>Number(x.seller.username.split('-')[1])<=71));
    await db.exec("update fixture_clock set at='2026-12-13T09:00:00Z'");
    const two=await read();
    assert.notDeepEqual(one.map(x=>x.seller_id),two.map(x=>x.seller_id));
    assert.equal(new Set([...one,...two].map(x=>x.seller_id)).size,71);
    const all=[...one,...two];
    assert.ok(all.some(x=>x.seller.username==='seller-1'&&x.top_seller_bid));
    assert.ok(all.some(x=>x.seller.username==='seller-2'&&!x.top_seller_bid));
    assert.ok(all.some(x=>x.seller.username==='seller-3'&&x.id.endsWith('0401')));
    await db.exec('set role anon');
    await assert.rejects(db.query('select public.home_fresh_seller_eligible_count()'),/permission denied/);
    await db.exec('reset role; set role service_role');
    assert.equal(Number((await db.query('select public.home_fresh_seller_eligible_count() as n')).rows[0].n),71);
    await db.exec('reset role; delete from sneaker_listings where status=\'active\'');
    assert.deepEqual(await read(),[]);
  }finally{await db.close();}
});

