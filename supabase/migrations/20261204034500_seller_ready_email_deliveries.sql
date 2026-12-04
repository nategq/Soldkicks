-- Private, durable once-per-seller ledger for Stripe Connect readiness emails.
create table if not exists public.seller_ready_email_deliveries (
  seller_id uuid primary key references public.marketplace_profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  accepted_at timestamptz
);
alter table public.seller_ready_email_deliveries enable row level security;
revoke all on table public.seller_ready_email_deliveries from public, anon, authenticated;
grant select, insert, update on table public.seller_ready_email_deliveries to service_role;
