import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {
  homepageBrandHref, homepageBudgetHref, marketplaceServerSearchEnabled,
} from '../src/lib/homepage-brand-links.mjs';
import {homepageBrands} from '../src/lib/discovery-filters.ts';
import {parseMarketplaceParams} from '../src/lib/marketplace-browse.ts';
import {
  anyPhase12Gate, dmOpenPayload, dmReadPayload, dmSendPayload, dmUnreadCount,
  dmUnreadTotal, muteAuthorPayload, muteRoomPayload, normalizeCommunityMessages,
  normalizeDmThreads, normalizeMuteList, phase12Gates, pinPayload, roomSearchPath,
} from '../src/lib/community-dm.mjs';
import {unreadRoomCount} from '../src/lib/community-rooms.mjs';
import {
  communityDmAction, communityMuteAction, communityPinAction, communityRoomQuery,
} from '../src/lib/community-contract.ts';

const read = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const paramsOf = (href) => Object.fromEntries(new URLSearchParams(href.split('?')[1] ?? ''));
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// --- §2 homepage brand-link rewiring ---------------------------------------

test('server-search gate is off unless exactly enabled', () => {
  assert.equal(marketplaceServerSearchEnabled({}), false);
  assert.equal(marketplaceServerSearchEnabled({SOLDKICKS_MARKETPLACE_SERVER_SEARCH: 'true'}), false);
  assert.equal(marketplaceServerSearchEnabled({SOLDKICKS_MARKETPLACE_SERVER_SEARCH: '1'}), false);
  // Double gate: the feature flag alone must not enable search before the
  // candidate SQL is mounted and acknowledged.
  assert.equal(marketplaceServerSearchEnabled({SOLDKICKS_MARKETPLACE_SERVER_SEARCH: 'enabled'}), false);
  assert.equal(marketplaceServerSearchEnabled({
    SOLDKICKS_MARKETPLACE_SERVER_SEARCH: 'enabled',
    SOLDKICKS_MARKETPLACE_SEARCH_SQL: 'applied',
  }), true);
});

test('gate off: homepage brand and budget hrefs are byte-identical to legacy', () => {
  for (const brand of homepageBrands) {
    assert.equal(homepageBrandHref(brand, false), '/marketplace?brand=' + encodeURIComponent(brand));
    assert.equal(homepageBrandHref(brand), '/marketplace?brand=' + encodeURIComponent(brand));
  }
  assert.equal(homepageBrandHref('New Balance', false), '/marketplace?brand=New%20Balance');
  assert.equal(homepageBudgetHref(false), '/marketplace?budget=under-150');
  assert.equal(homepageBudgetHref(), '/marketplace?budget=under-150');
});

test('gate on: brand links emit tab+brand and round-trip through parseMarketplaceParams', () => {
  for (const brand of homepageBrands) {
    const href = homepageBrandHref(brand, true);
    assert.equal(href, '/marketplace?tab=sneakers&brand=' + brand.replaceAll(' ', '+'));
    const options = parseMarketplaceParams(paramsOf(href));
    assert.equal(options.tab, 'sneakers');
    assert.equal(options.brand, brand);
    assert.equal(options.maxPriceCents, null);
  }
});

test('gate on: budget link emits maxPrice under $150 and round-trips', () => {
  const href = homepageBudgetHref(true);
  assert.equal(href, '/marketplace?tab=sneakers&maxPrice=149.99');
  assert.equal(href.includes('budget='), false);
  const options = parseMarketplaceParams(paramsOf(href));
  assert.equal(options.tab, 'sneakers');
  // Strictly below the legacy $150.00 cutoff (under150PriceFilter).
  assert.equal(options.maxPriceCents, 14999);
});

test('homepage and marketplace wiring keep legacy behavior when the gate is off', () => {
  const home = read('src/app/page.tsx');
  assert.match(home, /homepageBrandHref\(brand,serverSearch\)/);
  assert.match(home, /homepageBudgetHref\(serverSearch\)/);
  assert.match(home, /href="\/auctions\?sort=ending"/);
  const marketplace = read('src/app/marketplace/page.tsx');
  // Legacy shop view still intercepts brand links except the gated
  // tab=sneakers shape, and serverSearch is only set when the gate is on.
  assert.match(marketplace, /homepageBrand\(params\.brand\)&&!\(serverSearch&&params\.tab==='sneakers'\)/);
  assert.match(marketplace, /\.\.\.\(serverSearch\?\{serverSearch:true\}:\{\}\)/);
});

