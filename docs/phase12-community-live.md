# Phase 12 — Community rooms + live-chat moderation

Status: **implemented as gated code + release-candidate SQL. Everything new
is default OFF and the SQL is not applied.** Signed-in members only
throughout; the existing community double gate (app environment in
`community-environment.ts` + the `soldkicks_community_private.activation`
database switch) is unchanged and still decides whether Community renders or
answers at all.

## What shipped in this change

### A. Community (`src/lib/community-rooms.mjs`, `community-contract.ts`, `Community.tsx`)

- Six rooms: **Lounge** (default), **Jordan**, **Nike**, **Brands**,
  **Releases**, **Legit Check**. Room tabs with per-room unread badges
  (from loaded messages), search over loaded messages (labelled as such —
  it does not claim full-history search), local pins with a pinned section,
  local author mute, and local room-alert mute. Pins/mutes/last-read are
  stored per member in `localStorage` on this device only until the gated
  server actions below are enabled; they never affect other members.
- Contract: `send` accepts `room` (enum, strict object) and **defaults to
  Lounge when omitted**, so every existing client keeps working. Unknown
  rooms are rejected, never silently filed into Lounge. Legacy messages
  with no room render in Lounge.
- Photo sharing stays Lounge-only in the UI for now: the photo route has no
  room field yet, and filing a room photo into Lounge by accident would be
  worse than saying so.
- `communityTextAllowed` now also refuses private payment data (card-like
  numbers, payment-provider object ids, routing/account numbers).

### B. Live chat (`LiveChat.tsx`)

- **Viewer presence count** for signed-in members via Supabase Realtime
  presence with an opaque per-tab session key and a generic role marker.
  No user id or username is put in presence state; only the count renders.
- **System messages** from an allowlisted template set (chat open/closed,
  message removed, author muted/unmuted, slow mode, report received).
  Templates take no parameters, so usernames, amounts, order, or payment
  details can never be copied into a system line.
- **Block** is local-first: hides the member on this device immediately,
  with unblock. When Phase 12 moderation is enabled it also persists via
  RPC; if that call fails the note says the block is device-only.
- **Report** and **host moderation** (remove message, mute/unmute author)
  call the Phase 12 RPCs and are behind the `phase12ModerationEnabled`
  prop, **default false**, because the SQL candidate is not applied yet.
  Host authority is re-verified server-side from `live_streams.seller_id`.
- Client spam throttle (2s interval, 10/minute, duplicate suppression) and
  a private-payment guard on send plus masking on render. Existing
  read/write/realtime paths and signed-in-only chat are preserved.

### Gated code + SQL (`supabase/release-candidates/soldkicks-phase12-community-live.sql`)

Not applied. Applying it alone changes nothing member-visible: all eight
activation flags (`rooms`, `direct_messages`, `buyer_seller`, `presence`,
`search`, `pins`, `mute`, `live_moderation`) default to false, the app
environment gates default off, and the existing community activation switch
is untouched.

Contents: `room` column on community messages (default Lounge, strict
check, no backfill), personal pins, room/author mutes, room read markers +
unread counts, presence heartbeat returning counts only, server-side room
search, DMs and listing-anchored buyer-seller threads with unread/read
receipts, live-chat reports/blocks/host actions with audit + server-generated
system messages, and spam throttles for DM/live/report/host paths. Room
sends delegate to the existing `community_act` so rate limits, safe-text,
listing-share, and restriction checks stay identical; Lounge with rooms
disabled delegates unchanged (backward compatible). All tables are RLS-on
with no client grants; the only surface is `authenticated`-only RPCs. No
anon grants, and nothing stores or returns payment, order, address, or
contact details.

App-side gates (`communityPhase12FeatureEnabled` in the contract) are a
double gate: `SOLDKICKS_COMMUNITY_PHASE12=enabled` **and** the per-feature
`SOLDKICKS_COMMUNITY_PHASE12_*=enabled` (live moderation:
`SOLDKICKS_LIVE_PHASE12_MODERATION`). Anything else keeps the feature off.
Phase 12 action schemas are deliberately separate from `communityAction`:
the current `/api/community` route maps unrecognised actions onto its
block/unblock branch, so new variants must not be added there until the
route is updated.

## Parent integration still required (blockers, honestly)

1. **`/api/community` route** (not owned by this change): parse `room` on
   GET/POST and call `community_room_messages` / `community_send_room_message`
   when the rooms gate is on; until then the route ignores `room`, tabs
   filter the loaded page client-side, and non-Lounge sends land in Lounge
   server-side. Do not advertise rooms as live before this lands.
2. **Photo route**: accept and stamp `room` before enabling photo sharing
   outside Lounge.
3. **LiveChat prop**: pass `phase12ModerationEnabled` only after the SQL is
   applied and `live_moderation_enabled` is turned on; otherwise report/host
   buttons stay hidden by design.
4. **SQL rollout**: sandbox-rehearse the candidate, verify prerequisites
   (the file fails closed if they are absent), apply with flags off, then
   enable one feature at a time (database flag + app env gate together),
   watching report/host-action tables. Rollback is flags off; do not drop
   the tables once used.
5. **DM/presence/search/pins/mute UI**: schemas, pure logic, and RPCs are
   ready; member-facing DM inbox and server-backed pin/mute/search UI are
   follow-up work behind their gates, not part of this change.

## Tests

`tests/phase12-community-live.test.mjs` — pure-logic tests for rooms,
filtering/search/mute, pins/unread, presence, spam throttle, payment guard,
DM eligibility, host moderation, and system messages, plus source assertions
for the contract gates, both components, the SQL candidate (flags off, no
anon, no payment storage), and these docs.
