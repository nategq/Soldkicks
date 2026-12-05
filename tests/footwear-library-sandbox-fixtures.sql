-- Supabase uorfkmptxsgwdkezacyc only. All synthetic fixture writes are rolled
-- back. No Stripe API calls. The test creates its own short-lived sellers inside
-- this transaction. It changes no existing account, listing or recognition row.
begin;
set local lock_timeout='5s';
do $$
declare
  seller_a uuid := gen_random_uuid();
  seller_b uuid := gen_random_uuid();
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  q uuid := gen_random_uuid();
  catalog uuid;
  paired jsonb;
  brand_before bigint;
  total_before bigint;
begin
 -- An unverified .invalid address and no password never create a login path.
 insert into auth.users(id,email,raw_user_meta_data) values
 (seller_a,'sk-fixture-'||seller_a::text||'@example.invalid',jsonb_build_object('display_name','Fixture '||left(seller_a::text,8))),
 (seller_b,'sk-fixture-'||seller_b::text||'@example.invalid',jsonb_build_object('display_name','Fixture '||left(seller_b::text,8)));
 select id into strict catalog from public.sneaker_catalog where style_code='KI6822' and review_status='approved';
 select available_quantity into strict total_before
 from public.footwear_library_search(p_query=>'KI6822',p_checkout_mode=>'sandbox') where id=catalog;
 select available_quantity into strict brand_before from public.footwear_library_brands('sandbox') where lower(brand)='adidas';
 insert into public.sneaker_listings(id,seller_id,brand,model_name,style_code_sku,size_system,us_size,condition,photo_urls,listing_type,status,price_cents,is_official)
 values
 (a,seller_a,'adidas','Sandbox QA Footwear Library A','KI6822','US',10,'Deadstock',array['https://example.com/sandbox-fixture.jpg'],'buy_now','active',7000,true),
 (b,seller_b,'adidas','Sandbox QA Footwear Library B','KI6822','US',11,'VNDS',array['https://example.com/sandbox-fixture.jpg'],'buy_now','active',7100,true),
 (q,seller_a,'adidas','Sandbox QA Footwear Library Auction','KI6822','US',12,'Deadstock',array['https://example.com/sandbox-fixture.jpg'],'live_auction','queued',7200,false);
 insert into public.official_inventory(listing_id,sourcing_reference,wholesale_cents,shipping_cents,fulfillment_cents,available_units,enabled)
 values(a,'Isolated QA',10,0,0,3,true),(b,'Isolated QA',10,0,0,2,true);
 paired:=public.footwear_library_product(catalog,'sandbox');
 if (paired->>'available_quantity')::bigint<>total_before+5
   or not (paired->'offers') @> jsonb_build_array(jsonb_build_object('listing_id',a),jsonb_build_object('listing_id',b))
   or (paired->'offers') @> jsonb_build_array(jsonb_build_object('listing_id',q))
   then raise exception 'Grouping, quantities, details, or auction exclusion failed'; end if;
 if (select available_quantity from public.footwear_library_brands('sandbox') where lower(brand)='adidas')<>brand_before+5 then
   raise exception 'Brand total did not track fixture';
 end if;
 if not exists(select 1 from public.footwear_library_search(p_query=>'KI6822',p_condition=>'VNDS',p_size=>'11',p_size_system=>'US',p_checkout_mode=>'sandbox') where id=catalog)
   or exists(select 1 from public.footwear_library_search(p_query=>'KI6822',p_size=>'12',p_size_system=>'US',p_checkout_mode=>'sandbox') where id=catalog)
   then raise exception 'Size/condition filters or auction exclusion failed'; end if;

 -- Simulate the marketplace stock mutations; never create an actual reservation or payment.
 update public.official_inventory set available_units=2 where listing_id=a;
 if (public.footwear_library_product(catalog,'sandbox')->>'available_quantity')::bigint<>total_before+4 then raise exception 'Reservation visibility failed'; end if;
 update public.official_inventory set available_units=3 where listing_id=a;
 if (public.footwear_library_product(catalog,'sandbox')->>'available_quantity')::bigint<>total_before+5 then raise exception 'Reservation release visibility failed'; end if;
 update public.sneaker_listings set price_cents=7400 where id=b;
 if not (public.footwear_library_product(catalog,'sandbox')->'offers') @> jsonb_build_array(jsonb_build_object('listing_id',b,'asking_price_cents',7400))
   then raise exception 'Price edit visibility failed'; end if;
 update public.official_inventory set available_units=0 where listing_id=b;
 if (public.footwear_library_product(catalog,'sandbox')->>'available_quantity')::bigint<>total_before+3 then raise exception 'Sold-out listing remained in stock'; end if;
 update public.official_inventory set enabled=false where listing_id=a;
 if (public.footwear_library_product(catalog,'sandbox')->>'available_quantity')::bigint<>total_before
   or not exists(select 1 from public.footwear_library_search(p_query=>'KI6822',p_checkout_mode=>'sandbox') where id=catalog)
   then raise exception 'Disabled offer still counted or zero stock removed identity'; end if;
end;
$$;
rollback;
