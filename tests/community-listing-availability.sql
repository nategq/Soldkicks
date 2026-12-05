begin;
insert into auth.users(id,email,email_confirmed_at) values
('9a200000-0000-4000-8000-000000000001','buyer-community-availability@example.invalid',now()),
('9a200000-0000-4000-8000-000000000002','unconfirmed-community-availability@example.invalid',null);
insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status,is_official)
values ('9b200000-0000-4000-8000-000000000001','9a200000-0000-4000-8000-000000000001','Test','Community official',10,array['https://example.invalid/shoe.webp'],'buy_now',9900,'active',true),
('9b200000-0000-4000-8000-000000000002','9a200000-0000-4000-8000-000000000001','Test','Community synthetic',10,array['https://example.invalid/shoe.webp'],'buy_now',9900,'active',false);
insert into public.official_inventory(listing_id,sourcing_reference,wholesale_cents,shipping_cents,fulfillment_cents,available_units,enabled) values ('9b200000-0000-4000-8000-000000000001','Community availability fixture',4000,0,0,1,true);
do $$ begin
 if has_function_privilege('anon','public.community_available_listing_ids(uuid[])','execute') then raise exception 'Guest RPC'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','9a200000-0000-4000-8000-000000000002',true);
do $$ begin
 if cardinality(public.community_available_listing_ids(array['9b200000-0000-4000-8000-000000000001'::uuid]))<>0 then raise exception 'Unconfirmed membership'; end if;
end $$;
select set_config('request.jwt.claim.sub','9a200000-0000-4000-8000-000000000001',true);
do $$ begin
 if cardinality(public.community_available_listing_ids(array['9b200000-0000-4000-8000-000000000001'::uuid,'9b200000-0000-4000-8000-000000000002'::uuid]))<>2 then raise exception 'Active listing missing'; end if;
 if cardinality(public.community_available_listing_ids(array_fill('9b200000-0000-4000-8000-000000000001'::uuid,array[101])))<>0 then raise exception 'Array limit failed'; end if;
end $$;
reset role;
update public.official_inventory set available_units=0 where listing_id='9b200000-0000-4000-8000-000000000001';
update public.sneaker_listings set moderated_at=now() where id='9b200000-0000-4000-8000-000000000002';
set local role authenticated;
do $$ begin
 if cardinality(public.community_available_listing_ids(array['9b200000-0000-4000-8000-000000000001'::uuid,'9b200000-0000-4000-8000-000000000002'::uuid]))<>0 then raise exception 'Stale listing leaked'; end if;
end $$;
reset role;
rollback;
