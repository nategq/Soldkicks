-- Private SoldKicks mailboxes, messages and atomic delivery quota reservations.
-- All access is through the server / verified webhook. No end-user Data API grants.

create function public.soldkicks_mail_valid_handle(p_handle text)
returns boolean
language sql
immutable
strict
security invoker
set search_path = ''
as $$
  select p_handle collate "C" ~ '^[a-z][a-z0-9]{2,23}$'
    and pg_catalog.regexp_replace(p_handle,'[0-9]+
      'account','accounts','alert','alerts','api','auth','automailer','buyer',
      'care','contact','customerservice','dashboard','daemon','dev','dns','email',
      'founder','gmail','hello','help','hostmaster','info','investors','legal','live',
      'mail','mailer','mailerdaemon','marketing','marketplace','news','notifications',
      'notify','official','orders','payouts','press','privacy','refund','refunds',
      'resend','returns','root','sales','sell','seller','shipping','shop','signin',
      'signup','staff','status','stripe','supabase','system','terms','tracking',
      'trust','update','updates','vercel','verification','webmaster','www'
    )
    and p_handle !~ '^(abuse|admin|billing|feedback|helpdesk|noreply|payment|postmaster|security|soldkicks|support|trustandsafety)'
$$;
revoke all on function public.soldkicks_mail_valid_handle(text) from public, anon, authenticated;
grant execute on function public.soldkicks_mail_valid_handle(text) to service_role;

-- A claimed address is never reassigned even if its owning account is deleted.
-- This registry has no user identifier or timestamps.
create table public.soldkicks_mail_alias_registry (
  handle text primary key check (public.soldkicks_mail_valid_handle(handle))
);
alter table public.soldkicks_mail_alias_registry enable row level security;
revoke all on table public.soldkicks_mail_alias_registry from public,anon,authenticated,service_role;
grant select,insert on table public.soldkicks_mail_alias_registry to service_role;

create table public.soldkicks_mailboxes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handle text not null unique check (public.soldkicks_mail_valid_handle(handle)),
  forward_enabled boolean not null default false,
  suspended_at timestamptz,
  created_at timestamptz not null default now()
);

create function public.soldkicks_mail_record_alias()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $
begin
  if tg_op = 'UPDATE' then
    if old.handle = new.handle then return null; end if;
  end if;
  insert into public.soldkicks_mail_alias_registry(handle) values (new.handle);
  return null;
end
$;
revoke all on function public.soldkicks_mail_record_alias() from public,anon,authenticated;
grant execute on function public.soldkicks_mail_record_alias() to service_role;
-- AFTER INSERT avoids retiring addresses from ignored or failed claim inserts.
create trigger soldkicks_mail_record_alias
  after insert or update of handle on public.soldkicks_mailboxes
  for each row execute function public.soldkicks_mail_record_alias();

create table public.soldkicks_mail_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.soldkicks_mailboxes(user_id) on delete cascade,
  direction text not null check (direction in ('inbound','outbound')),
  sender text not null check (char_length(sender) between 3 and 320),
  recipient text not null check (char_length(recipient) between 3 and 320),
  subject text not null check (char_length(subject) <= 250),
  body text not null check (char_length(body) <= 50000),
  body_bytes integer generated always as (octet_length(body)) stored,
  created_at timestamptz not null default now(),
  provider_id text check (provider_id is null or char_length(provider_id) between 1 and 160),
  internet_message_id text check (internet_message_id is null or
    (char_length(internet_message_id) between 5 and 512 and internet_message_id !~ '[[:cntrl:]]')),

  status text not null check (
    (direction = 'inbound' and status = 'received' and provider_id is not null) or
    (direction = 'outbound' and status in ('queued','sent','failed'))
  ),
  seen_at timestamptz,
  -- Nonpartial uniqueness lets PostgREST use this as an ON CONFLICT target;
  -- SQL NULLs remain distinct for outgoing messages without a provider ID yet.
  unique (user_id,direction,provider_id)
);

create index soldkicks_mail_messages_owner_time_idx on public.soldkicks_mail_messages
  (user_id,created_at desc,id);
create index soldkicks_mail_messages_inbound_time_idx on public.soldkicks_mail_messages
  (created_at) where direction = 'inbound';

