import type {OrderGroup, OrderGroupChildState, OrderGroupState} from './order-group.mjs';

export type OrderGroupProgressRow = Readonly<{
  childKey: string;
  index: number;
  sellerId: string;
  status: OrderGroupChildState;
  label: string;
  detail: string;
  totalCents: number;
  totalLabel: string;
  feeCents: number;
  itemCount: number;
  isNext: boolean;
  retryable: boolean;
  payable: boolean;
}>;

export type OrderGroupProgress = Readonly<{
  groupId: string;
  state: OrderGroupState;
  headline: string;
  disclosure: string;
  paymentCount: number;
  childCount: number;
  paidCount: number;
  failedCount: number;
  pendingCount: number;
  blockedCount: number;
  percentPaid: number;
  paidCents: number;
  paidLabel: string;
  remainingCents: number;
  remainingLabel: string;
  totalCents: number;
  totalLabel: string;
  partialFailure: boolean;
  reservationExpired: boolean;
  reservationRemainingMs: number;
  nextChildKey: string | null;
  rows: ReadonlyArray<OrderGroupProgressRow>;
}>;

export function orderGroupProgress(group: OrderGroup, now: number): OrderGroupProgress;
