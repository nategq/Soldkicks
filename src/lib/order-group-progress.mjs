// Order-group partial-failure progress logic (integration continuation §4).
//
// Pure view model over a planned/applied order group. Honesty rules match
// the buyer disclosure and the marketplace payment-status policy:
//   - the separate-payments disclosure is carried verbatim, never softened;
//   - 'paying' (processing) is labelled as not-yet-confirmed, never as paid;
//   - a failed child says "not charged" and is retryable only inside the
//     reservation TTL; a paid sibling stays paid when another child fails;
//   - progress counts payments, and remaining cents count only children the
//     buyer can still actually pay (not blocked/expired/cancelled).
import {
  formatCents,
  isReservationExpired,
  nextPayableChild,
  reservationRemainingMs,
} from './order-group.mjs';

const CHILD_COPY = Object.freeze({
  reserved: Object.freeze({
    label: 'Awaiting payment',
    detail: 'Not charged yet. This seller order is reserved for you until the reservation expires.',
  }),
  paying: Object.freeze({
    label: 'Payment processing',
    detail: 'Not confirmed yet — this is not a successful payment until it completes.',
  }),
  paid: Object.freeze({
    label: 'Paid',
    detail: 'Payment confirmed. This seller order will ship.',
  }),
  failed: Object.freeze({
    label: 'Payment failed',
    detail: 'Not charged. You can retry this seller order while its reservation is still valid.',
  }),
  expired: Object.freeze({
    label: 'Reservation expired',
    detail: 'Not charged. The reservation for this seller order has expired.',
  }),
  cancelled: Object.freeze({
    label: 'Cancelled',
    detail: 'Not charged. This seller order was cancelled.',
  }),
  blocked_ny: Object.freeze({
    label: 'Blocked',
    detail: 'Not charged. Delivery to New York is not available for this order.',
  }),
});

function fail(message) {
  throw new Error(message);
}

export function orderGroupProgress(group, now) {
  if (!group || !Array.isArray(group.children) || group.children.length === 0) {
    fail('Invalid order group');
  }
  if (!Number.isSafeInteger(now) || now <= 0) fail('Invalid progress time');
  const expired = isReservationExpired(group, now);
  const next = nextPayableChild(group, now);

  const rows = group.children.map((child) => {
    const copy = CHILD_COPY[child.status];
    if (!copy) fail(`Invalid child status: ${child.status}`);
    // A reserved/failed child past the TTL reads as expired even before a
    // sweep writes it, so the buyer is never told to pay a dead reservation.
    const lapsed = expired && ['reserved', 'failed'].includes(child.status);
    const status = lapsed ? 'expired' : child.status;
    const shown = CHILD_COPY[status];
    return Object.freeze({
      childKey: child.childKey,
      index: child.index,
      sellerId: child.sellerId,
      status,
      label: shown.label,
      detail: shown.detail,
      totalCents: child.totalCents,
      totalLabel: formatCents(child.totalCents),
      feeCents: child.feeCents,
      itemCount: child.items.length,
      isNext: next?.childKey === child.childKey,
      retryable: status === 'failed' && !expired,
      payable: !expired && ['reserved', 'failed'].includes(child.status),
    });
  });

  const count = (status) => rows.filter((row) => row.status === status).length;
  const paid = count('paid');
  const failed = count('failed');
  const pending = count('reserved') + count('paying');
  const unpaidTerminal = count('expired') + count('cancelled') + count('blocked_ny');
  const paidCents = rows.filter((row) => row.status === 'paid')
    .reduce((sum, row) => sum + row.totalCents, 0);
  const remainingCents = rows.filter((row) => row.payable)
    .reduce((sum, row) => sum + row.totalCents, 0);
  const paymentCount = group.paymentCount;
  const partialFailure = paid > 0 && (failed > 0 || unpaidTerminal > 0) && paid < rows.length;

  let headline;
  if (paid === rows.length) {
    headline = rows.length === 1 ? 'Payment complete' : `All ${rows.length} payments complete`;
  } else if (partialFailure) {
    headline = `${paid} of ${paymentCount} payments complete — one or more seller orders still need attention`;
  } else if (paid > 0) {
    headline = `${paid} of ${paymentCount} payments complete`;
  } else if (pending > 0 && !expired) {
    headline = paymentCount === 1
      ? '1 payment to make'
      : `${paymentCount} separate payments to make — one to each seller`;
  } else if (failed > 0) {
    headline = 'Payment failed — nothing was charged';
  } else {
    headline = 'Nothing was charged';
  }

  return Object.freeze({
    groupId: group.groupId,
    state: group.state,
    headline,
    // Preserved verbatim from planning: N separate payments, partial
    // success stays paid. The progress page never rewrites this promise.
    disclosure: group.disclosure,
    paymentCount,
    childCount: rows.length,
    paidCount: paid,
    failedCount: failed,
    pendingCount: pending,
    blockedCount: count('blocked_ny'),
    percentPaid: paymentCount === 0 ? 0 : Math.round((paid / paymentCount) * 100),
    paidCents,
    paidLabel: formatCents(paidCents),
    remainingCents,
    remainingLabel: formatCents(remainingCents),
    totalCents: group.totalCents,
    totalLabel: formatCents(group.totalCents),
    partialFailure,
    reservationExpired: expired,
    reservationRemainingMs: reservationRemainingMs(group, now),
    nextChildKey: next?.childKey ?? null,
    rows: Object.freeze(rows),
  });
}
