-- Run only in a disposable database with all preceding migrations.
begin;
insert into auth.users(id,email,email_confirmed_at) values
  (md5('sandbox-variant-owner')::uuid,'qa-owner@soldkicks-sandbox.invalid',now()),
  (md5('sandbox-variant-buyer')::uuid,'qa-buyer@soldkicks-sandbox.invalid',now());
set local role authenticated;
do $$
begin
  assert not has_function_privilege('public.reserve_official_variant_sandbox_checkout(uuid,uuid,integer)','execute');
end $$;
set local role service_role;
do $$
declare
  owner_id uuid:=md5('sandbox-variant-owner')::uuid;
  buyer_id uuid:=md5('sandbox-variant-buyer')::uuid;
  a uuid; b uuid; ordinary uuid; paid public.orders; expired public.orders;
  item jsonb:='{"brand":"Jordan","model_name":"Sandbox QA Variant","style_code_sku":"QA-VARIANT","footwear_category":"men","condition":"Deadstock","box_status":"OG All","photo_urls":["/fixture.webp"]}';
  variants jsonb:='[{"footwear_sizing":"mens","size_system":"US","us_size":9,"price_cents":9000,"available_units":3},
    {"footwear_sizing":"mens","size_system":"US","us_size":10,"price_cents":12000,"available_units":4}]';
begin
  a:=public.save_official_inventory_variants(owner_id,item,variants,2400,1400,100,'fixture',true);
  ordinary:=public.save_official_inventory_variants(owner_id,item||'{"model_name":"Not a test fixture","style_code_sku":"QA-ORDINARY"}'::jsonb,variants,2400,1400,100,'fixture',true);
  select v.listing_id into b from public.get_listing_variant_options(a) as v where v.us_size=10;
  begin
    perform public.reserve_official_variant_sandbox_checkout(buyer_id,ordinary,1);
    raise check_violation using message='Non-fixture inventory passed the test scope';
  exception when raise_exception then null;
  end;
  begin
    perform public.reserve_official_variant_sandbox_checkout(buyer_id,a,4);
    raise check_violation using message='Exact size oversold';
  exception when raise_exception then null;
  end;
  paid:=public.reserve_official_variant_sandbox_checkout(buyer_id,a,2);
  assert paid.official_variant_sandbox and paid.payment_livemode is false and paid.quantity=2;
  assert paid.unit_price_cents=9000 and paid.amount_cents=18000;
  assert (public.reserve_official_variant_sandbox_checkout(buyer_id,a,2)).id=paid.id;
  assert (select available_units from public.official_inventory where listing_id=a)=1;
  assert (select available_units from public.official_inventory where listing_id=b)=4;
  update public.orders set stripe_session_id='cs_test_QAPaid' where id=paid.id;
  begin
    perform public.complete_official_checkout(paid.id,'cs_test_QAPaid',18000,null,null,null,'pi_QAPaid',true,null,0);
    raise check_violation using message='Live evidence applied to a test reservation';
  exception when raise_exception then null;
  end;
  assert public.complete_official_checkout(paid.id,'cs_test_QAPaid',18000,null,null,null,'pi_QAPaid',false,null,0);
  assert not public.complete_official_checkout(paid.id,'cs_test_QAPaid',18000,null,null,null,'pi_QAPaid',false,null,0);
  assert (select available_units from public.official_inventory where listing_id=a)=1;

  expired:=public.reserve_official_variant_sandbox_checkout(buyer_id,b,4);
  assert expired.quantity=4 and expired.unit_price_cents=12000 and expired.amount_cents=48000;
  assert (select available_units from public.official_inventory where listing_id=b)=0;
  update public.orders set status='expired' where id=expired.id;
  update public.orders set status='expired' where id=expired.id;
  assert (select available_units from public.official_inventory where listing_id=b)=4;
  assert (select available_units from public.official_inventory where listing_id=a)=1;
end $$;
rollback;
