-- Disposable PostgreSQL or explicitly authorized rolled-back Sandbox verification only.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 (md5('new-grouped-owner')::uuid,'qa-new-grouped-owner@soldkicks-sandbox.invalid',now()),
 (md5('new-grouped-buy')::uuid,'qa-new-grouped-buy@soldkicks-sandbox.invalid',now()),
 (md5('new-grouped-buy2')::uuid,'qa-new-grouped-buy2@soldkicks-sandbox.invalid',now());
set local role authenticated;
do $acl$ begin
  assert not has_function_privilege('public.reserve_official_grouped_sandbox_checkout(uuid,uuid,integer)','execute');
  assert not has_function_privilege('public.complete_official_grouped_sandbox_checkout(uuid,text,text,integer,integer,integer,jsonb)','execute');
  assert not has_function_privilege('public.expire_official_grouped_sandbox_checkout(uuid,text,integer,integer,integer)','execute');
end $acl$;
set local role service_role;
do $regression$
declare
  owner_id uuid:=md5('new-grouped-owner')::uuid;
  buyer_id uuid:=md5('new-grouped-buy')::uuid;
  second_buyer uuid:=md5('new-grouped-buy2')::uuid;
  a uuid; b uuid; legacy uuid; ordinary uuid;
  paid public.orders; expired public.orders; orphan public.orders; retry public.orders;
  item jsonb:='{"brand":"Jordan","model_name":"Sandbox Grouped QA Variant","style_code_sku":"QA-NEW-GROUPED","footwear_category":"men","condition":"Deadstock","box_status":"OG All","photo_urls":["/fixture.webp"]}';
  variants jsonb:='[{"footwear_sizing":"mens","size_system":"US","us_size":9,"price_cents":9000,"available_units":3},
    {"footwear_sizing":"mens","size_system":"US","us_size":10,"price_cents":12000,"available_units":4}]';
