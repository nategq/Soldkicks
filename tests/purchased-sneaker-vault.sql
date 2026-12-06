-- Run only against a disposable PostgreSQL database seeded by this fixture.
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
do $disabled$
begin
  assert not public.purchased_sneaker_vault_ready();
  assert public.my_purchased_sneaker_vault() is null;
  assert not public.set_purchased_sneaker_vault_visibility(true);
  assert not public.set_purchased_sneaker_vault_pair('10000000-0000-4000-8000-000000000011',true);
end $disabled$;
reset role;
update public.purchased_sneaker_vault_rollout set enabled=true where singleton;
set local role authenticated;
do $test$
declare
  me uuid:='10000000-0000-4000-8000-000000000001';
  eligible uuid:='10000000-0000-4000-8000-000000000011';
  unpaid uuid:='10000000-0000-4000-8000-000000000012';
  sandbox uuid:='10000000-0000-4000-8000-000000000013';
  other_buyer uuid:='10000000-0000-4000-8000-000000000014';
  unselected uuid:='10000000-0000-4000-8000-000000000015';
  refunded uuid:='10000000-0000-4000-8000-000000000016';
begin
  assert not has_table_privilege('public.purchased_sneaker_vault_pairs','select,insert,update,delete');
  assert not has_table_privilege('public.purchased_sneaker_vault_rollout','select,insert,update,delete');
  assert not has_table_privilege('public.purchased_sneaker_vault_settings','select,insert,update,delete');
  assert not has_function_privilege('public.eligible_purchased_sneaker_vault_pairs(uuid)','execute');
  assert (public.my_purchased_sneaker_vault()->>'public')::boolean is false;
  assert jsonb_array_length(public.my_purchased_sneaker_vault()->'pairs')=2;
  assert (select count(*) from public.public_purchased_sneaker_rotation(me))=0;
  assert not public.set_purchased_sneaker_vault_pair(unpaid,true);
  assert not public.set_purchased_sneaker_vault_pair(sandbox,true);
  assert not public.set_purchased_sneaker_vault_pair(other_buyer,true);
  assert not public.set_purchased_sneaker_vault_pair(refunded,true);
  assert public.set_purchased_sneaker_vault_pair(eligible,true);
  assert (select count(*) from public.public_purchased_sneaker_rotation(me))=0;
  assert public.set_purchased_sneaker_vault_visibility(true);
  assert (select jsonb_agg(jsonb_build_object('pair_name',r.pair_name)) from public.public_purchased_sneaker_rotation(me) r)
    ='[{"pair_name":"Jordan One"}]'::jsonb;
  assert public.set_purchased_sneaker_vault_pair(unselected,true);
  assert (select item->>'photo_path' from jsonb_array_elements(public.my_purchased_sneaker_vault()->'pairs') item where item->>'pair_name'='Nike Two') is null;
  assert public.set_purchased_sneaker_vault_pair(unselected,false);
  assert public.set_purchased_sneaker_vault_visibility(false);
  assert (select count(*) from public.public_purchased_sneaker_rotation(me))=0;
  assert public.set_purchased_sneaker_vault_visibility(true);
end $test$;
reset role;
insert into public.refund_cases(order_id,status) values('10000000-0000-4000-8000-000000000011','Open');
set local role anon;
do $anon$ begin
  assert not has_table_privilege('public.purchased_sneaker_vault_pairs','select,insert,update,delete');
  assert not has_function_privilege('public.my_purchased_sneaker_vault()','execute');
  assert not has_function_privilege('public.set_purchased_sneaker_vault_pair(uuid,boolean)','execute');
  assert not has_function_privilege('public.set_purchased_sneaker_vault_visibility(boolean)','execute');
  assert (select count(*) from public.public_purchased_sneaker_rotation('10000000-0000-4000-8000-000000000001'))=0;
end $anon$;
rollback;
