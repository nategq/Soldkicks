import {z} from 'zod';
import {containsPrivatePaymentData,DEFAULT_COMMUNITY_ROOM} from './community-rooms.mjs';

export const communityId=z.union([z.string().regex(/^[1-9][0-9]{0,15}$/),z.number().int().positive()])
  .transform(Number).refine(Number.isSafeInteger);
export const optionalCommunityCursor=communityId.optional();
export const communityReactions=['👍','❤️','🔥','👟','😂','🙌'] as const;
const reason=z.string().trim().min(3).max(300);

// Phase 12 rooms. `room` is optional on send and defaults to Lounge, so every
// pre-Phase-12 client keeps working unchanged and the existing API route --
// which does not map `room` into its RPC arguments yet -- simply ignores it
// until the parent integration wires it through. Unknown rooms are rejected
// (strict object + enum), never silently filed into Lounge.
// Kept as a literal tuple for exact zod typing; tests assert it stays in
// sync with COMMUNITY_ROOM_IDS in community-rooms.mjs.
export const communityRoom=z.enum(['lounge','jordan','nike','brands','releases','legit-check']);
export type CommunityRoom=z.infer<typeof communityRoom>;
export {DEFAULT_COMMUNITY_ROOM};

export const communityAction=z.discriminatedUnion('action',[
  z.object({action:z.literal('send'),body:z.string().trim().max(500),replyTo:communityId.optional(),listingId:z.uuid().optional(),room:communityRoom.default(DEFAULT_COMMUNITY_ROOM)}).strict(),
  z.object({action:z.literal('react'),messageId:communityId,emoji:z.enum(communityReactions),active:z.boolean()}).strict(),
  z.object({action:z.literal('report'),messageId:communityId,reason}).strict(),
  z.object({action:z.literal('block'),userId:z.uuid(),active:z.boolean()}).strict(),
]);
export const communityModeration=z.discriminatedUnion('action',[
  z.object({action:z.literal('remove'),messageId:communityId}).strict(),
  z.object({action:z.literal('resolve'),reportId:communityId}).strict(),
  z.object({action:z.enum(['mute','suspend','ban','lift']),userId:z.uuid(),durationMinutes:z.number().int().min(1).max(43200).optional(),reason:reason.optional()}).strict(),
]);

// ---------------------------------------------------------------------------
// Phase 12 gated actions.
//
// These schemas are deliberately NOT part of `communityAction`: the current
// API route maps any unrecognised action onto its block/unblock branch, so
// adding variants there before the route is updated would be unsafe. Each
// schema below is for a future route/RPC pair and stays unreachable until
// both the master gate and the per-feature gate are explicitly enabled
// (see communityPhase12FeatureEnabled) AND the release-candidate SQL
// (supabase/release-candidates/soldkicks-phase12-community-live.sql) has been
// reviewed, applied, and its database activation flags turned on. The
// existing community double gate (environment + database activation) is
// unchanged and still applies on top of these.
// ---------------------------------------------------------------------------

export const communityPhase12Features=[
  'rooms','directMessages','buyerSellerThreads','presence','search','pins','mute','liveModeration',
] as const;
export type CommunityPhase12Feature=typeof communityPhase12Features[number];

const phase12EnvNames:Record<CommunityPhase12Feature,string>={
  rooms:'SOLDKICKS_COMMUNITY_PHASE12_ROOMS',
  directMessages:'SOLDKICKS_COMMUNITY_PHASE12_DMS',
  buyerSellerThreads:'SOLDKICKS_COMMUNITY_PHASE12_BUYER_SELLER',
  presence:'SOLDKICKS_COMMUNITY_PHASE12_PRESENCE',
  search:'SOLDKICKS_COMMUNITY_PHASE12_SEARCH',
  pins:'SOLDKICKS_COMMUNITY_PHASE12_PINS',
  mute:'SOLDKICKS_COMMUNITY_PHASE12_MUTE',
  liveModeration:'SOLDKICKS_LIVE_PHASE12_MODERATION',
};

