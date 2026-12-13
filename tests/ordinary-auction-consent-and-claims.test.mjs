import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {PGlite} from '@electric-sql/pglite';

const candidate = new URL('../supabase/release-candidates/soldkicks-ordinary-auction-consent-and-claims.sql', import.meta.url);
const dbSchema = 'soldkicks_ordinary_auction_review';
const ids = Object.fromEntries(Array.from({length: 10}, (_, n) => [n, '00000000-0000-0000-0000-' + String(n).padStart(12, '0')]));
const opening = '2026-01-01T00:00:00Z';
const accepted = '2026-01-01T00:00:01Z';
const closing = '2026-01-01T00:00:02Z';
const account = 'acct_testSeller';
const terms = '2026-12-12-direct-v1';

test('ordinary private auction claims bind consent and one canonical award in either Sandbox lane', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role;');
    await db.exec(await readFile(candidate, 'utf8'));
    const scal = async (query, params = []) => (await db.query(query, params)).rows[0]?.v;
    const scopeInsert = 'insert into ' + dbSchema + '.scopes (lane, scope_id, listing_id, room_id, seller_id, seller_account, opens_at, closes_at, livemode) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)';
    const consent = (args) => scal('select ' + dbSchema + '.record_consent($1,$2,$3,$4,$5,$6,$7,$8) as v', args);
    const claim = (args) => scal('select ' + dbSchema + '.claim_winner($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) as v', args);

    for (const [lane, scopeId, roomId] of [
      ['ordinary_storefront', ids[0], null],
      ['ordinary_live_room', ids[1], ids[2]],
    ]) {
      const scope = [lane, scopeId, ids[0], roomId, ids[3], account, opening, closing];
      await assert.rejects(db.query(scopeInsert, [...scope, true]), {code: '23514'});
      await db.query(scopeInsert, [...scope, false]);
      const bid = [lane, scopeId, ids[4], ids[5], 1999, accepted, terms, ids[6]];
      const otherBid = [lane, scopeId, ids[7], ids[8], 2000, accepted, terms, ids[9]];
      assert.equal(await consent([...bid.slice(0, 5), closing, terms, ids[6]]), false);
      assert.equal(await consent([...bid.slice(0, 3), ids[3], ...bid.slice(4)]), false);
      assert.equal(await consent(bid), true);
      assert.equal(await consent(bid), true);
      assert.equal(await consent([...bid.slice(0, 7), ids[9]]), false);
      assert.equal(await consent(otherBid), true);

      const award = [lane, scopeId, ids[0], roomId, ids[3], account, ids[7], ids[8], 2000, ids[9], closing, null];
      for (const [index, invalid] of [[5, 'acct_wrong'], [7, ids[5]], [9, ids[6]], [10, accepted], [11, 'dispute']]) {
        assert.equal(await claim(award.map((v, i) => i === index ? invalid : v)), null);
      }

      const outputs = await Promise.all([claim(award), claim(award)]);
      assert.match(outputs[0], /^[0-9a-f-]{36}$/);
      assert.equal(outputs[0], outputs[1]);
      assert.equal(await claim([...award.slice(0, 6), ids[4], ids[5], 1999, ids[6], closing, null]), null);
      assert.equal(await consent([...bid.slice(0, 2), ids[3], ...bid.slice(3)]), false);
      assert.equal(await scal('select fee_cents as v from ' + dbSchema + '.consents where lane = $1 and bid_id = $2', [lane, ids[7]]), 140);
    }

    assert.equal(await scal('select count(*)::int as v from ' + dbSchema + '.claims'), 2);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select * from ' + dbSchema + '.consents'), {code: '42501'});
      await assert.rejects(db.query('select ' + dbSchema + '.claim_winner(null,null,null,null,null,null,null,null,null,null,null,null)'), {code: '42501'});
      await db.exec('reset role');
    }
  } finally {
    await db.close();
  }
});
