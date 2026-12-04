begin;
insert into public.sneaker_catalog(id,brand,model,style_code,review_status) values
  ('11111111-1111-4111-8111-111111111111','Nike','Example One','FAKE-1','approved'),
  ('22222222-2222-4222-8222-222222222222','Nike','Example Two','FAKE-2','pending');
set local role service_role;
do $$
declare ident text:=repeat('z',43);
declare matched uuid:='11111111-1111-4111-8111-111111111111';
declare pending uuid:='22222222-2222-4222-8222-222222222222';
declare edit_scan uuid:=gen_random_uuid();
declare no_size_scan uuid:=gen_random_uuid();
begin
  assert public.public_smartscan_feedback_with_size(gen_random_uuid(),ident,'approve',matched,true,null,null,null,'US 10') is null;
  assert public.public_smartscan_feedback_with_size(gen_random_uuid(),ident,'edit',matched,true,matched,null,null,'untrusted text') is null;
  assert public.public_smartscan_feedback_with_size(gen_random_uuid(),ident,'edit',matched,true,pending,null,null,'US 10') is null;
  assert public.public_smartscan_feedback_with_size(edit_scan,ident,'edit',matched,true,matched,null,null,'EU 42 2/3')='queued';
  assert public.public_smartscan_feedback_with_size(edit_scan,ident,'edit',matched,true,matched,null,null,'EU 43') is null;
  assert public.public_smartscan_feedback_with_size(edit_scan,ident,'edit',matched,true,matched,null,null,'EU 42 2/3')='queued';
  assert exists(select 1 from public.public_smartscan_feedback_queue where scan_id=edit_scan and proposed_size_tag='EU 42 2/3' and reviewed_at is null);
  assert not exists(select 1 from public.sneaker_catalog_verified_size_tags where catalog_id=matched);
  assert public.public_smartscan_review_size(edit_scan);
  assert not public.public_smartscan_review_size(edit_scan);
  assert exists(select 1 from public.sneaker_catalog_verified_size_tags where catalog_id=matched and size_tag='EU 42 2/3');
  assert public.public_smartscan_feedback_with_size(no_size_scan,ident,'edit',matched,false,null,'New model',null,null)='queued';
  assert not public.public_smartscan_review_size(no_size_scan);
  assert public.public_smartscan_feedback_with_size(gen_random_uuid(),ident,'approve',matched,true,null,null,null,null)='confirmed';
  assert (select confirmations from public.public_smartscan_exact_rank(array[matched]))=1;
  assert not exists(select 1 from public.public_smartscan_exact_rank(array[pending]));
end $$;
reset role;
do $$
begin
  assert not has_function_privilege('anon','public.public_smartscan_review_size(uuid)','execute');
  assert not has_function_privilege('authenticated','public.public_smartscan_feedback_with_size(uuid,text,text,uuid,boolean,uuid,text,text,text)','execute');
  assert not has_table_privilege('anon','public.sneaker_catalog_verified_size_tags','select');
end $$;
rollback;
