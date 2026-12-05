-- Prospective commission only: this changes the fee for new independent
-- reservations and holds. Existing orders, fee quotes and authorizations
-- keep their pinned amounts. Official Drops do not call this function.
create or replace function public.marketplace_independent_platform_fee(p_amount integer)
returns integer language sql immutable strict set search_path='' as $$
  select ((p_amount::bigint * 700 + 5000) / 10000)::integer
$$;
