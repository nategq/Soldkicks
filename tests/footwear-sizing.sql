begin;
insert into auth.users(id) values (md5('sizing-owner')::uuid),(md5('sizing-buyer')::uuid),(md5('sizing-seller')::uuid);
update public.marketplace_profiles set seller_verified=true where id=md5('sizing-seller')::uuid;
grant execute on function public.marketplace_rotated_items(text,text,text,integer,integer) to service_role;
set local role service_role;
do $$
declare
  owner uuid:=md5('sizing-owner')::uuid;
  buyer uuid:=md5('sizing-buyer')::uuid;
  seller uuid:=md5('sizing-seller')::uuid;
  item jsonb:='{"brand":"Jordan","model_name":"Sizing fixture","style_code_sku":"SIZE-FIXTURE","us_size":10.5,"size_system":"US","condition":"Deadstock","box_status":"Not specified","price_cents":5000,"photo_urls":["https://example.test/fixture.jpg"]}';
  listing_id_var uuid; other uuid; purchase public.orders;
begin
  listing_id_var:=public.save_official_inventory(owner,null,item||'{"footwear_sizing":"womens"}',null,'Fixture only',0,0,0,1,true);
  assert (select s.footwear_sizing='womens' and s.us_size=10.5 from public.sneaker_listings s where s.id=listing_id_var);
  assert public.home_sneakers(true,10,0) @> '[{"model_name":"Sizing fixture","footwear_sizing":"womens"}]';
  assert public.marketplace_rotated_items('sneakers','all','Sizing fixture',10,0) @> '[{"footwear_sizing":"womens"}]';
  perform public.save_official_inventory(owner,listing_id_var,item,null,'Fixture only',0,0,0,0,true);
  assert (select s.footwear_sizing='womens' and s.us_size=10.5 from public.sneaker_listings s where s.id=listing_id_var);
  purchase:=public.reserve_official_live_checkout(buyer,listing_id_var);
  assert purchase.sneaker_footwear_sizing='womens';
  update public.sneaker_listings s set footwear_sizing='mens' where s.id=listing_id_var;
  assert (select o.sneaker_footwear_sizing='womens' from public.orders o where o.id=purchase.id);
  begin
    update public.orders o set sneaker_footwear_sizing='mens' where o.id=purchase.id;
    raise check_violation using message='Changed an existing order’s size label';
  exception when raise_exception then null;
  end;
  begin
    update public.sneaker_listings s set footwear_sizing='guess' where s.id=listing_id_var;
    raise raise_exception using message='Unsupported sizing was accepted';
  exception when check_violation then null;
  end;
  other:=public.save_official_inventory(owner,null,item,null,'Legacy fixture',0,0,0,1,true);
  assert (select s.footwear_sizing is null and s.us_size=10.5 from public.sneaker_listings s where s.id=other);
  insert into public.sneaker_listings(seller_id,brand,model_name,style_code_sku,size_system,us_size,condition,box_status,photo_urls,
    listing_type,price_cents,footwear_sizing,status,storefront_starts_at,storefront_duration_seconds,ends_at)
  values(seller,'Nike','Sized timed fixture','TIMED-FIX','US',8,'Deadstock','Not specified',array['https://example.test/shoe.jpg'],
    'timed_auction',6000,'womens','active',now()-interval '2 minutes',30,now()-interval '90 seconds')
  returning sneaker_listings.id into listing_id_var;
  other:=public.relist_storefront_bid(seller,listing_id_var,null,60);
  assert (select s.footwear_sizing='womens' and s.us_size=8 from public.sneaker_listings s where s.id=other);
end $$;
reset role;
rollback;
