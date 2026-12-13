import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';
import {pgcrypto} from '@electric-sql/pglite/contrib/pgcrypto';
import {registerHooks} from 'node:module';

const libRoot = new URL('../src/lib/', import.meta.url);
const hooks = registerHooks({resolve(specifier, context, next) {
  const path = context.parentURL ?? '';
  if (specifier === 'server-only' && /\/(?:ordinary-storefront-schedule-adapter|ordinary-storefront-signed-bridge|ordinary-storefront-preview-attestation|ordinary-storefront-rehearsal-route)\.ts$/.test(path))
    return {url:'data:text/javascript,export {}',shortCircuit:true};
  if (specifier.startsWith('@/lib/')) return next(new URL(specifier.slice(6)+'.ts',libRoot).href,context);
  const modules = ['./listing-creation','./market','./ordinary-auction-preflight','./ordinary-buy-now-onboarding',
    './ordinary-storefront-preview-attestation','./ordinary-buy-now-payments','./ordinary-beta-shipping','./listing-footwear-category','./footwear-sizing','./localized-footwear'];
  return next(path.startsWith(libRoot.href) && modules.includes(specifier) ? specifier+'.ts' : specifier,context);
}});
const {stageOrdinaryScheduledStorefrontListing} = await import('../src/lib/ordinary-storefront-schedule-adapter.ts');
const {ordinaryStorefrontSignedBridgePort}=await import('../src/lib/ordinary-storefront-signed-bridge.ts');
const {ordinaryAuctionPreflightEnabled}=await import('../src/lib/ordinary-auction-preflight.ts');
const {readOrdinaryStorefrontProtectedPreview}=await import('../src/lib/ordinary-storefront-preview-attestation.ts');
const {handleOrdinaryStorefrontRehearsalPost}=await import('../src/lib/ordinary-storefront-rehearsal-route.ts');
hooks.deregister();


