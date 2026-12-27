import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {
  COMMUNITY_ROOMS, COMMUNITY_ROOM_IDS, DEFAULT_COMMUNITY_ROOM,
  canHostModerate, checkSpamThrottle, containsPrivatePaymentData,
  dmEligibility, dmThreadKey, filterRoomMessages, isCommunityRoom,
  latestMessageId, liveSystemMessage, maskPrivatePaymentData, messageRoom,
  parseCommunityRoom, presenceCount, prunePresence, toggleId, unreadRoomCount,
} from '../src/lib/community-rooms.mjs';

const source = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const contract = source('src/lib/community-contract.ts');
const community = source('src/components/Community.tsx');
const liveChat = source('src/components/LiveChat.tsx');
const sql = source('supabase/release-candidates/soldkicks-phase12-community-live.sql');
const docs = source('docs/phase12-community-live.md');

const msg = (id, body, extra = {}) => ({
  id: String(id), body, author: {id: 'author-' + id, username: 'member' + id}, ...extra,
});

test('rooms are exactly the six Phase 12 rooms with Lounge as default', () => {
  assert.deepEqual([...COMMUNITY_ROOM_IDS],
    ['lounge', 'jordan', 'nike', 'brands', 'releases', 'legit-check']);
  assert.equal(DEFAULT_COMMUNITY_ROOM, 'lounge');
  assert.deepEqual(COMMUNITY_ROOMS.map((room) => room.label),
    ['Lounge', 'Jordan', 'Nike', 'Brands', 'Releases', 'Legit Check']);
  assert.equal(isCommunityRoom('legit-check'), true);
  assert.equal(isCommunityRoom('off-topic'), false);
  assert.equal(isCommunityRoom(null), false);
});

test('room parsing is backward compatible but strict about unknown rooms', () => {
  // Omitted room (every pre-Phase-12 client) resolves to Lounge.
  assert.equal(parseCommunityRoom(undefined), 'lounge');
  assert.equal(parseCommunityRoom(null), 'lounge');
  assert.equal(parseCommunityRoom(''), 'lounge');
  assert.equal(parseCommunityRoom('jordan'), 'jordan');
  // Unknown values are rejected, never silently filed into Lounge.
  assert.equal(parseCommunityRoom('sneakers'), null);
  assert.equal(parseCommunityRoom('LOUNGE'), null);
  assert.equal(parseCommunityRoom(42), null);
  // Legacy messages without a room belong to Lounge.
  assert.equal(messageRoom(msg(1, 'hi')), 'lounge');
  assert.equal(messageRoom(msg(2, 'hi', {room: 'nike'})), 'nike');
  assert.equal(messageRoom(msg(3, 'hi', {room: 'bogus'})), 'lounge');
});

test('room filtering, loaded-message search, and author mute compose', () => {
  const messages = [
    msg(1, 'Morning everyone'),
    msg(2, 'Jordan 4 restock?', {room: 'jordan'}),
    msg(3, 'Jordan 1 legit check please', {room: 'legit-check'}),
    msg(4, 'Jordan 4 pickup', {room: 'jordan', author: {id: 'muted-1', username: 'loud'}}),
  ];
  assert.deepEqual(filterRoomMessages(messages, 'lounge').map((m) => m.id), ['1']);
  assert.deepEqual(filterRoomMessages(messages, 'jordan').map((m) => m.id), ['2', '4']);
  assert.deepEqual(
    filterRoomMessages(messages, 'jordan', {query: 'jordan restock'}).map((m) => m.id), ['2']);
  assert.deepEqual(
    filterRoomMessages(messages, 'jordan', {mutedAuthorIds: ['muted-1']}).map((m) => m.id), ['2']);
  assert.deepEqual(filterRoomMessages(messages, 'nike'), []);
  assert.deepEqual(filterRoomMessages(null, 'lounge'), []);
});

