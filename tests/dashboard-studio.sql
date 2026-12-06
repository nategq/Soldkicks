-- Run only in an isolated Sandbox after migration; must have two auth users.
begin;
do $setup$
declare a uuid; b uuid;
begin
  select id into a from auth.users order by id limit 1;
  select id into b from auth.users where id<>a order by id limit 1;
  if a is null or b is null then raise exception 'Sandbox needs two auth users'; end if;
  perform set_config('dashboard_test.a',a::text,true);
  perform set_config('dashboard_test.b',b::text,true);
  if has_table_privilege('anon','public.dashboard_studio_preferences','SELECT') then raise exception 'Guest can read dashboard prefs'; end if;
end;
$setup$;
set local role authenticated;
select set_config('request.jwt.claim.sub',current_setting('dashboard_test.a'),true) is not null as actor_set;
insert into public.dashboard_studio_preferences(user_id,kind,theme,module_order,pinned,hidden)
values(auth.uid(),'buyer','obsidian',array['live','scan'],array['scan'],array['alerts'])
on conflict(user_id,kind) do update set theme=excluded.theme,module_order=excluded.module_order;
do $privacy$
begin
  if not exists(select from public.dashboard_studio_preferences where user_id=auth.uid() and kind='buyer' and theme='obsidian') then
    raise exception 'Owner cannot read saved preferences';
  end if;
  begin
    insert into public.dashboard_studio_preferences(user_id,kind,theme)
    values(current_setting('dashboard_test.b')::uuid,'buyer','concrete');
    raise exception 'Actor could create a different user’s dashboard';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.dashboard_studio_preferences set module_order=array['earnings'] where user_id=auth.uid() and kind='buyer';
    raise exception 'Seller modules persisted to buyer dashboard';
  exception when check_violation then null;
  end;
end;
$privacy$;
select set_config('request.jwt.claim.sub',current_setting('dashboard_test.b'),true) is not null as actor_swapped;
do $cross$
begin
  if exists(select from public.dashboard_studio_preferences where user_id=current_setting('dashboard_test.a')::uuid) then
    raise exception 'Second user can read owner preference row';
  end if;
  update public.dashboard_studio_preferences set theme='carbon' where user_id=current_setting('dashboard_test.a')::uuid;
  if found then raise exception 'Second user can overwrite owner preferences'; end if;
end;
$cross$;
rollback;
