-- Run against disposable Postgres after the global DropWatch follow migration.
\set ON_ERROR_STOP 1
begin;
insert into auth.users(id,email) values
  ('4e914e01-3c82-4a04-9317-efba3a626140','dropwatch-all-1@example.invalid'),
  ('4e914e01-3c82-4a04-9317-efba3a626141','dropwatch-all-2@example.invalid');
insert into public.releases(id,brand,model_name,style_code_sku,release_date,release_at,status,source_url,published)
select (format('4e914e01-3c82-4a04-9317-efba3a62614%s',n))::uuid, brand, model, 'DWA-'||n,
       ((now()+interval '2 hours') at time zone 'America/New_York')::date,
       now()+interval '2 hours',status,'https://example.invalid/releases',published
from (values (2,'Global Test A','First confirmed','confirmed',true),
             (3,'Global Test B','Other brand','confirmed',true),
             (4,'Global Test B','Rumor','rumored',true),
             (5,'Global Test A','Unpublished','confirmed',false))
     v(n,brand,model,status,published);

set local role authenticated;
select set_config('request.jwt.claim.sub','4e914e01-3c82-4a04-9317-efba3a626140',true),
  set_config('request.jwt.claims','{"sub":"4e914e01-3c82-4a04-9317-efba3a626140","role":"authenticated","is_anonymous":false}',true);
insert into public.dropwatch_follows(user_id,kind,target) values
  ('4e914e01-3c82-4a04-9317-efba3a626140','brand','global test a'),
  ('4e914e01-3c82-4a04-9317-efba3a626140','release','4e914e01-3c82-4a04-9317-efba3a626142'),
  ('4e914e01-3c82-4a04-9317-efba3a626140','site','soldkicks');
do $$ begin
  if (select count(*) from public.my_dropwatch_alerts() where due and id in
      ('4e914e01-3c82-4a04-9317-efba3a626142','4e914e01-3c82-4a04-9317-efba3a626143'))<>2
  then raise exception 'All-brand follow does not include a different brand, or produced duplicates'; end if;
  if exists(select 1 from public.my_dropwatch_alerts() where id in
      ('4e914e01-3c82-4a04-9317-efba3a626144','4e914e01-3c82-4a04-9317-efba3a626145'))
  then raise exception 'All-brand follow included a rumor or draft reminder'; end if;
  begin
    insert into public.dropwatch_follows(user_id,kind,target) values
      ('4e914e01-3c82-4a04-9317-efba3a626140','site','invalid');
    raise exception 'Invalid site follow allowed';
  exception when check_violation or insufficient_privilege then null;
  end;
  begin
    insert into public.dropwatch_follows(user_id,kind,target) values
      ('4e914e01-3c82-4a04-9317-efba3a626141','site','soldkicks');
    raise exception 'Cross-account site follow allowed';
  exception when insufficient_privilege then null;
  end;
end $$;
delete from public.dropwatch_follows where kind='site' and target='soldkicks';
do $$ begin
  if (select count(*) from public.my_dropwatch_alerts() where id in
      ('4e914e01-3c82-4a04-9317-efba3a626142','4e914e01-3c82-4a04-9317-efba3a626143'))<>1
  then raise exception 'Unfollowing site removed a targeted subscription or retained unrelated drops'; end if;
end $$;
rollback;
