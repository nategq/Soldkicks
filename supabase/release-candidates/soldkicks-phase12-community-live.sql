-- SoldKicks Phase 12 community rooms + live-chat moderation: RELEASE CANDIDATE.
--
-- NOT APPLIED. Do not run against production without the parent integration
-- review, a sandbox rehearsal, and explicit owner approval. Applying this
-- file alone changes no member-visible behaviour:
--   * every Phase 12 activation flag below defaults to false, and
--   * the existing community double gate (app environment + the existing
--     soldkicks_community_private.activation switch) is untouched, and
--   * app-side Phase 12 features additionally require their environment
--     gates (see src/lib/community-contract.ts) and, for live moderation,
--     the LiveChat `phase12ModerationEnabled` prop.
-- Enabling is a separate, deliberate step per feature, e.g. after review:
--   update soldkicks_phase12_private.activation set rooms_enabled = true;
-- Never enable a flag in the same change that first applies this file.
--
-- Prerequisites (verified by the guard below, fail-closed if absent):
--   soldkicks_community_private.messages/blocks/allowed()/safe_text()/
--   notify(), public.community_act(...), public.marketplace_profiles,
--   public.sneaker_listings, public.live_streams, public.live_chat,
--   public.marketplace_live_chat_mutes, public.marketplace_account_is_banned.
--
-- Privacy: signed-in members only (no anon grants anywhere), presence answers
-- are counts only, system messages are server-generated allowlisted text, and
-- no table or RPC here stores or returns payment, order, address, or contact
-- details. Rollback is turning the activation flags back off; do not drop
-- these tables once used, they can hold member messages and reports.

begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

do $$
begin
  if to_regclass('soldkicks_community_private.messages') is null
     or to_regclass('soldkicks_community_private.blocks') is null
     or to_regclass('public.marketplace_profiles') is null
     or to_regclass('public.sneaker_listings') is null
     or to_regclass('public.live_streams') is null
     or to_regclass('public.live_chat') is null
     or to_regclass('public.marketplace_live_chat_mutes') is null
     or to_regprocedure('soldkicks_community_private.allowed(uuid,boolean)') is null
     or to_regprocedure('soldkicks_community_private.safe_text(text)') is null
     or to_regprocedure('soldkicks_community_private.notify()') is null
     or to_regprocedure('public.community_act(text,bigint,uuid,text,uuid,text,integer,boolean)') is null
     or to_regprocedure('public.marketplace_account_is_banned(uuid)') is null then
    raise exception 'Phase 12 prerequisites are missing; refusing to apply';
  end if;
end $$;

create schema if not exists soldkicks_phase12_private;
revoke all on schema soldkicks_phase12_private from public, anon, authenticated;

-- Independent Phase 12 pause switches, all OFF. Only the database owner /
-- service tooling can change these; no client role has any grant.
create table if not exists soldkicks_phase12_private.activation (
  id boolean primary key default true check (id),
  rooms_enabled boolean not null default false,
  direct_messages_enabled boolean not null default false,
  buyer_seller_enabled boolean not null default false,
  presence_enabled boolean not null default false,
  search_enabled boolean not null default false,
  pins_enabled boolean not null default false,
  mute_enabled boolean not null default false,
  live_moderation_enabled boolean not null default false
);
insert into soldkicks_phase12_private.activation (id) values (true)
on conflict (id) do nothing;

create or replace function soldkicks_phase12_private.enabled(p_feature text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case p_feature
      when 'rooms' then rooms_enabled
      when 'direct_messages' then direct_messages_enabled
      when 'buyer_seller' then buyer_seller_enabled
      when 'presence' then presence_enabled
      when 'search' then search_enabled
      when 'pins' then pins_enabled
      when 'mute' then mute_enabled
      when 'live_moderation' then live_moderation_enabled
      else false
    end
    from soldkicks_phase12_private.activation where id
  ), false)
$$;
revoke all on function soldkicks_phase12_private.enabled(text) from public, anon, authenticated;

-- Community rooms. Legacy rows default to Lounge, matching the client and
-- contract defaults, so existing messages need no backfill.
alter table soldkicks_community_private.messages
  add column if not exists room text not null default 'lounge';
do $$
begin
  if not exists (select from pg_constraint where conname = 'community_messages_room_check') then
    alter table soldkicks_community_private.messages
      add constraint community_messages_room_check
      check (room in ('lounge','jordan','nike','brands','releases','legit-check'));
  end if;
end $$;
create index if not exists community_messages_room_recent
  on soldkicks_community_private.messages (room, id desc);
create index if not exists community_messages_body_search
  on soldkicks_community_private.messages (room, lower(body) text_pattern_ops);

create table if not exists soldkicks_phase12_private.pins (
  user_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  message_id bigint not null references soldkicks_community_private.messages(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp(),
  primary key (user_id, message_id)
);
create table if not exists soldkicks_phase12_private.room_mutes (
  user_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  room text not null check (room in ('lounge','jordan','nike','brands','releases','legit-check')),
  primary key (user_id, room)
);
create table if not exists soldkicks_phase12_private.author_mutes (
  actor uuid not null references public.marketplace_profiles(id) on delete cascade,
  target uuid not null references public.marketplace_profiles(id) on delete cascade,
  primary key (actor, target), check (actor <> target)
);
create table if not exists soldkicks_phase12_private.room_reads (
  user_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  room text not null check (room in ('lounge','jordan','nike','brands','releases','legit-check')),
  last_read_message_id bigint not null default 0,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, room)
);
create table if not exists soldkicks_phase12_private.presence (
  user_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  context_type text not null check (context_type in ('community-room','live-stream')),
  context_id text not null check (length(context_id) between 1 and 64),
  last_seen timestamptz not null default clock_timestamp(),
  primary key (user_id, context_type, context_id)
);
create index if not exists phase12_presence_recent
  on soldkicks_phase12_private.presence (context_type, context_id, last_seen desc);