const sql = name => readFile(new URL('../supabase/' + name, import.meta.url), 'utf8');
const schema = 'soldkicks_ordinary_auction_review';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('isolated storefront writer atomically creates one admitted listing without granting raw writes', async () => {
  const db = new PGlite({extensions:{pgcrypto}});
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create role fixture_ordinary_storefront_writer nologin;
      create schema extensions; create extension pgcrypto with schema extensions;
      create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
      create schema auth; create table auth.users(id uuid primary key,email_confirmed_at timestamptz,is_anonymous boolean not null);
      create function auth.uid() returns uuid stable language sql
        as $auth$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $auth$;
      create function auth.jwt() returns jsonb stable language sql
        as $jwt$ select jsonb_build_object('role',current_setting('request.jwt.claim.role',true)) $jwt$;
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
      VERCEL_URL:preview};
    const raw = {...payload(seller),photos:[seller+'/pair.png'],listing_type:'timed_auction',
      duration_seconds:300,publish_at:startsAt};
    delete raw.photo_urls;
    const request = {method:'POST',origin,raw};
    const now = Date.now();
    let authReads = 0, photoReads = 0, writes = 0;
    const session = {
      actor:{id:seller,email_confirmed_at:new Date(now-1000).toISOString(),is_anonymous:false},
      target:{databaseRef:'uorfkmptxsgwdkezacyc',origin,stripeMode:'test',protectedPreview:true},
      seller:{user_id:seller,stripe_account_id:'acct_fixture001',terms_version:'2026-12-12-direct-v1',livemode:false,ready:true},
      writerSubjectId:seller,
      photoReader:{
        exists:async path => {photoReads++; return {data:path===seller+'/pair.png',error:null};},
        getPublicUrl:path => ({data:{publicUrl:photo(path.split('/')[0])}}),
      },
      insertScheduled:async args => {
        writes++;
        assert.deepEqual(Object.keys(args).sort(),['p_duration_seconds','p_item','p_starts_at']);
        assert.equal(args.p_item.seller_id,undefined);
        assert.equal(args.p_item.storefront_drop_notify_requested,undefined);
        return create(args.p_item,args.p_starts_at,args.p_duration_seconds);
      },
    };
    function port(overrides = {}) {
      return {getVerifiedSession:async () => {authReads++; return session;}, ...overrides};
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
    assert.equal(photoReads,0);
    for (const rejected of [
      {...raw,dropship:{supplier_name:'Fixture',supplier_sku:'PAIR',supplier_cost_cents:1000,
        shipping_min_days:1,shipping_max_days:2}},
      {...raw,authenticity_attested:false},
      {...raw,publish_at:undefined},
      {...raw,listing_type:'live_auction'},
      {...raw,photos:[other+'/pair.png']},
      {...raw,us_size:9.25},
      {...raw,is_official:true},
    ]) assert.equal(await stage(env,{...request,raw:rejected},port()),null);
    assert.equal(photoReads,0);
    assert.equal(await stage(env,{...request,raw:{...raw,photos:[seller+'/missing.png'],publish_at:'2026-01-01T00:00:00.000Z'}},port()),null);
    assert.equal(photoReads,1); // Canonical Storage check occurs before window validation.
    assert.equal(writes,0);

    await db.exec('reset role');
    await db.exec("set soldkicks.ordinary_storefront_bridge_install_scope='uorfkmptxsgwdkezacyc:stripe-test:signed-storefront-bridge-v1';");
    await db.exec(await sql('release-candidates/soldkicks-ordinary-storefront-signed-bridge.sql'));
    const sandboxSecret = '11'.repeat(32); // Disposable fixture only, never a deployment key.
    await db.query('insert into vault.decrypted_secrets values ($1,$2)', ['soldkicks_ordinary_storefront_actor_hmac_v1',sandboxSecret]);
    await db.query('insert into '+schema+'.storefront_bridge_scope(preview_origin) values ($1)',[origin]);
    const named = 'ordinary_storefront_sandbox_bridge_v1';
    const signature = '(text,text,text,text,bigint,uuid,text,integer,text,text)';
    const attestor = 'ordinary_storefront_sandbox_attested_v1';
    const projectId='prj_MPHbMjFHQ3jLcPWqadTOTBv9HaAx', deploymentId='dpl_1234567890abcdefghijkl',
      gitSha='a'.repeat(40);
    const sqlRpc = async a => (await db.query('select public.'+named+'($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as value',
      [a.p_operation,a.p_origin,a.p_deployment_id,a.p_git_sha,a.p_issued_at,a.p_nonce,a.p_starts_at,a.p_duration,
        a.p_payload,a.p_signature])).rows[0].value;
    const sqlAttest = async a => (await db.query('select public.'+attestor+'($1,$2,$3,$4) as value',
      [a.p_origin,a.p_project_id,a.p_deployment_id,a.p_git_sha])).rows[0].value;
    const noProof = {p_operation:'binding',p_origin:origin,p_deployment_id:deploymentId,p_git_sha:gitSha,
      p_issued_at:Math.floor(Date.now()/1000),p_nonce:id(99),p_starts_at:'',p_duration:0,p_payload:'',p_signature:'00'.repeat(32)};
    for (const role of ['anon','authenticated','service_role']) {
      await db.exec('set role '+role);
      await assert.rejects(sqlRpc(noProof),{code:'42501'});
      await assert.rejects(sqlAttest({p_origin:origin,p_project_id:projectId,p_deployment_id:deploymentId,p_git_sha:gitSha}),{code:'42501'});
      await db.exec('reset role');
    }
    // Deliberate test-only grants to exact narrow RPCs, never service_role.
    await db.exec('grant execute on function public.'+named+signature+' to authenticated; grant execute on function public.'+
      attestor+'(text,text,text,text) to authenticated');
    await db.exec('set role authenticated');
    await db.query("select set_config('request.jwt.claim.role','authenticated',false)");
    await signIn(seller);

    let authRoleProofs=0, pausedCall=false, attestationReads=0;
    const calls=[];
    const signedEnv = {...env,VERCEL_PROJECT_ID:projectId,VERCEL_DEPLOYMENT_ID:deploymentId,VERCEL_GIT_COMMIT_SHA:gitSha,
      ORDINARY_STOREFRONT_REHEARSAL_ROUTE:'1',ORDINARY_STOREFRONT_SIGNED_DB_BRIDGE:'1',SOLDKICKS_ORDINARY_STOREFRONT_ACTOR_HMAC:sandboxSecret};
    assert.equal(ordinaryAuctionPreflightEnabled(signedEnv),false);
    const readAttestation = (runtime=signedEnv) => readOrdinaryStorefrontProtectedPreview(runtime,async args => {
      attestationReads++;
      return {data:await sqlAttest(args),error:null};
    });
    const signedPort = (read=readAttestation) => ordinaryStorefrontSignedBridgePort(signedEnv,read,async()=>({
      auth:{getUser:async()=>{authRoleProofs++;return {data:{user:session.actor},error:null};}},
      storage:{from:bucket=>{assert.equal(bucket,'sneaker-photos');return session.photoReader;}},
      rpc:async (fn,args)=>{
        assert.equal(fn,named);
        calls.push(args);
        return {data:pausedCall ? null : await sqlRpc(args),error:null};
      },
    }));
    await assert.rejects(db.query('select * from vault.decrypted_secrets'),{code:'42501'});
    await assert.rejects(db.query('select * from '+schema+'.storefront_bridge_nonces'),{code:'42501'});
    assert.equal(await signedPort().getVerifiedSession(),null); // Scope starts disabled.
    assert.equal(authRoleProofs,0);

    await db.exec('reset role');
    // No bare enable switch: a verified deploy and bounded receipt are required.
    await assert.rejects(db.exec('update '+schema+'.storefront_bridge_scope set enabled=true'),{code:'23514'});
    const pinReceipt = elapsed => db.query('update '+schema+'.storefront_bridge_scope set enabled=true,project_id=$1,deployment_id=$2,git_sha=$3,'+
      "protection_evidence='vercel_control_plane_and_signed_out_probe',verified_at=clock_timestamp()-make_interval(hours=>$4::int),"+
      "expires_at=clock_timestamp()+interval '20 minutes'-make_interval(hours=>$4::int)",[projectId,deploymentId,gitSha,elapsed]);
    await pinReceipt(1);
    await db.exec('set role authenticated');
    assert.equal(await readAttestation(),null); // Even a once-approved deployment expires.
    await db.exec('reset role');
    await pinReceipt(0);
    await db.exec('set role authenticated');
    assert.equal(await readAttestation({...signedEnv,VERCEL_DEPLOYMENT_ID:'dpl_otherdeployment0000'}),null);
    assert.equal(await readAttestation({...signedEnv,VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)}),null);
    assert.equal(await sqlRpc(noProof),null);

    pausedCall=true;
    await signedPort().getVerifiedSession();
    pausedCall=false;
    const unused = calls.at(-1);
    await signIn(other);
    assert.equal(await sqlRpc(unused),null); // Signed proof belongs to the original JWT subject.
    await signIn(seller);
    assert.equal(await sqlRpc({...unused,p_git_sha:'b'.repeat(40)}),null);
    assert.equal(await sqlRpc({...unused,p_payload:'x'}),null);
    assert.equal(await sqlRpc({...unused,p_signature:'00'.repeat(32)}),null);
    assert.equal((await sqlRpc(unused)).user_id,seller);
    assert.equal(await sqlRpc(unused),null); // Proof consumed once.
    await db.query("select set_config('soldkicks.ordinary_storefront_writer_scope','',false)");

    const routeRequest = (from=origin) => new Request(origin+'/api/sandbox/ordinary-storefront/listings',{
      method:'POST',headers:{'content-type':'application/json',origin:from},body:JSON.stringify(raw),
    });
    let stageCalls=0;
    const routeStage = async (form,from,proof) => {
      stageCalls++;
      return stage(signedEnv,{method:'POST',raw:form,origin:from},signedPort(async()=>proof));
    };
    let before=attestationReads;
    let result=await handleOrdinaryStorefrontRehearsalPost(routeRequest(),{...signedEnv,VERCEL_ENV:'production'},readAttestation,routeStage);
    assert.equal(result.status,404);
    result=await handleOrdinaryStorefrontRehearsalPost(routeRequest('https://soldkicks.com'),signedEnv,readAttestation,routeStage);
    assert.equal(result.status,404);
    assert.equal(attestationReads,before);
    result=await handleOrdinaryStorefrontRehearsalPost(routeRequest(),signedEnv,()=>readAttestation({...signedEnv,VERCEL_GIT_COMMIT_SHA:'b'.repeat(40)}),routeStage);
    assert.equal(result.status,404);
    assert.equal(stageCalls,0);

    result=await handleOrdinaryStorefrontRehearsalPost(routeRequest(),signedEnv,readAttestation,routeStage);
    assert.equal(result.status,201);
    assert.equal(result.headers.get('cache-control'),'private, no-store');
    assert.equal(stageCalls,1);
    const saved=await result.json();
    assert.match(saved.id,/^[a-f0-9-]{36}$/);
    assert.equal(saved.scheduled,true);
    assert.equal(saved.state,'sandbox_rehearsal');
    assert.deepEqual(calls.slice(-3).map(a=>a.p_operation),['binding','photo','create']);
    assert.equal(await sqlRpc(calls.at(-1)),null);
    assert.equal((await db.query("select current_setting('soldkicks.ordinary_storefront_writer_scope',true) as value")).rows[0].value,'');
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
