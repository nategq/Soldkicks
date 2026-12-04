-- Inert by default: no grant/verification row, provider call, trigger, or schedule.
-- The singleton declares independently verified FREE units for one dedicated account.
create table public.track17_preview_free_verification (
  singleton boolean primary key default true check (singleton),
  key_fingerprint text not null check (key_fingerprint ~ '^[a-f0-9]{64}$'),
  slot_ceiling integer not null check (slot_ceiling between 1 and 200),
  verified_until timestamptz not null
);

-- A consumed permit is never returned, including on timeout or rejection. Enforce
-- at most 200 rows even in a race or if the verification row is replaced.
create table public.track17_preview_free_permits (
  slot integer primary key check (slot between 1 and 200),
  tracking_fingerprint text unique not null check (tracking_fingerprint ~ '^[a-f0-9]{64}$'),
  claimed_at timestamptz not null default clock_timestamp()
);

alter table public.track17_preview_free_verification enable row level security;
alter table public.track17_preview_free_permits enable row level security;
revoke all on public.track17_preview_free_verification, public.track17_preview_free_permits from public, anon, authenticated, service_role;

create function public.track17_preview_claim_free_permit(p_key_fingerprint text, p_tracking_fingerprint text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ceiling integer;
  v_inserted integer;
begin
  if p_key_fingerprint is null or p_key_fingerprint !~ '^[a-f0-9]{64}$'
     or p_tracking_fingerprint is null or p_tracking_fingerprint !~ '^[a-f0-9]{64}$' then
    return false;
  end if;

  -- Serialize against other claims and against operator re-verification.
  select slot_ceiling into v_ceiling
  from public.track17_preview_free_verification
  where singleton and key_fingerprint = p_key_fingerprint and verified_until > clock_timestamp()
  for update;
  if not found then return false; end if;
  if not exists (
    select 1 from public.track17_preview_free_verification
    where singleton and verified_until > clock_timestamp()
  ) then return false; end if;

  insert into public.track17_preview_free_permits(slot, tracking_fingerprint)
  select n, p_tracking_fingerprint from generate_series(1, v_ceiling) as n
  where not exists (select 1 from public.track17_preview_free_permits where slot = n)
  order by n limit 1
  on conflict do nothing
  returning slot into v_inserted;

  return v_inserted is not null;
end;
$$;

revoke all on function public.track17_preview_claim_free_permit(text, text) from public, anon, authenticated;
grant execute on function public.track17_preview_claim_free_permit(text, text) to service_role;
