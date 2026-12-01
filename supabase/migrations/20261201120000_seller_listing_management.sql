begin;

alter table public.sneaker_listings
  add column description text check (char_length(description) <= 2000),
  drop constraint sneaker_listings_us_size_check,
  add constraint sneaker_listings_us_size_check check (
    (size_system = 'US' and us_size between 0.5 and 30)
    or (size_system = 'EU' and us_size between 36 and 51 and mod(us_size, 0.5) = 0)
  );
alter table public.marketplace_profiles
  add column bio text check (char_length(bio) <= 500);
create index sneaker_listings_by_seller on public.sneaker_listings (seller_id, created_at desc, id);

grant select (bio) on public.marketplace_profiles to anon, authenticated;
grant update (bio) on public.marketplace_profiles to authenticated;
create policy profile_bio_update on public.marketplace_profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

grant update (brand, main_color, size_system, us_size, condition, box_status, listing_type, price_cents, description),
  delete on public.sneaker_listings to authenticated;
create policy listings_owner_update on public.sneaker_listings for update to authenticated
  using (seller_id = (select auth.uid())) with check (seller_id = (select auth.uid()));
create policy listings_owner_delete on public.sneaker_listings for delete to authenticated
  using (seller_id = (select auth.uid()));

-- Preserve order, review and refund records when a seller removes the listing.
alter table public.orders
  alter column listing_id drop not null,
  drop constraint orders_listing_id_fkey,
  add constraint orders_listing_id_fkey foreign key (listing_id) references public.sneaker_listings on delete set null;
alter table public.bids
  drop constraint bids_listing_id_fkey,
  add constraint bids_listing_id_fkey foreign key (listing_id) references public.sneaker_listings on delete cascade;
alter table public.live_streams
  drop constraint live_streams_pinned_listing_id_fkey,
  add constraint live_streams_pinned_listing_id_fkey foreign key (pinned_listing_id) references public.sneaker_listings on delete set null;
create index orders_listing_history on public.orders (listing_id);
create index live_streams_pinned_listing on public.live_streams (pinned_listing_id);

create function public.guard_seller_listing_change() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if exists(select 1 from public.orders where listing_id=old.id and status='pending') then
    raise exception 'This listing has a checkout in progress';
  end if;
  if old.status <> 'sold' and old.high_bidder_id is not null then
    raise exception 'This listing has an unsettled bid';
  end if;
  if exists(select 1 from public.live_streams where pinned_listing_id=old.id and status='live') then
    raise exception 'Unpin this listing or end the live room before changing it';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  -- Older US listings can keep their original size when other details change.
  if (new.size_system,new.us_size) is distinct from (old.size_system,old.us_size)
    and new.size_system = 'US' and (new.us_size not between 4 and 16 or mod(new.us_size,0.5) <> 0) then
    raise exception using errcode='23514', message='Choose a US size from 4 to 16 in half sizes';
  end if;
  if new.listing_type is distinct from old.listing_type then
    if new.listing_type not in ('buy_now','live_auction') then
      raise exception 'Choose fixed price or queue for live';
    end if;
    if old.status <> 'sold' then
      new.status := case when new.listing_type='live_auction' then 'queued' else 'active' end;
      new.ends_at := null;
      new.stream_id := null;
      new.buy_now_cents := null;
    end if;
  end if;
  return new;
end $$;
revoke execute on function public.guard_seller_listing_change() from public, anon, authenticated;
create trigger guard_seller_listing_change before update or delete on public.sneaker_listings
  for each row when (current_user = 'authenticated')
  execute function public.guard_seller_listing_change();

-- Stripe can retry a completion after the seller has deleted the sold listing.
create or replace function public.complete_checkout(p_order uuid,p_session text,p_amount integer,p_shipping jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare listing uuid;
begin
  update public.orders set status='paid',stripe_session_id=p_session,shipping=p_shipping
  where id=p_order and amount_cents=p_amount and (stripe_session_id is null or stripe_session_id=p_session)
    and status in ('pending','paid') returning listing_id into listing;
  if not found then raise exception 'Order mismatch'; end if;
  update public.sneaker_listings set status='sold' where id=listing;
end $$;

create function public.seller_rating_summary(p_seller uuid)
returns table (rating numeric, review_count bigint)
language sql stable security invoker set search_path = '' as $$
  select round(avg(r.rating),1), count(r.rating)
  from public.seller_reviews r where r.seller_id=p_seller;
$$;
revoke execute on function public.seller_rating_summary(uuid) from public;
grant execute on function public.seller_rating_summary(uuid) to anon, authenticated;

commit;