test('pins/mutes toggle within bounds and unread counts respect last-read', () => {
  assert.deepEqual(toggleId([], 'a'), ['a']);
  assert.deepEqual(toggleId(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(toggleId(['a', 'b'], 'c', 2), ['b', 'c']);
  assert.deepEqual(toggleId(['a'], ''), ['a']);
  const messages = [msg(10, 'a', {room: 'nike'}), msg(11, 'b', {room: 'nike'}), msg(12, 'c')];
  assert.equal(unreadRoomCount(messages, 'nike', '10'), 1);
  assert.equal(unreadRoomCount(messages, 'nike', null), 2);
  assert.equal(unreadRoomCount(messages, 'nike', '11'), 0);
  assert.equal(latestMessageId(messages), '12');
  assert.equal(latestMessageId([]), null);
});

test('presence is a unique, expiring count with no identities', () => {
  const now = 1_000_000;
  const entries = [
    {key: 'tab-a', lastSeen: now - 1_000},
    {key: 'tab-a', lastSeen: now - 500},
    {key: 'tab-b', lastSeen: now - 44_000},
    {key: 'tab-c', lastSeen: now - 46_000},
  ];
  assert.equal(presenceCount(entries, now), 2);
  assert.equal(prunePresence(entries, now).length, 3);
  assert.equal(presenceCount([], now), 0);
});

test('spam throttle enforces interval, window quota, and duplicates', () => {
  const now = 1_000_000;
  assert.equal(checkSpamThrottle([], 'hello', now).allowed, true);
  const tooFast = checkSpamThrottle([{at: now - 500, body: 'hi'}], 'again', now);
  assert.equal(tooFast.allowed, false);
  assert.equal(tooFast.reason, 'slow-down');
  assert.equal(tooFast.retryAfterMs, 1_500);
  const burst = Array.from({length: 10}, (_, i) => ({at: now - 30_000 + i * 3_000, body: 'm' + i}));
  const limited = checkSpamThrottle(burst, 'one more', now);
  assert.equal(limited.allowed, false);
  assert.equal(limited.reason, 'rate-limit');
  const duplicate = checkSpamThrottle([{at: now - 10_000, body: 'Same  Message'}], 'same message', now);
  assert.equal(duplicate.allowed, false);
  assert.equal(duplicate.reason, 'duplicate');
  assert.equal(checkSpamThrottle([{at: now - 40_000, body: 'same'}], 'same', now).allowed, true);
});

test('private payment data is detected and masked, ordinary chat is not', () => {
  assert.equal(containsPrivatePaymentData('my card is 4242 4242 4242 4242'), true);
  assert.equal(containsPrivatePaymentData('send to pi_1234567890abcdef'), true);
  assert.equal(containsPrivatePaymentData('routing number: 021000021'), true);
  assert.equal(containsPrivatePaymentData('Jordan 4 size 10.5 for $220'), false);
  assert.equal(containsPrivatePaymentData('restock at 10am, 3 pairs'), false);
  assert.equal(maskPrivatePaymentData('card 4242424242424242'), '[removed: private payment details]');
  assert.equal(maskPrivatePaymentData('nice pickup'), 'nice pickup');
});

test('DM eligibility requires a listing for buyer-seller and respects blocks', () => {
  assert.equal(dmThreadKey('b-user', 'a-user'), 'a-user:b-user');
  assert.equal(dmThreadKey('same', 'same'), null);
  assert.deepEqual(
    dmEligibility({viewerId: 'buyer', otherId: 'seller', listingId: 'listing-1'}),
    {allowed: true, reason: null, context: 'buyer-seller'});
  assert.equal(dmEligibility({viewerId: 'a', otherId: 'b'}).allowed, false);
  assert.equal(dmEligibility({viewerId: 'a', otherId: 'b', generalDmsEnabled: true}).allowed, true);
  assert.equal(
    dmEligibility({viewerId: 'a', otherId: 'b', listingId: 'x', blockedIds: ['b']}).reason, 'blocked');
  assert.equal(dmEligibility({viewerId: 'a', otherId: 'a', listingId: 'x'}).allowed, false);
});

test('host moderation is host-only and system messages are allowlisted', () => {
  const base = {viewerId: 'host', hostId: 'host', targetId: 'viewer'};
  assert.equal(canHostModerate({...base, action: 'remove-message'}), true);
  assert.equal(canHostModerate({...base, action: 'mute-author'}), true);
  assert.equal(canHostModerate({...base, viewerId: 'viewer', action: 'mute-author'}), false);
  assert.equal(canHostModerate({...base, targetId: 'host', action: 'mute-author'}), false);
  assert.equal(canHostModerate({...base, action: 'ban-author'}), false);
  assert.equal(liveSystemMessage('message-removed'), 'A message was removed by moderation.');
  assert.equal(liveSystemMessage('chat-open').includes('never share payment'), true);
  // Unknown events and smuggled detail render nothing / are ignored.
  assert.equal(liveSystemMessage('winner-paid'), null);
  assert.equal(liveSystemMessage('author-muted', {username: 'x', amount: 500}),
    'A viewer was muted by the host.');
});

test('contract: send room defaults to Lounge, strict, gates default off', () => {
  assert.match(contract, /z\.enum\(\['lounge','jordan','nike','brands','releases','legit-check'\]\)/);
  assert.match(contract, /room:communityRoom\.default\(DEFAULT_COMMUNITY_ROOM\)/);
  assert.match(contract, /action:z\.literal\('send'\)[^}]*\}\)\.strict\(\)/);
  // Existing actions unchanged.
  for (const action of ['react', 'report', 'block']) {
    assert.match(contract, new RegExp("action:z\\.literal\\('" + action + "'\\)"));
  }
  // Phase 12 actions are separate schemas, not communityAction variants, so
  // the current route cannot mis-map them onto block/unblock.
  const actionUnion = contract.slice(
    contract.indexOf('export const communityAction'), contract.indexOf('export const communityModeration'));
  assert.doesNotMatch(actionUnion, /pin|mute-room|dm-|live-/);
  for (const schema of ['communityRoomQuery', 'communityPinAction', 'communityMuteAction',
    'communityPresenceAction', 'communityDmAction', 'communityLiveAction']) {
    assert.match(contract, new RegExp('export const ' + schema + '='));
  }
  // Double gate: master AND per-feature, exact 'enabled' only.
  assert.match(contract, /env\.SOLDKICKS_COMMUNITY_PHASE12==='enabled'&&env\[phase12EnvNames\[feature\]\]==='enabled'/);
  assert.doesNotMatch(contract, /SOLDKICKS_COMMUNITY_PHASE12[^=]*=\s*'enabled'/);
  // Payment data joins the existing text guard.
  assert.match(contract, /containsPrivatePaymentData\(s\)/);
});