/**
 * Double gate, default OFF: the Phase 12 master switch AND the per-feature
 * switch must both be exactly 'enabled'. Anything else -- unset, 'true',
 * '1', a typo -- keeps the feature off.
 */
export function communityPhase12FeatureEnabled(
  feature:CommunityPhase12Feature,
  env:Readonly<Record<string,string|undefined>>=process.env,
){
  return env.SOLDKICKS_COMMUNITY_PHASE12==='enabled'&&env[phase12EnvNames[feature]]==='enabled';
}

export const communityRoomQuery=z.object({
  room:communityRoom.default(DEFAULT_COMMUNITY_ROOM),
  q:z.string().trim().max(80).optional(),
  before:optionalCommunityCursor,
  limit:z.coerce.number().int().min(1).max(100).default(25),
}).strict();

export const communityPinAction=z.object({
  action:z.literal('pin'),messageId:communityId,active:z.boolean(),
}).strict();

export const communityMuteAction=z.discriminatedUnion('action',[
  // Mute a room's alerts for yourself; never affects other members.
  z.object({action:z.literal('mute-room'),room:communityRoom,active:z.boolean()}).strict(),
  // Hide one author's messages for yourself (softer than block).
  z.object({action:z.literal('mute-author'),userId:z.uuid(),active:z.boolean()}).strict(),
]);

export const communityPresenceAction=z.object({
  action:z.literal('presence'),
  contextType:z.enum(['community-room','live-stream']),
  // Room id for community-room, stream uuid for live-stream. The server
  // validates the pairing; presence answers are counts only, never member ids.
  contextId:z.string().trim().min(1).max(64),
}).strict().superRefine((value,ctx)=>{
  const valid=value.contextType==='community-room'
    ?communityRoom.safeParse(value.contextId).success
    :z.uuid().safeParse(value.contextId).success;
  if(!valid)ctx.addIssue({code:'custom',path:['contextId'],message:'Invalid presence context.'});
});

// Buyer-seller threads are anchored to a listing so contact starts from a
// real item; general DMs omit the listing and sit behind their own gate.
export const communityDmAction=z.discriminatedUnion('action',[
  z.object({action:z.literal('dm-open'),userId:z.uuid(),listingId:z.uuid().optional()}).strict(),
  z.object({action:z.literal('dm-send'),threadId:z.uuid(),body:z.string().trim().min(1).max(1000)}).strict(),
  z.object({action:z.literal('dm-read'),threadId:z.uuid(),messageId:communityId.optional()}).strict(),
]);

// Live-chat report/block/host moderation. Host actions are re-verified
// server-side against the stream's seller; this schema only shapes input.
// No variant carries payment, order, or contact fields.
export const communityLiveAction=z.discriminatedUnion('action',[
  z.object({action:z.literal('live-report'),streamId:z.uuid(),messageId:communityId,reason}).strict(),
  z.object({action:z.literal('live-block'),userId:z.uuid(),active:z.boolean()}).strict(),
  z.object({action:z.enum(['live-remove-message','live-mute-author','live-unmute-author']),
    streamId:z.uuid(),messageId:communityId.optional(),userId:z.uuid().optional(),reason:reason.optional()}).strict(),
]);

// Messages render as plain text; links and contact information must not bypass
// typed listing shares or stay visible in the public community feed.
export function communityTextAllowed(value:string){
  const s=value.normalize('NFKC');
  return !/[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/u.test(s)
    && !/(?:https?:|www\.|(?:[\p{L}\p{N}-]+\.)+(?:com|net|org|info|io|app|dev|co|me|gg|xyz|ru|cn)\b)/iu.test(s)
    && !/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/iu.test(s)
    && !/(?:^|[^\d])(?:\+?\d[ ().-]*){7,}(?:$|[^\d])/u.test(s)
    && !containsPrivatePaymentData(s);
}