-- This ledger deliberately does not cascade when a user or mailbox is deleted:
-- previously reserved sends still count toward the global cap. No addresses or
-- message content are stored. Keep records so an expired key cannot send again.
create table public.soldkicks_mail_send_reservations (
  kind text not null check (kind in ('outbound','forward')),
  request_key text not null check (request_key collate "C" ~ '^[A-Za-z0-9_:-]{1,160}$'),
  user_id uuid not null,
  reserved_at timestamptz not null default now(),
  primary key (kind,request_key)
);
create index soldkicks_mail_send_reservations_global_day_idx
  on public.soldkicks_mail_send_reservations (reserved_at);
create index soldkicks_mail_send_reservations_owner_day_idx
  on public.soldkicks_mail_send_reservations (user_id,reserved_at)
  where kind = 'outbound';

alter table public.soldkicks_mailboxes enable row level security;
alter table public.soldkicks_mail_messages enable row level security;
alter table public.soldkicks_mail_send_reservations enable row level security;
revoke all on table public.soldkicks_mailboxes,public.soldkicks_mail_messages,public.soldkicks_mail_send_reservations
  from public,anon,authenticated,service_role;
grant select,insert on table public.soldkicks_mailboxes to service_role;
grant update (forward_enabled) on table public.soldkicks_mailboxes to service_role;
grant select,insert on table public.soldkicks_mail_messages to service_role;
grant update (seen_at,status,provider_id) on table public.soldkicks_mail_messages to service_role;
grant select,insert on table public.soldkicks_mail_send_reservations to service_role;

create function public.soldkicks_mail_reserve_send(p_user uuid, p_kind text, p_key text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_utc_day timestamptz;
  v_existing_owner uuid;
  v_reserved_at timestamptz;
begin
  if p_user is null or p_kind is null or p_kind not in ('outbound','forward')
     or p_key is null or p_key collate "C" !~ '^[A-Za-z0-9_:-]{1,160}$' then
    return false;
  end if;
  -- Serialize counting and insertion across all API and webhook instances.
  perform pg_catalog.pg_advisory_xact_lock(17082026,1);
  -- Recheck that the mailbox is active and forwarding is still enabled for retries.
  if not exists (
    select 1 from public.soldkicks_mailboxes
      where user_id = p_user and suspended_at is null and (p_kind = 'outbound' or forward_enabled)
  ) then
    return false;
  end if;
  v_now := pg_catalog.clock_timestamp();
  v_utc_day := pg_catalog.date_trunc('day',v_now,'UTC');

  select user_id,reserved_at into v_existing_owner,v_reserved_at
    from public.soldkicks_mail_send_reservations where kind = p_kind and request_key = p_key;
  if found then
    -- The caller must also reuse the Resend Idempotency-Key on every retry.
    return v_existing_owner = p_user and v_reserved_at <= v_now
      and v_reserved_at > v_now - interval '20 hours';
  end if;

  if (select count(*) from public.soldkicks_mail_send_reservations where reserved_at >= v_utc_day) >= 15
      or (p_kind = 'outbound' and (select count(*) from public.soldkicks_mail_send_reservations
          where user_id = p_user and kind = 'outbound' and reserved_at >= v_utc_day) >= 10) then
    return false;
  end if;

  insert into public.soldkicks_mail_send_reservations (kind,request_key,user_id,reserved_at)
    values (p_kind,p_key,p_user,v_now);
  return true;
end
$$;
revoke all on function public.soldkicks_mail_reserve_send(uuid,text,text) from public,anon,authenticated;
grant execute on function public.soldkicks_mail_reserve_send(uuid,text,text) to service_role;

create function public.soldkicks_mail_check_inbound_quota()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_utc_day timestamptz;
  v_total_rows bigint;
  v_owner_rows bigint;
  v_total_bytes bigint;
  v_owner_bytes bigint;
  v_new_bytes integer;
begin
  if new.direction <> 'inbound' then return new; end if;

  perform pg_catalog.pg_advisory_xact_lock(17082026,2);
  -- Route replay to the unique constraint even when the inbox is at its cap.
  if exists (select 1 from public.soldkicks_mail_messages where user_id = new.user_id
               and direction = 'inbound' and provider_id = new.provider_id) then
    return new;
  end if;

  new.created_at := pg_catalog.clock_timestamp();
  v_utc_day := pg_catalog.date_trunc('day',new.created_at,'UTC');
  -- Count both rows and text volume; a handful of very large mails should not
  -- consume the free database budget. The daily partial index bounds this scan.
  select count(*),count(*) filter (where user_id = new.user_id),
    coalesce(sum(body_bytes),0),
    coalesce(sum(body_bytes) filter (where user_id = new.user_id),0)
    into v_total_rows,v_owner_rows,v_total_bytes,v_owner_bytes
    from public.soldkicks_mail_messages
    where direction = 'inbound' and created_at >= v_utc_day;
  v_new_bytes := pg_catalog.octet_length(new.body);
  if v_total_rows >= 500 or v_owner_rows >= 100
     or v_total_bytes + v_new_bytes > 2097152 or v_owner_bytes + v_new_bytes > 524288 then
    raise exception using errcode = 'P0001', message = 'soldkicks_mail_inbound_quota';
  end if;
  return new;
end
$$;
revoke all on function public.soldkicks_mail_check_inbound_quota() from public,anon,authenticated;
grant execute on function public.soldkicks_mail_check_inbound_quota() to service_role;

create trigger soldkicks_mail_inbound_quota
  before insert on public.soldkicks_mail_messages
  for each row execute function public.soldkicks_mail_check_inbound_quota();
,'') not in (
      'account','accounts','alert','alerts','api','auth','automailer','buyer',
      'care','contact','customerservice','dashboard','daemon','dev','dns','email',
      'founder','gmail','hello','help','hostmaster','info','investors','legal','live',
      'mail','mailer','mailerdaemon','marketing','marketplace','news','notifications',
      'notify','official','orders','payouts','press','privacy','refund','refunds',
      'resend','returns','root','sales','sell','seller','shipping','shop','signin',
      'signup','staff','status','stripe','supabase','system','terms','tracking',
      'trust','update','updates','vercel','verification','webmaster','www'
    )
    and p_handle !~ '^(abuse|admin|billing|feedback|helpdesk|noreply|payment|postmaster|security|soldkicks|support|trustandsafety)'
