import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const base = new URL('../supabase/release-candidates/soldkicks-ordinary-auction-consent-and-claims.sql', import.meta.url);
const candidate = new URL('../supabase/release-candidates/soldkicks-ordinary-auction-winner-attempts.sql', import.meta.url);
const schema = 'soldkicks_ordinary_auction_review';
const id = (n) => '00000000-0000-0000-0000-' + String(n).padStart(12, '0');

test('ordinary auction reservations have one record per claim, are replay stable and disabled by holds in both lanes', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(await readFile(base, 'utf8'));
    await db.exec(await readFile(candidate, 'utf8'));
    const scalar = async (sql, params = []) => (await db.query(sql, params)).rows[0]?.v;
    async function scope(lane, index) {
      const listing = id(index);
      const round = lane === 'ordinary_storefront' ? listing : id(index + 1);
      const room = lane === 'ordinary_storefront' ? null : id(index + 2);
      const seller = id(100), account = 'acct_testSeller', buyer = id(101), shipping = id(102);
      const opens = '2026-01-01T00:00:00Z', accepted = '2026-01-01T00:00:01Z', closes = '2026-01-01T00:00:02Z';
      const bid = id(index + 3);
      await db.query('insert into ' + schema +
        '.scopes (lane,scope_id,listing_id,room_id,seller_id,seller_account,opens_at,closes_at) values ($1,$2,$3,$4,$5,$6,$7,$8)',
        [lane, round, listing, room, seller, account, opens, closes]);
      assert.equal(await scalar('select ' + schema + '.record_consent($1,$2,$3,$4,$5,$6,$7,$8) as v',
        [lane, round, bid, buyer, 2000, accepted, '2026-12-12-direct-v1', shipping]), true);
      const claim = await scalar('select ' + schema + '.claim_winner($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as v',
        [lane, round, listing, room, seller, account, bid, buyer, 2000, shipping, closes, null]);
      assert.match(claim, /^[a-f0-9-]{36}$/);
      return [lane, round, claim];
    }

    const reserve = (args, hold = null) => scalar('select ' + schema + '.reserve_winner_attempt($1,$2,$3,$4) as v', [...args, hold]);
    const block = (args, reason) => scalar('select ' + schema + '.record_winner_hold($1,$2,$3,$4) as v', [...args, reason]);
    const storefront = await scope('ordinary_storefront', 1);
    const live = await scope('ordinary_live_room', 10);
    const blocked = await scope('ordinary_live_room', 20);
    const expired = await scope('ordinary_storefront', 30);

    assert.equal(await reserve([storefront[0], storefront[1], live[2]]), null);
    assert.equal(await reserve(storefront, 'unrecognized external hold'), null);
    assert.equal(await block([storefront[0], storefront[1], live[2]], 'disputed'), false);
    assert.equal(await block(blocked, 'shipping_review'), true);
    assert.equal(await block(blocked, 'shipping_review'), true);
    assert.equal(await block(blocked, 'refunded'), false);
    assert.equal(await reserve(blocked), null);

    const [first, retry] = await Promise.all([reserve(storefront), reserve(storefront)]);
    assert.equal(first, 'sk-ordinary-auction-reservation-v1:' + storefront[0] + ':' + storefront[1]);
    assert.equal(retry, first);
    assert.equal(await reserve(live), 'sk-ordinary-auction-reservation-v1:' + live[0] + ':' + live[1]);
    assert.equal(await block(live, 'disputed'), true);
    assert.equal(await reserve(live), null);
    assert.equal(await scalar('select count(*)::int as v from ' + schema + '.winner_attempts'), 2);

    await db.query('insert into ' + schema +
      ".winner_attempts values ($1,$2,'2026-01-01 UTC','2026-01-01 10:00 UTC')",
      [expired[2], 'sk-ordinary-auction-reservation-v1:' + expired[0] + ':' + expired[1]]);
    assert.equal(await reserve(expired), null);
    assert.equal(await scalar('select count(*)::int as v from ' + schema + '.winner_attempts'), 3);

    await assert.rejects(db.query("update " + schema + ".winner_attempts set reservation_key = 'replace'"), {code: '55000'});
    await assert.rejects(db.query('delete from ' + schema + '.winner_holds'), {code: '55000'});
    await assert.rejects(db.query('truncate ' + schema + '.winner_attempts'), {code: '55000'});
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select * from ' + schema + '.winner_attempts'), {code: '42501'});
      await assert.rejects(reserve(storefront), {code: '42501'});
      await assert.rejects(block(storefront, 'provider_review'), {code: '42501'});
      await db.exec('reset role');
    }
  } finally {
    await db.close();
  }
});
