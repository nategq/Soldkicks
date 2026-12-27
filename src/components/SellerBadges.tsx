// Trust badges rendered only from SoldKicks' own verified data.
// Pass a flag only when the underlying record proves it (for example
// marketplace_profiles.seller_verified); never infer a badge client-side.
export type SellerBadgeKind = 'verified-seller' | 'official';

const labels: Record<SellerBadgeKind, string> = {
  'verified-seller': 'Verified seller',
  official: 'Official SoldKicks',
};

export default function SellerBadges({badges}: {badges: SellerBadgeKind[]}) {
  if (!badges.length) return null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      {badges.map((badge) => (
        <span
          key={badge}
          className="inline-flex min-h-6 items-center gap-1 rounded-full border border-[#006BB6] bg-[#081c31] px-2 py-0.5 text-xs font-semibold text-[#bfe0f7]"
        >
          <svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none">
            <path d="M8 1.5 13 3v4c0 3.2-2.1 5.6-5 7-2.9-1.4-5-3.8-5-7V3l5-1.5Z" fill="#F58426" />
            <path d="m5.4 8.1 1.8 1.8 3.4-3.6" stroke="#081421" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          {labels[badge]}
        </span>
      ))}
    </span>
  );
}
