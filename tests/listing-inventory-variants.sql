-- Disposable database only: no real users, live Stripe sessions, or inventory.
begin;

insert into auth.users(id,email,email_confirmed_at) values
  (md5('variant-owner')::uuid,'variant-admin@example.org',now()),
  (md5('variant-seller')::uuid,'variant-seller@example.org',now()),
  (md5('variant-buyer-a')::uuid,'variant-buyer-a@example.org',now()),
  (md5('variant-buyer-b')::uuid,'variant-buyer-b@example.org',now());
update public.marketplace_profiles set seller_verified=true where id=md5('variant-seller')::uuid;

set local role authenticated;
do $$
begin
  assert not has_function_privilege('public.reserve_official_live_checkout(uuid,uuid,integer)','execute');
  assert not has_function_privilege('public.save_official_inventory_variants(uuid,jsonb,jsonb,integer,integer,integer,text,boolean)','execute');
  assert not has_function_privilege('public.create_seller_inventory_variants(uuid,jsonb,jsonb)','execute');
  assert not has_function_privilege('public.adjust_seller_inventory_variant(uuid,uuid,integer)','execute');
  assert not has_function_privilege('public.get_listing_variant_options(uuid)','execute');
end $$;

set local role service_role;
do $$
declare
  owner_id uuid:=md5('variant-owner')::uuid;
  seller_id uuid:=md5('variant-seller')::uuid;
  buyer_a uuid:=md5('variant-buyer-a')::uuid;
  buyer_b uuid:=md5('variant-buyer-b')::uuid;
  official_child uuid; child_size_10 uuid; group_id uuid; independent_child uuid; hidden_child uuid; unpublished_child uuid;
  purchase public.orders; later_order public.orders; result jsonb;
  item jsonb:='{"brand":"Jordan","model_name":"Grouped fixture","style_code_sku":"GROUP-FIXTURE","size_system":"US","condition":"Deadstock","box_status":"OG All","photo_urls":["/fixture.webp"]}';
  rows jsonb:='[{"footwear_sizing":"mens","size_system":"US","us_size":8,"price_cents":8000,"available_units":0},{"footwear_sizing":"mens","size_system":"US","us_size":9,"price_cents":9000,"available_units":3},{"footwear_sizing":"mens","size_system":"US","us_size":10,"price_cents":12000,"available_units":4}]';
  shipping jsonb:='{"address":{"line1":"Fixture","country":"US"}}';
