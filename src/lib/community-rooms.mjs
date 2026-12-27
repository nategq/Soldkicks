// Phase 12 community rooms + live-chat pure logic.
//
// This module is intentionally dependency-free so it can be unit-tested with
// `node --test` and imported from client components without pulling in zod
// or any server code. It contains no network, storage, or payment logic.
//
// Privacy rule for everything below: helpers never return another member's
// private data. Presence is counts only, system messages are allowlisted
// templates, and private payment details are detected so they can be refused
// or masked -- never stored, echoed, or forwarded.

export const COMMUNITY_ROOMS = Object.freeze([
  Object.freeze({id: 'lounge', label: 'Lounge', description: 'General SoldKicks conversation'}),
  Object.freeze({id: 'jordan', label: 'Jordan', description: 'Jordan Brand pickups and discussion'}),
  Object.freeze({id: 'nike', label: 'Nike', description: 'Nike and Dunk discussion'}),
  Object.freeze({id: 'brands', label: 'Brands', description: 'Every other brand'}),
  Object.freeze({id: 'releases', label: 'Releases', description: 'Upcoming drops and release talk'}),
  Object.freeze({id: 'legit-check', label: 'Legit Check', description: 'Ask the community before you buy'}),
]);

export const COMMUNITY_ROOM_IDS = Object.freeze(COMMUNITY_ROOMS.map((room) => room.id));
export const DEFAULT_COMMUNITY_ROOM = 'lounge';

export function isCommunityRoom(value) {
  return typeof value === 'string' && COMMUNITY_ROOM_IDS.includes(value);
}

/**
 * Strict room parsing for contracts and stored state.
 * - null/undefined/'' mean "not specified" and resolve to the default room,
 *   which is what keeps pre-Phase-12 clients (that send no room) working.
 * - Any other unknown value returns null so callers can reject it instead of
 *   silently filing a message into the wrong room.
 */
export function parseCommunityRoom(value) {
  if (value == null || value === '') return DEFAULT_COMMUNITY_ROOM;
  return isCommunityRoom(value) ? value : null;
}

export function communityRoomLabel(value) {
  const room = COMMUNITY_ROOMS.find((entry) => entry.id === value);
  return room ? room.label : 'Lounge';
}

/** Room a message belongs to. Legacy rows have no room and live in Lounge. */
export function messageRoom(message) {
  return isCommunityRoom(message?.room) ? message.room : DEFAULT_COMMUNITY_ROOM;
}

function normalizeSearch(value) {
  return String(value ?? '').normalize('NFKC').toLocaleLowerCase('en-US').trim();
}

/**
 * Filter already-loaded messages for one room tab.
 * Search only ever covers the messages handed in (the loaded page); callers
 * must label it that way and never imply a full-history search. The gated
 * server-side search RPC lives in the Phase 12 SQL candidate.
 */
export function filterRoomMessages(messages, room, options = {}) {
  const target = parseCommunityRoom(room) ?? DEFAULT_COMMUNITY_ROOM;
  const query = normalizeSearch(options.query);
  const muted = new Set(options.mutedAuthorIds ?? []);
  return (Array.isArray(messages) ? messages : []).filter((message) => {
    if (messageRoom(message) !== target) return false;
    const authorId = message?.author?.id ?? message?.author_id;
    if (authorId && muted.has(authorId)) return false;
    if (!query) return true;
    const haystack = normalizeSearch(
      [message?.body, message?.author?.username, message?.listing?.brand, message?.listing?.model]
        .filter(Boolean).join(' '),
    );
    return query.split(/\s+/).every((term) => haystack.includes(term));
  });
}

/** Toggle an id in a bounded local list (pins, muted authors, blocked authors). */
export function toggleId(list, id, max = 100) {
  const current = Array.isArray(list) ? list.filter((entry) => typeof entry === 'string') : [];
  if (typeof id !== 'string' || !id) return current;
  if (current.includes(id)) return current.filter((entry) => entry !== id);
  return [...current, id].slice(-Math.max(1, max));
}

