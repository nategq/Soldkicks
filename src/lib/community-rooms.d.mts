export type CommunityRoomId = 'lounge' | 'jordan' | 'nike' | 'brands' | 'releases' | 'legit-check';

export const COMMUNITY_ROOMS: ReadonlyArray<Readonly<{id: CommunityRoomId; label: string; description: string}>>;
export const COMMUNITY_ROOM_IDS: ReadonlyArray<CommunityRoomId>;
export const DEFAULT_COMMUNITY_ROOM: CommunityRoomId;

export function isCommunityRoom(value: unknown): value is CommunityRoomId;
export function parseCommunityRoom(value: unknown): CommunityRoomId | null;
export function communityRoomLabel(value: unknown): string;
export function messageRoom(message: {room?: unknown} | null | undefined): CommunityRoomId;

export type RoomFilterableMessage = {
  id?: string | number;
  body?: string;
  room?: unknown;
  author?: {id?: string; username?: string};
  author_id?: string;
  listing?: {brand?: string; model?: string} | null;
};

export function filterRoomMessages<T extends RoomFilterableMessage>(
  messages: T[],
  room: unknown,
  options?: {query?: string; mutedAuthorIds?: Iterable<string>},
): T[];
export function toggleId(list: string[], id: string, max?: number): string[];
export function unreadRoomCount(messages: RoomFilterableMessage[], room: unknown, lastReadId?: string | number | null): number;
export function latestMessageId(messages: RoomFilterableMessage[]): string | null;

export const PRESENCE_TTL_MS: number;
export type PresenceEntry = {key: string; lastSeen: number};
export function prunePresence(entries: PresenceEntry[], now?: number, ttlMs?: number): PresenceEntry[];
export function presenceCount(entries: PresenceEntry[], now?: number, ttlMs?: number): number;

export const SPAM_LIMITS: Readonly<{
  minIntervalMs: number;
  maxPerWindow: number;
  windowMs: number;
  duplicateWindowMs: number;
}>;
export function normalizeMessageBody(value: unknown): string;
export function checkSpamThrottle(
  history: Array<{at: number; body?: string}>,
  body: string,
  now?: number,
  limits?: typeof SPAM_LIMITS,
): {allowed: boolean; reason: string | null; retryAfterMs: number};

export function containsPrivatePaymentData(value: unknown): boolean;
export const PAYMENT_DATA_MASK: string;
export function maskPrivatePaymentData(value: unknown): string;

export function dmThreadKey(firstId: string, secondId: string): string | null;
export function dmEligibility(input?: {
  viewerId?: string;
  otherId?: string;
  blockedIds?: Iterable<string>;
  listingId?: string | null;
  generalDmsEnabled?: boolean;
}): {allowed: boolean; reason: string | null; context?: string};

export const LIVE_HOST_ACTIONS: ReadonlyArray<'remove-message' | 'mute-author' | 'unmute-author'>;
export function canHostModerate(input?: {
  viewerId?: string | null;
  hostId?: string | null;
  targetId?: string | null;
  action?: string;
}): boolean;

export const LIVE_SYSTEM_EVENTS: ReadonlyArray<string>;
export function liveSystemMessage(event: string): string | null;
