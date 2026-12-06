-- Minimal schema for isolated vault policy tests. Do not apply to Supabase.
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable set search_path='' as
$$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
grant usage on schema auth to anon,authenticated;
create table public.marketplace_profiles(id uuid primary key);
create table public.sneaker_listings(id uuid primary key,seller_id uuid not null,product_category text not null,moderated_at timestamptz);
create table public.orders(id uuid primary key,buyer_id uuid,seller_id uuid,listing_id uuid,
  status text,payment_livemode boolean,stripe_session_id text,stripe_payment_intent_id text,amount_cents int,
  is_official boolean,sneaker_title text,sneaker_photo text,sneaker_size numeric,sneaker_size_system text,created_at timestamptz default now());
create table public.official_order_details(order_id uuid primary key,refunded_cents int,payment_intent_id text);
create table public.refund_cases(order_id uuid primary key,status text,refund_id text);
insert into auth.users values('10000000-0000-4000-8000-000000000001'),('10000000-0000-4000-8000-000000000002');
insert into public.marketplace_profiles select id from auth.users;
insert into public.sneaker_listings values('10000000-0000-4000-8000-000000000023','10000000-0000-4000-8000-000000000003','sneakers',null);
insert into public.orders(id,buyer_id,seller_id,listing_id,status,payment_livemode,stripe_session_id,stripe_payment_intent_id,amount_cents,is_official,sneaker_title,sneaker_photo,sneaker_size,sneaker_size_system)
select ('10000000-0000-4000-8000-0000000000'||n)::uuid,
       ('10000000-0000-4000-8000-00000000000'||buyer)::uuid,'10000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000023',
       status,pay,session,null,20000,official,title,photo,10,'US'
from (values
  ('11',1,'delivered',true,'cs_live_Paid',false,'Jordan One','https://aloahvgxogdhyflipppr.supabase.co/storage/v1/object/public/sneaker-photos/10000000-0000-4000-8000-000000000003/photo.webp'),
  ('12',1,'pending',true,'cs_live_Unpaid',false,'Unpaid',null),
  ('13',1,'delivered',false,'cs_test_Sandbox',false,'Sandbox',null),
  ('14',2,'delivered',true,'cs_live_Other',false,'Other buyer',null),
  ('15',1,'delivered',true,'cs_live_Unselected',false,'Nike Two','https://aloahvgxogdhyflipppr.supabase.co/storage/v1/object/sign/sneaker-photos/photo.webp?token=private'),
  ('16',1,'delivered',true,'cs_live_Refunded',true,'Refunded',null)
) orders(n,buyer,status,pay,session,official,title,photo);
insert into public.official_order_details values('10000000-0000-4000-8000-000000000016',20000,'pi_Refunded');
