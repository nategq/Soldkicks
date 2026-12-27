// Phase 12 DM inbox + server pin/mute/search client helpers
// (integration continuation §3).
//
// Dependency-free pure logic, like community-rooms.mjs, so it can be
// unit-tested with `node --test` and imported from client components.
// Payload builders return exactly the shapes the gated schemas in
// community-contract.ts accept (communityDmAction, communityPinAction,
// communityMuteAction, communityRoomQuery) or null when the input must
// not be sent at all -- most importantly when a DM body contains private
// payment data. Normalizers treat every server response as untrusted:
// invalid rows are dropped, previews are payment-masked, and counts are
// clamped. Nothing here fetches; callers fetch only when their gate is on.

import {
  containsPrivatePaymentData, isCommunityRoom, maskPrivatePaymentData,
  unreadRoomCount,
} from './community-rooms.mjs';

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const numericId = /^[1-9][0-9]{0,15}$/;

export function isCommunityUuid(value) {
  return typeof value === 'string' && uuid.test(value);
}

/**
 * Per-feature Phase 12 gates as reported by the server (GET /api/community
 * `phase12` field). Anything but an explicit `true` is off, so a legacy
 * response without the field renders the legacy panel unchanged.
 */
export function phase12Gates(raw) {
  return {
    directMessages: raw?.directMessages === true,
    pins: raw?.pins === true,
    mute: raw?.mute === true,
    search: raw?.search === true,
  };
}

export function anyPhase12Gate(gates) {
  return Boolean(gates?.directMessages || gates?.pins || gates?.mute || gates?.search);
}

// ---------------------------------------------------------------------------
// Payload builders (contract schemas in community-contract.ts)
// ---------------------------------------------------------------------------

export function dmOpenPayload(userId, listingId) {
  if (!isCommunityUuid(userId)) return null;
  if (listingId != null && !isCommunityUuid(listingId)) return null;
  return {action: 'dm-open', userId, ...(listingId ? {listingId} : {})};
}

export function dmSendPayload(threadId, body) {
  if (!isCommunityUuid(threadId) || typeof body !== 'string') return null;
  const trimmed = body.trim();
  if (!trimmed || trimmed.length > 1000) return null;
  // Payment-data guard: private payment details are refused client-side
  // and never sent, stored, or echoed back.
  if (containsPrivatePaymentData(trimmed)) return null;
  return {action: 'dm-send', threadId, body: trimmed};
}

/** Block/unblock the other member (legacy community block action). */
export function dmBlockPayload(userId, active) {
  if (!isCommunityUuid(userId) || typeof active !== 'boolean') return null;
  return {action: 'block', userId, active};
}

export function dmReadPayload(threadId, messageId) {
  if (!isCommunityUuid(threadId)) return null;
  if (messageId != null && !numericId.test(String(messageId))) return null;
  return {action: 'dm-read', threadId, ...(messageId != null ? {messageId: String(messageId)} : {})};
}

export function pinPayload(messageId, active) {
  if (!numericId.test(String(messageId ?? '')) || typeof active !== 'boolean') return null;
  return {action: 'pin', messageId: String(messageId), active};
}

export function muteRoomPayload(room, active) {
  if (!isCommunityRoom(room) || typeof active !== 'boolean') return null;
  return {action: 'mute-room', room, active};
}

export function muteAuthorPayload(userId, active) {
  if (!isCommunityUuid(userId) || typeof active !== 'boolean') return null;
  return {action: 'mute-author', userId, active};
}

/** Server room-search path matching communityRoomQuery, or null. */
export function roomSearchPath(room, query, limit = 25) {
  if (!isCommunityRoom(room) || typeof query !== 'string') return null;
  const q = query.trim();
  if (!q || q.length > 80) return null;
  const bounded = Number.isFinite(Number(limit))
    ? Math.min(100, Math.max(1, Math.floor(Number(limit)))) : 25;
  return '/api/community?' + new URLSearchParams({room, q, limit: String(bounded)});
}

// ---------------------------------------------------------------------------
// Response normalizers
// ---------------------------------------------------------------------------

function rows(raw, key) {
  if (Array.isArray(raw)) return raw;
  return Array.isArray(raw?.[key]) ? raw[key] : [];
}

