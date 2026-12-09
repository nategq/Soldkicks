-- Signed test actor read and nonpayment draft actions for isolated seeded rooms.
-- No public/canonical/pilot writer is called. A separate reviewed browser
-- transport must authenticate the actor and bind exact deployment scope.
create function public.soldkicks_auction_multi_test_browser_actor(
 p_platform text,p_origin text,p_room uuid,p_actor uuid
) returns jsonb language plpgsql stable security definer set search_path='' as $browser$
declare h soldkicks_auction_multi_test.host_rooms;
 v jsonb; role_name text; lots jsonb;
begin
 if public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin) is null then return null; end if;
 select * into h from soldkicks_auction_multi_test.host_rooms where room_id=p_room;
 if not found or not soldkicks_auction_multi_test.actor_room_matches(p_room,p_actor,h.seller_id,h.seller_account)
   then return null; end if;
 role_name:=case when p_actor=h.seller_id then 'seller' else 'buyer' end;
 v:=public.soldkicks_auction_multi_test_read_actor_view(p_room,p_actor,h.seller_id,h.seller_account);
 if role_name='seller' then
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'label',i.label) order by i.id),'[]'::jsonb) into lots
  from (select id,coalesce(nullif(left(btrim(concat_ws(' ',brand,model_name)),140),''),'Queued sneaker') label
    from soldkicks_auction_multi_test.sneaker_listings
    where seller_id=p_actor and listing_type='live_auction' and status='queued' and stream_id is null
      and is_official is false and is_dropship is false and live_auto_payment is false
      and moderated_at is null and live_moderated_at is null and coalesce(cardinality(photo_urls),0)>0
    order by id limit 20) i;
 end if;
 -- Shape and no-bid enforcement are repeated by the HTTP server.
 return coalesce(v,jsonb_build_object('roomId',p_room,'state','idle'))||
   jsonb_build_object('role',role_name,'lots',coalesce(lots,'[]'::jsonb),'canBid',false,'readyToBid',false);
end;
$browser$;
create function public.soldkicks_auction_multi_test_browser_draft(
 p_platform text,p_origin text,p_room uuid,p_actor uuid,p_action text,p_round uuid,p_listing uuid,p_opening int
) returns jsonb language plpgsql security definer set search_path='' as $draft$
declare h soldkicks_auction_multi_test.host_rooms;
 v jsonb;
begin
 if p_action is null or p_action not in ('prepare','cancel') or
   public.soldkicks_auction_multi_test_assert_scope(p_platform,p_origin) is null then return null; end if;
 select * into h from soldkicks_auction_multi_test.host_rooms where room_id=p_room and seller_id=p_actor;
 if not found or not soldkicks_auction_multi_test.actor_room_matches(p_room,p_actor,h.seller_id,h.seller_account)
   then return null; end if;
 if (p_action='prepare' and (p_round is not null or p_listing is null or p_opening is null or p_opening not between 500 and 1000000))
   or (p_action='cancel' and (p_round is null or p_listing is not null or p_opening is not null)) then return null; end if;
 v:=public.soldkicks_auction_multi_test_pilot_host(p_action,p_actor,h.seller_account,p_room,p_round,p_listing,p_opening,null,null);
 if v->>'state' not in ('preparing','existing_preparation','canceled') then return null; end if;
 return jsonb_build_object('roomId',p_room,'roundId',v->>'roundId','state',v->>'state');
end;
$draft$;