// --- §3 DM inbox + server pin/mute/search ----------------------------------

test('phase12 gates default off and require explicit true', () => {
  assert.deepEqual(phase12Gates(undefined),
    {directMessages: false, pins: false, mute: false, search: false});
  assert.deepEqual(phase12Gates({directMessages: 'enabled', pins: 1, mute: true}),
    {directMessages: false, pins: false, mute: true, search: false});
  assert.equal(anyPhase12Gate(phase12Gates(undefined)), false);
  assert.equal(anyPhase12Gate(phase12Gates({search: true})), true);
});

test('DM payloads match the communityDmAction contract schema', () => {
  assert.deepEqual(communityDmAction.parse(dmOpenPayload(uuid(1))),
    {action: 'dm-open', userId: uuid(1)});
  assert.deepEqual(communityDmAction.parse(dmOpenPayload(uuid(1), uuid(2))),
    {action: 'dm-open', userId: uuid(1), listingId: uuid(2)});
  assert.deepEqual(communityDmAction.parse(dmSendPayload(uuid(3), '  nice pair  ')),
    {action: 'dm-send', threadId: uuid(3), body: 'nice pair'});
  assert.deepEqual(communityDmAction.parse(dmReadPayload(uuid(3), '42')),
    {action: 'dm-read', threadId: uuid(3), messageId: 42});
  assert.equal(dmOpenPayload('not-a-uuid'), null);
  assert.equal(dmOpenPayload(uuid(1), 'nope'), null);
  assert.equal(dmSendPayload(uuid(3), '   '), null);
  assert.equal(dmSendPayload(uuid(3), 'x'.repeat(1001)), null);
  assert.equal(dmReadPayload(uuid(3), '0'), null);
});

test('DM send refuses private payment data', () => {
  assert.equal(dmSendPayload(uuid(3), 'my card is 4242 4242 4242 4242'), null);
  assert.equal(dmSendPayload(uuid(3), 'pay pi_1234567890abcdef instead'), null);
  assert.equal(dmSendPayload(uuid(3), 'cvv: 123'), null);
  assert.notEqual(dmSendPayload(uuid(3), 'would you take $150?'), null);
  const component = read('src/components/CommunityPhase12.tsx');
  assert.match(component, /containsPrivatePaymentData\(draft\)/);
  assert.match(component, /dmSendPayload\(activeThread\.id,draft\)/);
});

test('pin, mute, and search payloads match their contract schemas', () => {
  assert.deepEqual(communityPinAction.parse(pinPayload('7', true)),
    {action: 'pin', messageId: 7, active: true});
  assert.deepEqual(communityMuteAction.parse(muteRoomPayload('jordan', false)),
    {action: 'mute-room', room: 'jordan', active: false});
  assert.deepEqual(communityMuteAction.parse(muteAuthorPayload(uuid(4), true)),
    {action: 'mute-author', userId: uuid(4), active: true});
  const path = roomSearchPath('legit-check', '  dunk low ');
  assert.equal(path, '/api/community?room=legit-check&q=dunk+low&limit=25');
  assert.deepEqual(communityRoomQuery.parse(paramsOf(path)),
    {room: 'legit-check', q: 'dunk low', limit: 25});
  assert.equal(pinPayload('0', true), null);
  assert.equal(muteRoomPayload('secret-room', true), null);
  assert.equal(muteAuthorPayload('nope', true), null);
  assert.equal(roomSearchPath('lounge', '   '), null);
  assert.equal(roomSearchPath('nope', 'dunk'), null);
  assert.equal(roomSearchPath('lounge', 'x'.repeat(81)), null);
});

