import type {CommunityRoomId} from './community-rooms.mjs';

export type Phase12Gates = {
  directMessages: boolean;
  pins: boolean;
  mute: boolean;
  search: boolean;
};
export type DmThread = {
  id: string;
  other: {id: string; username: string};
  listingId: string | null;
  lastBody: string;
  lastMessageAt: string | null;
  unreadCount: number;
  blocked: boolean;
};
export type CommunityMessageRow = {
  id: string;
  body: string;
  author: {id: string; username: string};
  createdAt: string | null;
  room: CommunityRoomId | null;
  pinned: boolean;
};
export type MuteList = {rooms: CommunityRoomId[]; authors: Array<{id: string; username: string}>};

export function isCommunityUuid(value: unknown): value is string;
export function phase12Gates(raw: unknown): Phase12Gates;
export function anyPhase12Gate(gates: Partial<Phase12Gates> | null | undefined): boolean;
export function dmOpenPayload(userId: string, listingId?: string | null):
  {action: 'dm-open'; userId: string; listingId?: string} | null;
export function dmSendPayload(threadId: string, body: string):
  {action: 'dm-send'; threadId: string; body: string} | null;
export function dmBlockPayload(userId: string, active: boolean):
  {action: 'block'; userId: string; active: boolean} | null;
export function dmReadPayload(threadId: string, messageId?: string | number | null):
  {action: 'dm-read'; threadId: string; messageId?: string} | null;
export function pinPayload(messageId: string | number, active: boolean):
  {action: 'pin'; messageId: string; active: boolean} | null;
export function muteRoomPayload(room: string, active: boolean):
  {action: 'mute-room'; room: CommunityRoomId; active: boolean} | null;
export function muteAuthorPayload(userId: string, active: boolean):
  {action: 'mute-author'; userId: string; active: boolean} | null;
export function roomSearchPath(room: string, query: string, limit?: number): string | null;
export function normalizeDmThreads(raw: unknown): DmThread[];
export function dmUnreadTotal(threads: DmThread[]): number;
export function normalizeCommunityMessages(raw: unknown): CommunityMessageRow[];
export function dmUnreadCount(
  messages: Array<{id?: string | number; author?: {id?: string}; author_id?: string}>,
  lastReadId: string | number | null | undefined,
  viewerId: string | null | undefined,
): number;
export function normalizeMuteList(raw: unknown): MuteList;