$$;
revoke all on function public.soldkicks_mail_valid_handle(text) from public, anon, authenticated;
grant execute on function public.soldkicks_mail_valid_handle(text) to service_role;

create table public.soldkicks_mailboxes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  handle text not null unique check (public.soldkicks_mail_valid_handle(handle)),
  forward_enabled boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.soldkicks_mail_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.soldkicks_mailboxes(user_id) on delete cascade,
  direction text not null check (direction in ('inbound','outbound')),
  sender text not null check (char_length(sender) between 3 and 320),
  recipient text not null check (char_length(recipient) between 3 and 320),
  subject text not null check (char_length(subject) <= 250),
  body text not null check (char_length(body) <= 50000),
  created_at timestamptz not null default now(),
  provider_id text check (provider_id is null or char_length(provider_id) between 1 and 160),
  status text not null check (
    (direction = 'inbound' and status = 'received' and provider_id is not null) or
    (direction = 'outbound' and status in ('queued','sent','failed'))
  ),
  seen_at timestamptz,
  -- Nonpartial uniqueness lets PostgREST use this as an ON CONFLICT target;
  -- SQL NULLs remain distinct for outgoing messages without a provider ID yet.
  unique (user_id,direction,provider_id)
);

create index soldkicks_mail_messages_owner_time_idx on public.soldkicks_mail_messages
  (user_id,created_at desc,id);
create index soldkicks_mail_messages_inbound_time_idx on public.soldkicks_mail_messages
  (created_at) where direction = 'inbound';

-- This ledger deliberately does not cascade when a user or mailbox is deleted:
-- previously reserved sends still count toward the global cap. No addresses or
-- message content are stored. Keep records so an expired key cannot send again.
create table public.soldkicks_mail_send_reservations (
  kind text not null check (kind in ('outbound','forward')),
  request_key text not null check (request_key collate "C" ~ '^[A-Za-z0-9_:-]{1,160}$'),
  user_id uuid not null,
  reserved_at timestamptz not null default now(),
  primary key (kind,request_key)
);
create index soldkicks_mail_send_reservations_global_day_idx
  on public.soldkicks_mail_send_reservations (reserved_at);