function cleanUsername(value) {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, 64) : null;
}

function clampUnread(value) {
  const count = Number(value);
  return Number.isFinite(count) ? Math.min(999, Math.max(0, Math.floor(count))) : 0;
}

/**
 * DM inbox threads. Blocked threads are kept but flagged so the UI can
 * show them as blocked without offering to open or send (block-aware).
 */
export function normalizeDmThreads(raw) {
  const threads = [];
  for (const entry of rows(raw, 'threads')) {
    const otherId = entry?.other?.id ?? entry?.otherId ?? entry?.other_id;
    const username = cleanUsername(entry?.other?.username ?? entry?.otherUsername);
    if (!isCommunityUuid(entry?.id) || !isCommunityUuid(otherId) || !username) continue;
    const listingId = entry?.listingId ?? entry?.listing_id;
    threads.push({
      id: entry.id,
      other: {id: otherId, username},
      listingId: isCommunityUuid(listingId) ? listingId : null,
      lastBody: maskPrivatePaymentData(String(entry?.lastBody ?? entry?.last_body ?? '')).slice(0, 140),
      lastMessageAt: typeof (entry?.lastMessageAt ?? entry?.last_message_at) === 'string'
        ? (entry.lastMessageAt ?? entry.last_message_at) : null,
      unreadCount: clampUnread(entry?.unreadCount ?? entry?.unread_count),
      blocked: entry?.blocked === true,
    });
  }
  // Unread conversations first, blocked last, then most recent: the inbox
  // should surface what needs a reply without hiding blocked threads.
  return threads.sort((a, b) =>
    Number(a.blocked) - Number(b.blocked)
    || Number(b.unreadCount > 0) - Number(a.unreadCount > 0)
    || String(b.lastMessageAt ?? '').localeCompare(String(a.lastMessageAt ?? ''))
    || a.id.localeCompare(b.id));
}

export function dmUnreadTotal(threads) {
  return (Array.isArray(threads) ? threads : [])
    .reduce((total, thread) => total + (thread?.blocked ? 0 : clampUnread(thread?.unreadCount)), 0);
}

/** Messages for a DM thread, pin strip, or search results (oldest first). */
export function normalizeCommunityMessages(raw) {
  const messages = [];
  for (const entry of rows(raw, 'messages')) {
    const authorId = entry?.author?.id ?? entry?.authorId ?? entry?.author_id;
    const username = cleanUsername(entry?.author?.username ?? entry?.username);
    if (!numericId.test(String(entry?.id ?? '')) || !isCommunityUuid(authorId) || !username) continue;
    messages.push({
      id: String(entry.id),
      body: maskPrivatePaymentData(String(entry?.body ?? '')).slice(0, 1000),
      author: {id: authorId, username},
      createdAt: typeof (entry?.createdAt ?? entry?.created_at) === 'string'
        ? (entry.createdAt ?? entry.created_at) : null,
      room: isCommunityRoom(entry?.room) ? entry.room : null,
      pinned: entry?.pinned === true,
    });
  }
  return messages.sort((a, b) => a.id.length - b.id.length || a.id.localeCompare(b.id));
}

/**
 * Unread DM messages from the other member, using the shared room unread
 * math (unreadRoomCount) over the thread's loaded messages.
 */
export function dmUnreadCount(messages, lastReadId, viewerId) {
  const incoming = (Array.isArray(messages) ? messages : [])
    .filter((message) => (message?.author?.id ?? message?.author_id) !== viewerId)
    .map((message) => ({...message, room: 'lounge'}));
  return unreadRoomCount(incoming, 'lounge', lastReadId ?? null);
}

/** Server mute list: muted room ids plus muted authors. */
export function normalizeMuteList(raw) {
  const rooms = [...new Set(rows(raw, 'rooms').filter(isCommunityRoom))];
  const authors = [];
  const seen = new Set();
  for (const entry of rows(raw, 'authors')) {
    const id = entry?.id ?? entry?.userId ?? entry?.user_id;
    const username = cleanUsername(entry?.username);
    if (!isCommunityUuid(id) || !username || seen.has(id)) continue;
    seen.add(id);
    authors.push({id, username});
  }
  return {rooms, authors};
}