begin
  begin
    perform public.save_official_inventory_variants(owner_id,item,rows||jsonb_build_object('footwear_sizing','mens','size_system','US','us_size',9,'price_cents',500,'available_units',10),100,100,100,'fixture',true);
    raise check_violation using message='Duplicate sizes were accepted';
  exception when raise_exception then null;
  end;
  assert not exists(select 1 from public.sneaker_listings l where l.style_code_sku='GROUP-FIXTURE');
  official_child:=public.save_official_inventory_variants(owner_id,item,rows,2400,1400,100,'fixture',true);
  select l.listing_group_id into group_id from public.sneaker_listings l where l.id=official_child and l.us_size=9;
  assert group_id is not null,'returned first visible stocked child';
  assert (select count(*) from public.sneaker_listings l where l.listing_group_id=group_id)=3;
  select o.listing_id into child_size_10 from public.get_listing_variant_options(official_child) o where o.us_size=10;
  assert (select count(*) from public.get_listing_variant_options(official_child))=2,'zero stock must stay hidden';
  assert (select o.price_cents from public.get_listing_variant_options(official_child) o where o.us_size=10)=12000;
  assert exists(select 1 from public.official_storefront_grouped_listing_ids(null,50,0) where listing_id=official_child),
    'Official shop shows the lowest priced in-stock size as the single parent card';
  assert not exists(select 1 from public.official_storefront_grouped_listing_ids(official_child,50,0)
    where listing_id in (official_child,child_size_10)), 'More from Official must not repeat a selected product under a different size';

  assert (select o.available_units from public.get_listing_variant_options(official_child) o where o.us_size=10)=4;
  result:=public.home_sneakers(true,50);
  assert (select count(*) from jsonb_array_elements(result) as r where (r->>'listing_group_id')::uuid=group_id)=1;
  assert exists(select 1 from jsonb_array_elements(result) as r where (r->>'id')::uuid=official_child and (r->>'price_cents')::integer=9000 and r->>'footwear_sizing'='mens'),'cheapest stocked size should represent group';
  result:=public.marketplace_rotated_items('sneakers','buy_now','GROUP-FIXTURE',10,0);
  assert jsonb_array_length(result)=1 and (result->0->>'id')::uuid=official_child and result->0->>'footwear_sizing'='mens';
  begin
    perform public.reserve_official_live_checkout(buyer_a,official_child);
    raise check_violation using message='Legacy checkout bypassed variant size/quantity reservation';
  exception when raise_exception then null;
  end;
  begin
    perform public.reserve_manual_market_checkout(buyer_a,official_child,null,false,true);
    raise check_violation using message='Independent Preview checkout bypassed grouped reservations';
  exception when raise_exception then null;
  end;
  begin
    perform public.reserve_official_live_checkout(owner_id,official_child,1);
    raise check_violation using message='Owner self checkout was accepted';
  exception when raise_exception then null;
  end;
  begin
    perform public.reserve_official_live_checkout(buyer_a,official_child,4);
    raise check_violation using message='Checkout exceeded exact stock in selected size';
  exception when raise_exception then null;
  end;
  purchase:=public.reserve_official_live_checkout(buyer_a,official_child,2);
  assert purchase.quantity=2 and purchase.unit_price_cents=9000 and purchase.amount_cents=18000
    and purchase.sneaker_footwear_sizing='mens' and purchase.payment_livemode and purchase.is_official and purchase.stripe_account_id='' and purchase.fee_cents=0;
  assert (select wholesale_cents from public.official_order_details where order_id=purchase.id)=4800;
  assert (select shipping_cents from public.official_order_details where order_id=purchase.id)=2800;
  assert (select fulfillment_cents from public.official_order_details where order_id=purchase.id)=200;
  assert (select available_units from public.official_inventory where listing_id=official_child)=1;
  assert (select available_units from public.official_inventory where listing_id=child_size_10)=4;
  assert (public.reserve_official_live_checkout(buyer_a,official_child,2)).id=purchase.id;
  begin
    perform public.reserve_official_live_checkout(buyer_a,official_child,1);
    raise check_violation using message='A changed retry incorrectly reused a Stripe order';
  exception when raise_exception then null;
  end;
  begin
    update public.orders set quantity=1,amount_cents=9000 where id=purchase.id;
    raise check_violation using message='Order quantity snapshot was mutated';
  exception when raise_exception then null;
  end;
  begin
    update public.official_inventory set available_units=9999 where listing_id=official_child;
    raise check_violation using message='Pending multi-unit quantity not counted toward safe restoration limit';
  exception when raise_exception then null;
  end;
  later_order:=public.reserve_official_live_checkout(buyer_b,official_child,1);
  assert (select available_units from public.official_inventory where listing_id=official_child)=0;
  assert (select count(*) from public.get_listing_variant_options(official_child))=1,'sold-out size is hidden but its sibling stays visible';
  assert (public.home_sneakers(true,50)->0->>'id')::uuid=child_size_10,'feed switches to a stocked size';
  assert exists(select 1 from public.official_storefront_grouped_listing_ids(null,50,0) where listing_id=child_size_10),
    'Official shop replaces sold-out representative with an available size';
  update public.orders set stripe_session_id='cs_fixture_variant_provider_expiry',
    checkout_expires_at=clock_timestamp()-interval '1 minute' where id=purchase.id;
  begin
    perform public.reserve_official_live_checkout(buyer_b,official_child,2);
    raise check_violation using message='Local timeout reclaimed a provider-bound reservation or changed an existing order';
  exception when raise_exception then null;
  end;
  assert (select status from public.orders where id=purchase.id)='pending';
  update public.orders set status='expired' where id=purchase.id;
  update public.orders set status='expired' where id=purchase.id;
  assert (select available_units from public.official_inventory where listing_id=official_child)=2,'duplicate expiration must not re-add stock';
  update public.orders set stripe_session_id='cs_fixture_variant_paid' where id=later_order.id;
  begin
    perform public.complete_official_checkout(later_order.id,'cs_fixture_variant_paid',9000,shipping,null,null,'pi_fixture_variant',false,291,0);
    raise check_violation using message='Sandbox evidence completed direct live order';
  exception when raise_exception then null;
  end;
  assert public.complete_official_checkout(later_order.id,'cs_fixture_variant_paid',9000,shipping,null,null,'pi_fixture_variant',true,291,0);
  assert (select available_units from public.official_inventory where listing_id=official_child)=2,'paid orders must not restore inventory';
  purchase:=public.reserve_official_live_checkout(buyer_b,child_size_10,4);
  assert purchase.quantity=4 and purchase.unit_price_cents=12000 and purchase.amount_cents=48000;
  update public.orders set checkout_expires_at=clock_timestamp()-interval '1 minute' where id=purchase.id;
  later_order:=public.reserve_official_live_checkout(buyer_a,child_size_10,4);
  assert (select status from public.orders where id=purchase.id)='expired';
  assert later_order.quantity=4 and (select available_units from public.official_inventory where listing_id=child_size_10)=0,
    'unbound stale order restores and reserves exact stock, even when sold out';
  purchase:=later_order;
  perform public.moderator_hide_listing(owner_id,'variant-admin@example.org',child_size_10,'Fixture stock takedown');
  update public.orders set status='expired' where id=purchase.id;
  assert (select available_units from public.official_inventory where listing_id=child_size_10)=4;
  assert (select status from public.sneaker_listings where id=child_size_10)='queued','expiration cannot resurface a moderated size';
  assert not exists(select 1 from public.get_listing_variant_options(child_size_10));
  assert (select count(*) from public.get_listing_variant_options(official_child))=1;

  unpublished_child:=public.save_official_inventory_variants(owner_id,item||jsonb_build_object('model_name','Private grouped fixture'),
    rows,2400,1400,100,'private fixture',false);
  assert (select count(*) from public.get_listing_variant_options(unpublished_child))=0;

  independent_child:=public.create_seller_inventory_variants(seller_id,item||jsonb_build_object('model_name','Seller grouped fixture'),rows);
  assert (select o.available_units from public.get_listing_variant_options(independent_child) o where o.us_size=9)=3;
  select l.id into hidden_child from public.sneaker_listings l
    where l.listing_group_id=(select c.listing_group_id from public.sneaker_listings c where c.id=independent_child) and l.us_size=8;
  begin
    perform public.adjust_seller_inventory_variant(owner_id,hidden_child,2);
    raise check_violation using message='Non-owner edited another seller variant';
  exception when raise_exception then null;
  end;
  assert public.adjust_seller_inventory_variant(seller_id,hidden_child,2)=2;
  assert (select count(*) from public.get_listing_variant_options(independent_child))=3;
  assert public.adjust_seller_inventory_variant(seller_id,hidden_child,0)=0;
  assert (select count(*) from public.get_listing_variant_options(independent_child))=2;
  assert jsonb_array_length(public.home_independent_sneakers(50,0))=1;
  begin
    perform public.reserve_official_live_checkout(buyer_a,independent_child,1);
    raise check_violation using message='Independent inventory bypassed Stripe Connect gating';
  exception when raise_exception then null;
  end;
