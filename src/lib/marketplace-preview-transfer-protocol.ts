import { createHash } from 'node:crypto';
import type Stripe from 'stripe';
import {
  previewChargeId, previewTransferGroup, stripeAccountId, validatePreviewAllocation,
  type PreviewAllocation, type PreviewLeg, type PreviewTransferRole,
} from './marketplace-preview-allocation';

export type PreviewStripe = Pick<Stripe, 'accounts' | 'v2' | 'charges' | 'paymentIntents' | 'transfers'>;
type PreviewEnvironment = Record<string, string | undefined>;

export function previewStripeConfig(env: PreviewEnvironment) {
  if (env.VERCEL_ENV !== 'preview' || env.MARKETPLACE_PREVIEW_TRANSFERS !== 'enabled') {
    throw new Error('Sandbox transfers are disabled');
  }
  const key = env.MARKETPLACE_PREVIEW_STRIPE_KEY?.trim();
  const platformAccount = env.MARKETPLACE_PREVIEW_STRIPE_PLATFORM?.trim();
  const destinations = (env.MARKETPLACE_PREVIEW_STRIPE_DESTINATIONS ?? '').split(',').map(value => value.trim());
  if (!key || !/^[rs]k_test_[A-Za-z0-9]{6,}$/.test(key) || !platformAccount || !stripeAccountId.test(platformAccount)
      || destinations.some(id => !stripeAccountId.test(id) || id === platformAccount)) {
    throw new Error('Sandbox transfer configuration is incomplete');
  }
  return { key, platformAccount, destinations };
}

export function previewAllocationDigest(allocation: PreviewAllocation) {
  return createHash('sha256').update(JSON.stringify(validatePreviewAllocation(allocation))).digest('hex');
}

function objectId(value: string | { id: string } | null): string | null {
  return typeof value === 'string' ? value : value?.id ?? null;
}

export async function assertPreviewPayment(
  stripe: PreviewStripe, platformAccount: string, orderId: string, chargeId: string, allocation: PreviewAllocation,
) {
  const group = previewTransferGroup(orderId);
  if (!previewChargeId.test(chargeId)) throw new Error('Invalid sandbox charge ID');
  const platform = await stripe.accounts.retrieve(null);
  if (platform.id !== platformAccount) throw new Error('Wrong sandbox platform account');

  const charge = await stripe.charges.retrieve(chargeId);
  const intentId = objectId(charge.payment_intent);
  if (charge.id !== chargeId || charge.livemode !== false || charge.status !== 'succeeded' ||
      charge.captured !== true || charge.paid !== true || charge.refunded !== false ||
      charge.amount_refunded !== 0 || charge.disputed !== false ||
      charge.currency !== 'usd' || charge.amount !== allocation.grossCents || charge.amount_captured !== allocation.grossCents ||
      !intentId || charge.transfer_group !== group || charge.transfer_data || charge.transfer || charge.source_transfer ||
      charge.application_fee || charge.application_fee_amount || charge.on_behalf_of) {
    throw new Error('Charge is not an eligible sandbox platform payment');
  }
  const intent = await stripe.paymentIntents.retrieve(intentId);
  if (intent.id !== intentId || intent.livemode !== false || intent.status !== 'succeeded' ||
      objectId(intent.latest_charge) !== chargeId || intent.transfer_group !== group ||
      intent.currency !== 'usd' || intent.amount !== allocation.grossCents || intent.amount_received !== allocation.grossCents ||
      intent.transfer_data || intent.application_fee_amount || intent.on_behalf_of ||
      intent.metadata.marketplace_preview_order_id !== orderId ||
      intent.metadata.marketplace_preview_split !== 'v1' ||
      intent.metadata.marketplace_preview_allocation !== previewAllocationDigest(allocation)) {
    throw new Error('Sandbox PaymentIntent does not match the pinned allocation');
  }
}

export async function assertPreviewDestinations(
  stripe: PreviewStripe, platformAccount: string, approvedIds: readonly string[], allocation: PreviewAllocation,
) {
  if (allocation.transfers.some(leg => leg.destination === platformAccount || !approvedIds.includes(leg.destination))) {
    throw new Error('A recipient is not approved for this sandbox');
  }
  const unique = new Set(allocation.transfers.map(leg => leg.destination));
  if (unique.size !== allocation.transfers.length) throw new Error('Sandbox destinations must be distinct');
  await Promise.all([...unique].map(async destination => {
    const account = await stripe.v2.core.accounts.retrieve(destination, { include: ['configuration.recipient'] });
    if (account.id !== destination || account.livemode !== false || account.closed ||
        account.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status !== 'active') {
      throw new Error('Sandbox recipient transfers are not active');
    }
  }));
}

// Stripe may prune keys after 24 hours. Stop before that boundary and reconcile unknown attempts manually.
const retryWindowMs = 22 * 60 * 60 * 1000;

export type PreviewTransferStore = {
  getReceipt(role: PreviewTransferRole): Promise<string | null>;
  registerAttempt(role: PreviewTransferRole): Promise<string>;
  recordReceipt(role: PreviewTransferRole, transferId: string): Promise<void>;
};

export async function executePreviewTransferLegs(args: {
  stripe: PreviewStripe;
  store: PreviewTransferStore;
  orderId: string;
  chargeId: string;
  allocation: PreviewAllocation;
  assertReady: () => Promise<void>;
  now?: () => number;
}) {
  const { stripe, store, orderId, chargeId, assertReady } = args;
  const allocation = validatePreviewAllocation(args.allocation);
  const transferGroup = previewTransferGroup(orderId);
  const results: Array<{ role: PreviewTransferRole; transferId: string }> = [];
  for (const leg of allocation.transfers) {
    if (leg.amountCents === 0) continue;
    const prior = await store.getReceipt(leg.role);
    if (prior) {
      results.push({ role: leg.role, transferId: prior });
      continue;
    }
    await assertReady();
    const firstAttempt = Date.parse(await store.registerAttempt(leg.role));
    const age = (args.now ?? Date.now)() - firstAttempt;
    if (!Number.isFinite(age) || age < -60_000 || age >= retryWindowMs) {
      throw new Error('Sandbox transfer attempt needs manual reconciliation');
    }
    const transfer = await stripe.transfers.create({
      amount: leg.amountCents,
      currency: 'usd',
      destination: leg.destination,
      source_transaction: chargeId,
      transfer_group: transferGroup,
      metadata: { marketplace_preview_order_id: orderId, marketplace_preview_role: leg.role },
    }, { idempotencyKey: transferGroup + '_' + leg.role });
    validatePreviewReceipt(transfer, leg, chargeId, transferGroup);
    await store.recordReceipt(leg.role, transfer.id);
    results.push({ role: leg.role, transferId: transfer.id });
  }
  return { transfers: results };
}

function validatePreviewReceipt(transfer: Stripe.Transfer, leg: PreviewLeg, chargeId: string, group: string) {
  if (!/^tr_[A-Za-z0-9]{3,64}$/.test(transfer.id) || transfer.livemode !== false ||
      transfer.amount !== leg.amountCents || transfer.currency !== 'usd' || transfer.transfer_group !== group ||
      objectId(transfer.source_transaction) !== chargeId || objectId(transfer.destination) !== leg.destination) {
    throw new Error('Unexpected sandbox transfer response');
  }
}