test('inbox normalization drops invalid rows, masks previews, flags blocked', () => {
  const threads = normalizeDmThreads({threads: [
    {id: uuid(10), other: {id: uuid(1), username: 'seller_one'}, listingId: uuid(20),
      lastBody: 'still available?', lastMessageAt: '2026-12-26T10:00:00Z', unreadCount: 3},
    {id: uuid(11), other: {id: uuid(2), username: 'blocked_bob'},
      lastBody: 'card 4242 4242 4242 4242', lastMessageAt: '2026-12-26T11:00:00Z',
      unreadCount: 5, blocked: true},
    {id: 'bad', other: {id: uuid(3), username: 'ghost'}, unreadCount: 9},
    {id: uuid(12), other: {id: uuid(4), username: '  '}, unreadCount: 9},
    {id: uuid(13), otherId: uuid(5), otherUsername: 'snake_case', unread_count: 10000},
  ]});
  // Unread first, blocked last (WS4 inbox polish).
  assert.deepEqual(threads.map((t) => t.id), [uuid(10), uuid(13), uuid(11)]);
  assert.equal(threads[2].blocked, true);
  assert.equal(threads[2].lastBody, '[removed: private payment details]');
  assert.equal(threads[0].listingId, uuid(20));
  assert.equal(threads[1].unreadCount, 999);
  // Blocked threads never inflate the unread badge.
  assert.equal(dmUnreadTotal(threads), 3 + 999);
  assert.deepEqual(normalizeDmThreads(null), []);
  assert.equal(dmUnreadTotal(null), 0);
});

test('unread math reuses community-rooms helpers and excludes own messages', () => {
  const viewer = uuid(1);
  const messages = normalizeCommunityMessages({messages: [
    {id: '3', body: 'third', author: {id: uuid(2), username: 'them'}},
    {id: '1', body: 'first', author: {id: uuid(2), username: 'them'}},
    {id: '2', body: 'mine', author: {id: viewer, username: 'me'}},
    {id: 'bad', body: 'drop', author: {id: uuid(2), username: 'them'}},
  ]});
  assert.deepEqual(messages.map((m) => m.id), ['1', '2', '3']);
  assert.equal(dmUnreadCount(messages, null, viewer), 2);
  assert.equal(dmUnreadCount(messages, '1', viewer), 1);
  assert.equal(dmUnreadCount(messages, '3', viewer), 0);
  // Same math as the room helper over incoming messages.
  assert.equal(
    dmUnreadCount(messages, '1', viewer),
    unreadRoomCount(messages.filter((m) => m.author.id !== viewer), 'lounge', '1'),
  );
});

test('mute list normalization keeps only valid rooms and authors', () => {
  assert.deepEqual(normalizeMuteList({
    rooms: ['jordan', 'jordan', 'secret-room', 42],
    authors: [
      {id: uuid(1), username: 'quiet_one'},
      {id: uuid(1), username: 'dupe'},
      {id: 'bad', username: 'ghost'},
    ],
  }), {rooms: ['jordan'], authors: [{id: uuid(1), username: 'quiet_one'}]});
  assert.deepEqual(normalizeMuteList(undefined), {rooms: [], authors: []});
});

test('gated extras render nothing and fetch nothing when gates are off', () => {
  const component = read('src/components/CommunityPhase12.tsx');
  assert.match(component, /if\(!viewerId\|\|!anyPhase12Gate\(gates\)\)return null;/);
  for (const gate of ['directMessages', 'pins', 'mute']) {
    assert.match(component, new RegExp(`if\\(!viewerId\\|\\|!gates\\.${gate}\\)return;`));
  }
  assert.match(component, /\{gates\.directMessages&&<section aria-label="Direct messages"/);
  assert.match(component, /\{gates\.pins&&/);
  assert.match(component, /\{gates\.mute&&/);
  assert.match(component, /\{gates\.search&&<section aria-label="Room search"/);
  // Signed-in only and block-aware.
  assert.match(component, /thread\.blocked/);
});

test('community panel keeps legacy local pin/mute/search when gates are off', () => {
  const panel = read('src/components/Community.tsx');
  assert.match(panel, /setPhase12\(phase12Gates\(data\.phase12\)\)/);
  assert.match(panel, /<CommunityPhase12 gates=\{phase12\} room=\{room\} viewerId=\{viewer\?\.id\}\/>/);
  assert.match(panel, /\{!phase12\.pins&&pinned\.length>0&&/);
  assert.match(panel, /\{!phase12\.mute&&mutedAuthorNames\.length>0&&/);
  assert.match(panel, /\{!phase12\.search&&<label[^>]*>Search loaded messages/);
  // Server actions only fire behind their gates; local toggles otherwise.
  assert.match(panel, /phase12\.pins\?pinPayload\(m\.id,!m\.pinned\):null/);
  assert.match(panel, /phase12\.mute\?muteRoomPayload\(room,active\):null/);
  assert.match(panel, /phase12\.mute\?muteAuthorPayload\(/);
});
