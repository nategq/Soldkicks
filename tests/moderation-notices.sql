begin;
insert into auth.users(id,email,email_confirmed_at) values
 (md5('notice-admin')::uuid,'notice-admin@example.test',now()),
 (md5('notice-host')::uuid,'notice-host@example.test',now()),
 (md5('notice-other')::uuid,'notice-other@example.test',now());

do $$
begin
  assert not has_table_privilege('authenticated','public.marketplace_moderation_notices','SELECT');
  assert not has_function_privilege('anon','public.my_marketplace_moderation_notices(integer)','EXECUTE');
  assert not has_function_privilege('authenticated','public.claim_marketplace_moderation_notices()','EXECUTE');
end $$;

set local role service_role;
do $$
declare
  a uuid:=md5('notice-admin')::uuid; h uuid:=md5('notice-host')::uuid; o uuid:=md5('notice-other')::uuid;
  item uuid:=md5('notice-listing')::uuid; room uuid:=md5('notice-room')::uuid; job record;
  email text:='notice-admin@example.test';
  actual integer;
begin
  insert into public.sneaker_listings(id,seller_id,brand,us_size,photo_urls,listing_type,status,price_cents)
    values(item,h,'Fixture',9,array['/fixture.webp'],'buy_now','active',9000);
  perform public.moderator_hide_listing(a,email,item,'Prohibited listing sample');
  perform public.moderator_hide_listing(a,email,item,'Double click fixture');
  insert into public.live_streams(id,seller_id,title,status) values(room,h,'Notice room fixture','preparing');
  perform public.start_marketplace_live_room(room,h);
  perform public.post_marketplace_live_warning(a,email,room,'host','Private room notice');
  perform public.moderate_live_marketplace(a,email,'force_end','Room was off topic',room);
  perform public.moderate_live_marketplace(a,email,'force_end','Retry shutdown',room);
  perform public.set_marketplace_timed_restriction(a,email,h,'trade','1h','Trade restriction reason');
  perform public.set_marketplace_timed_restriction(a,email,h,'trade','lift','Review completed');
  insert into public.marketplace_moderation_actions(actor_id,action,target_user_id,reason)
    values(a,'admin_end_bid',h,'Normal administrative close');

  assert (select count(*) from public.marketplace_moderation_actions where target_user_id=h)>4;
  for job in select * from public.claim_marketplace_moderation_notices()
  loop
    assert job.user_id=h;
    assert job.reason not in ('Double click fixture','Retry shutdown','Normal administrative close','Review completed');
    if job.kind='set_timed_restriction' then
      assert job.restriction='trade' and job.duration='1h' and job.expires_at>now();
    end if;
    assert not public.finish_marketplace_moderation_notice(job.audit_id,gen_random_uuid(),'sent');
    assert public.finish_marketplace_moderation_notice(job.audit_id,job.lease,
      case when job.kind='warn_live' then 'retry' else 'sent' end);
  end loop;
  select count(*) into actual from public.claim_marketplace_moderation_notices();
  assert actual=0;
end $$;
reset role;

do $$
begin
  assert (select count(*) from public.marketplace_moderation_notices)=4;
  assert (select count(*) from public.marketplace_moderation_notices where delivery='sent')=3;
  assert (select count(*) from public.marketplace_moderation_notices where delivery='pending' and next_attempt_at>now())=1;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub',md5('notice-host')::uuid::text,true);
do $$
begin
  assert (select count(*) from public.my_marketplace_moderation_notices(0))=4;
  assert exists(select from public.my_marketplace_moderation_notices(0)
    where kind='warn_live' and reason='Private room notice');
end $$;
select set_config('request.jwt.claim.sub',md5('notice-other')::uuid::text,true);
do $$ begin assert not exists(select from public.my_marketplace_moderation_notices(0)); end $$;
reset role;

rollback;
