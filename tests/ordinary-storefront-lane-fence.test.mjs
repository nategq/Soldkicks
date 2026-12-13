import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const sql = name => readFile(new URL('../supabase/' + name, import.meta.url), 'utf8');
const schema = 'soldkicks_ordinary_auction_review';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('ordinary storefront ownership excludes both legacy writers without changing legacy winner selection', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.marketplace_profiles (id uuid primary key);
      create table public.sneaker_listings (
        id uuid primary key, seller_id uuid not null, status text not null default 'active',
        listing_type text not null default 'timed_auction', is_official boolean not null default false,
        is_dropship boolean not null default false, ordinary_buy_now boolean not null default false,
        storefront_starts_at timestamptz, ends_at timestamptz, moderated_at timestamptz, stream_id uuid,
        listing_group_id uuid, storefront_relisted_from uuid, high_bidder_id uuid, high_bid_cents integer
      );
      create table public.bids (
        id bigint generated always as identity primary key, listing_id uuid not null, bidder_id uuid not null,
        amount_cents integer not null, created_at timestamptz not null default clock_timestamp()
      );
      create table public.orders (id uuid primary key default gen_random_uuid(), listing_id uuid, status text default 'pending');
      grant select, update on public.sneaker_listings to service_role;
      grant select on public.bids to service_role;
      grant select, insert, update on public.orders to service_role;
    `);
    await db.exec(await sql('migrations/20261204183000_storefront_preview_settlement.sql'));
    await db.exec(await sql('release-candidates/soldkicks-ordinary-auction-consent-and-claims.sql'));
    await db.exec(await sql('release-candidates/soldkicks-ordinary-storefront-lane-fence.sql'));
    // This exact attachment is only used in the disposable fixture.
    for (const table of ['storefront_preview_settlements', 'orders']) {
      await db.exec('create trigger rehearsal_fence before insert or update of listing_id on public.' +
        table + ' for each row execute function ' + schema + '.guard_legacy_storefront_writer()');
    }
    const scalar = async (query, args = []) => (await db.query(query, args)).rows[0]?.value;
    const seller = id(1), winner = id(2);
    await db.query('insert into public.marketplace_profiles values ($1),($2)', [seller, winner]);
    for (const n of [11,12,13,14,15,16,17,18]) {
      await db.query("insert into public.sneaker_listings(id,seller_id,storefront_starts_at,ends_at) values ($1,$2,now()+interval '1 hour',now()+interval '2 hours')",
        [id(n), seller]);
    }
    await db.query("update public.sneaker_listings set listing_type='live_auction',stream_id=$2 where id=$1", [id(13),id(100)]);
    await db.query("update public.sneaker_listings set is_official=true where id=$1", [id(14)]);
    await db.query("update public.sneaker_listings set storefront_relisted_from=$2 where id=$1", [id(16),id(15)]);
    const bind = (n, owner = seller, live = false) => scalar('select ' + schema + '.bind_ordinary_storefront_lane($1,$2,$3) as value', [id(n), owner, live]);
    const legacy = n => scalar('select (public.prepare_storefront_preview_settlement($1,false,null)).bid_id as value', [id(n)]);
    const ordinary = await bind(11);
    assert.equal(ordinary, true);
    assert.equal(await bind(11), true);
    assert.equal(await bind(11,winner), false);
    assert.equal(await bind(12,seller,true), false);
    for (const n of [13,14,15,16]) assert.equal(await bind(n), false);

    // A pre-existing legacy order/hold cannot be converted even if expired.
    await db.query("insert into public.orders(listing_id,status) values ($1,'expired')", [id(17)]);
    assert.equal(await bind(17), false);
    assert.equal(await scalar('select lane as value from ' + schema + '.storefront_lane_owners where listing_id=$1',[id(17)]),'legacy');

    async function closeWithBid(n) {
      const bid = await scalar('insert into public.bids(listing_id,bidder_id,amount_cents) values ($1,$2,2000) returning id as value',[id(n),winner]);
      await db.query("insert into public.storefront_preview_bid_consents(bid_id,setup_intent_id,stripe_customer_id,stripe_payment_method_id) values($1,'seti_fixture','cus_fixture','pm_fixture')",[bid]);
      await db.query("update public.sneaker_listings set storefront_starts_at=now()-interval '1 hour',ends_at=now()-interval '1 minute',high_bidder_id=$2,high_bid_cents=2000 where id=$1",[id(n),winner]);
      return bid;
    }
    await closeWithBid(11);
    const legacyBid = await closeWithBid(12);
    await db.exec('set role service_role');
    await assert.rejects(legacy(11), /owned by the ordinary Sandbox lane/);
    await assert.rejects(db.query('insert into public.orders(listing_id) values($1)',[id(11)]), /owned by the ordinary Sandbox lane/);
    assert.equal(await legacy(12), legacyBid);
    assert.equal(await legacy(12), legacyBid);
    const order = await scalar('insert into public.orders(listing_id) values($1),($2) returning id as value',[id(13),id(14)]);
    await assert.rejects(db.query('update public.orders set listing_id=$2 where id=$1',[order,id(11)]), /owned by the ordinary Sandbox lane/);
    await assert.rejects(bind(18), {code:'42501'});
    await db.exec('reset role');
    const marked = await db.query('select listing_id,lane from ' + schema + '.storefront_lane_owners order by listing_id');
    assert.deepEqual(marked.rows,[{listing_id:id(11),lane:'ordinary_storefront_sandbox'},
      {listing_id:id(12),lane:'legacy'},{listing_id:id(17),lane:'legacy'}]);
    assert.equal((await db.query('select count(*)::int as value from public.storefront_preview_settlements')).rows[0].value,1);
    await assert.rejects(db.query('delete from ' + schema + '.storefront_lane_owners'), {code:'55000'});
    await assert.rejects(db.query('truncate ' + schema + '.storefront_lane_owners'), {code:'55000'});
  } finally {
    await db.close();
  }
});