create index soldkicks_mail_send_reservations_owner_day_idx
  on public.soldkicks_mail_send_reservations (user_id,reserved_at)
  where kind = 'outbound';

alter table public.soldkicks_mailboxes enable row level security;
alter table public.soldkicks_mail_messages enable row level security;
alter table public.soldkicks_mail_send_reservations enable row level security;
revoke all on table public.soldkicks_mailboxes,public.soldkicks_mail_messages,public.soldkicks_mail_send_reservations
  from public,anon,authenticated,service_role;
grant select,insert on table public.soldkicks_mailboxes to service_role;
grant update (forward_enabled) on table public.soldkicks_mailboxes to service_role;
grant select,insert on table public.soldkicks_mail_messages to service_role;
grant update (seen_at,status,provider_id) on table public.soldkicks_mail_messages to service_role;
grant select,insert on table public.soldkicks_mail_send_reservations to service_role;

create function public.soldkicks_mail_reserve_send(p_user uuid, p_kind text, p_key text)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_now timestamptz;
  v_utc_day timestamptz;
  v_existing_owner uuid;
  v_reserved_at timestamptz;
begin
  if p_user is null or p_kind is null or p_kind not in ('outbound','forward')
     or p_key is null or p_key collate "C" !~ '^[A-Za-z0-9_:-]{1,160}$' then
    return false;
  end if;
  -- Refuse a session with a stale forwarding preference, including retries.
  if not exists (
    select 1 from public.soldkicks_mailboxes
      where user_id = p_user and (p_kind = 'outbound' or forward_enabled)
  ) then
    return false;
  end if;

  -- Serialize the count and insert across all API and webhook instances.
  perform pg_catalog.pg_advisory_xact_lock(17082026,1);
  v_now := pg_catalog.clock_timestamp();
  v_utc_day := pg_catalog.date_trunc('day',v_now,'UTC');

  select user_id,reserved_at into v_existing_owner,v_reserved_at
    from public.soldkicks_mail_send_reservations where kind = p_kind and request_key = p_key;
  if found then
    -- The caller must also reuse the Resend Idempotency-Key on every retry.
    return v_existing_owner = p_user and v_reserved_at <= v_now
      and v_reserved_at > v_now - interval '20 hours';
  end if;

  if (select count(*) from public.soldkicks_mail_send_reservations where reserved_at >= v_utc_day) >= 15
      or (p_kind = 'outbound' and (select count(*) from public.soldkicks_mail_send_reservations
          where user_id = p_user and kind = 'outbound' and reserved_at >= v_utc_day) >= 10) then
    return false;
  end if;

  insert into public.soldkicks_mail_send_reservations (kind,request_key,user_id,reserved_at)
    values (p_kind,p_key,p_user,v_now);
  return true;
end
$$;
revoke all on function public.soldkicks_mail_reserve_send(uuid,text,text) from public,anon,authenticated;
grant execute on function public.soldkicks_mail_reserve_send(uuid,text,text) to service_role;

create function public.soldkicks_mail_check_inbound_quota()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_utc_day timestamptz;
begin
  if new.direction <> 'inbound' then return new; end if;

  perform pg_catalog.pg_advisory_xact_lock(17082026,2);
  -- Route replay to the unique constraint even when the inbox is at its cap.
  if exists (select 1 from public.soldkicks_mail_messages where user_id = new.user_id
               and direction = 'inbound' and provider_id = new.provider_id) then
    return new;
  end if;

  new.created_at := pg_catalog.clock_timestamp();
  v_utc_day := pg_catalog.date_trunc('day',new.created_at,'UTC');
  if (select count(*) from public.soldkicks_mail_messages
         where direction = 'inbound' and created_at >= v_utc_day) >= 500
     or (select count(*) from public.soldkicks_mail_messages
         where user_id = new.user_id and direction = 'inbound' and created_at >= v_utc_day) >= 100 then
    raise exception using errcode = 'P0001', message = 'soldkicks_mail_inbound_quota';
  end if;
  return new;
end
$$;
revoke all on function public.soldkicks_mail_check_inbound_quota() from public,anon,authenticated;
grant execute on function public.soldkicks_mail_check_inbound_quota() to service_role;

create trigger soldkicks_mail_inbound_quota
  before insert on public.soldkicks_mail_messages
  for each row execute function public.soldkicks_mail_check_inbound_quota();
