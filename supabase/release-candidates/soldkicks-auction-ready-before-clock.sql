-- Isolated SoldKicks Sandbox only; apply after the rehearsal entry/order QA candidates.
begin;
do $$ begin
 if not exists(select 1 from pg_proc where oid=to_regprocedure('public.soldkicks_rehearsal_entry_qa(text,jsonb)'))
 then raise exception 'Missing SoldKicks rehearsal entry'; end if;
end $$;
alter table soldkicks_winner_qa.rounds drop constraint rounds_state_check,
 add constraint rounds_state_check check(state in ('preparing','open','closed','charging','paid','failed','canceled'));

create table soldkicks_winner_qa.ready_cards (
 round_id uuid not null references soldkicks_winner_qa.rounds(id),
 buyer_id uuid not null references public.marketplace_profiles(id),
 consent_id uuid not null,
 primary key(round_id,buyer_id)
);
alter table soldkicks_winner_qa.ready_cards enable row level security;
revoke all on soldkicks_winner_qa.ready_cards from public,anon,authenticated,service_role;

create or replace function public.soldkicks_rehearsal_entry_qa(op text,arg jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 actor uuid := (arg->>'actorId')::uuid;
 room_id_ uuid := (arg->>'roomId')::uuid;
 listing_id_ uuid := (arg->>'listingId')::uuid;
 acct text := arg->>'sellerAccountId';
 room_ public.live_streams;
 item public.sneaker_listings;
 mapped_listing uuid;
 current_round soldkicks_winner_qa.rounds;
 round_id_ uuid;
 opening_ int := (arg->>'openingBidCents')::int;
 buyers uuid[];
 nready integer;
 started timestamptz;
begin
 if actor is null or acct is null then return null; end if;
 -- Same lock for preparation/start/cancel. Status polls never take this lock.
 if op in ('ready_count','buyer_ready') then
   select * into room_ from public.live_streams where id=room_id_ and status='live';
 else
   select * into room_ from public.live_streams where id=room_id_ and status='live' for update;
 end if;
 if not found then return null; end if;
 select r.* into current_round from soldkicks_winner_qa.room_links l
 join soldkicks_winner_qa.rounds r on r.id=l.round_id where l.room_id=room_id_;
 select listing_id into mapped_listing from soldkicks_winner_qa.room_links where room_id=room_id_;
 if current_round.id is not null and (current_round.seller_account is distinct from acct or
    current_round.seller_id is distinct from room_.seller_id or
    mapped_listing is distinct from room_.pinned_listing_id) then return null; end if;

 if op in ('enroll','mark_ready','buyer_ready','save_prepared_setup') then
   -- The API allowlists the two signed-in buyers. Marking ready requires a
   -- previously verified Checkout session AND private shipping for this consent.
   if actor=room_.seller_id or current_round.id is null or current_round.state not in ('preparing','open')
     or (current_round.state='open' and current_round.ends_at<=clock_timestamp()) then return null; end if;
   if op='enroll' then
     insert into soldkicks_winner_qa.consents(seller_account,buyer_id,customer_id)
       values(acct,actor,arg->>'customerId') on conflict (seller_account,buyer_id) do nothing;
     return 'true'::jsonb;
   elsif op='save_prepared_setup' then
     if current_round.state<>'preparing' or current_round.id is distinct from (arg->>'roundId')::uuid
       or exists(select 1 from soldkicks_winner_qa.ready_cards m
         join soldkicks_winner_qa.consents c using(buyer_id,consent_id)
         where m.round_id=current_round.id and m.buyer_id=actor and c.seller_account=acct)
       then return null; end if;
     return public.soldkicks_winner_charge_qa('save_setup',arg);
   elsif op='mark_ready' then
     insert into soldkicks_winner_qa.ready_cards(round_id,buyer_id,consent_id)
       select current_round.id,actor,c.consent_id
       from soldkicks_winner_qa.consents c join soldkicks_winner_qa.shipping_consents s
         using(seller_account,buyer_id,consent_id)
       where c.seller_account=acct and c.buyer_id=actor and c.consent_id=(arg->>'consentId')::uuid
         and c.session_id is not null and c.version='winner-charge-v1'
       on conflict(round_id,buyer_id) do update set consent_id=excluded.consent_id;
     return to_jsonb(found);
   end if;
   return to_jsonb(exists(select 1 from soldkicks_winner_qa.ready_cards m
     join soldkicks_winner_qa.consents c using(buyer_id,consent_id)
     where m.round_id=current_round.id and m.buyer_id=actor and c.seller_account=acct));
 end if;

 if actor<>room_.seller_id or not exists(select 1 from public.marketplace_profiles p where p.id=actor
   and p.seller_verified and p.stripe_account_id=acct and p.stripe_account_country='US') then return null; end if;

 if op in ('ready_count','start_prepared') then
   if current_round.id is null then return null; end if;
   select array_agg(distinct id::uuid) into buyers from jsonb_array_elements_text(arg->'buyerIds') as roster(id);
   if coalesce(cardinality(buyers),0)<>2 or actor=any(buyers) then return null; end if;
   if op='start_prepared' then
     -- Serialize with card changes: no outdated readiness can start a round.
     perform 1 from soldkicks_winner_qa.consents c where c.seller_account=acct and c.buyer_id=any(buyers)
       order by c.buyer_id for update;
   end if;
   select count(*) into nready from soldkicks_winner_qa.ready_cards m
     join soldkicks_winner_qa.consents c using(buyer_id,consent_id)
     where m.round_id=current_round.id and c.seller_account=acct and c.buyer_id=any(buyers);
   if op='ready_count' then return to_jsonb(nready); end if;
   if current_round.state='open' then return jsonb_build_object('roundId',current_round.id,'state','open'); end if;
   if current_round.state<>'preparing' or nready<>2 then return null; end if;
   started := clock_timestamp();
   update soldkicks_winner_qa.rounds set state='open',starts_at=started,ends_at=started+interval '5 minutes'
     where id=current_round.id and state='preparing';
   if not found then return null; end if;
   return jsonb_build_object('roundId',current_round.id,'state','open');
 end if;

 if op='cancel_prepared' then
   if current_round.id is distinct from (arg->>'roundId')::uuid or current_round.state is distinct from 'preparing'
      then return null; end if;
   update soldkicks_winner_qa.rounds set state='canceled' where id=current_round.id and state='preparing';
   if not found then return null; end if;
   update soldkicks_winner_qa.order_fixtures set active=false where round_id=current_round.id;
   delete from soldkicks_winner_qa.room_links where room_id=room_id_ and round_id=current_round.id;
   update public.live_streams set pinned_listing_id=null where id=room_id_ and pinned_listing_id=mapped_listing;
   update public.sneaker_listings set stream_id=null,status='queued',ends_at=null
     where id=mapped_listing and seller_id=actor and stream_id=room_id_ and status='active';
   return 'true'::jsonb;
 end if;

 if op<>'prepare' or listing_id_ is null or opening_ is null or opening_ not between 500 and 1000000
 then return null; end if;
 if current_round.id is not null then
   if current_round.state='preparing' and mapped_listing=listing_id_ and current_round.min_cents=opening_
     then return jsonb_build_object('roundId',current_round.id,'state','preparing'); end if;
   return null;
 end if;
 if room_.pinned_listing_id is not null then return null; end if;
 select * into item from public.sneaker_listings where id=listing_id_ and seller_id=actor
   and listing_type='live_auction' and status='queued' and stream_id is null
   and is_official is false and is_dropship is false and coalesce(cardinality(photo_urls),0)>0 for update;
 if not found or exists(select 1 from public.orders where listing_id=listing_id_) then return null; end if;
 started := clock_timestamp();
 update public.sneaker_listings set model_name=case when coalesce(model_name,'') like 'Sandbox QA Auction %'
   then model_name else 'Sandbox QA Auction '||coalesce(nullif(model_name,''),'Sneaker') end,
   stream_id=room_id_,status='active',ends_at=null,live_auto_payment=false where id=listing_id_;
 -- Legacy columns are non-null, but neither timestamp is used or returned
 -- during preparation. The actual five-minute window starts atomically later.
 insert into soldkicks_winner_qa.rounds(seller_id,seller_account,starts_at,ends_at,min_cents,increment_cents,state)
 values(actor,acct,started,started+interval '5 minutes',opening_,100,'preparing') returning id into round_id_;
 insert into soldkicks_winner_qa.room_links(room_id,listing_id,round_id) values(room_id_,listing_id_,round_id_);
 insert into soldkicks_winner_qa.order_fixtures(round_id,listing_id) values(round_id_,listing_id_);
 update public.live_streams set pinned_listing_id=listing_id_ where id=room_id_;
 return jsonb_build_object('roundId',round_id_,'state','preparing');
end $$;
revoke all on function public.soldkicks_rehearsal_entry_qa(text,jsonb) from public,anon,authenticated;
grant execute on function public.soldkicks_rehearsal_entry_qa(text,jsonb) to service_role;
commit;
