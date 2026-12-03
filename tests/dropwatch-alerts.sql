-- Run in a disposable SoldKicks Postgres with both DropWatch migrations applied.
\set ON_ERROR_STOP 1
begin;

insert into auth.users(id,email) values
  ('5e914e01-3c82-4a04-9317-efba3a626140','dropwatch-fixture-1@example.invalid'),
  ('5e914e01-3c82-4a04-9317-efba3a626141','dropwatch-fixture-2@example.invalid');
insert into public.releases(id,brand,model_name,style_code_sku,release_date,release_at,status,source_url,published)
values
  ('5e914e01-3c82-4a04-9317-efba3a626142','DropWatch Test Brand','Fixture Due','DW-FIXTURE-DUE',
    ((now()+interval '2 hours') at time zone 'America/New_York')::date,now()+interval '2 hours','confirmed','https://example.invalid/releases',true),
  ('5e914e01-3c82-4a04-9317-efba3a626143','DropWatch Test Brand','Fixture Rumored','DW-FIXTURE-RUMOR',
    ((now()+interval '2 hours') at time zone 'America/New_York')::date,now()+interval '2 hours','rumored',null,true),
  ('5e914e01-3c82-4a04-9317-efba3a626144','DropWatch Test Brand','Fixture Hidden','DW-FIXTURE-HIDDEN',
    ((now()+interval '2 hours') at time zone 'America/New_York')::date,now()+interval '2 hours','confirmed','https://example.invalid/releases',false);

do $$ begin
  if has_function_privilege('anon','public.my_dropwatch_alerts()','execute') then raise exception 'Guest can execute personal alerts'; end if;
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub','5e914e01-3c82-4a04-9317-efba3a626140',true),
  set_config('request.jwt.claims','{"sub":"5e914e01-3c82-4a04-9317-efba3a626140","role":"authenticated","is_anonymous":false}',true);
insert into public.dropwatch_follows(user_id,kind,target) values
  ('5e914e01-3c82-4a04-9317-efba3a626140','brand','dropwatch test brand'),
  ('5e914e01-3c82-4a04-9317-efba3a626140','release','5e914e01-3c82-4a04-9317-efba3a626142')
on conflict(user_id,kind,target) do nothing;
insert into public.dropwatch_follows(user_id,kind,target) values
  ('5e914e01-3c82-4a04-9317-efba3a626140','brand','dropwatch test brand')
on conflict(user_id,kind,target) do nothing;
do $$ begin
  if (select count(*) from public.dropwatch_follows)<>2 then raise exception 'Duplicate follow persisted'; end if;
  if (select count(*) from public.my_dropwatch_alerts())<>1 then raise exception 'Alerts included duplicate, rumor or hidden release'; end if;
  if not exists(select 1 from public.my_dropwatch_alerts() where due and not changed) then raise exception 'Confirmed launch did not trigger 24h reminder'; end if;
  begin
    insert into public.dropwatch_follows(user_id,kind,target) values
      ('5e914e01-3c82-4a04-9317-efba3a626141','brand','dropwatch test brand');
    raise exception 'Cross-user follow allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.dropwatch_follows(user_id,kind,target) values
      ('5e914e01-3c82-4a04-9317-efba3a626140','release','5e914e01-3c82-4a04-9317-efba3a626144');
    raise exception 'Hidden release follow allowed';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub','5e914e01-3c82-4a04-9317-efba3a626141',true),
  set_config('request.jwt.claims','{"sub":"5e914e01-3c82-4a04-9317-efba3a626141","role":"authenticated","is_anonymous":false}',true);
do $$ begin
  if exists(select 1 from public.dropwatch_follows) then raise exception 'Cross-user read allowed'; end if;
  if exists(select 1 from public.my_dropwatch_alerts()) then raise exception 'Cross-user alert exposed'; end if;
end $$;
delete from public.dropwatch_follows where user_id='5e914e01-3c82-4a04-9317-efba3a626140';

reset role;
update public.dropwatch_follows set followed_at=now()-interval '5 minutes'
where user_id='5e914e01-3c82-4a04-9317-efba3a626140';
update public.releases set release_at=now()+interval '3 days',
  release_date=((now()+interval '3 days') at time zone 'America/New_York')::date
where id='5e914e01-3c82-4a04-9317-efba3a626142';
set local role authenticated;
select set_config('request.jwt.claim.sub','5e914e01-3c82-4a04-9317-efba3a626140',true),
  set_config('request.jwt.claims','{"sub":"5e914e01-3c82-4a04-9317-efba3a626140","role":"authenticated","is_anonymous":false}',true);
do $$ begin
  if (select count(*) from public.dropwatch_follows)<>2 then raise exception 'Cross-user deletion allowed'; end if;
  if not exists(select 1 from public.my_dropwatch_alerts() where changed and not due) then raise exception 'Date change missing or stale countdown still flagged'; end if;
end $$;
delete from public.dropwatch_follows;
do $$ begin
  if exists(select 1 from public.my_dropwatch_alerts()) then raise exception 'Unfollow did not remove alerts'; end if;
end $$;
rollback;
