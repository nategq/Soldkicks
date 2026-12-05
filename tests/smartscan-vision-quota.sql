-- Run only in a dedicated SoldKicks test database after applying the quota migration.
begin;

do $$
declare
  client1 text:=repeat('a',43);
  client2 text:=repeat('b',43);
  frame1 text:=repeat('c',43);
  frame2 text:=repeat('d',43);
  frame3 text:=repeat('e',43);
  id1 uuid:=gen_random_uuid();
  previous_id uuid:=gen_random_uuid();
  old_id uuid:=gen_random_uuid();
  use_day date:=(clock_timestamp() at time zone 'UTC')::date;
begin
  if exists(select 1 from public.public_smartscan_vision_lifetime) then
    raise exception 'Expected a fresh and unused Pilot'; end if;
  if has_function_privilege('anon','public.public_smartscan_vision_admit(text,uuid,text)','execute') or
     has_function_privilege('authenticated','public.public_smartscan_vision_admit(text,uuid,text)','execute') or
     not has_function_privilege('service_role','public.public_smartscan_vision_admit(text,uuid,text)','execute') then
    raise exception 'incorrect RPC privilege boundary'; end if;
  if has_table_privilege('anon','public.public_smartscan_vision_permits','select') or
     has_table_privilege('authenticated','public.public_smartscan_vision_permits','insert') or
     has_table_privilege('service_role','public.public_smartscan_vision_permits','insert') or
     has_table_privilege('service_role','public.public_smartscan_vision_lifetime','insert') or
     has_table_privilege('service_role','public.public_smartscan_vision_daily','insert') then
    raise exception 'quota tables can be accessed outside the RPC'; end if;
  if public.public_smartscan_vision_admit('malformed',id1,frame1) or
     public.public_smartscan_vision_admit(client1,id1,'malformed') or
     public.public_smartscan_vision_admit(client1,null,frame1) then raise exception 'malformed request allowed'; end if;

  insert into public.public_smartscan_vision_permits values
    (previous_id,use_day-1,client2,frame3),(old_id,use_day-2,client2,frame3);
  insert into public.public_smartscan_vision_daily values(use_day-2,'global',2);
  if public.public_smartscan_vision_admit(client1,previous_id,frame1) then raise exception 'midnight session replay'; end if;
  if not public.public_smartscan_vision_admit(client1,id1,frame1) then raise exception 'first frame denied'; end if;
  if not exists(select 1 from public.public_smartscan_vision_permits where session_id=old_id) or
     not exists(select 1 from public.public_smartscan_vision_daily where quota_day=use_day-2) then
    raise exception 'historical evidence changed'; end if;
  if public.public_smartscan_vision_admit(client2,id1,frame2) or
     public.public_smartscan_vision_admit(client1,gen_random_uuid(),frame1) then
    raise exception 'duplicate session or frame accepted'; end if;
  if not public.public_smartscan_vision_admit(client1,gen_random_uuid(),frame2) then
    raise exception 'duplicate attempts burned client quota'; end if;
  if public.public_smartscan_vision_admit(client1,gen_random_uuid(),frame3) then
    raise exception 'third frame for client allowed'; end if;
  if not public.public_smartscan_vision_admit(client2,gen_random_uuid(),frame1) then
    raise exception 'different client denied due to reused image'; end if;
  begin
    update public.public_smartscan_vision_lifetime set permits=3660 where singleton;
    if public.public_smartscan_vision_admit(repeat('w',43),gen_random_uuid(),frame3) then
      raise exception 'lifetime quota overflow'; end if;
    raise sqlstate 'SKT22';
  exception when sqlstate 'SKT22' then null;
  end;
  for i in 1..7 loop
    if not public.public_smartscan_vision_admit(lpad(i::text,43,'q'),gen_random_uuid(),frame3) then
      raise exception 'global frame % unexpectedly denied', i+3; end if;
  end loop;
  if public.public_smartscan_vision_admit(repeat('z',43),gen_random_uuid(),frame3) then
    raise exception 'eleventh global frame allowed'; end if;
  if (select permits from public.public_smartscan_vision_lifetime where singleton)<>10 or
     (select count(*) from public.public_smartscan_vision_permits where quota_day=use_day)<>10 or
     (select hits from public.public_smartscan_vision_daily where quota_day=use_day and client_key='global')<>10 or
     (select sum(hits) from public.public_smartscan_vision_daily where quota_day=use_day and client_key<>'global')<>10 then
    raise exception 'partial or inconsistent reservation state'; end if;
end
$$;
rollback;
