// Order-group webhook fan-in prerequisites (integration continuation §4).
//
// One buyer group fans in from N seller accounts: each child is a direct
// charge, so its events arrive Connect-scoped with event.account set to that
// child's destination. This module maps a signature-verified event (the
// caller verifies the raw signature first, as in
// src/app/api/webhooks/stripe/route.ts) to exactly one child outcome, or
// refuses/ignores it. It performs no I/O itself; the gated writer call it
// returns is executed through an injected client.
//
// Hard rules, mirroring ordinary-buy-now-payments.ts attestation:
//   - test mode only: the order-group gate must be open and the event must
//     be livemode=false; a live event is hard-refused, never applied;
//   - allowlisted event types only, carrying the order-group flow metadata
//     (group id, child key, seller, destination) that must match a planned
//     child, on that child's own Stripe account;
//   - amounts must match the child exactly, and a succeeded PaymentIntent
//     must carry the per-child 7% application_fee_amount with no
//     transfer_data / on_behalf_of (direct charge, nothing transferred);
//   - idempotent by provider event id: a replayed event is a duplicate
//     no-op, and applyChildOutcome's rules still govern late/duplicate
//     outcomes (paid is terminal; late paid flags reconciliation);
//   - 'processing' maps to 'paying', never to paid: pending is not success.
import {
  ORDER_GROUP_FLOW,
  applyChildOutcome,
  assertOrderGroupInvariants,
  orderGroupCheckoutGate,
} from './order-group.mjs';
import {ORDER_GROUP_APPLY_OUTCOME_RPC} from './order-group-reservation.mjs';

export const ORDER_GROUP_WEBHOOK_EVENTS = Object.freeze([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'payment_intent.succeeded',
  'payment_intent.payment_failed',
  'payment_intent.processing',
  'payment_intent.canceled',
]);

const OUTCOME_BY_EVENT = Object.freeze({
  'checkout.session.completed': 'paid',
  'checkout.session.async_payment_succeeded': 'paid',
  'checkout.session.async_payment_failed': 'failed',
  'checkout.session.expired': 'expired',
  'payment_intent.succeeded': 'paid',
  'payment_intent.payment_failed': 'failed',
  'payment_intent.processing': 'paying',
  'payment_intent.canceled': 'cancelled',
});

