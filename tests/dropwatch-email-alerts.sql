begin;
do $$
begin
  if has_table_privilege('anon','public.dropwatch_email_subscriptions','select')
     or has_function_privilege('authenticated','public.dropwatch_claim_email_alerts()','execute') then
    raise exception 'Email data or jobs are publicly accessible';
  end if;
end;
$$;

set local role service_role;
do $$
declare release uuid;
declare sub uuid;
declare launch_time timestamptz:=now()+interval '50 minutes';
declare n integer;
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,release_at,published,status,source_url)
    values('Nike','Email fixture','EMAIL-001',(launch_time at time zone 'America/New_York')::date,
      launch_time,true,'confirmed','https://www.nike.com/launch') returning id into release;
  select public.dropwatch_request_email(release,'qa@example.invalid','12345',repeat('a',64)) into sub;
  if sub is null then raise exception 'Subscription not staged'; end if;
  if public.dropwatch_request_email(release,'qa@example.invalid','12345',repeat('a',64)) is not null then
    raise exception 'Repeated unconfirmed request sent again';
  end if;
  select count(*) into n from public.dropwatch_claim_email_alerts();
  if n<>0 then raise exception 'Unconfirmed recipient allowed'; end if;
  update public.dropwatch_email_subscriptions set confirmed_at=now() where id=sub;
  select count(*) into n from public.dropwatch_claim_email_alerts() where kind='hour-before' and subscription_id=sub;
  if n<>1 then raise exception 'Hour-before alert not scheduled'; end if;
  select count(*) into n from public.dropwatch_claim_email_alerts();
  if n<>0 then raise exception 'Active lease delivered twice'; end if;
  update public.dropwatch_email_subscriptions set removed_at=now() where id=sub;
  update public.dropwatch_email_jobs set lease_until=now()-interval '1 minute' where subscription_id=sub;
  select count(*) into n from public.dropwatch_claim_email_alerts();
  if n<>0 then raise exception 'Unsubscribed recipient was claimed'; end if;
end;
$$;
rollback;
