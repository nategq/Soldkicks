begin;

-- Append-only sandbox accounting. No entries are populated from live checkout.
create table public.marketplace_preview_allocations (
  order_id uuid primary key,
  charge_id text not null unique check (charge_id ~ '^ch_[A-Za-z0-9]{3,64}$'),
  platform_account text not null check (platform_account ~ '^acct_[A-Za-z0-9]{3,64}$'),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  created_at timestamptz not null default now()
);

create table public.marketplace_preview_transfer_attempts (
  order_id uuid not null references public.marketplace_preview_allocations(order_id),
  role text not null check (role in ('seller','supplier','host')),
  created_at timestamptz not null default now(),
  primary key (order_id, role)
);

create table public.marketplace_preview_transfer_receipts (
  order_id uuid not null,
  role text not null,
  stripe_transfer_id text not null unique check (stripe_transfer_id ~ '^tr_[A-Za-z0-9]{3,64}$'),
  created_at timestamptz not null default now(),
  primary key (order_id, role),
  foreign key (order_id, role) references public.marketplace_preview_transfer_attempts(order_id, role)
);

alter table public.marketplace_preview_allocations enable row level security;
alter table public.marketplace_preview_transfer_attempts enable row level security;
alter table public.marketplace_preview_transfer_receipts enable row level security;
revoke all on public.marketplace_preview_allocations, public.marketplace_preview_transfer_attempts,
  public.marketplace_preview_transfer_receipts from public, anon, authenticated, service_role;
grant select, insert on public.marketplace_preview_allocations, public.marketplace_preview_transfer_attempts,
  public.marketplace_preview_transfer_receipts to service_role;

commit;
