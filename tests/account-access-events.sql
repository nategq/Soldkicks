begin;
insert into auth.users(id,email) values ('4546a29a-cf73-4c8b-86f3-d6928e278841','support-flow@example.invalid');
set local role service_role;
do $$
declare
  addr text:='support-flow@example.invalid';
  account uuid:='4546a29a-cf73-4c8b-86f3-d6928e278841';
begin
  perform public.record_soldkicks_password_attempt('unknown@example.invalid',false);
  perform public.record_soldkicks_password_attempt(addr,false);
  perform public.record_soldkicks_password_attempt(addr,false);
  assert not exists(select 1 from public.soldkicks_account_support_feed());
  perform public.record_soldkicks_password_attempt(addr,false);
  assert (select attempts from public.soldkicks_account_support_feed() where kind='failed_signin_threshold')=3;
  perform public.record_soldkicks_password_attempt(addr,false);
  assert (select count(*) from public.soldkicks_account_support_feed())=1;
  assert (select attempts from public.soldkicks_account_support_feed() where kind='failed_signin_threshold')=4;
  perform public.record_soldkicks_password_attempt(addr,true);
  perform public.record_soldkicks_password_attempt(addr,false);
  assert (select count(*) from public.soldkicks_account_support_feed())=1;
  perform public.record_soldkicks_password_reset(account);
  perform public.record_soldkicks_password_attempt(addr,false);
  assert (select count(*) from public.soldkicks_account_support_feed())=2;
  assert exists(select 1 from public.soldkicks_account_support_feed() where kind='password_reset_completed' and attempts is null);
  assert not has_function_privilege('authenticated','public.soldkicks_account_support_feed()','EXECUTE');
  assert not has_function_privilege('authenticated','public.record_soldkicks_password_reset(uuid)','EXECUTE');
  assert not has_function_privilege('anon','public.record_soldkicks_password_attempt(text,boolean)','EXECUTE');
end $$;
rollback;
