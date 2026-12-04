begin;
insert into public.sneaker_catalog(id,brand,model,style_code,review_status) values
  ('11111111-1111-4111-8111-111111111111','Nike','Example One','FAKE-1','approved'),
  ('22222222-2222-4222-8222-222222222222','Nike','Example Two','FAKE-2','pending');
set local role service_role;
do $$
declare ident text:=repeat('a',43);
declare first_id uuid:='11111111-1111-4111-8111-111111111111';
declare second_id uuid:='22222222-2222-4222-8222-222222222222';
declare scan uuid:='33333333-3333-4333-8333-333333333333';
begin
  for i in 1..6 loop
    assert public.public_smartscan_admit(ident,'feedback');
  end loop;
  assert not public.public_smartscan_admit(ident,'feedback');
  assert public.public_smartscan_admit(ident,'lookup');
  assert public.public_smartscan_feedback(gen_random_uuid(),ident,'approve',second_id,true,null,null,null) is null;
  assert public.public_smartscan_feedback(gen_random_uuid(),ident,'edit',first_id,false,second_id,null,null) is null;
  assert public.public_smartscan_feedback(scan,ident,'approve',first_id,true,null,null,null)='confirmed';
  assert public.public_smartscan_feedback(scan,ident,'edit',first_id,false,null,'Something','FAKE-3')='confirmed';
  assert public.public_smartscan_feedback(gen_random_uuid(),ident,'approve',first_id,true,null,null,null)='confirmed';
  assert public.public_smartscan_feedback(gen_random_uuid(),ident,'approve',first_id,false,null,null,null)='queued';
  assert public.public_smartscan_feedback(gen_random_uuid(),ident,'edit',first_id,false,null,'Something','FAKE-3')='queued';
end
$$;
reset role;
do $$
begin
  assert (select count(*)=1 from public.public_smartscan_match_signals);
  assert (select count(*)=2 from public.public_smartscan_feedback_queue where outcome='queued');
  assert (select count(*)=1 from public.sneaker_catalog where review_status='approved');
  assert not has_function_privilege('anon','public.public_smartscan_admit(text,text)','execute');
  assert not has_function_privilege('authenticated','public.public_smartscan_feedback(uuid,text,text,uuid,boolean,uuid,text,text)','execute');
  assert not has_table_privilege('anon','public.public_smartscan_feedback_queue','select');
end
$$;
rollback;
