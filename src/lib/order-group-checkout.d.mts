import type {OrderGroup, OrderGroupShipTo} from './order-group.mjs';

export class OrderGroupCheckoutError extends Error {
  status: number;
  groupId?: string;
  retryable?: boolean;
  disclosure?: string;
  constructor(message: string, status?: number, extra?: Record<string, unknown>);
}

export type OrderGroupCheckoutItemRow = {
  listingId: string;
  sellerId: string;
  destination: string | null;
  unitPriceCents: number;
  title: string;
  available: boolean;
};

export function runOrderGroupCheckout(input: {
  env: Record<string, string | undefined>;
  buyerId: string;
  input: unknown;
  now: number;
  origin: string;
  loadItems: (listingIds: string[]) => Promise<OrderGroupCheckoutItemRow[]>;
  reserve: (group: OrderGroup, shipTo: OrderGroupShipTo) => Promise<{duplicate?: boolean}>;
  createSession: (checkout: {
    stripeAccount: string;
    idempotencyKey: string;
    params: Record<string, unknown>;
  }) => Promise<{url: string | null}>;
}): Promise<Readonly<{
  groupId: string;
  duplicate: boolean;
  livemode: false;
  disclosure: string;
  paymentCount: number;
  totalCents: number;
  expiresAt: number;
  checkout: Readonly<{childKey: string; sellerId: string; totalCents: number; url: string}>;
  children: ReadonlyArray<Readonly<{
    childKey: string; sellerId: string; status: string; totalCents: number; feeCents: number;
  }>>;
}>>;
