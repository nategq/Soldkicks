begin;
do $$
declare
  fixtures jsonb := '[
    {"sku":"DIRDROP-24H","hours":23.5,"confirmation_hours":-2,"expected":"day-before"},
    {"sku":"DIRDROP-1H","hours":0.5,"confirmation_hours":-2,"expected":"hour-before"},
    {"sku":"DIRDROP-NOW","hours":-0.01,"confirmation_hours":-2,"expected":"launch-day"},
    {"sku":"DIRDROP-LATE","hours":23.5,"confirmation_hours":-0.25,"expected":null},
    {"sku":"DIRDROP-EARLY","hours":24.5,"confirmation_hours":-2,"expected":null}
  ]';
  fixture jsonb;
  launch_time timestamptz;
  release uuid;
  n int;
begin
  if has_function_privilege('anon','public.dropwatch_claim_email_alerts()','execute')
    or has_function_privilege('authenticated','public.dropwatch_claim_email_alerts()','execute') then
    raise exception 'DirectDrop claim must remain service-only';
  end if;

  for fixture in select value from jsonb_array_elements(fixtures)
  loop
    launch_time:=now()+make_interval(secs=>3600*(fixture->>'hours')::double precision);
    insert into public.releases(brand,model_name,style_code_sku,release_date,release_at,published,status,source_url)
      values('Nike','DirectDrop fixture',fixture->>'sku',(launch_time at time zone 'America/New_York')::date,
        launch_time,true,'confirmed','https://www.nike.com/launch') returning id into release;
    insert into public.dropwatch_email_subscriptions (release_id,email,requester_key,confirmed_at)
      values(release,lower(fixture->>'sku')||'@example.invalid',repeat('a',64),
        now()+make_interval(secs=>3600*(fixture->>'confirmation_hours')::double precision));
  end loop;

  select count(*) into n from public.dropwatch_claim_email_alerts() a
  join jsonb_array_elements(fixtures) f on a.style_code_sku=f->>'sku' and a.kind=f->>'expected';
  if n<>3 then raise exception 'Expected all three eligible timed reminder kinds, got %',n; end if;

  select count(*) into n from public.dropwatch_email_jobs j
    join public.dropwatch_email_subscriptions s on s.id=j.subscription_id
    where s.email like 'dirdrop-%@example.invalid';
  if n<>3 then raise exception 'Late, early or overlapping reminder claimed'; end if;

  select count(*) into n from public.dropwatch_claim_email_alerts() a where a.style_code_sku like 'DIRDROP-%';
  if n<>0 then raise exception 'Duplicate dispatched while initial lease active'; end if;
end;
$$;
rollback;
