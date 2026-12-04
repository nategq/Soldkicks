-- Run with the same clean Supabase regression fixture and migrations as commerce tests.
begin;
insert into auth.users(id) values
  ('cf000000-0000-4000-8000-000000000001'),('cf000000-0000-4000-8000-000000000002'),('cf000000-0000-4000-8000-000000000003');
insert into public.sneaker_listings(id,seller_id,brand,main_color,us_size,price_cents,condition,listing_type,status,photo_urls)
values('cf000000-0000-4000-8000-000000000010','cf000000-0000-4000-8000-000000000001','Nike','Black',9,5000,'Deadstock','live_auction','queued',array['https://example.test/sneaker.png']);
insert into public.live_streams(id,seller_id,title,status) values('cf000000-0000-4000-8000-000000000011','cf000000-0000-4000-8000-000000000001','Notification fixture','live');
update public.sneaker_listings set status='active',stream_id='cf000000-0000-4000-8000-000000000011',ends_at=clock_timestamp()+interval '20 seconds'
where id='cf000000-0000-4000-8000-000000000010';
update public.sneaker_listings set high_bidder_id='cf000000-0000-4000-8000-000000000002',high_bid_cents=5000
where id='cf000000-0000-4000-8000-000000000010';
update public.sneaker_listings set high_bidder_id='cf000000-0000-4000-8000-000000000003',high_bid_cents=5500
where id='cf000000-0000-4000-8000-000000000010';
do $$
begin
 if exists(select 1 from public.soldkicks_claim_marketplace_events() where kind='auction-win') then
   raise exception 'Premature winner';
 end if;
 if not exists(select 1 from soldkicks_notifications_private.events
     where kind='auction-outbid' and user_id='cf000000-0000-4000-8000-000000000002') then
   raise exception 'No outbid event for displaced bidder';
 end if;
end $$;
update public.sneaker_listings set ends_at=clock_timestamp()-interval '1 second'
where id='cf000000-0000-4000-8000-000000000010';
do $$
declare event_id uuid;
begin
 select id into event_id from public.soldkicks_claim_marketplace_events()
   where kind='auction-win' and user_id='cf000000-0000-4000-8000-000000000003';
 if event_id is null then raise exception 'No notification for final winner'; end if;
 perform public.soldkicks_finish_marketplace_event(event_id);
 if exists(select 1 from public.soldkicks_claim_marketplace_events() where id=event_id) then
   raise exception 'Finished event was reclaimed';
 end if;
 if has_function_privilege('authenticated','public.soldkicks_claim_marketplace_events()','EXECUTE') then
   raise exception 'Public mailbox queue access';
 end if;
end $$;
rollback;
