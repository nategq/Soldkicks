-- Limit new external compose to verified buyer/seller counterparts on existing paid orders.
-- Only the authenticated application server can ask this yes/no question.
begin;
create function public.soldkicks_mail_is_order_contact(p_user uuid, p_recipient text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and p_recipient is not null and pg_catalog.length(p_recipient) <= 254 and exists (
    select 1 from public.orders o
    join auth.users u on u.id = case when o.buyer_id=p_user then o.seller_id else o.buyer_id end
    where (o.buyer_id=p_user or o.seller_id=p_user)
      and o.status in ('paid','awaiting_shipment','shipped','delivered','refunded')
      and u.id <> p_user
      and u.email_confirmed_at is not null
      and pg_catalog.lower(u.email) = pg_catalog.lower(p_recipient)
  );
$$;
revoke all on function public.soldkicks_mail_is_order_contact(uuid,text) from public,anon,authenticated;
grant execute on function public.soldkicks_mail_is_order_contact(uuid,text) to service_role;
commit;
