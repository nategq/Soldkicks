import Link from 'next/link';

export default function DashboardMailLink(){
  return (
    <div className="flex flex-wrap items-center gap-2">
    <Link href="/profile/mail" aria-label="Open SoldKicks Mail"
      className="inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg border border-[#F58426] bg-[#006BB6] px-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#075d9a] focus-visible:outline-[#F58426]! sm:px-3">
      <span aria-hidden="true" className="grid size-6 place-items-center rounded-md bg-[#F58426] text-[#102a43]">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="3" y="5" width="18" height="14" rx="2"/>
          <path d="m4 7 8 6 8-6"/>
        </svg>
      </span>
      <span><span className="hidden sm:inline">SoldKicks </span>Mail</span>
    </Link>
    <Link href="/profile/mail/setup" aria-label="Email Setup"
      className="inline-flex min-h-11 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border border-[#F58426]/70 px-2.5 text-sm font-semibold text-white hover:bg-[#006BB6] focus-visible:outline-[#F58426]! sm:px-3">
      <span><span className="hidden sm:inline">Email </span>Setup</span> <span aria-hidden="true">📧</span>
    </Link>
    </div>
  );
}