test('Community UI: room tabs, search, pin/mute, unread, room on send', () => {
  assert.match(community, /role="tablist" aria-label="Community rooms"/);
  assert.match(community, /COMMUNITY_ROOMS\.map/);
  assert.match(community, /aria-selected=\{room===entry\.id\}/);
  assert.match(community, /unreadRoomCount\(messages,entry\.id,lastRead\[entry\.id\]\)/);
  assert.match(community, /Search loaded messages/);
  assert.match(community, /filterRoomMessages\(sorted,room,\{query,mutedAuthorIds:mutedAuthors\}\)/);
  assert.match(community, /Pinned in/);
  assert.match(community, /Mute room alerts/);
  assert.match(community, /Muted on this device/);
  // Sends carry the room; photo sends stay Lounge-only until the photo route
  // learns rooms, rather than silently mis-filing.
  assert.match(community, /act\(\{action:'send',body:body\.trim\(\),room,/);
  assert.match(community, /Photo sharing is available in Lounge for now/);
  // Existing behaviour preserved.
  assert.match(community, /communityRequest<ChatResponse>\('\/api\/community\?limit='/);
  assert.match(community, /action:'react'/);
  assert.match(community, /action:'report'/);
  assert.match(community, /action:'block'/);
  assert.match(community, /Share Listing/);
});

test('LiveChat: presence count, system lines, gated report/host, local block', () => {
  assert.match(liveChat, /phase12ModerationEnabled=false/);
  assert.match(liveChat, /live-presence-/);
  assert.match(liveChat, /presenceState\(\)/);
  assert.match(liveChat, /viewers here now|viewer.*here now/);
  // Presence state carries no member identity.
  assert.doesNotMatch(liveChat, /track\(\{[^}]*userId/);
  assert.match(liveChat, /liveSystemMessage\(line\.event\)/);
  assert.match(liveChat, /addSystemLine\('message-removed'\)/);
  assert.match(liveChat, /rpc\('phase12_live_chat_report'/);
  assert.match(liveChat, /rpc\('phase12_live_chat_block'/);
  assert.match(liveChat, /rpc\('phase12_live_chat_host_act'/);
  assert.match(liveChat, /canHostModerate\(\{viewerId:userId,hostId/);
  assert.match(liveChat, /blocked on this device/);
  // Payment guard on send and mask on render; signed-in-only chat preserved.
  assert.match(liveChat, /containsPrivatePaymentData\(body\)/);
  assert.match(liveChat, /maskPrivatePaymentData\(m\.body\)/);
  assert.match(liveChat, /Log in to chat/);
  assert.match(liveChat, /checkSpamThrottle\(sendHistory\.current,body\)/);
  // Existing read/write paths preserved.
  assert.match(liveChat, /from\('live_chat'\)\.insert\(\{stream_id:room\.id,author_id:userId,body\}\)/);
  assert.match(liveChat, /from\('live_chat'\)\.select\('id,author_id,body/);
});

test('SQL candidate: not applied, all flags off, signed-in RPC-only surface', () => {
  assert.match(sql, /RELEASE CANDIDATE/);
  assert.match(sql, /NOT APPLIED/);
  for (const flag of ['rooms_enabled', 'direct_messages_enabled', 'buyer_seller_enabled',
    'presence_enabled', 'search_enabled', 'pins_enabled', 'mute_enabled', 'live_moderation_enabled']) {
    assert.match(sql, new RegExp(flag + ' boolean not null default false'));
  }
  // The file itself never turns anything on (the header's commented example
  // of a future deliberate enable does not count).
  const sqlCode = sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');
  assert.doesNotMatch(sqlCode, /set\s+\w+_enabled\s*=\s*true/);
  assert.doesNotMatch(sql, /insert into soldkicks_phase12_private\.activation[^;]*true[^;]*true/);
  // Rooms + legacy default + strict check.
  assert.match(sql, /add column if not exists room text not null default 'lounge'/);
  assert.match(sql, /check \(room in \('lounge','jordan','nike','brands','releases','legit-check'\)\)/);
  // Existing community gate is reused, not replaced.
  assert.match(sql, /soldkicks_community_private\.allowed\(/);
  assert.match(sql, /public\.community_act\('send'/);
  // DMs, presence counts, search, pins, mutes, unread, throttles.
  for (const rpc of ['community_room_messages', 'community_send_room_message', 'community_room_pin',
    'community_mute_room', 'community_mute_author', 'community_search_messages',
    'community_mark_room_read', 'community_unread_counts', 'phase12_presence_heartbeat',
    'community_dm_open', 'community_dm_send', 'community_dm_messages', 'community_dm_mark_read',
    'phase12_live_chat_report', 'phase12_live_chat_block', 'phase12_live_chat_host_act',
    'phase12_live_system_messages']) {
    assert.match(sql, new RegExp('create or replace function public\\.' + rpc + '\\('));
  }
  assert.match(sql, /check_throttle\(me, 'dm-send', 20/);
  assert.match(sql, /check_throttle\(new\.author_id, 'live-send', 10/);
  // Host authority comes from the stream row, never the client.
  assert.match(sql, /room\.seller_id <> me/);
  // No anon access, no table grants to clients, RLS on.
  assert.doesNotMatch(sqlCode, /grant[^;]*to anon/);
  assert.match(sql, /revoke all on all tables in schema soldkicks_phase12_private/);
  assert.match(sql, /to authenticated;/);
  assert.match(sql, /enable row level security/);
  // No payment/order/contact storage in the new schema.
  assert.doesNotMatch(sqlCode, /card_number|stripe|customer_id|payment_method|shipping_address/);
});

test('docs state the gates, integration steps, and honest blockers', () => {
  assert.match(docs, /default OFF/i);
  assert.match(docs, /not applied/i);
  assert.match(docs, /phase12ModerationEnabled/);
  assert.match(docs, /\/api\/community/);
  assert.match(docs, /signed-in/i);
});
