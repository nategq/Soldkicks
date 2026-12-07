-- Run after release-candidates/soldkicks-direct-sandbox.sql in a rollback-only transaction.
insert into auth.users(id,email,role,aud,created_at,updated_at)
values
 ('6ebc0000-0000-4000-8000-000000000001','qa-direct-seller@soldkicks-sandbox.invalid','authenticated','authenticated',now(),now()),
 ('6ebc0000-0000-4000-8000-000000000002','qa-direct-buyer@soldkicks-sandbox.invalid','authenticated','authenticated',now(),now()),
 ('6ebc0000-0000-4000-8000-000000000003','qa-direct-other@soldkicks-sandbox.invalid','authenticated','authenticated',now(),now());
insert into public.marketplace_profiles(id,username) values
 ('6ebc0000-0000-4000-8000-000000000001','qa_direct_seller'),
 ('6ebc0000-0000-4000-8000-000000000002','qa_direct_buyer'),
 ('6ebc0000-0000-4000-8000-000000000003','qa_direct_other')
on conflict(id) do nothing;
update public.marketplace_profiles set seller_verified=true,stripe_account_id='acct_TestDirect',stripe_account_country='US'
where id='6ebc0000-0000-4000-8000-000000000001';
insert into public.sneaker_listings(id,seller_id,brand,model_name,main_color,us_size,photo_urls,listing_type,price_cents,status)
select id::uuid,'6ebc0000-0000-4000-8000-000000000001','Nike','Sandbox QA Direct '||label,'Black',9,
  array['https://example.invalid/fixture.png'],kind,1050,'active'
from (values ('6ebc0000-0000-4000-8000-000000000004','sale','buy_now'),
  ('6ebc0000-0000-4000-8000-000000000005','expire','buy_now'),
  ('6ebc0000-0000-4000-8000-000000000006','auction','timed_auction')) t(id,label,kind);
insert into soldkicks_direct_qa.fixtures(listing_id,buyer_id,seller_account)
select id,'6ebc0000-0000-4000-8000-000000000002','acct_TestDirect'
from public.sneaker_listings where id in ('6ebc0000-0000-4000-8000-000000000004','6ebc0000-0000-4000-8000-000000000005','6ebc0000-0000-4000-8000-000000000006');
set local role service_role;
do $$
declare b constant uuid:='6ebc0000-0000-4000-8000-000000000002'; other constant uuid:='6ebc0000-0000-4000-8000-000000000003';
 l constant uuid:='6ebc0000-0000-4000-8000-000000000004'; l2 constant uuid:='6ebc0000-0000-4000-8000-000000000005';
 la constant uuid:='6ebc0000-0000-4000-8000-000000000006'; acct constant text:='acct_TestDirect';
 sid constant text:='cs_test_SoldKicksFixture123'; pid constant text:='pi_SoldKicksFixture123';
 address constant jsonb:='{"name":"Test fixture","address":{"country":"US","line1":"Synthetic address","city":"Fixture","state":"NY","postal_code":"10001"}}';
 j jsonb; oid uuid; oid2 uuid;
begin
 if public.soldkicks_direct_sandbox_reserve(other,l,acct) is not null or
    public.soldkicks_direct_sandbox_reserve(b,l,'acct_Rogue') is not null or
    public.soldkicks_direct_sandbox_reserve(b,la,acct) is not null then raise exception 'fixture scope failed'; end if;
 j:=public.soldkicks_direct_sandbox_reserve(b,l,acct);
 oid:=(j->>'id')::uuid;
 if oid is null or j->>'feeCents' is distinct from '74' or j->>'totalCents' is distinct from '1050' or
    j->>'livemode' is distinct from 'false' or (public.soldkicks_direct_sandbox_reserve(b,l,acct)->>'id')::uuid is distinct from oid
    then raise exception 'fee or idempotency mismatch'; end if;
 begin
   update public.orders set stripe_session_id='cs_test_LegacyNotAllowed' where id=oid;
   raise exception 'legacy update did not fail';
 exception when raise_exception then
   if sqlerrm not like 'Scoped Direct Checkout%' then raise; end if;
 end;
 if public.soldkicks_direct_sandbox_bind(oid,acct,'cs_live_NotAllowed') or
    public.soldkicks_direct_sandbox_bind(oid,'acct_Wrong',sid) or
    not public.soldkicks_direct_sandbox_bind(oid,acct,sid) or
    not public.soldkicks_direct_sandbox_bind(oid,acct,sid) or
    public.soldkicks_direct_sandbox_bind(oid,acct,'cs_test_Different') or
    public.soldkicks_direct_sandbox_lookup(sid,'acct_Wrong') is not null then raise exception 'binding eligibility failed'; end if;
 if public.soldkicks_direct_sandbox_complete(oid,acct,sid,pid,'{}') or
    not public.soldkicks_direct_sandbox_complete(oid,acct,sid,pid,address) or
    not public.soldkicks_direct_sandbox_complete(oid,acct,sid,pid,address) or
    public.soldkicks_direct_sandbox_complete(oid,acct,sid,'pi_Different',address) or
    public.soldkicks_direct_sandbox_expire(oid,acct,sid) then raise exception 'reconciliation failed'; end if;
 if not exists(select 1 from public.orders where id=oid and shipping=address and status='awaiting_shipment') or
    not exists(select 1 from public.sneaker_listings where id=l and status='sold') then raise exception 'order not written'; end if;
 if not public.soldkicks_direct_sandbox_refund_record(oid,acct,pid,'re_FixturePartial',400,'pending') or
    not public.soldkicks_direct_sandbox_refund_record(oid,acct,pid,'re_FixturePartial',400,'succeeded') or
    public.soldkicks_direct_sandbox_refund_record(oid,acct,pid,'re_FixtureOver',651,'succeeded') or
    not public.soldkicks_direct_sandbox_refund_record(oid,acct,pid,'re_FixtureBalance',650,'succeeded') then raise exception 'refund math failed'; end if;
 oid2:=(public.soldkicks_direct_sandbox_reserve(b,l2,acct)->>'id')::uuid;
 if not public.soldkicks_direct_sandbox_bind(oid2,acct,'cs_test_ExpiryFixture') or
    not public.soldkicks_direct_sandbox_expire(oid2,acct,'cs_test_ExpiryFixture') or
    (public.soldkicks_direct_sandbox_reserve(b,l2,acct)->>'id')::uuid is not distinct from oid2
    then raise exception 'expiry and re-reservation failed'; end if;
end $$;
reset role;
set local role authenticated;
do $$ begin
 if has_function_privilege(current_user,'public.soldkicks_direct_sandbox_lookup(text,text)','EXECUTE') or
    has_schema_privilege(current_user,'soldkicks_direct_qa','USAGE') then raise exception 'public access is enabled'; end if;
end $$;
reset role;
select 'direct QA reservations, reconciliation, refunds, expiry and permissions passed' as check_result;
