begin;
alter table auth.users add column if not exists email_confirmed_at timestamptz;
insert into auth.users(id,email,email_confirmed_at) values
  (md5('warning-admin')::uuid,'warning-admin@example.test',clock_timestamp()),
  (md5('warning-host')::uuid,'warning-host@example.test',clock_timestamp()),
  (md5('warning-member')::uuid,'warning-member@example.test',clock_timestamp());
set local role service_role;
do $$
declare
  actor uuid:=md5('warning-admin')::uuid;
  host uuid:=md5('warning-host')::uuid;
  member_id uuid:=md5('warning-member')::uuid;
  room_id uuid:=md5('warning-room')::uuid;
  preparing_id uuid:=md5('warning-preparing')::uuid;
  address text:='warning-admin@example.test';
  posted uuid;
begin
  insert into public.live_streams (id,seller_id,title,status)
    values(room_id,host,'Warning fixture','live'),(preparing_id,member_id,'Preparing fixture','preparing');
  assert not has_function_privilege('anon','public.post_marketplace_live_warning(uuid,text,uuid,text,text)','EXECUTE');
  assert not has_function_privilege('authenticated','public.post_marketplace_live_warning(uuid,text,uuid,text,text)','EXECUTE');
  assert not has_table_privilege('authenticated','public.marketplace_public_live_warnings','INSERT');
  assert not has_table_privilege('anon','public.marketplace_moderation_actions','SELECT');
  begin
    perform public.post_marketplace_live_warning(member_id,address,room_id,'host','Unauthorized reason');
    raise check_violation using message='An ordinary account posted an official warning';
  exception when raise_exception then null; end;
  begin
    perform public.post_marketplace_live_warning(actor,address,preparing_id,'room','Room not active');
    raise check_violation using message='An official warning was issued in a non-live room';
  exception when raise_exception then null; end;
  posted:=public.post_marketplace_live_warning(actor,address,room_id,'host','Sensitive host note');
  assert exists(select 1 from public.marketplace_moderation_actions a where a.id=posted and a.target_user_id=host
    and a.actor_id=actor and a.reason='Sensitive host note' and a.action='warn_live' and a.detail->>'warningAudience'='host');
end $$;
reset role;
set local role anon;
do $$
begin
  assert not exists(select 1 from public.marketplace_public_live_warnings w where w.room_id=md5('warning-room')::uuid),
    'A private host-only warning was projected into public chat';
end $$;
reset role;
set local role service_role;
do $$
declare
  posted uuid;
begin
  posted:=public.post_marketplace_live_warning(md5('warning-admin')::uuid,'warning-admin@example.test',
    md5('warning-room')::uuid,'room','Private reason for the room notice');
  assert exists(select 1 from public.marketplace_moderation_actions a where a.id=posted
    and a.target_user_id=md5('warning-host')::uuid and a.detail->>'warningAudience'='room'
    and a.reason='Private reason for the room notice');
end $$;
reset role;
set local role anon;
do $$
begin
  assert (select count(*) from public.marketplace_public_live_warnings w where w.room_id=md5('warning-room')::uuid)=1,
    'A room-wide notice was not readable by guests';
  assert exists(select 1 from public.marketplace_public_live_warnings w where w.room_id=md5('warning-room')::uuid
    and (select count(*) from jsonb_object_keys(to_jsonb(w)))=3
    and to_jsonb(w) ?& array['room_id','created_at','id']),
    'The public projection carries confidential reason or account details';
end $$;
reset role;
update public.live_streams set status='ended' where id=md5('warning-room')::uuid;
set local role anon;
do $$
begin
  assert not exists(select 1 from public.marketplace_public_live_warnings w where w.room_id=md5('warning-room')::uuid),
    'An ended room continued displaying the live warning';
end $$;
rollback;
