import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const candidate = name => readFile(new URL('../supabase/release-candidates/' + name, import.meta.url), 'utf8');
const schema = 'soldkicks_ordinary_auction_review';
const id = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');

test('storefront projection uses the exact canonical bigint and fixes one immutable evidence UUID', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create table public.sneaker_listings (
        id uuid primary key, seller_id uuid not null, listing_type text not null default 'timed_auction',
        is_official boolean not null default false, is_dropship boolean not null default false,
        ordinary_buy_now boolean not null default false, stream_id uuid, listing_group_id uuid,
        storefront_starts_at timestamptz, ends_at timestamptz
      );
      create table public.bids (
        id bigint generated always as identity primary key, listing_id uuid not null references public.sneaker_listings,
        bidder_id uuid not null, amount_cents integer not null, created_at timestamptz not null
      );
      create table public.storefront_preview_bid_consents (bid_id bigint primary key references public.bids);
    `);
    for (const file of ['soldkicks-ordinary-auction-consent-and-claims.sql',
      'soldkicks-ordinary-storefront-lane-fence.sql','soldkicks-ordinary-storefront-bid-projection.sql']) {
      await db.exec(await candidate(file));
    }
    const scalar = async (query, args = []) => (await db.query(query,args)).rows[0]?.value;
    const [listing, otherListing, seller, bidder, otherBidder] = [id(1),id(2),id(3),id(4),id(5)];
    const opened = '2026-01-01T00:00:00Z', closes = '2026-01-01T00:00:02Z';
    const exact = '2026-01-01T00:00:01.123456Z', millisecond = '2026-01-01T00:00:01.123Z';
    for (const item of [listing,otherListing]) {
      await db.query('insert into public.sneaker_listings(id,seller_id,storefront_starts_at,ends_at) values($1,$2,$3,$4)',
        [item,seller,opened,closes]);
      await db.query('insert into ' + schema + ".scopes(lane,scope_id,listing_id,seller_id,seller_account,opens_at,closes_at) values('ordinary_storefront',$1,$1,$2,'acct_fixture',$3,$4)",
        [item,seller,opened,closes]);
    }
    // No JS numeric conversion: these adjacent canonical IDs are larger than
    // Number.MAX_SAFE_INTEGER, but they remain distinct exact PostgreSQL IDs.
    const [big, next, late, legacy] = ['9007199254740992','9007199254740993','9007199254740994','9007199254740995'];
    for (const [canonical, at] of [[big,exact],[next,exact],[late,closes],[legacy,exact]]) {
      await db.query('insert into public.bids(id,listing_id,bidder_id,amount_cents,created_at) overriding system value values($1,$2,$3,2000,$4)',
        [canonical,listing,bidder,at]);
    }
    await db.query('insert into public.storefront_preview_bid_consents values($1)',[legacy]);

    const project = (bid, item = listing, buyer = bidder, amount = 2000, live = false) =>
      scalar('select ' + schema + '.project_storefront_bid($1,$2,$3,$4,$5) as value',[item,bid,buyer,amount,live]);
    const resolve = (evidence, item = listing, buyer = bidder, amount = 2000, accepted = millisecond) =>
      scalar('select ' + schema + '.resolve_storefront_bid_reference($1,$2,$3,$4,$5) as value',[item,evidence,buyer,amount,accepted]);

    assert.equal(await project(big),null); // Scope alone is not a lane owner.
    for (const item of [listing,otherListing]) {
      await db.query('insert into ' + schema + ".storefront_lane_owners(listing_id,seller_id,lane) values($1,$2,'ordinary_storefront_sandbox')",[item,seller]);
    }
    assert.equal(await project(big,listing,bidder,2000,true),null);
    assert.equal(await project(big,otherListing),null);
    assert.equal(await project(big,listing,otherBidder),null);
    assert.equal(await project(big,listing,bidder,1999),null);
    assert.equal(await project(late),null);
    assert.equal(await project(legacy),null);

    const [evidence, retry] = await Promise.all([project(big),project(big)]);
    assert.match(evidence,/^[0-9a-f-]{36}$/);
    assert.equal(retry,evidence);
    const distinct = await project(next);
    assert.match(distinct,/^[0-9a-f-]{36}$/);
    assert.notEqual(distinct,evidence);
    assert.equal(await resolve(evidence),big);
    assert.equal(await resolve(distinct),next);
    assert.equal(await resolve(evidence,otherListing),null);
    assert.equal(await resolve(evidence,listing,otherBidder),null);
    assert.equal(await resolve(evidence,listing,bidder,1999),null);
    assert.equal(await resolve(evidence,listing,bidder,2000,closes),null);

    await db.query("update public.bids set created_at='2026-01-01T00:00:01.123457Z' where id=$1",[big]);
    assert.equal(await resolve(evidence),null); // Same millisecond, different canonical snapshot.
    assert.equal(await project(big),null);
    await db.query('insert into public.storefront_preview_bid_consents values($1)',[next]);
    assert.equal(await resolve(distinct),null);
    await assert.rejects(db.query('update '+schema+'.storefront_bid_projection set amount_cents=1000'),{code:'55000'});
    await assert.rejects(db.query('truncate '+schema+'.storefront_bid_projection'),{code:'55000'});
    await assert.rejects(db.query('delete from public.bids where id=$1',[big]),{code:'23503'});
    for (const role of ['anon','authenticated','service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(project(big),{code:'42501'});
      await assert.rejects(resolve(evidence),{code:'42501'});
      await db.exec('reset role');
    }
  } finally {
    await db.close();
  }
});
