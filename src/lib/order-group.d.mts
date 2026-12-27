type Env = Record<string, string | undefined>;

export type OrderGroupState = 'paying' | 'partially_paid' | 'complete' | 'expired' | 'cancelled';
export type OrderGroupChildState =
  | 'reserved' | 'paying' | 'paid' | 'failed' | 'expired' | 'cancelled' | 'blocked_ny';
export type OrderGroupChildOutcome = 'paying' | 'paid' | 'failed' | 'expired' | 'cancelled';

export type OrderGroupShipTo = {
  name?: string;
  address: {line1?: string; line2?: string; city?: string; state: string; postal_code: string; country: string};
};

export type OrderGroupItemInput = {
  listingId: string;
  sellerId: string;
  destination: string;
  unitPriceCents: number;
  quantity: number;
};

export type OrderGroupChild = Readonly<{
  childKey: string;
  index: number;
  sellerId: string;
  destination: string;
  items: ReadonlyArray<Readonly<{
    listingId: string; quantity: number; unitPriceCents: number; lineCents: number;
  }>>;
  merchandiseCents: number;
  shippingCents: number;
  taxCents: number;
  totalCents: number;
  feeCents: number;
  feeBps: number;
  sellerNetBeforeProcessingCents: number;
  directCharge: Readonly<{
    chargeType: 'direct';
    stripeAccount: string;
    applicationFeeAmount: number;
    transferData: null;
    onBehalfOf: null;
  }>;
  nyExcluded: boolean;
  nyExclusionReason: string | null;
  status: OrderGroupChildState;
  digest: string;
  idempotencyKey: string;
  expiresAt: number;
}>;

export type OrderGroup = Readonly<{
  groupId: string;
  buyerId: string;
  flow: string;
  livemode: false;
  currency: 'usd';
  children: ReadonlyArray<OrderGroupChild>;
  childCount: number;
  paymentCount: number;
  merchandiseCents: number;
  feeCents: number;
  totalCents: number;
  createdAt: number;
  expiresAt: number;
  ttlMs: number;
  state: OrderGroupState;
  disclosure: string;
}>;

export const ORDER_GROUP_FLOW: string;
export const ORDER_GROUP_FEE_BPS: number;
export const ORDER_GROUP_RESERVATION_TTL_MS: number;
export const ORDER_GROUP_MIN_TTL_MS: number;
export const ORDER_GROUP_MAX_TTL_MS: number;
export const ORDER_GROUP_MAX_ITEMS: number;
export const ORDER_GROUP_MAX_CHILDREN: number;
export const ORDER_GROUP_MAX_CHILD_CENTS: number;
export const ORDER_GROUP_STATES: ReadonlyArray<OrderGroupState>;
export const ORDER_GROUP_CHILD_STATES: ReadonlyArray<OrderGroupChildState>;

export function orderGroupFeeCents(merchandiseCents: number): number;
export function formatCents(cents: number): string;
export function orderGroupCheckoutGate(env?: Env): Readonly<{
  open: boolean; mode: 'test' | 'closed'; livemode: false; reasons: ReadonlyArray<string>;
}>;
export function orderGroupNyExclusion(shipTo: unknown): Readonly<{
  excluded: boolean; reason: string | null;
}>;
export function orderGroupChildIdempotencyKey(child: {sellerId: string; digest: string}): string;
export function planOrderGroup(input: {
  groupId: string;
  buyerId: string;
  items: OrderGroupItemInput[];
  shipTo: OrderGroupShipTo;
  now: number;
  ttlMs?: number;
}): OrderGroup;
export function orderGroupDisclosure(group: {paymentCount: number; totalCents: number}): string;
export function deriveOrderGroupState(
  children: ReadonlyArray<{status: OrderGroupChildState}>, now?: number, expiresAt?: number,
): OrderGroupState;
export function isReservationExpired(group: {expiresAt: number}, now: number): boolean;
export function reservationRemainingMs(group: {expiresAt: number}, now: number): number;
export function nextPayableChild(group: OrderGroup, now: number): OrderGroupChild | null;
export function applyChildOutcome(
  group: OrderGroup, childKey: string, outcome: OrderGroupChildOutcome, now: number,
): Readonly<{
  group: OrderGroup; applied: boolean; duplicate: boolean; needsReconciliation: boolean;
}>;
export function closeOrderGroup(group: OrderGroup, action: 'expire' | 'cancel', now: number): OrderGroup;
export function assertOrderGroupInvariants(group: OrderGroup): true;
