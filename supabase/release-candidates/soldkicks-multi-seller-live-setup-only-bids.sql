-- Apply after the live writer and browser candidates with public intake closed.
begin;
alter table soldkicks_auction_direct.multi_live_bids
 drop constraint multi_live_bids_round_id_buyer_id_fkey,
 add constraint multi_live_bid_setup_proof foreign key(round_id,buyer_id)
   references soldkicks_auction_direct.multi_live_buyer_proofs(round_id,buyer_id);

create or replace function public.soldkicks_auction_multi_live_write_bid(p_round uuid,p_buyer uuid,p_bid uuid,p_cents integer)
returns boolean language plpgsql security definer set search_path='' as $f$
declare r soldkicks_auction_direct.multi_live_rounds; high int;
begin
 if not soldkicks_auction_direct.multi_live_enabled() or not soldkicks_auction_direct.multi_seller_verified(p_buyer)
  or p_cents is null or p_cents not between 500 and 1000000 then return false; end if;
 select * into r from soldkicks_auction_direct.multi_live_rounds where round_id=p_round for update;
 if not found or r.seller_id=p_buyer then return false; end if;
 if exists(select 1 from soldkicks_auction_direct.multi_live_bids where bid_id=p_bid) then
  return exists(select 1 from soldkicks_auction_direct.multi_live_bids where bid_id=p_bid
     and round_id=p_round and buyer_id=p_buyer and amount_cents=p_cents);
 end if;
 if r.state<>'open' or r.closes_at<=clock_timestamp()
  or not exists(select 1 from soldkicks_auction_direct.multi_live_buyer_proofs where round_id=p_round and buyer_id=p_buyer and seller_account=r.seller_account)
  or not public.marketplace_listing_allows_new_trade(r.listing_id,p_buyer) then return false; end if;
 select max(amount_cents) into high from soldkicks_auction_direct.multi_live_bids where round_id=p_round;
 if p_cents<coalesce(high+r.increment_cents,r.opening_cents) then return false; end if;
 insert into soldkicks_auction_direct.multi_live_bids(bid_id,round_id,buyer_id,amount_cents) values(p_bid,p_round,p_buyer,p_cents);
 return true;
exception when unique_violation or not_null_violation then return false;
end;
$f$;
commit;
