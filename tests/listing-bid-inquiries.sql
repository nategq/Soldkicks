-- Run against an isolated database after the storefront bid and inquiry migrations.
begin;
insert into auth.users(id) values
  ('af000000-1111-4111-8111-000000000001'),
  ('af000000-1111-4111-8111-000000000002'),
  ('af000000-1111-4111-8111-000000000003');
update public.marketplace_profiles set seller_verified=true
  where id='af000000-1111-4111-8111-000000000001';

insert into public.sneaker_listings(
  id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,
  storefront_starts_at,storefront_duration_seconds,ends_at
) values
  ('bf000000-1111-4111-8111-000000000001','af000000-1111-4111-8111-000000000001','Jordan','Inquiry open',9,
   array['/fixture.webp'],'timed_auction',10000,'active',now()-interval '1 hour',7200,now()+interval '1 hour'),
  ('bf000000-1111-4111-8111-000000000002','af000000-1111-4111-8111-000000000001','Jordan','Inquiry scheduled',9,
   array['/fixture.webp'],'timed_auction',10000,'active',now()+interval '1 hour',3600,now()+interval '2 hours');

set local role anon;
do $$
begin
  assert not has_schema_privilege(current_user,'soldkicks_bid_inquiries_private','usage');
  assert not has_function_privilege(current_user,'public.list_storefront_bid_inquiries(uuid,integer)','execute');
  assert not has_function_privilege(current_user,'public.read_storefront_bid_inquiry(uuid,uuid,integer)','execute');
  assert not has_function_privilege(current_user,'public.send_storefront_bid_inquiry(uuid,uuid,text)','execute');
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','af000000-1111-4111-8111-000000000002',true);
do $$
declare listing uuid:='bf000000-1111-4111-8111-000000000001';
begin
  assert not has_schema_privilege(current_user,'soldkicks_bid_inquiries_private','usage');
  assert not exists (
    select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname='soldkicks_bid_inquiries_private' and c.relkind='r'
      and has_table_privilege(current_user,c.oid,'select')
  );
  assert not (public.list_storefront_bid_inquiries(listing)->>'accepting')::boolean,'default Off';
  begin
    perform public.send_storefront_bid_inquiry(listing,null,'No disclosure');
    assert false,'off listing should reject';
  exception when sqlstate 'PT409' then null; end;
end $$;
reset role;

select public.set_storefront_bid_messages('af000000-1111-4111-8111-000000000001','bf000000-1111-4111-8111-000000000001',true);
select public.set_storefront_bid_messages('af000000-1111-4111-8111-000000000001','bf000000-1111-4111-8111-000000000002',true);

set local role authenticated;
select set_config('request.jwt.claim.sub','af000000-1111-4111-8111-000000000002',true);
do $$
declare listing uuid:='bf000000-1111-4111-8111-000000000001';
  scheduled uuid:='bf000000-1111-4111-8111-000000000002';
  first_thread uuid;
begin
  assert (public.list_storefront_bid_inquiries(listing)->>'accepting')::boolean;
  begin
    perform public.send_storefront_bid_inquiry(scheduled,null,'too early');
    assert false,'scheduled listing should reject before opening';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform public.send_storefront_bid_inquiry(listing,null,repeat('a',501));
    assert false,'long messages must reject';
  exception when sqlstate 'PT400' then null; end;
  first_thread:=(public.send_storefront_bid_inquiry(listing,null,'Is the box included?')->>'threadId')::uuid;
  assert (public.send_storefront_bid_inquiry(listing,null,'Thank you.')->>'threadId')::uuid=first_thread,
    'one inquiry thread per buyer per listing';
  perform set_config('soldkicks.test_bid_inquiry',first_thread::text,true);
  assert public.read_storefront_bid_inquiry(listing,first_thread)->'messages' @> '[{"body":"Is the box included?","mine":true}]';
  assert jsonb_array_length(public.list_storefront_bid_inquiries(listing)->'threads')=1;
end $$;

select set_config('request.jwt.claim.sub','af000000-1111-4111-8111-000000000003',true);
do $$
declare listing uuid:='bf000000-1111-4111-8111-000000000001';
  stolen uuid:=current_setting('soldkicks.test_bid_inquiry')::uuid;
