-- Run against a disposable database with the discovery migration installed.
begin;
do $$
declare
  test_day date := (now() at time zone 'America/New_York')::date;
  test_month text := to_char(now() at time zone 'UTC','YYYY-MM');
  fake_id uuid := 'f5bb14a4-e59b-488b-b0e5-2729b0de49f8';
begin
  if has_function_privilege('anon','public.dropwatch_claim_kicksdb_discovery(date,date,text)','execute')
     or has_function_privilege('authenticated','public.dropwatch_claim_kicksdb_discovery(date,date,text)','execute') then
    raise exception 'discovery claims must not be public';
  end if;
  if has_table_privilege('anon','public.dropwatch_kicksdb_discovery_attempts','select')
     or has_table_privilege('authenticated','public.dropwatch_kicksdb_discovery_attempts','select') then
    raise exception 'discovery attempts must not be public';
  end if;
  insert into public.dropwatch_kicksdb_discovery_attempts(claim_day,quota_month,claimed_release)
  values(test_day,test_month,fake_id);
  if exists(select 1 from public.dropwatch_claim_kicksdb_discovery(test_day,test_day+61,test_month)) then
    raise exception 'duplicate daily claim';
  end if;
  perform public.dropwatch_finish_kicksdb_discovery(test_day,fake_id,960,'{"title":"must not cache"}'::jsonb);
  if not exists(select 1 from public.dropwatch_kicksdb_discovery_attempts where claim_day=test_day and finished and used=960 and fact is null) then
    raise exception 'depleted quota should not cache evidence';
  end if;
end $$;
rollback;