-- Direct messages. Buyer-seller threads are anchored to a listing; general
-- threads store the pair in canonical order. context_type is stored (not
-- derived from listing_id) so deleting a listing cannot reclassify a thread.
create table if not exists soldkicks_phase12_private.dm_threads (
  id uuid primary key default gen_random_uuid(),
  context_type text not null check (context_type in ('buyer-seller','general')),
  buyer_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  seller_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  listing_id uuid references public.sneaker_listings(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (buyer_id <> seller_id),
  check (context_type <> 'buyer-seller' or listing_id is not null)
);
create unique index if not exists phase12_dm_buyer_seller_unique
  on soldkicks_phase12_private.dm_threads (buyer_id, seller_id, listing_id)
  where context_type = 'buyer-seller';
create unique index if not exists phase12_dm_general_unique
  on soldkicks_phase12_private.dm_threads (buyer_id, seller_id)
  where context_type = 'general';
create table if not exists soldkicks_phase12_private.dm_messages (
  id bigint generated always as identity primary key,
  thread_id uuid not null references soldkicks_phase12_private.dm_threads(id) on delete cascade,
  author_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  body text not null check (length(body) between 1 and 1000),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists phase12_dm_messages_thread
  on soldkicks_phase12_private.dm_messages (thread_id, id desc);
create table if not exists soldkicks_phase12_private.dm_reads (
  user_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  thread_id uuid not null references soldkicks_phase12_private.dm_threads(id) on delete cascade,
  last_read_message_id bigint not null default 0,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (user_id, thread_id)
);

-- Live-chat moderation. message_id is deliberately not a foreign key: a host
-- removing a message must not cascade-delete the report/audit evidence. No
-- message body snapshot is stored in reports.
create table if not exists soldkicks_phase12_private.live_reports (
  id bigint generated always as identity primary key,
  stream_id uuid not null references public.live_streams(id) on delete cascade,
  message_id bigint not null,
  reporter uuid not null references public.marketplace_profiles(id) on delete cascade,
  reason text not null check (length(reason) between 3 and 300),
  created_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  unique (message_id, reporter)
);
create table if not exists soldkicks_phase12_private.live_blocks (
  actor uuid not null references public.marketplace_profiles(id) on delete cascade,
  target uuid not null references public.marketplace_profiles(id) on delete cascade,
  primary key (actor, target), check (actor <> target)
);
create table if not exists soldkicks_phase12_private.live_host_actions (
  id bigint generated always as identity primary key,
  stream_id uuid not null references public.live_streams(id) on delete cascade,
  host_id uuid not null,
  target_id uuid,
  message_id bigint,
  action text not null check (action in ('remove-message','mute-author','unmute-author')),
  reason text check (reason is null or length(reason) between 3 and 300),
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists soldkicks_phase12_private.live_system_messages (
  id bigint generated always as identity primary key,
  stream_id uuid not null references public.live_streams(id) on delete cascade,
  event text not null check (event in ('message-removed','author-muted','author-unmuted','slow-mode')),
  body text not null,
  created_at timestamptz not null default clock_timestamp()
);
create table if not exists soldkicks_phase12_private.throttle (
  actor uuid not null references public.marketplace_profiles(id) on delete cascade,
  action_group text not null,
  window_start timestamptz not null default clock_timestamp(),
  attempts int not null default 0,
  primary key (actor, action_group)
);

alter table soldkicks_phase12_private.activation enable row level security;
alter table soldkicks_phase12_private.pins enable row level security;
alter table soldkicks_phase12_private.room_mutes enable row level security;
alter table soldkicks_phase12_private.author_mutes enable row level security;
alter table soldkicks_phase12_private.room_reads enable row level security;
alter table soldkicks_phase12_private.presence enable row level security;
alter table soldkicks_phase12_private.dm_threads enable row level security;
alter table soldkicks_phase12_private.dm_messages enable row level security;
alter table soldkicks_phase12_private.dm_reads enable row level security;
alter table soldkicks_phase12_private.live_reports enable row level security;
alter table soldkicks_phase12_private.live_blocks enable row level security;
alter table soldkicks_phase12_private.live_host_actions enable row level security;
alter table soldkicks_phase12_private.live_system_messages enable row level security;
alter table soldkicks_phase12_private.throttle enable row level security;
revoke all on all tables in schema soldkicks_phase12_private
  from public, anon, authenticated, service_role;

-- Shared helpers ------------------------------------------------------------

create or replace function soldkicks_phase12_private.check_throttle(
  p_actor uuid, p_group text, p_quota int, p_period interval)
returns void language plpgsql security definer set search_path = '' as $$
declare used int; stamp timestamptz := clock_timestamp();
begin
  insert into soldkicks_phase12_private.throttle as t (actor, action_group, window_start, attempts)
  values (p_actor, p_group, stamp, 1)
  on conflict (actor, action_group) do update
    set window_start = case when t.window_start + p_period <= stamp then stamp else t.window_start end,
        attempts = case when t.window_start + p_period <= stamp then 1 else t.attempts + 1 end
  returning attempts into used;
  if used > p_quota then
    raise exception using errcode = 'P0001', message = 'Slow down before trying again';
  end if;
end $$;
revoke all on function soldkicks_phase12_private.check_throttle(uuid,text,int,interval)
  from public, anon, authenticated;

create or replace function soldkicks_phase12_private.community_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from soldkicks_community_private.blocks b
    where (b.actor, b.target) in ((p_a, p_b), (p_b, p_a))
  )
$$;
revoke all on function soldkicks_phase12_private.community_blocked(uuid,uuid)
  from public, anon, authenticated;

create or replace function soldkicks_phase12_private.live_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select from soldkicks_phase12_private.live_blocks b
    where (b.actor, b.target) in ((p_a, p_b), (p_b, p_a))
  )
$$;
revoke all on function soldkicks_phase12_private.live_blocked(uuid,uuid)
  from public, anon, authenticated;

-- Community rooms -----------------------------------------------------------

create or replace function public.community_room_messages(
  p_room text default 'lounge', p_before bigint default null, p_limit integer default 40)
returns table(id bigint, body text, author_id uuid, username text, role text,
  reply_to bigint, listing_id uuid, created_at timestamptz, reactions jsonb,
  room text, pinned boolean)
language sql stable security definer set search_path = '' as $$
  with actor as (select auth.uid() as uid), shown as (
    select m.* from soldkicks_community_private.messages m cross join actor
    where soldkicks_phase12_private.enabled('rooms')
      and p_room in ('lounge','jordan','nike','brands','releases','legit-check')
      and soldkicks_community_private.allowed(actor.uid, false)
      and m.room = p_room and m.removed_at is null
      and m.created_at > statement_timestamp() - interval '30 days'
      and (p_before is null or m.id < p_before)
      and not soldkicks_phase12_private.community_blocked(actor.uid, m.author_id)
      and not exists (select from soldkicks_phase12_private.author_mutes am
        where am.actor = actor.uid and am.target = m.author_id)
    order by m.id desc limit least(greatest(coalesce(p_limit, 40), 1), 100)
  )
  select m.id, m.body, m.author_id,
    case when p.username ~ '^[A-Za-z0-9_]{3,32}$' then p.username
      else 'kicks_' || left(replace(p.id::text, '-', ''), 8) end,
    case when p.seller_verified then 'seller' else 'buyer' end,
    m.reply_to, m.listing_id, m.created_at, coalesce(rx."values", '{}'::jsonb), m.room,
    exists (select from soldkicks_phase12_private.pins pin
      where pin.user_id = actor.uid and pin.message_id = m.id)
  from shown m join public.marketplace_profiles p on p.id = m.author_id cross join actor
  left join lateral (
    select jsonb_object_agg(q.emoji, jsonb_build_object('count', q.c, 'active', q.active)) as "values"
    from (
      select r.emoji, count(*) c, bool_or(r.actor = actor.uid) active
      from soldkicks_community_private.reactions r where r.message_id = m.id
        and not soldkicks_phase12_private.community_blocked(actor.uid, r.actor)
      group by r.emoji
    ) q
  ) rx on true order by m.id desc
$$;

-- Sending reuses community_act so rate limits, safe-text, listing-share, and
-- restriction checks stay identical to today; this wrapper only stamps the
-- room. Lounge with rooms disabled delegates unchanged (backward compatible).
create or replace function public.community_send_room_message(
  p_room text default 'lounge', p_body text default null,
  p_reply_to bigint default null, p_listing uuid default null)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); result bigint;
