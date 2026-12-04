export type PreviewSaleKind = 'regular' | 'supplier_direct' | 'supplier_hosted';
export type PreviewTransferRole = 'seller' | 'supplier' | 'host';
export type PreviewLeg = { role: PreviewTransferRole; destination: string; amountCents: number };
export type PreviewAllocation = {
  kind: PreviewSaleKind;
  grossCents: number;
  feeCents: number;
  transfers: PreviewLeg[];
};

export const stripeAccountId = /^acct_[A-Za-z0-9]{3,64}$/;
export const previewOrderId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const previewChargeId = /^ch_[A-Za-z0-9]{3,64}$/;

export function previewTransferGroup(orderId: string) {
  if (!previewOrderId.test(orderId)) throw new Error('Invalid preview order ID');
  return 'soldkicks_preview_v1_' + orderId.toLowerCase();
}

export function quotePreviewAllocation(input: {
  kind: PreviewSaleKind;
  grossCents: number;
  sellerDestination?: string;
  supplierDestination?: string;
  hostDestination?: string;
  wholesaleCents?: number;
}): PreviewAllocation {
  const { kind, grossCents } = input;
  // Stripe USD supports up to eight digits. Half-cent rounding is deterministic.
  if (!Number.isSafeInteger(grossCents) || grossCents < 50 || grossCents > 99_999_999) {
    throw new Error('Invalid preview gross amount');
  }
  const feeCents = Math.floor((grossCents * 7 + 50) / 100);
  const net = grossCents - feeCents;
  const leg = (role: PreviewTransferRole, destination: string | undefined, amountCents: number): PreviewLeg => {
    if (!destination || !stripeAccountId.test(destination)) throw new Error('Missing or invalid preview destination');
    return { role, destination, amountCents };
  };
  if (kind === 'regular') return { kind, grossCents, feeCents, transfers: [leg('seller', input.sellerDestination, net)] };
  if (kind === 'supplier_direct') return { kind, grossCents, feeCents, transfers: [leg('supplier', input.supplierDestination, net)] };
  if (kind !== 'supplier_hosted') throw new Error('Unsupported preview sale kind');
  const wholesale = input.wholesaleCents ?? 0;
  if (!Number.isSafeInteger(wholesale) || wholesale < 1) throw new Error('Invalid wholesale amount');
  if (wholesale > net) throw new Error('Price does not cover the supplier cost after the 7% fee');
  const supplier = leg('supplier', input.supplierDestination, wholesale);
  const host = leg('host', input.hostDestination, net - wholesale);
  if (supplier.destination === host.destination) throw new Error('Supplier and host must be different accounts');
  // Preserve the host relationship in the snapshot even at break-even; no $0 transfer is sent.
  return { kind, grossCents, feeCents, transfers: [supplier, host] };
}

export function validatePreviewAllocation(value: PreviewAllocation): PreviewAllocation {
  const normalized = quotePreviewAllocation({
    kind: value.kind,
    grossCents: value.grossCents,
    sellerDestination: value.transfers.find(leg => leg.role === 'seller')?.destination,
    supplierDestination: value.transfers.find(leg => leg.role === 'supplier')?.destination,
    hostDestination: value.transfers.find(leg => leg.role === 'host')?.destination,
    wholesaleCents: value.transfers.find(leg => leg.role === 'supplier')?.amountCents,
  });
  if (normalized.feeCents !== value.feeCents || normalized.transfers.length !== value.transfers.length ||
      normalized.transfers.some((leg, index) => {
        const saved = value.transfers[index];
        return leg.role !== saved.role || leg.amountCents !== saved.amountCents || leg.destination !== saved.destination;
      })) throw new Error('Preview allocation is inconsistent');
  return normalized;
}
