-- Additive only. No existing account, listing, order, or visibility is changed.
begin;
set local lock_timeout = '3s';

create table public.purchased_sneaker_vault_settings (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  is_public boolean not null default false
);
create table public.purchased_sneaker_vault_pairs (
  owner_id uuid not null references auth.users(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  primary key (owner_id, order_id)
);
create table public.purchased_sneaker_vault_rollout (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false
);
insert into public.purchased_sneaker_vault_rollout default values;
alter table public.purchased_sneaker_vault_rollout enable row level security;
alter table public.purchased_sneaker_vault_settings enable row level security;
alter table public.purchased_sneaker_vault_pairs enable row level security;
revoke all on public.purchased_sneaker_vault_rollout, public.purchased_sneaker_vault_settings, public.purchased_sneaker_vault_pairs
  from public, anon, authenticated;

-- This helper has no client grants. No awaiting, test, refunded or moderated
-- purchases can become public, including purchases that later lose eligibility.
create function public.eligible_purchased_sneaker_vault_pairs(p_owner uuid)
returns table(order_id uuid, pair_name text, photo_path text, shoe_size numeric, sizing_system text, ordered_at timestamptz)
language sql stable set search_path = '' as $$
  select o.id, left(btrim(o.sneaker_title), 160),
    substring(o.sneaker_photo from '^https://(?:aloahvgxogdhyflipppr|uorfkmptxsgwdkezacyc)[.]supabase[.]co/storage/v1/object/public/sneaker-photos/([0-9a-f-]{36}/[A-Za-z0-9_-]{1,120}[.](?:webp|png|jpe?g))$'),
    o.sneaker_size::numeric, o.sneaker_size_system, o.created_at
  from public.orders o
  join public.sneaker_listings l on l.id=o.listing_id and l.seller_id=o.seller_id
  left join public.official_order_details d on d.order_id=o.id
  where o.buyer_id=p_owner and o.seller_id<>p_owner and o.status='delivered' and o.payment_livemode is true
    and o.amount_cents>0
    and (o.stripe_session_id ~ '^cs_live_[A-Za-z0-9]+$'
       or (o.stripe_session_id is null and o.stripe_payment_intent_id ~ '^pi_[A-Za-z0-9]+$'))
    and l.product_category='sneakers' and l.moderated_at is null
    and nullif(btrim(o.sneaker_title),'') is not null
    and (not o.is_official or d.payment_intent_id ~ '^pi_[A-Za-z0-9]+$')
    and coalesce(d.refunded_cents,0)=0
    and not exists(select 1 from public.refund_cases r where r.order_id=o.id and (r.status is distinct from 'Declined' or r.refund_id is not null));
$$;
revoke all on function public.eligible_purchased_sneaker_vault_pairs(uuid) from public, anon, authenticated;

create function public.purchased_sneaker_vault_ready()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select enabled from public.purchased_sneaker_vault_rollout where singleton),false);
$$;

create function public.my_purchased_sneaker_vault()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'public', coalesce((select s.is_public from public.purchased_sneaker_vault_settings s where s.owner_id=auth.uid()), false),
    'pairs', coalesce((
      select jsonb_agg(to_jsonb(rows)) from (
        select p.order_id,p.pair_name,p.photo_path,p.shoe_size,p.sizing_system,(q.order_id is not null) as selected
        from public.eligible_purchased_sneaker_vault_pairs(auth.uid()) p
        left join public.purchased_sneaker_vault_pairs q on q.owner_id=auth.uid() and q.order_id=p.order_id
        order by (q.order_id is not null) desc, p.ordered_at desc, p.order_id
        limit 100
      ) rows
    ), '[]'::jsonb)
  ) where auth.uid() is not null and public.purchased_sneaker_vault_ready();
$$;

create function public.set_purchased_sneaker_vault_visibility(p_public boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or p_public is null or (p_public and not public.purchased_sneaker_vault_ready()) or not exists (select 1 from public.marketplace_profiles where id=actor) then return false; end if;
  insert into public.purchased_sneaker_vault_settings(owner_id,is_public) values(actor,p_public)
  on conflict(owner_id) do update set is_public=excluded.is_public;
  return true;
end;
$$;

create function public.set_purchased_sneaker_vault_pair(p_order uuid,p_show boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid();
begin
  if actor is null or p_order is null or p_show is null or (p_show and not public.purchased_sneaker_vault_ready()) then return false; end if;
  if not p_show then
    delete from public.purchased_sneaker_vault_pairs where owner_id=actor and order_id=p_order;
    return found;
  end if;
  if not exists(select 1 from public.eligible_purchased_sneaker_vault_pairs(actor) p where p.order_id=p_order) then return false; end if;
  insert into public.purchased_sneaker_vault_settings(owner_id) values(actor) on conflict(owner_id) do nothing;
  perform 1 from public.purchased_sneaker_vault_settings where owner_id=actor for update;
  if exists(select 1 from public.purchased_sneaker_vault_pairs where owner_id=actor and order_id=p_order) then return true; end if;
  if (select count(*) from public.purchased_sneaker_vault_pairs q
      join public.eligible_purchased_sneaker_vault_pairs(actor) p on p.order_id=q.order_id where q.owner_id=actor)>=12 then return false; end if;
  insert into public.purchased_sneaker_vault_pairs(owner_id,order_id) values(actor,p_order);
  return true;
end;
$$;

-- Explicitly project only product name. Never expose any order photos,
-- timestamps, IDs, size, pricing, quantity, seller, shipping or payment data.
create function public.public_purchased_sneaker_rotation(p_owner uuid)
returns table(pair_name text)
language sql stable security definer set search_path = '' as $$
  select distinct p.pair_name
  from public.purchased_sneaker_vault_settings s
  join public.marketplace_profiles a on a.id=s.owner_id
  join public.purchased_sneaker_vault_pairs q on q.owner_id=s.owner_id
  join public.eligible_purchased_sneaker_vault_pairs(p_owner) p on p.order_id=q.order_id
  where s.owner_id=p_owner and s.is_public and public.purchased_sneaker_vault_ready()
  order by p.pair_name limit 12;
$$;

revoke all on function public.purchased_sneaker_vault_ready(), public.my_purchased_sneaker_vault(), public.set_purchased_sneaker_vault_visibility(boolean),
  public.set_purchased_sneaker_vault_pair(uuid,boolean), public.public_purchased_sneaker_rotation(uuid) from public, anon, authenticated;
grant execute on function public.purchased_sneaker_vault_ready(), public.my_purchased_sneaker_vault(), public.set_purchased_sneaker_vault_visibility(boolean),
  public.set_purchased_sneaker_vault_pair(uuid,boolean) to authenticated;
grant execute on function public.public_purchased_sneaker_rotation(uuid) to anon, authenticated;
commit;