function fail(message) {
  throw new Error(message);
}
function isRecord(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function idOf(value) {
  return typeof value === 'string' ? value : value?.id;
}

export function orderGroupChildMetadata(group, child) {
  return Object.freeze({
    soldkicks_flow: ORDER_GROUP_FLOW,
    soldkicks_order_group_id: group.groupId,
    soldkicks_child_key: child.childKey,
    soldkicks_seller: child.sellerId,
    soldkicks_destination: child.destination,
  });
}

function refused(reason) {
  return Object.freeze({disposition: 'refused', reason});
}
function ignored(reason) {
  return Object.freeze({disposition: 'ignored', reason});
}

// Classify one signature-verified event against a planned group. Returns
// {disposition:'apply', childKey, outcome, providerEventId, evidence} or a
// refused/ignored verdict with a named reason; never throws on bad events.
export function classifyOrderGroupWebhookEvent(env, group, event) {
  const gate = orderGroupCheckoutGate(env ?? {});
  if (!gate.open) return refused(`gate_closed:${gate.reasons.join(',')}`);
  assertOrderGroupInvariants(group);
  if (!isRecord(event) || typeof event.id !== 'string' || !/^evt_[A-Za-z0-9]+$/.test(event.id)) {
    return refused('invalid_event_id');
  }
  if (event.livemode !== false) return refused('livemode_not_authorized');
  if (!ORDER_GROUP_WEBHOOK_EVENTS.includes(event.type)) return ignored('event_type_not_allowlisted');
  const object = event.data?.object;
  if (!isRecord(object)) return refused('invalid_event_object');
  if (object.livemode !== false) return refused('livemode_not_authorized');

  const metadata = isRecord(object.metadata) ? object.metadata : {};
  if (metadata.soldkicks_flow !== ORDER_GROUP_FLOW) return ignored('not_order_group_flow');
  if (metadata.soldkicks_order_group_id !== group.groupId) return refused('group_mismatch');
  const child = group.children.find((candidate) => candidate.childKey === metadata.soldkicks_child_key);
  if (!child) return refused('unknown_child');
  if (metadata.soldkicks_seller !== child.sellerId ||
      metadata.soldkicks_destination !== child.destination) {
    return refused('child_metadata_mismatch');
  }
  // Direct charge: the event must arrive on the child's own account.
  if (event.account !== child.destination) return refused('account_mismatch');
  if (child.nyExcluded || child.status === 'blocked_ny') return refused('child_blocked_ny');

  const outcome = OUTCOME_BY_EVENT[event.type];
  const evidence = {checkoutSessionId: null, paymentIntentId: null, chargeId: null};

  if (event.type.startsWith('checkout.session.')) {
    if (typeof object.id !== 'string' || !object.id.startsWith('cs_test_')) {
      return refused('session_not_test_mode');
    }
    if (object.mode !== 'payment' || object.currency !== 'usd' ||
        object.amount_total !== child.totalCents ||
        object.client_reference_id !== child.childKey) {
      return refused('session_mismatch');
    }
    if (outcome === 'paid' && (object.status !== 'complete' || object.payment_status !== 'paid')) {
      return refused('session_not_paid');
    }
    evidence.checkoutSessionId = object.id;
    const intentId = idOf(object.payment_intent);
    if (intentId != null) {
      if (!/^pi_[A-Za-z0-9]+$/.test(intentId)) return refused('invalid_payment_intent');
      evidence.paymentIntentId = intentId;
    }
  } else {
    if (typeof object.id !== 'string' || !/^pi_[A-Za-z0-9]+$/.test(object.id)) {
      return refused('invalid_payment_intent');
    }
    if (object.currency !== 'usd' || object.amount !== child.totalCents) {
      return refused('intent_mismatch');
    }
    // Direct-charge shape: per-child 7% application fee, nothing transferred.
    if (object.application_fee_amount !== child.feeCents ||
        object.transfer_data != null || object.on_behalf_of != null) {
      return refused('intent_not_direct_charge');
    }
    if (outcome === 'paid' &&
        (object.status !== 'succeeded' || object.amount_received !== child.totalCents)) {
      return refused('intent_not_succeeded');
    }
    if (outcome === 'paying' && object.status !== 'processing') {
      return refused('intent_not_processing');
    }
    evidence.paymentIntentId = object.id;
    const chargeId = idOf(object.latest_charge);
    if (chargeId != null) {
      if (!/^ch_[A-Za-z0-9]+$/.test(chargeId)) return refused('invalid_charge');
      evidence.chargeId = chargeId;
    }
  }

  return Object.freeze({
    disposition: 'apply',
    childKey: child.childKey,
    sellerId: child.sellerId,
    outcome,
    providerEventId: event.id,
    evidence: Object.freeze(evidence),
  });
}

// Fan-in state: the group plus every provider event id already consumed.
// Immutable; a replayed event id short-circuits before any re-application.
export function createOrderGroupWebhookState(group) {
  assertOrderGroupInvariants(group);
  return Object.freeze({group, seenEventIds: Object.freeze([])});
}

// Gated writer call for the (unapplied) apply-outcome RPC candidate. The
// provider event id rides along so the SQL unique constraint is the durable
// idempotency fence behind this in-memory one.
export function buildOrderGroupOutcomeRpc(env, group, classified, result) {
  const gate = orderGroupCheckoutGate(env ?? {});
  if (!gate.open) fail(`Order group checkout is closed: ${gate.reasons.join(', ')}`);
  if (classified?.disposition !== 'apply') fail('Only an applicable event can be written');
  return Object.freeze({
    rpc: ORDER_GROUP_APPLY_OUTCOME_RPC,
    args: Object.freeze({
      p_group_id: group.groupId,
      p_child_key: classified.childKey,
      p_seller_id: classified.sellerId,
      p_outcome: result.needsReconciliation ? 'reconciliation_required' : classified.outcome,
      p_provider_event_id: classified.providerEventId,
      p_checkout_session_id: classified.evidence.checkoutSessionId,
      p_payment_intent_id: classified.evidence.paymentIntentId,
      p_charge_id: classified.evidence.chargeId,
      p_livemode: false,
    }),
  });
}

// Apply one event to the fan-in state. Returns the next state, the
// disposition, and (only when a write is warranted) the gated RPC call a
// caller persists. Duplicates, ignored, and refused events write nothing.
export function applyOrderGroupWebhook(state, env, event, now) {
  if (!isRecord(state) || !Array.isArray(state.seenEventIds)) fail('Invalid webhook state');
  if (!Number.isSafeInteger(now) || now <= 0) fail('Invalid webhook time');
  const unchanged = (extra) => Object.freeze({
    state, applied: false, duplicate: false, needsReconciliation: false, rpcCall: null, ...extra,
  });
  if (isRecord(event) && typeof event.id === 'string' && state.seenEventIds.includes(event.id)) {
    return unchanged({disposition: 'duplicate', duplicate: true, reason: 'provider_event_replay'});
  }
  const classified = classifyOrderGroupWebhookEvent(env, state.group, event);
  if (classified.disposition !== 'apply') {
    return unchanged({disposition: classified.disposition, reason: classified.reason});
  }
  const result = applyChildOutcome(state.group, classified.childKey, classified.outcome, now);
  const nextState = Object.freeze({
    group: result.group,
    seenEventIds: Object.freeze([...state.seenEventIds, classified.providerEventId]),
  });
  const writeWarranted = result.applied || result.needsReconciliation;
  return Object.freeze({
    state: nextState,
    disposition: result.needsReconciliation ? 'reconciliation' : 'applied',
    reason: null,
    applied: result.applied,
    duplicate: result.duplicate,
    needsReconciliation: result.needsReconciliation,
    childKey: classified.childKey,
    outcome: classified.outcome,
    rpcCall: writeWarranted
      ? buildOrderGroupOutcomeRpc(env, state.group, classified, result)
      : null,
  });
}

// Execute a writer call through an injected Supabase-like client, re-checking
// the gate first so a closed gate performs no I/O.
export async function executeOrderGroupOutcomeWrite(client, env, rpcCall) {
  const gate = orderGroupCheckoutGate(env ?? {});
  if (!gate.open) fail(`Order group checkout is closed: ${gate.reasons.join(', ')}`);
  if (!isRecord(rpcCall) || rpcCall.rpc !== ORDER_GROUP_APPLY_OUTCOME_RPC) {
    fail('Invalid order group outcome call');
  }
  if (!client || typeof client.rpc !== 'function') fail('Invalid webhook writer client');
  const {data, error} = await client.rpc(rpcCall.rpc, rpcCall.args);
  if (error) throw error instanceof Error ? error : new Error(String(error.message ?? error));
  if (!isRecord(data) || data.group_id !== rpcCall.args.p_group_id || data.livemode !== false) {
    fail('Outcome RPC returned an unexpected result');
  }
  return Object.freeze({
    groupId: data.group_id,
    applied: data.applied === true,
    duplicate: data.duplicate === true,
    needsReconciliation: data.needs_reconciliation === true,
    state: data.state,
    livemode: false,
  });
}
