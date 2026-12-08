-- Dormant read-only dispatcher candidate. Apply only with the audited production chain.
-- No pg_cron job, result mutation, provider side effect, or app migration.
begin;
create function public.soldkicks_auction_list_due_mapped_pilot_rounds(p_seller uuid,p_account text,p_limit integer)
returns table ("roomId" uuid,"roundId" uuid)
language sql stable security definer set search_path='' as $dispatch$
  select r.room_id,r.round_id
  from soldkicks_auction_direct.due_rounds r
  join public.soldkicks_live_direct_seller_pilot pilot on pilot.profile_id=r.seller_id
    and pilot.stripe_account_id=r.seller_account and pilot.consent_at is not null
  join public.live_streams room on room.id=r.room_id and room.seller_id=r.seller_id
    and room.status='live' and room.pinned_listing_id=r.listing_id
  join public.sneaker_listings item on item.id=r.listing_id and item.seller_id=r.seller_id
    and item.listing_type='live_auction' and item.status='active'
    and item.is_official is false and item.is_dropship is false
  left join soldkicks_auction_direct.terminal_handoffs h on h.round_id=r.round_id
  where r.seller_id=p_seller and r.seller_account=p_account and p_limit between 1 and 3 and r.closes_at<=statement_timestamp()
    and r.state in ('open','claimed') and h.round_id is null
  order by r.closes_at,r.round_id limit case when p_limit between 1 and 3 then p_limit else 0 end
$dispatch$;
revoke all on function public.soldkicks_auction_list_due_mapped_pilot_rounds(uuid,text,integer)
  from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_list_due_mapped_pilot_rounds(uuid,text,integer) to service_role;
commit;
