-- Before running: BEGIN; execute supabase/release-candidates/official-bag-holds-sandbox-only.sql;
-- then run this file, then ROLLBACK; all in the same isolated Sandbox transaction.
insert into auth.users(id,email,email_confirmed_at) values
 (md5('bag-qa-owner')::uuid,'qa-bag-owner@soldkicks-sandbox.invalid',now()),
 (md5('bag-qa-buyer')::uuid,'qa-bag-buyer@soldkicks-sandbox.invalid',now());
do $acl$ begin
  assert not has_function_privilege('anon','public.reserve_official_bag_qa(uuid,uuid,jsonb)','execute');
  assert not has_function_privilege('authenticated','public.release_expired_official_bag_qa(uuid,uuid)','execute');
  assert has_function_privilege('service_role','public.reserve_official_bag_qa(uuid,uuid,jsonb)','execute');
  assert not has_table_privilege('service_role','public.official_bag_qa_holds','UPDATE');
end $acl$;
do $regression$
declare
  owner_id uuid:=md5('bag-qa-owner')::uuid;
  buyer_id uuid:=md5('bag-qa-buyer')::uuid;
  retry uuid:=pg_catalog.gen_random_uuid();
  a uuid; b uuid; test_hold uuid; count_before integer;
  items jsonb; overflow jsonb;
  item jsonb:='{"brand":"Jordan","model_name":"Sandbox Bag Fixture","footwear_category":"men","condition":"Deadstock","box_status":"OG All","photo_urls":["/fixture.webp"]}';
  variants jsonb:='[{"footwear_sizing":"mens","size_system":"US","us_size":9,"price_cents":9000,"available_units":3}]';
begin
  a:=public.save_official_inventory_variants(owner_id,item||'{"style_code_sku":"QA-BAG-ALPHA"}',variants,2400,1400,100,'generated local test',true);
  b:=public.save_official_inventory_variants(owner_id,item||'{"style_code_sku":"QA-BAG-BETA"}',variants,2400,1400,100,'generated local test',true);
  select count(*) into count_before from public.orders;
  items:=jsonb_build_array(jsonb_build_object('listing_id',a,'quantity',3),jsonb_build_object('listing_id',b,'quantity',2));
  overflow:=jsonb_build_array(jsonb_build_object('listing_id',least(a,b),'quantity',3),jsonb_build_object('listing_id',greatest(a,b),'quantity',4));
  begin
    perform public.reserve_official_bag_qa(buyer_id,retry,overflow);
    raise check_violation using message='Oversell passed';
  exception when raise_exception then null;
  end;
  assert (select count(*) from public.official_bag_qa_holds)=0;
  assert (select sum(available_units) from public.official_inventory where listing_id in (a,b))=6;
  begin
    perform public.reserve_official_bag_qa(owner_id,retry,items);
    raise check_violation using message='Self-checkout passed';
  exception when raise_exception then null;
  end;
  test_hold:=public.reserve_official_bag_qa(buyer_id,retry,items);
  assert test_hold=public.reserve_official_bag_qa(buyer_id,retry,jsonb_build_array(items->1,items->0));
  assert (select available_units from public.official_inventory where listing_id=a)=0;
  assert (select status from public.sneaker_listings where id=a)='queued';
  assert (select available_units from public.official_inventory where listing_id=b)=1;
  assert (select sum(quantity*unit_price_cents) from public.official_bag_qa_lines l where l.hold_id=test_hold)=45000;
  begin
    perform public.reserve_official_bag_qa(buyer_id,retry,jsonb_build_array(items->0,jsonb_build_object('listing_id',b,'quantity',1)));
    raise check_violation using message='Changed retry passed';
  exception when raise_exception then null;
  end;
  begin
    perform public.release_expired_official_bag_qa(buyer_id,test_hold);
    raise check_violation using message='Premature release passed';
  exception when raise_exception then null;
  end;
  update public.official_bag_qa_holds set expires_at=clock_timestamp()-interval '1 second' where id=test_hold;
  assert public.release_expired_official_bag_qa(buyer_id,test_hold);
  assert not public.release_expired_official_bag_qa(buyer_id,test_hold);
  assert (select sum(available_units) from public.official_inventory where listing_id in (a,b))=6;
  assert (select status from public.sneaker_listings where id=a)='active';
  assert (select count(*) from public.orders)=count_before;
  begin
    perform public.reserve_official_bag_qa(buyer_id,retry,items);
    raise check_violation using message='Released key reused';
  exception when raise_exception then null;
  end;
end $regression$;
select 'verified_atomic_official_bag_qa_holds' as checkpoint;
