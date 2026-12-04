import 'server-only';

import Stripe from 'stripe';
import { admin } from './server';
import { previewTransferGroup, validatePreviewAllocation, type PreviewAllocation } from './marketplace-preview-allocation';
import {
  assertPreviewDestinations, assertPreviewPayment, executePreviewTransferLegs, previewStripeConfig,
  type PreviewTransferStore,
} from './marketplace-preview-transfer-protocol';

export { previewAllocationDigest } from './marketplace-preview-transfer-protocol';

export function marketplacePreviewStripe() {
  const { key, platformAccount, destinations } = previewStripeConfig(process.env);
  const stripe = new Stripe(key, { maxNetworkRetries: 1, timeout: 15_000 });
  return { stripe, platformAccount, destinations };
}

/**
 * Internal fixture/provisioning only. Caller must source allocations from trusted
 * order economics and approved seller/supplier records, never from a buyer request.
 * Existing checkout and webhook paths deliberately do not call this.
 */
export async function recordPreviewAllocation(orderId: string, chargeId: string, snapshot: PreviewAllocation) {
  const { stripe, platformAccount, destinations } = marketplacePreviewStripe();
  const allocation = validatePreviewAllocation(snapshot);
  previewTransferGroup(orderId);
  orderId = orderId.toLowerCase();
  await assertPreviewPayment(stripe, platformAccount, orderId, chargeId, allocation);
  await assertPreviewDestinations(stripe, platformAccount, destinations, allocation);
  const db = admin();
  const { error } = await db.from('marketplace_preview_allocations').insert({
    order_id: orderId, charge_id: chargeId, platform_account: platformAccount, snapshot: allocation,
  });
  if (!error) return;
  if (error.code === '23505') {
    const previous = await db.from('marketplace_preview_allocations')
      .select('charge_id,platform_account,snapshot').eq('order_id', orderId).maybeSingle();
    if (!previous.error && previous.data?.charge_id === chargeId &&
        previous.data.platform_account === platformAccount &&
        JSON.stringify(validatePreviewAllocation(previous.data.snapshot)) === JSON.stringify(allocation)) return;
  }
  throw new Error('Sandbox allocation could not be pinned');
}

/**
 * Only invoke in the authenticated sandbox worker, with its fail-closed carrier,
 * order, and payout-schedule guard. No branded checkout or webhook invokes this.
 */
export async function releasePreviewTransfers(
  orderId: string,
  assertReleaseReady: (orderId: string, chargeId: string) => Promise<void>,
) {
  const { stripe, platformAccount, destinations } = marketplacePreviewStripe();
  previewTransferGroup(orderId);
  orderId = orderId.toLowerCase();
  const db = admin();
  const { data, error } = await db.from('marketplace_preview_allocations')
    .select('charge_id,platform_account,snapshot').eq('order_id', orderId).maybeSingle();
  if (error || !data || data.platform_account !== platformAccount) throw new Error('No matching sandbox allocation');
  const allocation = validatePreviewAllocation(data.snapshot);
  const chargeId = data.charge_id as string;
  const store: PreviewTransferStore = {
    async getReceipt(role) {
      const { data, error } = await db.from('marketplace_preview_transfer_receipts').select('stripe_transfer_id')
        .eq('order_id', orderId).eq('role', role).maybeSingle();
      if (error) throw new Error('Sandbox transfer receipt could not be read');
      return data?.stripe_transfer_id ?? null;
    },
    async registerAttempt(role) {
      const { error } = await db.from('marketplace_preview_transfer_attempts').insert({ order_id: orderId, role });
      if (error && error.code !== '23505') throw new Error('Sandbox transfer attempt could not be registered');
      const read = await db.from('marketplace_preview_transfer_attempts').select('created_at')
        .eq('order_id', orderId).eq('role', role).single();
      if (read.error || !read.data?.created_at) throw new Error('Sandbox transfer attempt could not be read');
      return read.data.created_at;
    },
    async recordReceipt(role, transferId) {
      const { error } = await db.from('marketplace_preview_transfer_receipts').insert({
        order_id: orderId, role, stripe_transfer_id: transferId,
      });
      if (!error) return;
      if (error.code === '23505' && await store.getReceipt(role) === transferId) return;
      throw new Error('Sandbox transfer receipt could not be recorded');
    },
  };
  return executePreviewTransferLegs({
    stripe, store, orderId, chargeId, allocation,
    assertReady: async () => {
      await assertReleaseReady(orderId, chargeId);
      await assertPreviewPayment(stripe, platformAccount, orderId, chargeId, allocation);
      await assertPreviewDestinations(stripe, platformAccount, destinations, allocation);
    },
  });
}
