type Account = {
  id: string;
  country?: string | null;
  charges_enabled?: boolean;
  payouts_enabled?: boolean;
  details_submitted?: boolean;
  capabilities?: { transfers?: string };
  requirements?: { disabled_reason?: string | null; past_due?: string[] | null };
};
type BalanceSettings = {
  payments?: { payouts?: { schedule?: { interval?: string | null } | null } | null } | null;
};

export type PilotStripeReader = {
  platform(): Promise<Account>;
  connectedAccounts(): AsyncIterable<Account>;
  payoutSettings(destination: string): Promise<BalanceSettings>;
};

// A read-only recipient check for an explicitly chosen US seller. It is not
// permission to charge or release funds, nor evidence of platform approval.
export async function checkPilotStripeRecipient(reader: PilotStripeReader, expectedPlatform: string, seller: string) {
  if (!/^acct_[A-Za-z0-9]+$/.test(expectedPlatform) || !/^acct_[A-Za-z0-9]+$/.test(seller) ||
    seller === expectedPlatform) return 'invalid_candidate';
  const platform = await reader.platform();
  if (platform.id !== expectedPlatform || platform.country !== 'US' ||
    platform.charges_enabled !== true || platform.payouts_enabled !== true) return 'wrong_or_inactive_platform';
  for await (const account of reader.connectedAccounts()) {
    if (account.id !== seller) continue;
    if (account.country !== 'US') return 'recipient_outside_us';
    if (account.payouts_enabled !== true || account.details_submitted !== true ||
      account.capabilities?.transfers !== 'active' || account.requirements?.disabled_reason ||
      account.requirements?.past_due?.length) return 'recipient_not_ready';
    const settings = await reader.payoutSettings(account.id);
    return settings.payments?.payouts?.schedule?.interval === 'manual'
      ? 'recipient_verified'
      : 'manual_payout_schedule_unverified';
  }
  return 'recipient_not_connected';
}