function numericId(value) {
  try {
    if (value == null || value === '') return null;
    const parsed = BigInt(String(value));
    return parsed > 0n ? parsed : null;
  } catch {
    return null;
  }
}

/** Count loaded messages in a room newer than the member's last-read id. */
export function unreadRoomCount(messages, room, lastReadId) {
  const lastRead = numericId(lastReadId);
  return filterRoomMessages(messages, room).filter((message) => {
    const id = numericId(message?.id);
    if (id === null) return false;
    return lastRead === null || id > lastRead;
  }).length;
}

/** Newest numeric message id in a list, as a string, or null. */
export function latestMessageId(messages) {
  let latest = null;
  for (const message of Array.isArray(messages) ? messages : []) {
    const id = numericId(message?.id);
    if (id !== null && (latest === null || id > latest)) latest = id;
  }
  return latest === null ? null : latest.toString();
}

// ---------------------------------------------------------------------------
// Presence (counts only -- never expose who is online to other members)
// ---------------------------------------------------------------------------

export const PRESENCE_TTL_MS = 45_000;

export function prunePresence(entries, now = Date.now(), ttlMs = PRESENCE_TTL_MS) {
  const cutoff = now - ttlMs;
  return (Array.isArray(entries) ? entries : []).filter(
    (entry) => entry && typeof entry.key === 'string' && Number.isFinite(entry.lastSeen) && entry.lastSeen >= cutoff,
  );
}

/** Unique, non-expired presence keys. Keys are opaque session ids, not user ids. */
export function presenceCount(entries, now = Date.now(), ttlMs = PRESENCE_TTL_MS) {
  return new Set(prunePresence(entries, now, ttlMs).map((entry) => entry.key)).size;
}

// ---------------------------------------------------------------------------
// Spam throttles (client-side courtesy check; the SQL candidate enforces the
// same limits server-side, which is the boundary that actually matters)
// ---------------------------------------------------------------------------

export const SPAM_LIMITS = Object.freeze({
  minIntervalMs: 2_000,
  maxPerWindow: 10,
  windowMs: 60_000,
  duplicateWindowMs: 30_000,
});

