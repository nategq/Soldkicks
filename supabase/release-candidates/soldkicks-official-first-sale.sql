-- Review candidate only, never apply as part of a default deployment.
begin;
create schema soldkicks_official_first_sale;
revoke all on schema soldkicks_official_first_sale from public,anon,authenticated,service_role;
create table soldkicks_official_first_sale.claim (
  listing_id uuid primary key check (listing_id='2c46d06b-0c99-4342-9e04-8e4aa0de21a1'),
  intake_open boolean not null default false,
  buyer_id uuid,
  ship_to_sha256 text check (ship_to_sha256 ~ '^[a-f0-9]{64}$'),
  claimed_order_id uuid unique references public.orders(id) on delete restrict,
  check (not intake_open or (buyer_id is not null and ship_to_sha256 is not null))
);
insert into soldkicks_official_first_sale.claim(listing_id) values ('2c46d06b-0c99-4342-9e04-8e4aa0de21a1');
revoke all on soldkicks_official_first_sale.claim from public,anon,authenticated,service_role;

create function public.reserve_official_first_sale(p_listing uuid,p_buyer uuid,p_ship_sha256 text)
returns public.orders language plpgsql security definer set search_path='' as $$
declare gate soldkicks_official_first_sale.claim; purchase public.orders;
begin
  select * into gate from soldkicks_official_first_sale.claim where listing_id=p_listing for update;
  if not found or not gate.intake_open or gate.buyer_id is distinct from p_buyer
     or gate.ship_to_sha256 is distinct from p_ship_sha256 then
    raise exception 'Official first sale unavailable';
  end if;
  if gate.claimed_order_id is not null then
    select * into purchase from public.orders where id=gate.claimed_order_id for update;
    if not found or purchase.status<>'pending' or purchase.checkout_expires_at<=clock_timestamp() then
      raise exception 'Official first sale unavailable';
    end if;
  else
    -- Do not grandfather a prior live payment or any legacy pending session.
    if exists(select 1 from public.orders where listing_id=p_listing and is_official and payment_livemode is true) then
      raise exception 'Official first sale unavailable';
    end if;
    purchase:=public.reserve_official_live_checkout(p_buyer,p_listing);
  end if;
  if purchase.listing_id is distinct from p_listing or purchase.buyer_id is distinct from p_buyer
     or purchase.amount_cents is distinct from 4900 or purchase.is_official is distinct from true
     or purchase.payment_livemode is distinct from true or purchase.fee_cents is distinct from 0
     or purchase.stripe_account_id is distinct from '' then
    raise exception 'Official first sale unavailable';
  end if;
  if gate.claimed_order_id is null then
    update soldkicks_official_first_sale.claim set claimed_order_id=purchase.id where listing_id=p_listing;
  end if;
  return purchase;
end $$;
revoke all on function public.reserve_official_first_sale(uuid,uuid,text) from public,anon,authenticated,service_role;
grant execute on function public.reserve_official_first_sale(uuid,uuid,text) to service_role;
commit;