begin
  a:=public.save_official_inventory_variants(owner_id,item,variants,2400,1400,100,'generated local test',true);
  select v.listing_id into strict b from public.get_listing_variant_options(a) as v where v.us_size=10;
  legacy:=public.save_official_inventory_variants(owner_id,item||'{"model_name":"Sandbox QA Legacy Fixture","style_code_sku":"QA-PREVIOUS"}'::jsonb,variants,2400,1400,100,'fixture',true);
  ordinary:=public.save_official_inventory_variants(owner_id,item||'{"model_name":"Not a test fixture","style_code_sku":"QA-ORDINARY"}'::jsonb,variants,2400,1400,100,'fixture',true);
  begin
    perform public.reserve_official_grouped_sandbox_checkout(buyer_id,ordinary,1);
    raise check_violation using message='Non-fixture passed';
  exception when raise_exception then null;
  end;
  begin
    perform public.reserve_official_grouped_sandbox_checkout(buyer_id,legacy,1);
    raise check_violation using message='Legacy fixture passed new reservation';
  exception when raise_exception then null;
  end;
  begin
    perform public.reserve_official_variant_sandbox_checkout(buyer_id,a,1);
    raise check_violation using message='New fixture passed legacy reservation';
  exception when raise_exception then null;
  end;
  begin
    perform public.reserve_official_grouped_sandbox_checkout(owner_id,a,1);
    raise check_violation using message='Self checkout passed';
  exception when raise_exception then null;
  end;
  begin
    perform public.reserve_official_grouped_sandbox_checkout(buyer_id,a,4);
    raise check_violation using message='Oversell accepted';
  exception when raise_exception then null;
  end;
  paid:=public.reserve_official_grouped_sandbox_checkout(buyer_id,a,2);
  assert paid.official_variant_sandbox and paid.official_grouped_sandbox and paid.payment_livemode is false and paid.quantity=2;
  assert paid.unit_price_cents=9000 and paid.amount_cents=18000 and paid.fee_cents=0 and paid.stripe_account_id='';
  assert (public.reserve_official_grouped_sandbox_checkout(buyer_id,a,2)).id=paid.id;
  assert (select available_units from public.official_inventory where listing_id=a)=1;
  assert (select available_units from public.official_inventory where listing_id=b)=4;
  assert (select wholesale_cents from public.official_order_details where order_id=paid.id)=4800;
  begin
    perform public.reserve_official_grouped_sandbox_checkout(buyer_id,a,1);
    raise check_violation using message='Retry changed quantity';
  exception when raise_exception then null;
  end;
  begin
    perform public.complete_official_grouped_sandbox_checkout(paid.id,'cs_test_NewGroupedPaid','pi_NewGroupedPaid',2,9000,18000);
    raise check_violation using message='Unbound order accepted payment';
  exception when raise_exception then null;
  end;
  update public.orders set stripe_session_id='cs_test_NewGroupedPaid' where id=paid.id;
  begin
    update public.orders set stripe_session_id='cs_test_NewGroupedOther' where id=paid.id;
    raise check_violation using message='Session rebound';
  exception when raise_exception then null;
  end;
  begin
    perform public.complete_official_grouped_sandbox_checkout(paid.id,'cs_test_NewGroupedPaid','pi_NewGroupedPaid',3,6000,18000);
    raise check_violation using message='Same-total wrong quantity accepted';
  exception when raise_exception then null;
  end;
  begin
    perform public.expire_official_grouped_sandbox_checkout(paid.id,'cs_test_NewGroupedOther',2,9000,18000);
    raise check_violation using message='Wrong-session expiry accepted';
  exception when raise_exception then null;
  end;
  assert public.complete_official_grouped_sandbox_checkout(paid.id,'cs_test_NewGroupedPaid','pi_NewGroupedPaid',2,9000,18000);
  assert not public.complete_official_grouped_sandbox_checkout(paid.id,'cs_test_NewGroupedPaid','pi_NewGroupedPaid',2,9000,18000);
  assert (select status from public.orders where id=paid.id)='awaiting_shipment';
  assert (select stripe_payment_intent_id from public.orders where id=paid.id)='pi_NewGroupedPaid';
  assert (select payment_intent_id from public.official_order_details where order_id=paid.id)='pi_NewGroupedPaid';
  begin
    perform public.expire_official_grouped_sandbox_checkout(paid.id,'cs_test_NewGroupedPaid',2,9000,18000);
    raise check_violation using message='Paid expiry was allowed';
  exception when raise_exception then null;
  end;
  expired:=public.reserve_official_grouped_sandbox_checkout(buyer_id,b,4);
  update public.orders set stripe_session_id='cs_test_NewGroupedExpired' where id=expired.id;
  assert (select available_units from public.official_inventory where listing_id=b)=0;
  assert (select status from public.sneaker_listings where id=b)='queued';
  assert public.expire_official_grouped_sandbox_checkout(expired.id,'cs_test_NewGroupedExpired',4,12000,48000);
  assert not public.expire_official_grouped_sandbox_checkout(expired.id,'cs_test_NewGroupedExpired',4,12000,48000);
  assert (select available_units from public.official_inventory where listing_id=b)=4;
  assert (select available_units from public.official_inventory where listing_id=a)=1;
  begin
    perform public.complete_official_grouped_sandbox_checkout(expired.id,'cs_test_NewGroupedExpired','pi_NewGroupedExpired',4,12000,48000);
    raise check_violation using message='Already recycled stock took a payment';
  exception when raise_exception then null;
  end;
  orphan:=public.reserve_official_grouped_sandbox_checkout(buyer_id,b,4);
  update public.orders set checkout_expires_at=clock_timestamp()-interval '1 second' where id=orphan.id;
  retry:=public.reserve_official_grouped_sandbox_checkout(second_buyer,b,3);
  assert retry.id<>orphan.id and retry.quantity=3;
  assert (select status from public.orders where id=orphan.id)='expired';
  assert (select available_units from public.official_inventory where listing_id=b)=1;
  update public.orders set stripe_session_id='cs_test_NewGroupedAttached',checkout_expires_at=clock_timestamp()-interval '1 second' where id=retry.id;
  begin
    perform public.reserve_official_grouped_sandbox_checkout(buyer_id,b,2);
    raise check_violation using message='Attached hold was reclaimed by the unbound sweeper';
  exception when raise_exception then null;
  end;
  assert (select status from public.orders where id=retry.id)='pending';
  assert (select available_units from public.official_inventory where listing_id=b)=1;
end
$regression$;
rollback;
