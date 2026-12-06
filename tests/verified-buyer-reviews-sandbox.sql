-- Disposable Supabase Sandbox only. Every synthetic row is rolled back.
begin;
insert into auth.users(id) select md5('verified-review-fixture-account-'||n)::uuid from generate_series(1,3)n;
update public.marketplace_profiles set seller_verified=true where id=md5('verified-review-fixture-account-2')::uuid;

insert into public.orders(id,buyer_id,seller_id,status,amount_cents,fee_cents,stripe_account_id,
  stripe_session_id,payment_livemode,is_official,checkout_expires_at,shipped_at,delivered_at,shipping_carrier,tracking_number)
select md5('verified-review-fixture-order-'||n)::uuid,
  md5('verified-review-fixture-account-1')::uuid,md5('verified-review-fixture-account-2')::uuid,
  case when n=3 then 'paid' else 'delivered' end,10000,case when n=2 then 0 else 700 end,
  case when n=2 then '' else 'acct_fixture' end,
  case when n=4 then 'cs_test_' else 'cs_live_' end||'VerifiedReviewFixture'||n,
  n<>4,n=2,now(),case when n<>3 then now() end,case when n<>3 then now() end,
  case when n<>3 then 'UPS' end,case when n<>3 then 'fixture-track-'||n end
from generate_series(1,5)n;
insert into public.refund_cases(order_id,reason,details,status)
values(md5('verified-review-fixture-order-5')::uuid,'Never arrived','Synthetic full refund','Refunded');

set local role authenticated;
select set_config('request.jwt.claim.sub',md5('verified-review-fixture-account-3')::uuid::text,true);
do $$ begin
  if exists(select 1 from public.buyer_review_states(array[md5('verified-review-fixture-order-1')::uuid])) then
    raise exception 'Other account can see review state';
  end if;
  begin
    perform public.submit_delivered_buyer_review(md5('verified-review-fixture-order-1')::uuid,5,'','{}');
    raise exception 'Nonbuyer was allowed to review';
  exception when insufficient_privilege then null;
  end;
end $$;
select set_config('request.jwt.claim.sub',md5('verified-review-fixture-account-1')::uuid::text,true);
do $$
declare normal uuid:=md5('verified-review-fixture-order-1')::uuid; n integer;
begin
  if not exists(select 1 from public.buyer_review_states(array[normal]) where state='eligible') then
    raise exception 'Buyer cannot review delivered order';
  end if;
  foreach n in array array[3,4,5] loop
    begin
      perform public.submit_delivered_buyer_review(md5('verified-review-fixture-order-'||n)::uuid,5,'','{}');
      raise exception 'Ineligible purchase allowed: %',n;
    exception when insufficient_privilege then null;
    end;
  end loop;
  begin
    perform public.submit_delivered_buyer_review(normal,5,'example@example.com','{}');
    raise exception 'Contact information was allowed';
  exception when invalid_parameter_value then null;
  end;
  perform public.submit_delivered_buyer_review(normal,5,'',array['as-described']);
  perform public.submit_delivered_buyer_review(normal,1,'duplicate','{}');
  perform public.submit_delivered_buyer_review(md5('verified-review-fixture-order-2')::uuid,4,'Great service.',array['great-packaging']);
  if not exists(select 1 from public.buyer_review_states(array[normal]) where state='submitted') then
    raise exception 'Buyer cannot see submitted review state';
  end if;
end $$;

reset role;
set local role anon;
do $$
declare seller uuid:=md5('verified-review-fixture-account-2')::uuid;
  normal jsonb:=public.verified_buyer_reviews(seller,false);
  official jsonb:=public.verified_buyer_reviews(null,true);
  public_row jsonb:=normal->'reviews'->0;
begin
  if normal->>'count'<>'1' or normal->>'average'<>'5.0' or public_row->>'rating'<>'5' then
    raise exception 'Duplicate changed the independent rating or Official leaked into it';
  end if;
  if public_row?'order_id' or public_row?'buyer_id' or public_row->>'comment' is not null then
    raise exception 'Private fields or fallback comment were exposed';
  end if;
  if not exists(select 1 from jsonb_array_elements(official->'reviews') a where a->>'comment'='Great service.') then
    raise exception 'Official review not returned';
  end if;
end $$;
rollback;