begin
  assert jsonb_array_length(public.list_storefront_bid_inquiries(listing)->'threads')=0,'other buyers cannot list thread';
  begin
    perform public.read_storefront_bid_inquiry(listing,stolen);
    assert false,'guessed inquiry access denied';
  exception when sqlstate 'PT404' then null; end;
  begin
    perform public.send_storefront_bid_inquiry(listing,stolen,'intrude');
    assert false,'guessed inquiry write denied';
  exception when sqlstate 'PT404' then null; end;
end $$;

select set_config('request.jwt.claim.sub','af000000-1111-4111-8111-000000000001',true);
do $$
declare listing uuid:='bf000000-1111-4111-8111-000000000001';
  existing uuid:=current_setting('soldkicks.test_bid_inquiry')::uuid;
begin
  assert public.read_storefront_bid_inquiry(listing,existing)->'messages' @> '[{"body":"Is the box included?","mine":false}]';
  assert jsonb_array_length(public.list_storefront_bid_inquiries(listing)->'threads')=1;
  begin
    perform public.send_storefront_bid_inquiry(listing,null,'unsolicited');
    assert false,'seller must not open new buyer conversation';
  exception when sqlstate 'PT404' then null; end;
  perform public.send_storefront_bid_inquiry(listing,existing,'Yes, the box is included.');
end $$;

select set_config('request.jwt.claim.sub','af000000-1111-4111-8111-000000000002',true);
do $$
declare listing uuid:='bf000000-1111-4111-8111-000000000001';
  existing uuid:=current_setting('soldkicks.test_bid_inquiry')::uuid;
begin
  for attempt in 1..3 loop
    perform public.send_storefront_bid_inquiry(listing,existing,'Follow-up '||attempt);
  end loop;
  begin
    perform public.send_storefront_bid_inquiry(listing,existing,'Too fast');
    assert false,'sender rate limit must reject sixth message in minute';
  exception when sqlstate 'PT429' then null; end;
end $$;
reset role;

select public.set_storefront_bid_messages('af000000-1111-4111-8111-000000000001','bf000000-1111-4111-8111-000000000001',false);
set local role authenticated;
select set_config('request.jwt.claim.sub','af000000-1111-4111-8111-000000000002',true);
do $$
declare listing uuid:='bf000000-1111-4111-8111-000000000001';
  existing uuid:=current_setting('soldkicks.test_bid_inquiry')::uuid;
begin
  assert not (public.list_storefront_bid_inquiries(listing)->>'accepting')::boolean,'read availability follows Off';
  assert public.read_storefront_bid_inquiry(listing,existing)->'messages' @> '[{"body":"Yes, the box is included.","mine":false}]';
  begin
    perform public.send_storefront_bid_inquiry(listing,existing,'Stale page');
    assert false,'toggle Off blocks even existing buyer thread writes';
  exception when sqlstate 'PT409' then null; end;
end $$;
reset role;

select public.set_storefront_bid_messages('af000000-1111-4111-8111-000000000001','bf000000-1111-4111-8111-000000000001',true);
select * from public.end_storefront_bid_now('af000000-1111-4111-8111-000000000001','bf000000-1111-4111-8111-000000000001');
set local role authenticated;
select set_config('request.jwt.claim.sub','af000000-1111-4111-8111-000000000002',true);
do $$
declare listing uuid:='bf000000-1111-4111-8111-000000000001';
  existing uuid:=current_setting('soldkicks.test_bid_inquiry')::uuid;
begin
  assert not (public.list_storefront_bid_inquiries(listing)->>'accepting')::boolean,'read availability follows effective close';
  begin
    perform public.send_storefront_bid_inquiry(listing,existing,'Late page');
    assert false,'effective early cutoff must reject stale writes';
  exception when sqlstate 'PT409' then null; end;
end $$;
select set_config('request.jwt.claim.sub','af000000-1111-4111-8111-000000000001',true);
do $$
declare listing uuid:='bf000000-1111-4111-8111-000000000001';
  existing uuid:=current_setting('soldkicks.test_bid_inquiry')::uuid;
begin
  perform public.send_storefront_bid_inquiry(listing,existing,'An existing private thread may still be answered.');
  assert public.read_storefront_bid_inquiry(listing,existing)->'messages' @> '[{"body":"An existing private thread may still be answered.","mine":true}]';
end $$;
reset role;
rollback;
