begin;

create table if not exists public.sneaker_catalog (
  id uuid primary key default gen_random_uuid(),
  brand text not null check (char_length(btrim(brand)) between 1 and 64),
  model text not null check (char_length(btrim(model)) between 1 and 100),
  colorway text check (char_length(colorway) <= 150),
  style_code text not null check (style_code ~ '^[A-Za-z0-9][A-Za-z0-9 ._/-]{0,63}$'),
  retail_price_cents integer check (retail_price_cents between 1 and 1000000),
  description text check (char_length(description) <= 1800)
);

create unique index if not exists sneaker_catalog_style_code_unique
  on public.sneaker_catalog (lower(style_code));

create table if not exists public.sneaker_catalog_barcode (
  barcode text primary key check (octet_length(barcode) between 1 and 2048),
  catalog_id uuid not null references public.sneaker_catalog(id) on delete cascade
);

create index if not exists sneaker_catalog_barcode_catalog_id
  on public.sneaker_catalog_barcode (catalog_id);

alter table public.sneaker_catalog enable row level security;
alter table public.sneaker_catalog_barcode enable row level security;

revoke all on public.sneaker_catalog, public.sneaker_catalog_barcode
  from public, anon, authenticated;
grant select on public.sneaker_catalog, public.sneaker_catalog_barcode
  to service_role;

commit;