begin
  if p_room is null or p_room not in ('lounge','jordan','nike','brands','releases','legit-check') then
    raise exception using errcode = '22023', message = 'Choose a valid community room';
  end if;
  if p_room <> 'lounge' and not soldkicks_phase12_private.enabled('rooms') then
    raise exception using errcode = '42501', message = 'Community rooms are not available yet';
  end if;
  if p_reply_to is not null and not exists (
    select from soldkicks_community_private.messages m
    where m.id = p_reply_to and m.room = p_room and m.removed_at is null
  ) then
    raise exception using errcode = '22023', message = 'Reply to a message in the same room';
  end if;
  result := public.community_act('send', p_reply_to, null, p_body, p_listing, null, null, true);
  if p_room <> 'lounge' then
    update soldkicks_community_private.messages set room = p_room
    where id = result and author_id = me;
    perform soldkicks_community_private.notify();
  end if;
  return result;
end $$;

create or replace function public.community_room_pin(p_message bigint, p_active boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not soldkicks_phase12_private.enabled('pins')
     or not soldkicks_community_private.allowed(me, false) then
    raise exception using errcode = '42501', message = 'Pins are not available yet';
  end if;
  perform soldkicks_phase12_private.check_throttle(me, 'pin', 30, interval '1 minute');
  if coalesce(p_active, true) then
    if not exists (select from soldkicks_community_private.messages m
      where m.id = p_message and m.removed_at is null
        and not soldkicks_phase12_private.community_blocked(me, m.author_id)) then
      raise exception using errcode = '22023', message = 'Message unavailable';
    end if;
    insert into soldkicks_phase12_private.pins (user_id, message_id) values (me, p_message)
    on conflict do nothing;
  else
    delete from soldkicks_phase12_private.pins where user_id = me and message_id = p_message;
  end if;
  return true;
end $$;

-- The viewer's own pins in one room, newest message first. Same visibility
-- rules as community_room_messages: 30-day window, removed messages gone,
-- blocked and author-muted authors filtered out. Empty while pins are off.
create or replace function public.community_room_pins(
  p_room text default 'lounge', p_limit integer default 25)
returns table(id bigint, body text, author_id uuid, username text, room text,
  created_at timestamptz, listing_id uuid)
language sql stable security definer set search_path = '' as $$
  select m.id, m.body, m.author_id,
    case when p.username ~ '^[A-Za-z0-9_]{3,32}$' then p.username
      else 'kicks_' || left(replace(p.id::text, '-', ''), 8) end,
    m.room, m.created_at, m.listing_id
  from soldkicks_phase12_private.pins pin
  join soldkicks_community_private.messages m on m.id = pin.message_id
  join public.marketplace_profiles p on p.id = m.author_id
  where pin.user_id = (select auth.uid())
    and soldkicks_phase12_private.enabled('pins')
    and soldkicks_community_private.allowed((select auth.uid()), false)
    and p_room in ('lounge','jordan','nike','brands','releases','legit-check')
    and m.room = p_room and m.removed_at is null
    and m.created_at > statement_timestamp() - interval '30 days'
    and not soldkicks_phase12_private.community_blocked((select auth.uid()), m.author_id)
    and not exists (select from soldkicks_phase12_private.author_mutes am
      where am.actor = (select auth.uid()) and am.target = m.author_id)
  order by m.id desc limit least(greatest(coalesce(p_limit, 25), 1), 100)
$$;

create or replace function public.community_mute_room(p_room text, p_active boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not soldkicks_phase12_private.enabled('mute')
     or not soldkicks_community_private.allowed(me, false)
     or p_room not in ('lounge','jordan','nike','brands','releases','legit-check') then
    raise exception using errcode = '42501', message = 'Room mute is not available yet';
  end if;
  if coalesce(p_active, true) then
    insert into soldkicks_phase12_private.room_mutes (user_id, room) values (me, p_room)
    on conflict do nothing;
  else
    delete from soldkicks_phase12_private.room_mutes where user_id = me and room = p_room;
  end if;
  return true;
end $$;

create or replace function public.community_mute_author(p_target uuid, p_active boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not soldkicks_phase12_private.enabled('mute')
     or not soldkicks_community_private.allowed(me, false)
     or p_target is null or p_target = me
     or not exists (select from public.marketplace_profiles where id = p_target) then
    raise exception using errcode = '42501', message = 'Author mute is not available yet';
  end if;
  perform soldkicks_phase12_private.check_throttle(me, 'mute-author', 30, interval '1 minute');
  if coalesce(p_active, true) then
    insert into soldkicks_phase12_private.author_mutes (actor, target) values (me, p_target)
    on conflict do nothing;
  else
    delete from soldkicks_phase12_private.author_mutes where actor = me and target = p_target;
  end if;
  return true;
end $$;

-- The viewer's own mute list only: muted room ids plus muted authors.
-- Blocked authors stay listed so a mute never becomes invisible and
-- unremovable; blocking already hides them everywhere else. Empty lists
-- while mute is off, matching community_unread_counts returning zeroes.
create or replace function public.community_mutes()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case
    when not soldkicks_phase12_private.enabled('mute')
      or not soldkicks_community_private.allowed((select auth.uid()), false)
      then jsonb_build_object('rooms', '[]'::jsonb, 'authors', '[]'::jsonb)
    else jsonb_build_object(
      'rooms', coalesce((
        select jsonb_agg(rm.room order by rm.room)
        from soldkicks_phase12_private.room_mutes rm
        where rm.user_id = (select auth.uid())
      ), '[]'::jsonb),
      'authors', coalesce((
        select jsonb_agg(jsonb_build_object('id', p.id, 'username',
            case when p.username ~ '^[A-Za-z0-9_]{3,32}$' then p.username
              else 'kicks_' || left(replace(p.id::text, '-', ''), 8) end)
          order by p.id)
        from soldkicks_phase12_private.author_mutes am
        join public.marketplace_profiles p on p.id = am.target
        where am.actor = (select auth.uid())
      ), '[]'::jsonb)
    )
  end
$$;

create or replace function public.community_search_messages(
  p_room text default 'lounge', p_query text default null, p_limit integer default 25)
returns table(id bigint, body text, author_id uuid, username text, room text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.id, m.body, m.author_id,
    case when p.username ~ '^[A-Za-z0-9_]{3,32}$' then p.username
      else 'kicks_' || left(replace(p.id::text, '-', ''), 8) end,
    m.room, m.created_at
  from soldkicks_community_private.messages m
  join public.marketplace_profiles p on p.id = m.author_id
  where soldkicks_phase12_private.enabled('rooms')
    and soldkicks_phase12_private.enabled('search')
    and soldkicks_community_private.allowed((select auth.uid()), false)
    and p_room in ('lounge','jordan','nike','brands','releases','legit-check')
    and m.room = p_room and m.removed_at is null
    and m.created_at > statement_timestamp() - interval '30 days'
    and length(btrim(coalesce(p_query, ''))) between 2 and 80
    and m.body ilike '%' || replace(replace(replace(btrim(p_query), '\', '\\'), '%', '\%'), '_', '\_') || '%'
    and not soldkicks_phase12_private.community_blocked((select auth.uid()), m.author_id)
    and not exists (select from soldkicks_phase12_private.author_mutes am
      where am.actor = (select auth.uid()) and am.target = m.author_id)
  order by m.id desc limit least(greatest(coalesce(p_limit, 25), 1), 50)
$$;

create or replace function public.community_mark_room_read(p_room text, p_message bigint)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not soldkicks_phase12_private.enabled('rooms')
     or not soldkicks_community_private.allowed(me, false)
     or p_room not in ('lounge','jordan','nike','brands','releases','legit-check')
     or p_message is null or p_message < 0 then
    raise exception using errcode = '42501', message = 'Room read markers are not available yet';
  end if;
  insert into soldkicks_phase12_private.room_reads (user_id, room, last_read_message_id)
  values (me, p_room, p_message)
  on conflict (user_id, room) do update
    set last_read_message_id = greatest(
          soldkicks_phase12_private.room_reads.last_read_message_id, excluded.last_read_message_id),
        updated_at = clock_timestamp();
  return true;
end $$;

-- Unread counts only; muted rooms report zero so muting silences badges.
create or replace function public.community_unread_counts()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case
    when not soldkicks_community_private.allowed((select auth.uid()), false)
      then jsonb_build_object('rooms', '{}'::jsonb, 'directMessages', 0)
    else jsonb_build_object(
      'rooms', coalesce((
        select jsonb_object_agg(r.room, r.unread) from (
          select rooms.room,
            case when not soldkicks_phase12_private.enabled('rooms')
                   or exists (select from soldkicks_phase12_private.room_mutes rm
                     where rm.user_id = (select auth.uid()) and rm.room = rooms.room)
              then 0
              else (select count(*) from soldkicks_community_private.messages m
                where m.room = rooms.room and m.removed_at is null
                  and m.author_id <> (select auth.uid())
                  and m.id > coalesce((select rr.last_read_message_id
                    from soldkicks_phase12_private.room_reads rr
                    where rr.user_id = (select auth.uid()) and rr.room = rooms.room), 0)
                  and not soldkicks_phase12_private.community_blocked((select auth.uid()), m.author_id))
            end as unread
          from (values ('lounge'),('jordan'),('nike'),('brands'),('releases'),('legit-check')) as rooms(room)
        ) r
      ), '{}'::jsonb),
      'directMessages', case
        when not (soldkicks_phase12_private.enabled('direct_messages')
                  or soldkicks_phase12_private.enabled('buyer_seller')) then 0
        else (select count(*) from soldkicks_phase12_private.dm_messages dm
          join soldkicks_phase12_private.dm_threads t on t.id = dm.thread_id
          where (select auth.uid()) in (t.buyer_id, t.seller_id)
            and dm.author_id <> (select auth.uid())
            and dm.id > coalesce((select dr.last_read_message_id
              from soldkicks_phase12_private.dm_reads dr
              where dr.user_id = (select auth.uid()) and dr.thread_id = t.id), 0))
      end
    )
  end
$$;

-- Presence: heartbeat in, count out. Member ids are never returned.
create or replace function public.phase12_presence_heartbeat(p_context_type text, p_context_id text)
returns integer language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); total integer;
begin
  if not soldkicks_phase12_private.enabled('presence')
     or not soldkicks_community_private.allowed(me, false)
     or not ((p_context_type = 'community-room'
              and p_context_id in ('lounge','jordan','nike','brands','releases','legit-check'))
             or (p_context_type = 'live-stream'
              and p_context_id ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$')) then
    raise exception using errcode = '42501', message = 'Presence is not available yet';
  end if;
  insert into soldkicks_phase12_private.presence (user_id, context_type, context_id, last_seen)
  values (me, p_context_type, p_context_id, clock_timestamp())
  on conflict (user_id, context_type, context_id) do update set last_seen = excluded.last_seen;
  delete from soldkicks_phase12_private.presence
  where user_id = me and last_seen < clock_timestamp() - interval '1 day';
  select count(distinct user_id) into total from soldkicks_phase12_private.presence
  where context_type = p_context_type and context_id = p_context_id
    and last_seen > clock_timestamp() - interval '45 seconds';
  return total;
end $$;

-- Direct messages -----------------------------------------------------------

create or replace function public.community_dm_open(p_other uuid, p_listing uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); seller uuid; buyer uuid; thread uuid; kind text;
begin
  kind := case when p_listing is null then 'general' else 'buyer-seller' end;
  if not soldkicks_phase12_private.enabled(case when p_listing is null then 'direct_messages' else 'buyer_seller' end)
     or not soldkicks_community_private.allowed(me, false)
     or p_other is null or p_other = me
     or not exists (select from public.marketplace_profiles where id = p_other)
     or soldkicks_phase12_private.community_blocked(me, p_other) then
    raise exception using errcode = '42501', message = 'Direct messages are not available yet';
  end if;
  perform soldkicks_phase12_private.check_throttle(me, 'dm-open', 20, interval '1 hour');
  if p_listing is not null then
    select l.seller_id into seller from public.sneaker_listings l where l.id = p_listing;
    if seller is null or (me <> seller and p_other <> seller) then
      raise exception using errcode = '22023', message = 'Choose the seller of this listing';
    end if;
    buyer := case when me = seller then p_other else me end;
  else
    buyer := least(me::text, p_other::text)::uuid;
    seller := greatest(me::text, p_other::text)::uuid;
  end if;
  insert into soldkicks_phase12_private.dm_threads (context_type, buyer_id, seller_id, listing_id)
  values (kind, buyer, seller, p_listing)
  on conflict do nothing;
  select t.id into thread from soldkicks_phase12_private.dm_threads t
  where t.context_type = kind and t.buyer_id = buyer and t.seller_id = seller
    and t.listing_id is not distinct from p_listing;
  return thread;
end $$;

create or replace function public.community_dm_send(p_thread uuid, p_body text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); thread soldkicks_phase12_private.dm_threads;
  cleaned text := btrim(coalesce(p_body, '')); result bigint;
begin
  select * into thread from soldkicks_phase12_private.dm_threads where id = p_thread;
  if thread.id is null
     or not soldkicks_phase12_private.enabled(
          case when thread.context_type = 'general' then 'direct_messages' else 'buyer_seller' end)
     or not soldkicks_community_private.allowed(me, true)
     or me not in (thread.buyer_id, thread.seller_id)
     or soldkicks_phase12_private.community_blocked(
          thread.buyer_id, thread.seller_id) then
    raise exception using errcode = '42501', message = 'Direct messages are not available yet';
  end if;
  if length(cleaned) not between 1 and 1000
     or not soldkicks_community_private.safe_text(cleaned) then
    raise exception using errcode = '22023', message = 'Use a short message without links or contact details';
  end if;
  perform soldkicks_phase12_private.check_throttle(me, 'dm-send', 20, interval '1 minute');
  if exists (select from soldkicks_phase12_private.dm_messages dm
    where dm.thread_id = p_thread and dm.author_id = me
      and lower(btrim(dm.body)) = lower(cleaned)
      and dm.created_at > clock_timestamp() - interval '30 seconds') then
    raise exception using errcode = 'P0001', message = 'Slow down before sending another message';
  end if;
  insert into soldkicks_phase12_private.dm_messages (thread_id, author_id, body)
  values (p_thread, me, cleaned) returning id into result;
  update soldkicks_phase12_private.dm_threads set updated_at = clock_timestamp() where id = p_thread;
  return result;
end $$;

create or replace function public.community_dm_messages(
  p_thread uuid, p_before bigint default null, p_limit integer default 40)
returns table(id bigint, author_id uuid, username text, body text,
  created_at timestamptz, read_by_other boolean)
language sql stable security definer set search_path = '' as $$
  select dm.id, dm.author_id,
    case when p.username ~ '^[A-Za-z0-9_]{3,32}$' then p.username
      else 'kicks_' || left(replace(p.id::text, '-', ''), 8) end,
    dm.body, dm.created_at,
    dm.id <= coalesce((select dr.last_read_message_id
      from soldkicks_phase12_private.dm_reads dr
      where dr.thread_id = dm.thread_id and dr.user_id <> dm.author_id), 0)
  from soldkicks_phase12_private.dm_messages dm
  join soldkicks_phase12_private.dm_threads t on t.id = dm.thread_id
  join public.marketplace_profiles p on p.id = dm.author_id
  where t.id = p_thread
    and soldkicks_phase12_private.enabled(
          case when t.context_type = 'general' then 'direct_messages' else 'buyer_seller' end)
    and soldkicks_community_private.allowed((select auth.uid()), false)
    and (select auth.uid()) in (t.buyer_id, t.seller_id)
    and (p_before is null or dm.id < p_before)
  order by dm.id desc limit least(greatest(coalesce(p_limit, 40), 1), 100)
$$;

create or replace function public.community_dm_mark_read(p_thread uuid, p_message bigint default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); latest bigint;
begin
  if not soldkicks_community_private.allowed(me, false)
     or not exists (select from soldkicks_phase12_private.dm_threads t
       where t.id = p_thread and me in (t.buyer_id, t.seller_id)) then
    raise exception using errcode = '42501', message = 'Direct messages are not available yet';
  end if;
  select coalesce(p_message, max(dm.id), 0) into latest
  from soldkicks_phase12_private.dm_messages dm where dm.thread_id = p_thread;
  insert into soldkicks_phase12_private.dm_reads (user_id, thread_id, last_read_message_id)
  values (me, p_thread, latest)
  on conflict (user_id, thread_id) do update
    set last_read_message_id = greatest(
          soldkicks_phase12_private.dm_reads.last_read_message_id, excluded.last_read_message_id),
        updated_at = clock_timestamp();
  return true;
end $$;

-- DM inbox: the viewer's threads of whichever context is enabled (general
-- needs direct_messages, buyer-seller needs buyer_seller, matching
-- community_dm_open/send/messages). Blocked threads stay listed and flagged
-- so the UI can show them as blocked, but their preview is blanked and
-- unread forced to zero; opening/sending stays refused by the RPCs above.
create or replace function public.community_dm_inbox(p_limit integer default 50)
returns table(thread_id uuid, other_id uuid, other_username text,
  listing_id uuid, context_type text, last_body text,
  last_message_at timestamptz, unread_count bigint, blocked boolean)
language sql stable security definer set search_path = '' as $$
  select t.id, other.id,
    case when other.username ~ '^[A-Za-z0-9_]{3,32}$' then other.username
      else 'kicks_' || left(replace(other.id::text, '-', ''), 8) end,
    t.listing_id, t.context_type,
    case when soldkicks_phase12_private.community_blocked((select auth.uid()), other.id)
      then '' else coalesce(last.body, '') end,
    coalesce(last.created_at, t.updated_at),
    case when soldkicks_phase12_private.community_blocked((select auth.uid()), other.id)
      then 0
      else (select count(*) from soldkicks_phase12_private.dm_messages dm
        where dm.thread_id = t.id and dm.author_id <> (select auth.uid())
          and dm.id > coalesce((select dr.last_read_message_id
            from soldkicks_phase12_private.dm_reads dr
            where dr.user_id = (select auth.uid()) and dr.thread_id = t.id), 0))
    end,
    soldkicks_phase12_private.community_blocked((select auth.uid()), other.id)
  from soldkicks_phase12_private.dm_threads t
  join public.marketplace_profiles other
    on other.id = case when t.buyer_id = (select auth.uid()) then t.seller_id else t.buyer_id end
  left join lateral (
    select dm.body, dm.created_at from soldkicks_phase12_private.dm_messages dm
    where dm.thread_id = t.id order by dm.id desc limit 1
  ) last on true
  where soldkicks_community_private.allowed((select auth.uid()), false)
    and (select auth.uid()) in (t.buyer_id, t.seller_id)
    and soldkicks_phase12_private.enabled(
          case when t.context_type = 'general' then 'direct_messages' else 'buyer_seller' end)
  order by coalesce(last.created_at, t.updated_at) desc, t.id
  limit least(greatest(coalesce(p_limit, 50), 1), 100)
$$;

-- Live-chat report / block / host moderation --------------------------------

create or replace function public.phase12_live_chat_report(
  p_stream uuid, p_message bigint, p_reason text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); item public.live_chat; cleaned text := btrim(coalesce(p_reason, ''));
begin
  select * into item from public.live_chat where id = p_message and stream_id = p_stream;
  if not soldkicks_phase12_private.enabled('live_moderation')
     or me is null or item.id is null or item.author_id = me
     or not exists (select from public.marketplace_profiles where id = me)
     or coalesce(public.marketplace_account_is_banned(me), false)
     or length(cleaned) not between 3 and 300
     or not soldkicks_community_private.safe_text(cleaned) then
    raise exception using errcode = '42501', message = 'Live chat reporting is not available yet';
  end if;
  perform soldkicks_phase12_private.check_throttle(me, 'live-report', 5, interval '1 hour');
  insert into soldkicks_phase12_private.live_reports (stream_id, message_id, reporter, reason)
  values (p_stream, p_message, me, cleaned)
  on conflict (message_id, reporter) do nothing;
  return true;
end $$;

create or replace function public.phase12_live_chat_block(p_target uuid, p_active boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid();
begin
  if not soldkicks_phase12_private.enabled('live_moderation')
     or me is null or p_target is null or p_target = me
     or not exists (select from public.marketplace_profiles where id = me)
     or not exists (select from public.marketplace_profiles where id = p_target) then
    raise exception using errcode = '42501', message = 'Live chat blocking is not available yet';
  end if;
  perform soldkicks_phase12_private.check_throttle(me, 'live-block', 20, interval '1 minute');
  if coalesce(p_active, true) then
    insert into soldkicks_phase12_private.live_blocks (actor, target) values (me, p_target)
    on conflict do nothing;
  else
    delete from soldkicks_phase12_private.live_blocks where actor = me and target = p_target;
  end if;
  return true;
end $$;

-- Host authority is the stream's seller, verified here from the database --
-- never from a client-supplied flag. System text is generated in this
-- function from an allowlist; reasons/usernames/amounts are never copied in.
create or replace function public.phase12_live_chat_host_act(
  p_stream uuid, p_action text, p_message bigint default null,
  p_target uuid default null, p_reason text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare me uuid := auth.uid(); room public.live_streams; item public.live_chat;
  target uuid := p_target; cleaned text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  select * into room from public.live_streams where id = p_stream for update;
  if not soldkicks_phase12_private.enabled('live_moderation')
     or room.id is null or me is null or room.seller_id <> me
     or p_action not in ('remove-message','mute-author','unmute-author')
     or (cleaned is not null and (length(cleaned) not between 3 and 300
          or not soldkicks_community_private.safe_text(cleaned))) then
    raise exception using errcode = '42501', message = 'Host moderation is not available yet';
  end if;
  perform soldkicks_phase12_private.check_throttle(me, 'live-host', 60, interval '1 minute');
  if p_action = 'remove-message' then
    select * into item from public.live_chat where id = p_message and stream_id = p_stream for update;
    if item.id is null then
      raise exception using errcode = '22023', message = 'Message unavailable';
    end if;
    target := item.author_id;
    delete from public.live_chat where id = item.id;
    insert into soldkicks_phase12_private.live_system_messages (stream_id, event, body)
    values (p_stream, 'message-removed', 'A message was removed by moderation.');
  else
    if target is null or target = me
       or not exists (select from public.marketplace_profiles where id = target) then
      raise exception using errcode = '22023', message = 'Choose a viewer other than yourself';
    end if;
    if p_action = 'mute-author' then
      if room.status <> 'live' then
        raise exception using errcode = '42501', message = 'This live room is closed';
      end if;
      insert into public.marketplace_live_chat_mutes (room_id, user_id) values (p_stream, target)
      on conflict do nothing;
      insert into soldkicks_phase12_private.live_system_messages (stream_id, event, body)
      values (p_stream, 'author-muted', 'A viewer was muted by the host.');
    else
      delete from public.marketplace_live_chat_mutes where room_id = p_stream and user_id = target;
      insert into soldkicks_phase12_private.live_system_messages (stream_id, event, body)
      values (p_stream, 'author-unmuted', 'A viewer was unmuted by the host.');
    end if;
  end if;
  insert into soldkicks_phase12_private.live_host_actions
    (stream_id, host_id, target_id, message_id, action, reason)
  values (p_stream, me, target, p_message, p_action, cleaned);
  return true;
end $$;

create or replace function public.phase12_live_system_messages(
  p_stream uuid, p_limit integer default 20)
returns table(id bigint, event text, body text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select s.id, s.event, s.body, s.created_at
  from soldkicks_phase12_private.live_system_messages s
  where s.stream_id = p_stream
    and soldkicks_phase12_private.enabled('live_moderation')
    and (select auth.uid()) is not null
    and exists (select from public.marketplace_profiles where id = (select auth.uid()))
  order by s.id desc limit least(greatest(coalesce(p_limit, 20), 1), 50)
$$;

-- Spam / private-payment guard for live chat. Inert while live moderation is
-- disabled, so applying this file cannot change current live-chat behaviour.
create or replace function soldkicks_phase12_private.guard_live_chat()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not soldkicks_phase12_private.enabled('live_moderation') then
    return new;
  end if;
  if new.body ~ '(^|[^0-9])([0-9][ -]?){12,18}[0-9]($|[^0-9])'
     or new.body ~* '\m(pi|cs|pm|cus|ch|acct|sk|rk|whsec)_[A-Za-z0-9_-]{8,}\M' then
    raise exception using errcode = 'PT403', message = 'Never share payment details in chat.';
  end if;
  -- Throttle rows reference marketplace_profiles; authors without a profile
  -- row (legacy live-chat accounts) skip throttling rather than failing the
  -- insert on a foreign key. The payment guard above still applies to them.
  if exists (select from public.marketplace_profiles where id = new.author_id) then
    perform soldkicks_phase12_private.check_throttle(new.author_id, 'live-send', 10, interval '1 minute');
  end if;
  -- Exact-duplicate suppression is a client courtesy check (30s window in
  -- community-rooms.mjs); the server boundary here is the rate throttle.
  return new;
end $$;
revoke all on function soldkicks_phase12_private.guard_live_chat()
  from public, anon, authenticated;
drop trigger if exists phase12_live_chat_guard on public.live_chat;
create trigger phase12_live_chat_guard
  before insert on public.live_chat
  for each row execute function soldkicks_phase12_private.guard_live_chat();

-- Grants: signed-in members only, RPC surface only. No anon, no table grants.
revoke all on function
  public.community_room_messages(text,bigint,integer),
  public.community_send_room_message(text,text,bigint,uuid),
  public.community_room_pin(bigint,boolean),
  public.community_room_pins(text,integer),
  public.community_mutes(),
  public.community_mute_room(text,boolean),
  public.community_mute_author(uuid,boolean),
  public.community_search_messages(text,text,integer),
  public.community_mark_room_read(text,bigint),
  public.community_unread_counts(),
  public.phase12_presence_heartbeat(text,text),
  public.community_dm_open(uuid,uuid),
  public.community_dm_send(uuid,text),
  public.community_dm_messages(uuid,bigint,integer),
  public.community_dm_mark_read(uuid,bigint),
  public.community_dm_inbox(integer),
  public.phase12_live_chat_report(uuid,bigint,text),
  public.phase12_live_chat_block(uuid,boolean),
  public.phase12_live_chat_host_act(uuid,text,bigint,uuid,text),
  public.phase12_live_system_messages(uuid,integer)
  from public, anon;
grant execute on function
  public.community_room_messages(text,bigint,integer),
  public.community_send_room_message(text,text,bigint,uuid),
  public.community_room_pin(bigint,boolean),
  public.community_room_pins(text,integer),
  public.community_mutes(),
  public.community_mute_room(text,boolean),
  public.community_mute_author(uuid,boolean),
  public.community_search_messages(text,text,integer),
  public.community_mark_room_read(text,bigint),
  public.community_unread_counts(),
  public.phase12_presence_heartbeat(text,text),
  public.community_dm_open(uuid,uuid),
  public.community_dm_send(uuid,text),
  public.community_dm_messages(uuid,bigint,integer),
  public.community_dm_mark_read(uuid,bigint),
  public.community_dm_inbox(integer),
  public.phase12_live_chat_report(uuid,bigint,text),
  public.phase12_live_chat_block(uuid,boolean),
  public.phase12_live_chat_host_act(uuid,text,bigint,uuid,text),
  public.phase12_live_system_messages(uuid,integer)
  to authenticated;

commit;
