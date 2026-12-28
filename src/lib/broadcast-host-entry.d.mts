import type {BroadcastEligibility, BroadcastSeller} from './public-broadcast-policy';

type Env = Record<string, string | undefined>;
export type BroadcastHostEntry =
  | {mode: 'pilot'}
  | {mode: 'public'; eligibility: BroadcastEligibility};
export function publicBroadcastEntryActive(env: Env): boolean;
export function broadcastHostEntry(
  env: Env, seller: BroadcastSeller | null,
): BroadcastHostEntry;