end $$;

-- Mixed size scales and equal numeric Men’s/Women’s slots must coexist, remain
-- separately priced/stocked, and stay immutable through pending-order retries.
do $$
declare
  owner_id uuid:=md5('variant-owner')::uuid;
  seller_id uuid:=md5('variant-seller')::uuid;
  buyer_id uuid:=md5('variant-buyer-a')::uuid;
  public_ref uuid; women_ref uuid; men_ref uuid; eu_ref uuid; seller_ref uuid;
  purchase public.orders;
  item jsonb:='{"brand":"Jordan","model_name":"Mixed sizing fixture","style_code_sku":"MIXED-FIX","size_system":"US","footwear_sizing":"mens","condition":"Deadstock","box_status":"OG All","photo_urls":["/fixture.webp"]}';
  rows jsonb:='[
    {"us_size":9,"footwear_sizing":"mens","size_system":"US","price_cents":9000,"available_units":1},
    {"us_size":9,"footwear_sizing":"womens","size_system":"US","price_cents":10000,"available_units":2},
    {"us_size":42,"footwear_sizing":"womens","size_system":"EU","price_cents":11000,"available_units":3}
  ]';
begin
  begin
    perform public.save_official_inventory_variants(owner_id,item,
      '[{"size_system":"US","us_size":9,"price_cents":10000,"available_units":2}]',100,100,100,'fixture',true);
    raise check_violation using message='A grouped row cannot silently inherit a sizing label';
  exception when raise_exception then null;
  end;
  public_ref:=public.save_official_inventory_variants(owner_id,item,rows,3000,1000,200,'fixture',true);
  select o.listing_id into women_ref from public.get_listing_variant_options(public_ref) o
    where o.footwear_sizing='womens' and o.size_system='US' and o.us_size=9;
  select o.listing_id into men_ref from public.get_listing_variant_options(women_ref) o
    where o.footwear_sizing='mens' and o.size_system='US' and o.us_size=9;
  select o.listing_id into eu_ref from public.get_listing_variant_options(women_ref) o
    where o.footwear_sizing='womens' and o.size_system='EU' and o.us_size=42;
  assert women_ref is not null and men_ref is not null and eu_ref is not null;
  assert public_ref=men_ref and women_ref<>men_ref;
  assert public.home_sneakers(true,50) @> '[{"model_name":"Mixed sizing fixture","price_cents":9000,"footwear_sizing":"mens","size_system":"US","us_size":9}]';
  begin
    update public.sneaker_listings set footwear_sizing='mens' where id=women_ref;
    raise check_violation using message='A grouped size label changed';
  exception when raise_exception then null;
  end;
  purchase:=public.reserve_official_live_checkout(buyer_id,women_ref,2);
  assert purchase.quantity=2 and purchase.amount_cents=20000 and purchase.unit_price_cents=10000
    and purchase.sneaker_footwear_sizing='womens' and purchase.sneaker_size=9 and purchase.sneaker_size_system='US';
  assert (public.reserve_official_live_checkout(buyer_id,women_ref,2)).id=purchase.id;
  assert (select available_units from public.official_inventory where listing_id=women_ref)=0;
  assert (select available_units from public.official_inventory where listing_id=men_ref)=1;
  assert (select available_units from public.official_inventory where listing_id=eu_ref)=3;
  assert not exists(select 1 from public.get_listing_variant_options(public_ref) o where o.listing_id=women_ref);
  begin
    update public.orders set sneaker_size=42,sneaker_size_system='EU' where id=purchase.id;
    raise check_violation using message='A booked size and size system changed';
  exception when raise_exception then null;
  end;
  begin
    update public.orders set sneaker_footwear_sizing='mens' where id=purchase.id;
    raise check_violation using message='A booked sizing label changed';
  exception when raise_exception then null;
  end;
  update public.orders set status='expired' where id=purchase.id;
  assert (select available_units from public.official_inventory where listing_id=women_ref)=2;
  seller_ref:=public.create_seller_inventory_variants(seller_id,item,rows);
  assert (select count(*) from public.get_listing_variant_options(seller_ref))=3;
  assert (select count(*) from public.get_listing_variant_options(seller_ref) o where o.footwear_sizing='womens')=2;
end $$;

reset role;
rollback;
