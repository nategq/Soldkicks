import type {OrderGroup, OrderGroupChild, OrderGroupChildOutcome} from './order-group.mjs';

type Env = Record<string, string | undefined>;

export const ORDER_GROUP_WEBHOOK_EVENTS: ReadonlyArray<string>;

export type OrderGroupWebhookClassification =
  | Readonly<{disposition: 'refused' | 'ignored'; reason: string}>
  | Readonly<{
      disposition: 'apply';
      childKey: string;
      sellerId: string;
      outcome: OrderGroupChildOutcome;
      providerEventId: string;
      evidence: Readonly<{
        checkoutSessionId: string | null;
        paymentIntentId: string | null;
        chargeId: string | null;
      }>;
    }>;

export type OrderGroupWebhookState = Readonly<{
  group: OrderGroup;
  seenEventIds: ReadonlyArray<string>;
}>;

export type OrderGroupOutcomeRpcCall = Readonly<{
  rpc: string;
  args: Readonly<Record<string, unknown>>;
}>;

export function orderGroupChildMetadata(
  group: OrderGroup, child: OrderGroupChild,
): Readonly<Record<string, string>>;
export function classifyOrderGroupWebhookEvent(
  env: Env, group: OrderGroup, event: unknown,
): OrderGroupWebhookClassification;
export function createOrderGroupWebhookState(group: OrderGroup): OrderGroupWebhookState;
export function buildOrderGroupOutcomeRpc(
  env: Env, group: OrderGroup,
  classified: Extract<OrderGroupWebhookClassification, {disposition: 'apply'}>,
  result: {needsReconciliation: boolean},
): OrderGroupOutcomeRpcCall;
export function applyOrderGroupWebhook(
  state: OrderGroupWebhookState, env: Env, event: unknown, now: number,
): Readonly<{
  state: OrderGroupWebhookState;
  disposition: string;
  reason: string | null;
  applied: boolean;
  duplicate: boolean;
  needsReconciliation: boolean;
  childKey?: string;
  outcome?: OrderGroupChildOutcome;
  rpcCall: OrderGroupOutcomeRpcCall | null;
}>;
export function executeOrderGroupOutcomeWrite(
  client: {rpc: (name: string, args: unknown) => Promise<{data: unknown; error: unknown}>},
  env: Env, rpcCall: OrderGroupOutcomeRpcCall,
): Promise<Readonly<{
  groupId: string; applied: boolean; duplicate: boolean;
  needsReconciliation: boolean; state: string; livemode: false;
}>>;
