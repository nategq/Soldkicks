begin;

alter table public.seller_reviews
  add column if not exists tags text[] not null default '{}'::text[];

-- Neither order IDs nor buyer/profile data are returned by public review functions.
create or replace function public.verified_buyer_reviews(p_seller uuid,p_official boolean,p_offset integer default 0)
returns jsonb language sql stable security definer set search_path='' as $$
  with eligible as (
    select r.rating,r.body,r.tags,r.created_at,r.order_id
    from public.seller_reviews r join public.orders o on o.id=r.order_id
    where r.test_purchase is false and o.status='delivered'
      and o.delivered_at is not null and o.buyer_id<>o.seller_id and r.seller_id=o.seller_id
      and coalesce(o.payment_livemode,left(o.stripe_session_id,8)='cs_live_') is true
      and not exists(select 1 from public.refund_cases f where f.order_id=o.id and f.status='Refunded')
      and ((p_official is true and p_seller is null and o.is_official is true)
        or (p_official is false and r.seller_id=p_seller and o.is_official is false))
  ), recent as (
    select rating,case when body ~* '(@[[:alnum:]]+\.[[:alpha:]]{2,}|https?://|www\.|[[:digit:]][[:digit:] ().+\-]{7,}[[:digit:]])'
      then null else nullif(body,'Rating only.') end as comment,tags,created_at,order_id
    from eligible order by created_at desc,order_id desc
    limit 20 offset least(2000,greatest(0,coalesce(p_offset,0)))
  )
  select jsonb_build_object(
    'average',(select round(avg(rating),1) from eligible),
    'count',(select count(*) from eligible),
    'verifiedStore',(p_official is true and p_seller is null) or exists(
      select 1 from public.marketplace_profiles p where p.id=p_seller and p.seller_verified),
    'reviews',coalesce((select jsonb_agg(jsonb_build_object(
      'rating',rating,'comment',comment,'tags',tags,'date',created_at::date
    ) order by created_at desc,order_id desc) from recent),'[]'::jsonb)
  );
$$;

create or replace function public.buyer_review_states(p_orders uuid[])
returns table(order_id uuid,state text) language sql stable security definer set search_path='' as $$
  select o.id,case when exists(select 1 from public.seller_reviews r where r.order_id=o.id)
    then 'submitted' else 'eligible' end
  from public.orders o
  where o.id=any(p_orders[1:100]) and o.buyer_id=(select auth.uid()) and o.buyer_id<>o.seller_id
    and o.status='delivered' and o.delivered_at is not null
    and coalesce(o.payment_livemode,left(o.stripe_session_id,8)='cs_live_') is true
    and not exists(select 1 from public.refund_cases f where f.order_id=o.id and f.status='Refunded');
$$;

create or replace function public.submit_delivered_buyer_review(p_order uuid,p_rating integer,p_body text,p_tags text[])
returns void language plpgsql security definer set search_path='' as $$
declare
  purchase public.orders;
  actor uuid := auth.uid();
  review_body text := btrim(coalesce(p_body,''));
  review_tags text[] := coalesce(p_tags,'{}'::text[]);
begin
  if actor is null or public.marketplace_account_is_banned(actor) then
    raise exception using errcode='42501',message='Sign in to review your delivered order';
  end if;
  if p_rating is null or p_rating<1 or p_rating>5 or char_length(review_body)>1200
    or cardinality(review_tags)>4 or array_position(review_tags,null) is not null
    or not review_tags <@ array['as-described','fast-shipping','great-packaging','smooth-chat']::text[]
    or cardinality(review_tags)<>(select count(distinct tag) from unnest(review_tags) t(tag)) then
    raise exception using errcode='22023',message='Select a valid rating and review tags';
  end if;
  -- Public comments must not include contact details or promotional links.
  if review_body ~* '(@[[:alnum:]]+\.[[:alpha:]]{2,}|https?://|www\.|[[:digit:]][[:digit:] ().+\-]{7,}[[:digit:]])' then
    raise exception using errcode='22023',message='Remove contact information or links from your public comment';
  end if;
  select o.* into purchase from public.orders o
    where o.id=p_order and o.buyer_id=actor and o.buyer_id<>o.seller_id
      and o.status='delivered' and o.delivered_at is not null
      and coalesce(o.payment_livemode,left(o.stripe_session_id,8)='cs_live_') is true
      and not exists(select 1 from public.refund_cases f where f.order_id=o.id and f.status='Refunded')
    for update of o;
  if not found then
    raise exception using errcode='42501',message='Only the buyer of a verified delivered order can post a review';
  end if;
  -- order_id remains the primary key. A duplicate action cannot create a second review.
  insert into public.seller_reviews(order_id,seller_id,rating,body,test_purchase,tags)
    values(purchase.id,purchase.seller_id,p_rating,coalesce(nullif(review_body,''),'Rating only.'),false,review_tags)
    on conflict(order_id) do nothing;
end;
$$;

-- Keep old forms compatible, without preserving the old paid-before-delivery path.
create or replace function public.submit_seller_review(p_order uuid,p_rating integer,p_body text)
returns void language sql security definer set search_path='' as $$
  select public.submit_delivered_buyer_review(p_order,p_rating,p_body,'{}'::text[]);
$$;

revoke all on function public.verified_buyer_reviews(uuid,boolean,integer)
  from public,anon,authenticated;
grant execute on function public.verified_buyer_reviews(uuid,boolean,integer) to anon,authenticated;
revoke all on function public.buyer_review_states(uuid[]),
  public.submit_delivered_buyer_review(uuid,integer,text,text[]),public.submit_seller_review(uuid,integer,text)
  from public,anon,authenticated;
grant execute on function public.buyer_review_states(uuid[]),
  public.submit_delivered_buyer_review(uuid,integer,text,text[]),public.submit_seller_review(uuid,integer,text)
  to authenticated;

commit;
