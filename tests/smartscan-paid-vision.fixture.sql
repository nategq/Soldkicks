\set ON_ERROR_STOP on
-- Run on a disposable PostgreSQL development instance only. This is a fixture.
create schema auth;
create role anon;
create role authenticated;
create role service_role;
create table auth.users(id uuid primary key,email_confirmed_at timestamptz,is_anonymous boolean);
create table public.marketplace_profiles(id uuid primary key,seller_verified boolean,stripe_account_country text);
insert into auth.users values ('6e81626b-ae52-4bbb-abaf-c6d38962fac4',now(),false);
insert into public.marketplace_profiles values ('6e81626b-ae52-4bbb-abaf-c6d38962fac4',true,'US');
\ir ../supabase/release-candidates/soldkicks-smartscan-paid-vision.sql
do $$
declare u uuid:='6e81626b-ae52-4bbb-abaf-c6d38962fac4';
  ip text:=repeat('x',43); id uuid; a int;
begin
  if public.soldkicks_smartscan_paid_eligible(u) then raise exception 'starts closed'; end if;
  if has_function_privilege('anon','public.soldkicks_smartscan_reserve_paid_vision(uuid,text,uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.soldkicks_smartscan_paid_eligible(uuid)','EXECUTE')
    or has_table_privilege('service_role','soldkicks_smartscan_paid.permits','INSERT')
    or not has_function_privilege('service_role','public.soldkicks_smartscan_reserve_paid_vision(uuid,text,uuid)','EXECUTE')
    then raise exception 'unexpected grants'; end if;
  update soldkicks_smartscan_paid.control set enabled=true;
  if public.soldkicks_smartscan_reserve_paid_vision(u,ip,gen_random_uuid()) then raise exception 'unreviewed allowed'; end if;
  insert into soldkicks_smartscan_paid.eligible_users values(u,now()-interval '2 days',now()-interval '1 day');
  if public.soldkicks_smartscan_paid_eligible(u) then raise exception 'expired allowed'; end if;
  update soldkicks_smartscan_paid.eligible_users set reviewed_at=now(),expires_at=now()+interval '1 day';
  if not public.soldkicks_smartscan_paid_eligible(u) then raise exception 'eligible denied'; end if;
  id:=gen_random_uuid();
  if not public.soldkicks_smartscan_reserve_paid_vision(u,ip,id) then raise exception 'first denied'; end if;
  if public.soldkicks_smartscan_reserve_paid_vision(u,ip,id) then raise exception 'replay allowed'; end if;
  for a in 1..2 loop
    if not public.soldkicks_smartscan_reserve_paid_vision(u,ip,gen_random_uuid()) then raise exception 'in-limit denied'; end if;
  end loop;
  if public.soldkicks_smartscan_reserve_paid_vision(u,ip,gen_random_uuid()) then raise exception 'IP limit failed'; end if;
  insert into soldkicks_smartscan_paid.permits(session_id,ip_key,reserved_at) select gen_random_uuid(),repeat('y',43),now() from generate_series(1,96);
  if not public.soldkicks_smartscan_reserve_paid_vision(u,repeat('z',43),gen_random_uuid()) then raise exception 'last daily cent prematurely denied'; end if;
  if public.soldkicks_smartscan_reserve_paid_vision(u,repeat('a',43),gen_random_uuid()) then raise exception 'daily cap failed'; end if;
  update soldkicks_smartscan_paid.permits set reserved_at=now()-interval '48 hours';
  insert into soldkicks_smartscan_paid.permits(session_id,ip_key,reserved_at) select gen_random_uuid(),repeat('y',43),now()-interval '48 hours' from generate_series(1,899);
  if not public.soldkicks_smartscan_reserve_paid_vision(u,ip,gen_random_uuid()) then raise exception 'last monthly cent prematurely denied'; end if;
  if public.soldkicks_smartscan_reserve_paid_vision(u,ip,gen_random_uuid()) then raise exception 'monthly cap failed'; end if;
  update soldkicks_smartscan_paid.control set enabled=false;
  if public.soldkicks_smartscan_paid_eligible(u) then raise exception 'switch off ineffective'; end if;
end;
$$;
