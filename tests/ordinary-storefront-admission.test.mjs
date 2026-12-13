import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const sql = name => readFile(new URL('../supabase/' + name, import.meta.url), 'utf8');
const schema = 'soldkicks_ordinary_auction_review';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('new ordinary storefront admission binds canonical listing and exact Sandbox seller atomically', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.marketplace_profiles(id uuid primary key);
      create table public.sneaker_listings(
        id uuid primary key,seller_id uuid not null references public.marketplace_profiles,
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

    const [seller,pending,wrongTerms,wrongMode,wrongAccount] = [id(1),id(2),id(3),id(4),id(5)];
    for (const subject of [seller,pending,wrongTerms,wrongMode,wrongAccount])
      await db.query('insert into public.marketplace_profiles values($1)',[subject]);
    const terms = '2026-12-12-direct-v1';
    const account = 'acct_fixtureSandbox';
    for (const binding of [[seller,account,terms,false,true],[pending,'acct_pending',terms,false,false],
      [wrongTerms,'acct_oldTerms','prior-version',false,true],[wrongMode,'acct_fixtureLive',terms,true,true],
      [wrongAccount,'acct_1UhOA1LgC2aFSiLC',terms,false,true]]) {
      await db.query('insert into public.ordinary_buy_now_sellers(user_id,stripe_account_id,terms_version,livemode,ready) values($1,$2,$3,$4,$5)',binding);
    }
    const scalar = async (tx, query, args) => (await tx.query(query,args)).rows[0]?.value;
    const admit = (tx, listing, owner, live = false) => scalar(tx,'select '+schema+'.admit_new_storefront_listing($1,$2,$3) as value',[listing,owner,live]);
    const startsAt = new Date(Date.now()+60*60*1000).toISOString();
    const closesAt = new Date(Date.parse(startsAt)+300000).toISOString();
    const create = (tx, listing, owner, open = startsAt, close = closesAt, official = false) => tx.query(
      'insert into public.sneaker_listings(id,seller_id,storefront_starts_at,ends_at,is_official) values($1,$2,$3,$4,$5)',[listing,owner,open,close,official]);
    const scoped = listing => db.query('select seller_account,opens_at,closes_at from '+schema+'.scopes where scope_id=$1',[listing]);

    await db.transaction(async tx => {
      await create(tx,id(11),seller);
      assert.equal(await admit(tx,id(11),seller),true);
    });
    assert.equal(await admit(db,id(11),seller),true);
    const saved = (await scoped(id(11))).rows[0];
    assert.equal(saved.seller_account,account);
    assert.equal(saved.opens_at.toISOString(),startsAt);
    assert.equal(saved.closes_at.toISOString(),closesAt);
    assert.equal(await scalar(db,'select count(*)::int as value from '+schema+'.storefront_lane_owners where listing_id=$1',[id(11)]),1);

    // Model the eventual canonical writer: false aborts the same transaction,
    // so a failed uncommitted listing never becomes visible by mistake.
    for (const [i,owner,live] of [[12,pending,false],[13,wrongTerms,false],[14,wrongMode,false],[15,seller,true],[16,wrongAccount,false]]) {
      await assert.rejects(db.transaction(async tx => {
        await create(tx,id(i),owner);
        if (!await admit(tx,id(i),owner,live)) throw new Error('reject canonical creation');
      }),/reject canonical creation/);
      assert.equal(await scalar(db,'select count(*)::int as value from public.sneaker_listings where id=$1',[id(i)]),0);
      assert.equal((await scoped(id(i))).rows.length,0);
    }

    await create(db,id(17),seller,'2026-01-01T00:00:00Z','2026-01-01T00:10:00Z');
    assert.equal(await admit(db,id(17),seller),false);
    await create(db,id(18),seller,startsAt,closesAt,true);
    assert.equal(await admit(db,id(18),seller),false);
    await create(db,id(19),seller);
    await db.query('insert into public.orders(listing_id) values($1)',[id(19)]);
    assert.equal(await admit(db,id(19),seller),false);

    // If an old malformed private scope exists, a failed admission must also
    // roll back its newly inserted ownership; it may not correct data in place.
    await create(db,id(20),seller);
    await db.query('insert into '+schema+".scopes(lane,scope_id,listing_id,seller_id,seller_account,opens_at,closes_at) values('ordinary_storefront',$1,$1,$2,'acct_wrongScope',$3,$4)",[id(20),seller,startsAt,closesAt]);
    await assert.rejects(admit(db,id(20),seller),/scope conflicts/);
    assert.equal(await scalar(db,'select count(*)::int as value from '+schema+'.storefront_lane_owners where listing_id=$1',[id(20)]),0);
    assert.equal((await scoped(id(20))).rows[0].seller_account,'acct_wrongScope');

    for (const role of ['anon','authenticated','service_role']) {
      await db.exec('set role '+role);
      await assert.rejects(admit(db,id(11),seller),{code:'42501'});
      await db.exec('reset role');
    }
  } finally {
    await db.close();
  }
});
