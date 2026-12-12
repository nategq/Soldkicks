import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {registerHooks} from 'node:module';

const hooks = registerHooks({resolve(specifier, context, next) {
  const path = context.parentURL ?? '';
  if (specifier === 'server-only' && path.endsWith('/ordinary-storefront-schedule-adapter.ts'))
    return {url:'data:text/javascript,export {}',shortCircuit:true};
  const modules = ['./listing-input','./listing-photos','./market','./ordinary-auction-preflight',
    './ordinary-buy-now-onboarding','./ordinary-buy-now-payments','./ordinary-beta-shipping','./storefront-bid-window'];
  return next(/\/(?:ordinary-storefront-schedule-adapter|listing-input|ordinary-auction-preflight)\.ts$/.test(path)
    && modules.includes(specifier) ? specifier+'.ts' : specifier,context);
}});
const {stageOrdinaryScheduledStorefrontListing} = await import('../src/lib/ordinary-storefront-schedule-adapter.ts');
hooks.deregister();


const sql = name => readFile(new URL('../supabase/' + name, import.meta.url), 'utf8');
const schema = 'soldkicks_ordinary_auction_review';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('isolated storefront writer atomically creates one admitted listing without granting raw writes', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create role fixture_ordinary_storefront_writer nologin;
      create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,is_anonymous boolean not null);
      create function auth.uid() returns uuid stable language sql
        as $auth$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $auth$;
      create schema storage; create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
      create table public.fixture_restricted(id uuid primary key);
      create function public.marketplace_user_trade_restricted(p_subject uuid) returns boolean stable language sql
        as $policy$ select exists(select 1 from public.fixture_restricted where id=p_subject) $policy$;
      create table public.marketplace_profiles(id uuid primary key);
      create table public.sneaker_listings(
        id uuid primary key default gen_random_uuid(),seller_id uuid not null references public.marketplace_profiles,
        brand text,model_name text,style_code_sku text,size_system text,us_size numeric,footwear_sizing text,
        main_color text,condition text,box_status text,price_cents integer,buy_now_cents integer,
        description text,retail_price_cents integer,photo_urls text[],storefront_duration_seconds integer,
        storefront_drop_notify_requested boolean,
        status text not null default 'active',listing_type text not null default 'timed_auction',
        is_official boolean not null default false,is_dropship boolean not null default false,
        ordinary_buy_now boolean not null default false,storefront_starts_at timestamptz,ends_at timestamptz,
        moderated_at timestamptz,stream_id uuid,listing_group_id uuid,storefront_relisted_from uuid,
        high_bidder_id uuid,high_bid_cents integer
      );
      create table public.bids(id bigint generated always as identity primary key,listing_id uuid not null references public.sneaker_listings,bidder_id uuid not null,amount_cents integer not null);
      create table public.orders(id uuid primary key default gen_random_uuid(),listing_id uuid,status text not null default 'pending');
    `);
    // Load the canonical ordinary seller DDL, not a replacement schema for verification.
    const ordinary = await sql('migrations/20261212150000_ordinary_buy_now.sql');
    const sellerTable = ordinary.match(/^create table public\.ordinary_buy_now_sellers \([\s\S]+?^\);/m);
    assert.ok(sellerTable);
    await db.exec(sellerTable[0]);
    await db.exec(await sql('migrations/20261204183000_storefront_preview_settlement.sql'));
    for (const file of ['soldkicks-ordinary-auction-consent-and-claims.sql',
      'soldkicks-ordinary-storefront-lane-fence.sql','soldkicks-ordinary-storefront-admission.sql']) {
      await db.exec(await sql('release-candidates/' + file));
    }

    const writer = await sql('release-candidates/soldkicks-ordinary-storefront-rehearsal-writer.sql');
    await assert.rejects(db.exec(writer),/install scope is missing/);
    await db.exec("rollback; set soldkicks.ordinary_storefront_writer_scope='uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-writer-v1';");
    await db.exec(writer);

    const [seller,other,pending,unverified,anonymous,restricted] = [id(1),id(2),id(3),id(4),id(5),id(6)];
    for (const actor of [seller,other,pending,unverified,anonymous,restricted]) {
      await db.query('insert into public.marketplace_profiles values ($1)',[actor]);
      await db.query('insert into auth.users values ($1,$2,$3)',[actor,actor===unverified?null:new Date(),actor===anonymous]);
      await db.query("insert into storage.objects values ('sneaker-photos',$1)",[actor+'/pair.png']);
      await db.query("insert into public.ordinary_buy_now_sellers(user_id,stripe_account_id,terms_version,livemode,ready) values ($1,$2,'2026-12-12-direct-v1',false,$3)",[actor,'acct_fixture'+actor.slice(-3),actor!==pending]);
    }
    await db.query('insert into public.fixture_restricted values ($1)',[restricted]);
    // This grant exists only inside the disposable fixture, not the candidate.
    await db.exec('grant usage on schema '+schema+' to fixture_ordinary_storefront_writer; grant execute on function '+schema+
      '.create_scheduled_storefront_listing(jsonb,timestamptz,integer) to fixture_ordinary_storefront_writer');
    const startsAt = new Date(Date.now()+60*60*1000).toISOString();
    const photo = actor => 'https://uorfkmptxsgwdkezacyc.supabase.co/storage/v1/object/public/sneaker-photos/'+actor+'/pair.png';
    const payload = actor => ({brand:'Nike',model_name:'Fixture Pair',style_code_sku:'FX-001',size_system:'US',
      us_size:9.5,footwear_sizing:'mens',main_color:'Black',condition:'Deadstock',box_status:'OG All',
      price_cents:2000,description:'Isolated rehearsal only',photo_urls:[photo(actor)],authenticity_attested:true});
    const signIn = (actor,scope='uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-writer-v1') =>
      db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('soldkicks.ordinary_storefront_writer_scope',$2,false)",[actor,scope]);
    const create = async (item, start=startsAt, seconds=300) => (await db.query(
      'select '+schema+'.create_scheduled_storefront_listing($1,$2,$3) as id',[JSON.stringify(item),start,seconds])).rows[0].id;

    for (const role of ['anon','authenticated','service_role']) {
      await db.exec('set role '+role);
      await signIn(seller);
      await assert.rejects(create(payload(seller)),{code:'42501'});
      await db.exec('reset role');
    }

    await db.exec('set role fixture_ordinary_storefront_writer');
    await signIn('', 'aloahvgxogdhyflipppr:live');
    await assert.rejects(create(payload(seller)),/Sandbox writer is unavailable/);
    await signIn('');
    await assert.rejects(create(payload(seller)),/eligible seller account/);
    for (const actor of [unverified,anonymous,restricted]) {
      await signIn(actor);
      await assert.rejects(create(payload(actor)),/eligible seller account/);
    }
    await signIn(pending);
    await assert.rejects(create(payload(pending)),/admission failed/);
    await signIn(seller);
    await assert.rejects(create({...payload(seller),seller_id:other}),/invalid verified storefront/i);
    await assert.rejects(create({...payload(seller),listing_type:'buy_now'}),/invalid verified storefront/i);
    await assert.rejects(create({...payload(seller),authenticity_attested:false}),/invalid verified storefront/i);
    await assert.rejects(create({...payload(seller),photo_urls:[photo(other)]}),/existing sneaker photos/);
    await assert.rejects(create({...payload(seller),photo_urls:[photo(seller).replace('pair.png','missing.png')]}),/existing sneaker photos/);
    await assert.rejects(create(payload(seller),startsAt,29),/valid future/);
    await assert.rejects(create(payload(seller),'2026-01-01T00:00:00Z',300),/valid future/);
    await assert.rejects(db.query('select * from public.sneaker_listings'),{code:'42501'});
    await assert.rejects(db.query('select * from '+schema+'.scopes'),{code:'42501'});
    await assert.rejects(db.query('insert into public.sneaker_listings(seller_id) values ($1)',[other]),{code:'42501'});
    await assert.rejects(db.query('select '+schema+'.admit_new_storefront_listing($1,$2,false)',[id(99),seller]),{code:'42501'});

    // Simulate the genuinely server-owned authentication / canonical form
    // callbacks; this is not a browser JWT check. The narrow SQL callback
    // reaches the actual function running under the confined fixture role.
    const preview = 'soldkicks-fixture-extra-a4a9.vercel.app';
    const origin = 'https://' + preview;
    const env = {VERCEL_ENV:'preview',VERCEL_GIT_COMMIT_REF:'soldkicks/ordinary-auction-review',
      ORDINARY_AUCTION_PREFLIGHT:'1',STRIPE_MODE:'test',
      NEXT_PUBLIC_SUPABASE_URL:'https://uorfkmptxsgwdkezacyc.supabase.co',
      VERCEL_URL:preview,ORDINARY_BUY_NOW_SANDBOX_STRIPE_KEY:'rk_test_fixture'};
    const opaqueForm = Symbol('validated only by injected canonical callback');
    const request = {method:'POST',origin,raw:opaqueForm};
    const canonical = {...payload(seller)};
    delete canonical.authenticity_attested;
    const values = {...canonical,seller_id:seller,listing_type:'timed_auction',status:'active',
      buy_now_cents:null,retail_price_cents:null,storefront_starts_at:startsAt,
      ends_at:new Date(Date.parse(startsAt)+300000).toISOString(),
      storefront_duration_seconds:300,storefront_drop_notify_requested:true};
    const projection = {lane:'in_hand',requestedPublishAt:startsAt,authenticityAttested:true,values};
    const now = Date.now();
    let authReads = 0, validations = 0, writes = 0;
    const session = {
      actor:{id:seller,email_confirmed_at:new Date(now-1000).toISOString(),is_anonymous:false},
      target:{databaseRef:'uorfkmptxsgwdkezacyc',origin,stripeMode:'test',protectedPreview:true},
      seller:{user_id:seller,stripe_account_id:'acct_fixture001',terms_version:'2026-12-12-direct-v1',livemode:false,ready:true},
      writerSubjectId:seller,
      insertScheduled:async args => {
        writes++;
        assert.deepEqual(Object.keys(args).sort(),['p_duration_seconds','p_item','p_starts_at']);
        assert.equal(args.p_item.seller_id,undefined);
        assert.equal(args.p_item.storefront_drop_notify_requested,undefined);
        return create(args.p_item,args.p_starts_at,args.p_duration_seconds);
      },
    };
    function port(overrides = {}) {
      return {
        getVerifiedSession:async () => { authReads++; return session; },
        validateCanonicalForm:async (raw,actor,observedAt) => {
          validations++;
          assert.equal(raw,opaqueForm);
          assert.equal(actor,seller);
          assert.equal(observedAt,now);
          return projection;
        },
        ...overrides,
      };
    }
    const stage = (runtime, details, scopedPort) => stageOrdinaryScheduledStorefrontListing(runtime,details,scopedPort,now);
    assert.equal(await stage({...env,VERCEL_ENV:'production'},request,port()),null);
    assert.equal(await stage(env,{...request,origin:'https://soldkicks.com'},port()),null);
    assert.equal(await stage(env,{...request,method:'GET'},port()),null);
    assert.equal(authReads,0);
    for (const different of [
      {...session,writerSubjectId:other},
      {...session,actor:{...session.actor,is_anonymous:true}},
      {...session,actor:{...session.actor,email_confirmed_at:null}},
      {...session,seller:{...session.seller,user_id:other}},
      {...session,seller:{...session.seller,ready:false}},
      {...session,target:{...session.target,protectedPreview:false}},
      {...session,target:{...session.target,databaseRef:'aloahvgxogdhyflipppr'}},
    ]) {
      assert.equal(await stage(env,request,port({getVerifiedSession:async () => different})),null);
    }
    assert.equal(validations,0);
    for (const rejected of [
      {...projection,lane:'supplier'},
      {...projection,authenticityAttested:false},
      {...projection,requestedPublishAt:null},
      {...projection,values:{...values,listing_type:'live_auction'}},
      {...projection,values:{...values,seller_id:other}},
      {...projection,values:{...values,photo_urls:[photo(other)]}},
      {...projection,values:{...values,us_size:9.25}},
      {...projection,values:{...values,is_official:true}},
      {...projection,values:{...values,ends_at:startsAt}},
    ]) assert.equal(await stage(env,request,port({validateCanonicalForm:async () => rejected})),null);
    assert.equal(writes,0);

    const saved = await stage(env,request,port());
    assert.match(saved.id,/^[a-f0-9-]{36}$/);
    assert.equal(saved.scheduled,true);
    assert.equal(saved.state,'sandbox_rehearsal');
    assert.equal(writes,1);
    assert.equal(validations,1);
    const listing = saved.id;
    await db.exec('reset role');

    const rows = await db.query('select l.*,s.seller_account,o.lane from public.sneaker_listings l join '+schema+
      '.scopes s on l.id=s.listing_id join '+schema+'.storefront_lane_owners o on l.id=o.listing_id');
    assert.equal(rows.rows.length,1);
    const row = rows.rows[0];
    assert.equal(row.id,listing);
    assert.equal(row.seller_id,seller);
    assert.equal(row.seller_account,'acct_fixture001');
    assert.equal(row.lane,'ordinary_storefront_sandbox');
    assert.equal(row.listing_type,'timed_auction');
    assert.equal(row.status,'active');
    assert.equal(row.storefront_starts_at.toISOString(),startsAt);
    assert.equal(row.ends_at.getTime()-row.storefront_starts_at.getTime(),300000);
    assert.equal(row.storefront_duration_seconds,300);
    assert.equal(row.storefront_drop_notify_requested,false);
    assert.equal(row.buy_now_cents,null);
    assert.equal((await db.query('select count(*)::int as n from public.sneaker_listings')).rows[0].n,1);
  } finally {
    await db.close();
  }
});
