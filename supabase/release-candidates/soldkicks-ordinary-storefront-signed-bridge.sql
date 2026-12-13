-- Dormant protected storefront Sandbox bridge. Install only after an
-- independently verified Sandbox/Preview handoff. No runtime grants here.
begin;
do $install$
begin
  if current_setting('soldkicks.ordinary_storefront_bridge_install_scope',true)
    is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:signed-storefront-bridge-v1'
    or to_regclass('vault.decrypted_secrets') is null
    or to_regprocedure('extensions.hmac(bytea,bytea,text)') is null
  then raise exception 'Ordinary storefront Sandbox bridge dependencies are unavailable'; end if;
end;
$install$;

create table soldkicks_ordinary_auction_review.storefront_bridge_scope (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  preview_origin text not null check (preview_origin ~ '^https://soldkicks-[a-z0-9-]+-extra-a4a9[.]vercel[.]app$')
);
create table soldkicks_ordinary_auction_review.storefront_bridge_nonces (
  nonce uuid primary key,
  actor uuid not null,
  consumed_at timestamptz not null default clock_timestamp()
);
alter table soldkicks_ordinary_auction_review.storefront_bridge_scope enable row level security;
alter table soldkicks_ordinary_auction_review.storefront_bridge_nonces enable row level security;
revoke all on soldkicks_ordinary_auction_review.storefront_bridge_scope,
  soldkicks_ordinary_auction_review.storefront_bridge_nonces from public, anon, authenticated, service_role;

-- Public schema only for PostgREST discovery. A signed caller JWT is required,
-- but deliberately insufficient: require the protected server's independent
-- one-use proof of this exact actor, branch, origin, operation and payload.
-- No service-role bypass, no direct table privileges, no payment operation.
create function public.ordinary_storefront_sandbox_bridge_v1(
  p_operation text,p_origin text,p_issued_at bigint,p_nonce uuid,
  p_starts_at text,p_duration integer,p_payload text,p_signature text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  actor uuid := auth.uid();
  binding public.ordinary_buy_now_sellers%rowtype;
  moment bigint := floor(extract(epoch from clock_timestamp()))::bigint;
  bridge_key text;
  key_count bigint;
  message text;
  expected bytea;
  provided bytea;
  mismatch integer := 0;
  previous_writer_scope text;
  listing uuid;
begin
  if actor is null or (auth.jwt()->>'role') is distinct from 'authenticated'
    or p_operation is null or p_operation not in ('binding','photo','create')
    or p_origin is null or p_origin !~ '^https://soldkicks-[a-z0-9-]+-extra-a4a9[.]vercel[.]app$'
    or p_issued_at is null or p_issued_at < moment - 60 or p_issued_at > moment + 5
    or p_nonce is null or p_payload is null or octet_length(p_payload) > 16384
    or p_starts_at is null or p_duration is null
    or p_signature is null or p_signature !~ '^[0-9a-f]{64}$'
    or not exists (select 1 from soldkicks_ordinary_auction_review.storefront_bridge_scope
      where singleton and enabled and preview_origin = p_origin)
    then return null; end if;
  if p_operation = 'binding' then
    if p_starts_at <> '' or p_duration <> 0 or p_payload <> '' then return null; end if;
  elsif p_operation = 'photo' then
    if p_starts_at <> '' or p_duration <> 0 or length(p_payload) > 200
      or left(p_payload,length(actor::text)+1) <> (actor::text || '/')
      or substring(p_payload from length(actor::text)+2) !~ '^[A-Za-z0-9_-]+[.](jpg|png|webp)$'
      then return null; end if;
  elsif p_starts_at !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    or p_duration not between 30 and 604800 or p_payload = '' then return null; end if;

  select count(*),min(decrypted_secret) into key_count,bridge_key
    from vault.decrypted_secrets where name = 'soldkicks_ordinary_storefront_actor_hmac_v1';
  if key_count <> 1 or bridge_key is null or bridge_key !~ '^[0-9a-f]{64}$' then return null; end if;
  -- Earlier fields are all strictly formatted and cannot contain separators.
  -- The last field is exact UTF-8 JSON text, verified before parsing.
  message := concat_ws(chr(10),'soldkicks-ordinary-storefront-bridge-v1',
    'uorfkmptxsgwdkezacyc','soldkicks/ordinary-auction-review',actor::text,
    p_origin,p_operation,p_issued_at::text,p_nonce::text,p_starts_at,p_duration::text,p_payload);
  expected := extensions.hmac(convert_to(message,'UTF8'),decode(bridge_key,'hex'),'sha256');
  provided := decode(p_signature,'hex');
  for i in 0..31 loop
    mismatch := mismatch | (get_byte(expected,i) # get_byte(provided,i));
  end loop;
  if mismatch <> 0 then return null; end if;

  if not exists (select 1 from auth.users u where u.id = actor and u.email_confirmed_at is not null and u.is_anonymous is false)
    or public.marketplace_user_trade_restricted(actor) is distinct from false then return null; end if;
  select * into binding from public.ordinary_buy_now_sellers
    where user_id = actor and ready and not livemode and terms_version = '2026-12-12-direct-v1'
      and stripe_account_id is not null and stripe_account_id <> 'acct_1UhOA1LgC2aFSiLC';
  if not found then return null; end if;

  insert into soldkicks_ordinary_auction_review.storefront_bridge_nonces(nonce,actor)
    values (p_nonce,actor) on conflict (nonce) do nothing;
  if not found then return null; end if;
  if p_operation = 'binding' then
    return jsonb_build_object('user_id',binding.user_id,'stripe_account_id',binding.stripe_account_id,
      'terms_version',binding.terms_version,'livemode',false,'ready',true);
  elsif p_operation = 'photo' then
    return to_jsonb(exists(select 1 from storage.objects o where o.bucket_id = 'sneaker-photos' and o.name = p_payload));
  end if;

  previous_writer_scope := current_setting('soldkicks.ordinary_storefront_writer_scope',true);
  perform set_config('soldkicks.ordinary_storefront_writer_scope',
    'uorfkmptxsgwdkezacyc:stripe-test:ordinary-storefront-writer-v1',true);
  listing := soldkicks_ordinary_auction_review.create_scheduled_storefront_listing(
    p_payload::jsonb,p_starts_at::timestamptz,p_duration);
  perform set_config('soldkicks.ordinary_storefront_writer_scope',coalesce(previous_writer_scope,''),true);
  return to_jsonb(listing);
end;
$fn$;

revoke all on function public.ordinary_storefront_sandbox_bridge_v1(text,text,bigint,uuid,text,integer,text,text)
  from public, anon, authenticated, service_role;
commit;
