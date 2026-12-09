-- Sandbox release candidate only. Do not install in Production.
do $scope$
begin
 if current_user <> 'postgres' or to_regclass('soldkicks_auction_multi_test.scope') is null
   or not exists (select 1 from soldkicks_auction_multi_test.scope where singleton and not livemode
     and database_ref='uorfkmptxsgwdkezacyc' and platform='acct_1UhOA1LgC2aFSiLC') then
   raise exception 'Buyer payment room discovery is Sandbox-only';
 end if;
end $scope$;

create or replace function public.soldkicks_auction_multi_test_buyer_payment_rooms(
  p_actor uuid,p_platform text,p_origin text
) returns table(room_id uuid)
language sql stable security definer set search_path=''
as $fn$
  select p.room_id
  from soldkicks_auction_multi_test.host_preparations p
  join soldkicks_auction_multi_test.host_rooms h using(room_id)
  join soldkicks_auction_multi_test.marketplace_profiles m on m.id=p_actor
  join auth.users a on a.id=p_actor
  where p_actor in (h.buyer_a,h.buyer_b) and p_actor in (p.buyer_a,p.buyer_b)
    and not m.restricted and a.email_confirmed_at is not null and a.is_anonymous is false
    and p.state='preparing' and p.prepare_until>statement_timestamp()
    and (public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin)->>'state')='sandbox_verified'
  group by p.room_id
  order by max(p.created_at) desc,p.room_id
  limit 4
$fn$;
revoke all on function public.soldkicks_auction_multi_test_buyer_payment_rooms(uuid,text,text) from public, anon, authenticated;
grant execute on function public.soldkicks_auction_multi_test_buyer_payment_rooms(uuid,text,text) to service_role;
