import type {
  OrderGroup, OrderGroupChild, OrderGroupChildOutcome, OrderGroupShipTo,
} from './order-group.mjs';

type Env = Record<string, string | undefined>;

export type ReservationBook = Readonly<{
  reservations: ReadonlyArray<Readonly<{group: OrderGroup; reservedAt: number}>>;
}>;

export type ReserveResult = Readonly<{
  book: ReservationBook;
  reserved: boolean;
  duplicate: boolean;
  reason: string | null;
  conflicts: ReadonlyArray<string>;
}>;

export const ORDER_GROUP_RESERVE_RPC: string;
export const ORDER_GROUP_APPLY_OUTCOME_RPC: string;
export const ORDER_GROUP_FENCING_STATES: ReadonlyArray<string>;

export function createReservationBook(): ReservationBook;
export function listingFence(
  book: ReservationBook, listingId: string, now: number,
): Readonly<{fenced: boolean; groupId: string | null; childKey: string | null; status: string | null}>;
export function reserveOrderGroup(book: ReservationBook, group: OrderGroup, now: number): ReserveResult;
export function applyReservationOutcome(
  book: ReservationBook, groupId: string, childKey: string,
  outcome: OrderGroupChildOutcome, now: number,
): Readonly<{
  book: ReservationBook; group: OrderGroup;
  applied: boolean; duplicate: boolean; needsReconciliation: boolean;
}>;
export function closeReservation(
  book: ReservationBook, groupId: string, action: 'expire' | 'cancel', now: number,
): Readonly<{book: ReservationBook; group: OrderGroup}>;
export function sweepExpiredReservations(
  book: ReservationBook, now: number,
): Readonly<{book: ReservationBook; expiredGroupIds: ReadonlyArray<string>}>;

export type OrderGroupReservationRpcCall = Readonly<{
  rpc: string;
  args: Readonly<Record<string, unknown>>;
}>;
export function buildOrderGroupReservationRpc(
  env: Env, group: OrderGroup, shipTo: OrderGroupShipTo,
): OrderGroupReservationRpcCall;
export function executeOrderGroupReservation(
  client: {rpc: (name: string, args: unknown) => Promise<{data: unknown; error: unknown}>},
  env: Env, group: OrderGroup, shipTo: OrderGroupShipTo,
): Promise<Readonly<{groupId: string; duplicate: boolean; state: string; livemode: false}>>;

export function buildOrderGroupChildCheckout(
  env: Env, group: OrderGroup, child: OrderGroupChild,
  options: {title: string; origin: string; shipping?: unknown},
): Readonly<{
  stripeAccount: string;
  idempotencyKey: string;
  params: Readonly<Record<string, unknown>>;
}>;