export function normalizeMessageBody(value) {
  return String(value ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('en-US');
}

/**
 * @param {Array<{at:number, body?:string}>} history recent sends by this member
 * @returns {{allowed:boolean, reason:string|null, retryAfterMs:number}}
 */
export function checkSpamThrottle(history, body, now = Date.now(), limits = SPAM_LIMITS) {
  const sends = (Array.isArray(history) ? history : [])
    .filter((entry) => entry && Number.isFinite(entry.at))
    .sort((a, b) => a.at - b.at);
  const last = sends[sends.length - 1];
  if (last && now - last.at < limits.minIntervalMs) {
    return {allowed: false, reason: 'slow-down', retryAfterMs: limits.minIntervalMs - (now - last.at)};
  }
  const inWindow = sends.filter((entry) => now - entry.at < limits.windowMs);
  if (inWindow.length >= limits.maxPerWindow) {
    return {allowed: false, reason: 'rate-limit', retryAfterMs: limits.windowMs - (now - inWindow[0].at)};
  }
  const normalized = normalizeMessageBody(body);
  if (normalized && sends.some((entry) =>
    now - entry.at < limits.duplicateWindowMs && normalizeMessageBody(entry.body) === normalized)) {
    return {allowed: false, reason: 'duplicate', retryAfterMs: limits.duplicateWindowMs};
  }
  return {allowed: true, reason: null, retryAfterMs: 0};
}

// ---------------------------------------------------------------------------
// Private payment data guard
// ---------------------------------------------------------------------------

const PAYMENT_PATTERNS = [
  // Card-like runs of 13-19 digits, optionally grouped with spaces/dashes.
  /(?:^|[^\d])(?:\d[ -]?){12,18}\d(?:$|[^\d])/,
  // Payment-provider object ids and secrets must never appear in chat.
  /\b(?:pi|cs|pm|cus|ch|re|acct|sk|rk|whsec)_[A-Za-z0-9_-]{8,}\b/,
  /\b(?:card|cvv|cvc|routing|account)\s*(?:number|no\.?|#)?\s*[:=]?\s*\d{3,}\b/i,
  // IBAN-shaped strings.
  /\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/,
];

export function containsPrivatePaymentData(value) {
  const text = String(value ?? '').normalize('NFKC');
  return PAYMENT_PATTERNS.some((pattern) => pattern.test(text));
}

export const PAYMENT_DATA_MASK = '[removed: private payment details]';

export function maskPrivatePaymentData(value) {
  return containsPrivatePaymentData(value) ? PAYMENT_DATA_MASK : String(value ?? '');
}

// ---------------------------------------------------------------------------
// Direct messages / buyer-seller threads (gated; see contract + SQL candidate)
// ---------------------------------------------------------------------------

/** Stable, order-independent key for a two-member thread. */
export function dmThreadKey(firstId, secondId) {
  if (typeof firstId !== 'string' || typeof secondId !== 'string' || !firstId || !secondId || firstId === secondId) {
    return null;
  }
  return [firstId, secondId].sort().join(':');
}

/**
 * Who may open a thread. Buyer-seller threads require a listing context so a
 * seller can be contacted about a specific item; general DMs are a separate
 * gate. Blocked members can never be contacted, in either direction.
 */
export function dmEligibility({viewerId, otherId, blockedIds = [], listingId = null, generalDmsEnabled = false} = {}) {
  if (!viewerId || !otherId || viewerId === otherId) return {allowed: false, reason: 'invalid-member'};
  if (new Set(blockedIds).has(otherId)) return {allowed: false, reason: 'blocked'};
  if (listingId) return {allowed: true, reason: null, context: 'buyer-seller'};
  if (generalDmsEnabled) return {allowed: true, reason: null, context: 'general'};
  return {allowed: false, reason: 'listing-context-required'};
}

// ---------------------------------------------------------------------------
// Live chat: host moderation + system messages
// ---------------------------------------------------------------------------

export const LIVE_HOST_ACTIONS = Object.freeze(['remove-message', 'mute-author', 'unmute-author']);

export function canHostModerate({viewerId, hostId, targetId, action} = {}) {
  if (!viewerId || !hostId || viewerId !== hostId) return false;
  if (!LIVE_HOST_ACTIONS.includes(action)) return false;
  // A host may remove their own message, but muting is for other members.
  if (action === 'remove-message') return true;
  return Boolean(targetId) && targetId !== hostId;
}

export const LIVE_SYSTEM_EVENTS = Object.freeze([
  'chat-open',
  'chat-closed',
  'message-removed',
  'author-muted',
  'author-unmuted',
  'slow-mode',
  'report-received',
]);

const LIVE_SYSTEM_TEXT = Object.freeze({
  'chat-open': 'Live chat is open. Be kind, and never share payment or contact details.',
  'chat-closed': 'Chat is closed. This stream has ended.',
  'message-removed': 'A message was removed by moderation.',
  'author-muted': 'A viewer was muted by the host.',
  'author-unmuted': 'A viewer was unmuted by the host.',
  'slow-mode': 'Slow mode is on. Please wait between messages.',
  'report-received': 'Report received. Thank you for helping keep chat safe.',
});

/**
 * Allowlisted system copy. Extra detail fields are deliberately ignored so a
 * caller can never smuggle a username, amount, or payment reference into a
 * system line. Unknown events return null and render nothing.
 */
export function liveSystemMessage(event) {
  return Object.hasOwn(LIVE_SYSTEM_TEXT, event) ? LIVE_SYSTEM_TEXT[event] : null;
}
