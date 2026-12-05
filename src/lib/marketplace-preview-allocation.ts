import { quoteSellerFees } from './seller-fees';

export type PreviewSaleKind = 'regular' | 'supplier_direct' | 'supplier_hosted';
export type PreviewTransferRole = 'seller' | 'supplier' | 'host';
export type PreviewLeg = { role: PreviewTransferRole; destination: string; amountCents: number };
export type PreviewAllocation = {
  kind: PreviewSaleKind;
  grossCents: number;
  feeCents: number;
  transfers: PreviewLeg[];
  pricingVersion?: 'seller-fees-v2' | 'seller-fees-v3';
  estimatedProcessingCents?: number;
};

export const stripeAccountId = /^acct_[A-Za-z0-9]{3,64}$/;
export const previewOrderId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const previewChargeId = /^ch_[A-Za-z0-9]{3,64}$/;

export function previewTransferGroup(orderId: string) {
  if (!previewOrderId.test(orderId)) throw new Error('Invalid preview order ID');
  return 'soldkicks_preview_v1_' + orderId.toLowerCase();
}

type PreviewQuoteInput = {
  kind: PreviewSaleKind;
  grossCents: number;
  sellerDestination?: string;
  supplierDestination?: string;
  hostDestination?: string;
  wholesaleCents?: number;
};

export function quotePreviewAllocation(input: PreviewQuoteInput): PreviewAllocation {
  return calculatePreviewAllocation(input, 'seller-fees-v3');
}

function calculatePreviewAllocation(input: PreviewQuoteInput, pricingVersion: PreviewAllocation['pricingVersion']): PreviewAllocation {
  const { kind, grossCents } = input;
  // Stripe USD supports up to eight digits. Half-cent rounding is deterministic.
  if (!Number.isSafeInteger(grossCents) || grossCents < 50 || grossCents > 99_999_999) {
    throw new Error('Invalid preview gross amount');
  }
  const quote = quoteSellerFees(grossCents);
  const legacy = pricingVersion === undefined;
  const feeCents = legacy ? Math.floor((grossCents * 7 + 50) / 100)
    : pricingVersion === 'seller-fees-v2' ? Math.floor((grossCents * 590 + 5_000) / 10_000) : quote.platformFeeCents;
  const net = grossCents - feeCents - (legacy ? 0 : quote.estimatedProcessingCents);
  // Keep legacy serialization exactly byte-identical for the existing Stripe metadata digest.
  const version = legacy ? {} : { pricingVersion, estimatedProcessingCents: quote.estimatedProcessingCents };
  const leg = (role: PreviewTransferRole, destination: string | undefined, amountCents: number): PreviewLeg => {
    if (!destination || !stripeAccountId.test(destination)) throw new Error('Missing or invalid preview destination');
    return { role, destination, amountCents };
  };
  if (kind === 'regular') return { kind, grossCents, feeCents, transfers: [leg('seller', input.sellerDestination, net)], ...version };
  if (kind === 'supplier_direct') return { kind, grossCents, feeCents, transfers: [leg('supplier', input.supplierDestination, net)], ...version };
  if (kind !== 'supplier_hosted') throw new Error('Unsupported preview sale kind');
  const wholesale = input.wholesaleCents ?? 0;
  if (!Number.isSafeInteger(wholesale) || wholesale < 1) throw new Error('Invalid wholesale amount');
  if (wholesale > net) throw new Error('Price does not cover the supplier cost after platform fees and estimated processing');
  const supplier = leg('supplier', input.supplierDestination, wholesale);
  const host = leg('host', input.hostDestination, net - wholesale);
  if (supplier.destination === host.destination) throw new Error('Supplier and host must be different accounts');
  // Preserve the host relationship in the snapshot even at break-even; no $0 transfer is sent.
  return { kind, grossCents, feeCents, transfers: [supplier, host], ...version };
}

export function validatePreviewAllocation(value: PreviewAllocation): PreviewAllocation {
  if (value.pricingVersion !== undefined && value.pricingVersion !== 'seller-fees-v2' && value.pricingVersion !== 'seller-fees-v3') throw new Error('Unknown pricing version');
  const normalized = calculatePreviewAllocation({
    kind: value.kind,
    grossCents: value.grossCents,
    sellerDestination: value.transfers.find(leg => leg.role === 'seller')?.destination,
    supplierDestination: value.transfers.find(leg => leg.role === 'supplier')?.destination,
    hostDestination: value.transfers.find(leg => leg.role === 'host')?.destination,
    wholesaleCents: value.transfers.find(leg => leg.role === 'supplier')?.amountCents,
  }, value.pricingVersion);
  if (normalized.estimatedProcessingCents !== value.estimatedProcessingCents ||
      normalized.feeCents !== value.feeCents || normalized.transfers.length !== value.transfers.length ||
      normalized.transfers.some((leg, index) => {
        const saved = value.transfers[index];
        return leg.role !== saved.role || leg.amountCents !== saved.amountCents || leg.destination !== saved.destination;
      })) throw new Error('Preview allocation is inconsistent');
  return normalized;
}
