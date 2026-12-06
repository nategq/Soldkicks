-- Additive baseline for SoldKicks member text and listing sharing. Run only on the verified target.
-- No demo rows, media tables, billing changes, or existing product changes.
begin;
create schema soldkicks_community_private;
revoke all on schema soldkicks_community_private from public, anon, authenticated;
-- Independent database pause switch, off until the guarded rollout is verified.
create table soldkicks_community_private.activation (
 id boolean primary key default true check (id),
 enabled boolean not null default false
);
alter table soldkicks_community_private.activation enable row level security;
revoke all on soldkicks_community_private.activation from public,anon,authenticated;
insert into soldkicks_community_private.activation(id,enabled) values(true,false);
create table soldkicks_community_private.messages (
 id bigint generated always as identity primary key,
 author_id uuid not null references public.marketplace_profiles(id) on delete cascade,
 body text not null,
 reply_to bigint references soldkicks_community_private.messages(id) on delete set null,
 listing_id uuid references public.sneaker_listings(id) on delete set null,
 created_at timestamptz not null default clock_timestamp(),
 removed_at timestamptz,
 check (length(body)<=500)
);
create index community_messages_author_recent on soldkicks_community_private.messages(author_id,created_at desc);
create table soldkicks_community_private.reactions (
 message_id bigint references soldkicks_community_private.messages on delete cascade,
 actor uuid references public.marketplace_profiles(id) on delete cascade,
 emoji text not null, primary key(message_id,actor,emoji),
 check(emoji in ('👍','❤️','🔥','👟','😂','🙌'))
);
create table soldkicks_community_private.reports (
 id bigint generated always as identity primary key,
 message_id bigint not null references soldkicks_community_private.messages on delete cascade,
 reporter uuid not null references public.marketplace_profiles(id) on delete cascade,
 body text not null, created_at timestamptz not null default clock_timestamp(),
 resolved_at timestamptz, unique(message_id,reporter), check (length(body) between 1 and 300)
);
create table soldkicks_community_private.blocks (
 actor uuid references public.marketplace_profiles(id) on delete cascade,
 target uuid references public.marketplace_profiles(id) on delete cascade,
 primary key (actor,target), check(actor<>target)
);
create index community_blocks_reverse on soldkicks_community_private.blocks(target,actor);
create table soldkicks_community_private.restrictions (
 user_id uuid primary key references public.marketplace_profiles(id) on delete cascade,
 kind text not null check (kind in ('mute','suspend','ban')),
 ends_at timestamptz, reason text check(length(reason)<=300),
 moderator_id uuid not null
);
create table soldkicks_community_private.rate (
 actor uuid references public.marketplace_profiles(id) on delete cascade,
 action_group text not null, window_start timestamptz not null default clock_timestamp(), attempts int not null default 0,
 primary key(actor,action_group)
);
alter table soldkicks_community_private.messages enable row level security;
alter table soldkicks_community_private.reactions enable row level security;
alter table soldkicks_community_private.reports enable row level security;
alter table soldkicks_community_private.blocks enable row level security;
alter table soldkicks_community_private.restrictions enable row level security;
alter table soldkicks_community_private.rate enable row level security;

-- WAL invalidations only. This table never contains a person, a message, or a listing.
create table public.community_events (id bigint generated always as identity primary key);
alter table public.community_events enable row level security;
revoke all on public.community_events from public,anon,authenticated;
grant select on public.community_events to authenticated;

create function soldkicks_community_private.allowed(p_user uuid,p_write boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select enabled from soldkicks_community_private.activation where id),false)
 and p_user is not null and exists(
  select from public.marketplace_profiles p join auth.users u on u.id=p.id
  where p.id=p_user and u.email_confirmed_at is not null
   and not coalesce(public.marketplace_account_is_banned(p.id),false)
 ) and not exists(
  select from soldkicks_community_private.restrictions r where r.user_id=p_user
  and (r.ends_at is null or r.ends_at>statement_timestamp()) and (p_write or r.kind<>'mute')
 )
$$;
revoke execute on function soldkicks_community_private.allowed(uuid,boolean) from public,anon,authenticated;
-- Scope the public policy predicate to the caller; callers cannot probe another account.
create function public.community_can_receive()
returns boolean language sql stable security definer set search_path='' as $$
 select soldkicks_community_private.allowed((select auth.uid()),false)
$$;
revoke execute on function public.community_can_receive() from public,anon;
grant execute on function public.community_can_receive() to authenticated;
create policy community_events_read on public.community_events for select to authenticated
using ((select public.community_can_receive()));
do $$ begin
 if exists(select from pg_publication where pubname='supabase_realtime')
 and not exists(select from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='community_events')
 then alter publication supabase_realtime add table public.community_events; end if;
end $$;

create function soldkicks_community_private.notify() returns void language plpgsql set search_path='' as $$
declare n bigint;
begin
 insert into public.community_events default values returning id into n;
 if n%100=0 then delete from public.community_events where id<n-200; end if;
end $$;
revoke execute on function soldkicks_community_private.notify() from public,anon,authenticated;

create function public.community_messages(p_before bigint default null,p_limit integer default 40)
returns table(id bigint,body text,author_id uuid,username text,role text,reply_to bigint,listing_id uuid,created_at timestamptz,reactions jsonb)
language sql stable security definer set search_path='' as $$
 with actor as(select auth.uid() as uid), shown as (
 select m.* from soldkicks_community_private.messages m cross join actor
 where soldkicks_community_private.allowed(actor.uid,false) and m.removed_at is null
 and m.created_at>statement_timestamp()-interval '30 days' and (p_before is null or m.id<p_before)
 and not exists(select from soldkicks_community_private.blocks b where (b.actor,b.target) in ((actor.uid,m.author_id),(m.author_id,actor.uid)))
 order by m.id desc limit least(greatest(coalesce(p_limit,40),1),100)
 )
 select m.id,m.body,m.author_id,
 case when p.username ~ '^[A-Za-z0-9_]{3,32}$' then p.username
 else 'kicks_'||left(replace(p.id::text,'-',''),8) end,
 case when p.seller_verified then 'seller' else 'buyer' end,
 (select parent.id from soldkicks_community_private.messages parent where parent.id=m.reply_to and parent.removed_at is null
  and not exists(select from soldkicks_community_private.blocks b where (b.actor,b.target) in ((actor.uid,parent.author_id),(parent.author_id,actor.uid)))),
 m.listing_id,m.created_at,coalesce(rx."values",'{}'::jsonb)
 from shown m join public.marketplace_profiles p on p.id=m.author_id cross join actor
 left join lateral (
  select jsonb_object_agg(q.emoji,jsonb_build_object('count',q.c,'active',q.active)) as "values" from (
   select r.emoji,count(*) c,bool_or(r.actor=actor.uid) active
   from soldkicks_community_private.reactions r where r.message_id=m.id
   and not exists(select from soldkicks_community_private.blocks b where (b.actor,b.target) in ((actor.uid,r.actor),(r.actor,actor.uid)))
   group by r.emoji
  ) q
 ) rx on true order by m.id desc
$$;
revoke execute on function public.community_messages(bigint,integer) from public,anon;
grant execute on function public.community_messages(bigint,integer) to authenticated;

create function soldkicks_community_private.safe_text(value text) returns boolean
language sql immutable set search_path='' as $$
 select not (value ~ '[[:cntrl:]]'
   or value ~* '(https?([[:space:]]*:|[[:space:]]*/)|www[.]|[[:alnum:]_.+-]+@[[:alnum:].-]+[.][a-z]{2,}|([+]?([0-9][[:space:]().-]*){8,}))'
   or value ~* '([[:alnum:]-]+[.])+(com|net|org|io|co|me|gg|app|xyz|shop|info|biz|link|click|ly)($|[^[:alnum:]])'
   or value ~ U&'[\00AD\034F\061C\180E\200B-\200F\202A-\202E\2060-\206F\FEFF]')
$$;
revoke execute on function soldkicks_community_private.safe_text(text) from public,anon,authenticated;

create function public.community_act(p_action text,p_message bigint default null,p_target uuid default null,
 p_body text default null,p_listing uuid default null,p_emoji text default null,p_minutes integer default null,p_active boolean default true)
returns bigint language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); msg soldkicks_community_private.messages; result bigint; cleaned text:=btrim(coalesce(p_body,''));
declare quota int; period interval; used int; stamp timestamptz:=clock_timestamp(); grp text;
begin
 if p_action is null or p_action not in ('send','react','report','block','unblock')
    or not soldkicks_community_private.allowed(me,p_action in ('send','react')) then
  raise exception using errcode='42501',message='Community action unavailable';
 end if;
 grp:=case when p_action in ('block','unblock') then 'block' when p_action='send' and p_listing is not null then 'promote' else p_action end;
 quota:=case grp when 'send' then 10 when 'promote' then 3 when 'report' then 5 when 'block' then 20 else 30 end;
 period:=case grp when 'promote' then interval '10 minutes' when 'report' then interval '1 hour' else interval '1 minute' end;
 insert into soldkicks_community_private.rate as r(actor,action_group,window_start,attempts) values(me,grp,stamp,1)
 on conflict(actor,action_group) do update set window_start=case when r.window_start+period<=stamp then stamp else r.window_start end,
 attempts=case when r.window_start+period<=stamp then 1 else r.attempts+1 end returning attempts into used;
 if used>quota then raise exception using errcode='P0001',message='Slow down before trying again'; end if;

 if p_action in ('block','unblock') then
  if p_target is null or p_target=me or not exists(select from public.marketplace_profiles where id=p_target) then
   raise exception using errcode='22023',message='Choose a valid community member'; end if;
  if p_action='block' then insert into soldkicks_community_private.blocks values(me,p_target) on conflict do nothing;
  else delete from soldkicks_community_private.blocks where actor=me and target=p_target; end if;
  if found then perform soldkicks_community_private.notify(); end if;
  return null;
 end if;
 if p_message is not null then
  select * into msg from soldkicks_community_private.messages m where m.id=p_message and m.removed_at is null
   and m.created_at>stamp-interval '30 days' and not exists(select from soldkicks_community_private.blocks b
   where (b.actor,b.target) in ((me,m.author_id),(m.author_id,me)));
  if not found then raise exception using errcode='22023',message='Message unavailable'; end if;
 end if;
 if p_action='send' then
  if length(cleaned)>500 or (length(cleaned)=0 and p_listing is null) or not soldkicks_community_private.safe_text(cleaned) then
   raise exception using errcode='22023',message='Use a short message without links or contact details';
  end if;
  if exists(select from soldkicks_community_private.messages m where m.author_id=me and m.created_at>stamp-interval '2 seconds') then
   raise exception using errcode='P0001',message='Slow down before sending another message';
  end if;
  if p_listing is not null and not exists(
   select from public.sneaker_listings l
   where l.id=p_listing and l.status='active' and l.listing_type='buy_now'
   and l.model_name not like 'Sandbox QA %' and l.model_name not like 'Sandbox Grouped QA %'
   and not coalesce(public.marketplace_account_is_banned(l.seller_id),false)
   and not coalesce(public.marketplace_user_trade_restricted(l.seller_id),false)
   and l.moderated_at is null and l.live_moderated_at is null
   and (l.storefront_starts_at is null or l.storefront_starts_at<=stamp)
   and (l.ends_at is null or l.ends_at>stamp)
  ) then raise exception using errcode='42501',message='Only a currently published fixed-price listing can be shared'; end if;
  insert into soldkicks_community_private.messages(author_id,body,reply_to,listing_id)
  values(me,cleaned,p_message,p_listing) returning id into result;
 elsif p_action='react' then
  if p_message is null or p_emoji is null or p_emoji not in ('👍','❤️','🔥','👟','😂','🙌') then
   raise exception using errcode='22023',message='Reaction unavailable'; end if;
  if coalesce(p_active,true) then
   insert into soldkicks_community_private.reactions values(p_message,me,p_emoji) on conflict do nothing;
  else delete from soldkicks_community_private.reactions where message_id=p_message and actor=me and emoji=p_emoji;
  end if;
  if not found then return p_message; end if;
  result:=p_message;
 elsif p_action='report' then
  if p_message is null or msg.author_id=me or length(cleaned) not between 1 and 300 or not soldkicks_community_private.safe_text(cleaned) then
   raise exception using errcode='22023',message='Provide a reason for reporting this message'; end if;
  insert into soldkicks_community_private.reports(message_id,reporter,body) values(p_message,me,cleaned) on conflict do nothing;
  return p_message;
 end if;
 perform soldkicks_community_private.notify();
 return result;
end $$;
revoke execute on function public.community_act(text,bigint,uuid,text,uuid,text,integer,boolean) from public,anon;
grant execute on function public.community_act(text,bigint,uuid,text,uuid,text,integer,boolean) to authenticated;

create function public.community_moderate(p_actor uuid,p_action text,p_message bigint default null,p_target uuid default null,
 p_minutes int default null,p_body text default null)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 if p_actor is null or not exists(select from public.marketplace_profiles where id=p_actor) then
  raise exception using errcode='42501',message='Moderator unavailable'; end if;
 if p_action='remove' then
  update soldkicks_community_private.messages set removed_at=clock_timestamp() where id=p_message and removed_at is null;
 elsif p_action='resolve' then
  update soldkicks_community_private.reports set resolved_at=clock_timestamp() where id=p_message and resolved_at is null;
  return found;
 elsif p_action='lift' then
  delete from soldkicks_community_private.restrictions where user_id=p_target;
 elsif p_action in ('mute','suspend','ban') then
  if p_target is null or p_target=p_actor or (p_action<>'ban' and (p_minutes is null or p_minutes not between 1 and 43200)) then
   raise exception using errcode='22023',message='Invalid target or moderation duration'; end if;
  insert into soldkicks_community_private.restrictions(user_id,kind,ends_at,reason,moderator_id)
  values(p_target,p_action,case when p_action='ban' then null else statement_timestamp()+make_interval(mins=>p_minutes) end,
   left(btrim(coalesce(p_body,'')),300),p_actor)
  on conflict(user_id) do update set kind=excluded.kind,ends_at=excluded.ends_at,reason=excluded.reason,moderator_id=excluded.moderator_id;
 else raise exception using errcode='22023',message='Moderation action unavailable'; end if;
 if not found then return false; end if;
 perform soldkicks_community_private.notify();
 return true;
end $$;
create function public.community_reports()
returns table(id bigint,message_id bigint,reported_by uuid,body text,created_at timestamptz,resolved_at timestamptz,author_id uuid,message_body text)
language sql stable security definer set search_path='' as $$
 select r.id,r.message_id,r.reporter,r.body,r.created_at,r.resolved_at,m.author_id,m.body
 from soldkicks_community_private.reports r join soldkicks_community_private.messages m on m.id=r.message_id
 where r.resolved_at is null order by r.id desc limit 100
$$;
revoke execute on function public.community_moderate(uuid,text,bigint,uuid,integer,text),public.community_reports() from public,anon,authenticated;
grant execute on function public.community_moderate(uuid,text,bigint,uuid,integer,text),public.community_reports() to service_role;

-- Authentication-bound availability check; do not add this data to realtime events.

create function public.community_available_listing_ids(p_ids uuid[])
returns uuid[]
language sql stable security definer set search_path='' as $$
 select case when coalesce(cardinality(p_ids),0) not between 1 and 100
   or not soldkicks_community_private.allowed((select auth.uid()),false) then '{}'::uuid[]
 else coalesce((
   select array_agg(l.id order by l.id)
   from public.sneaker_listings l
   where l.id=any(p_ids) and l.status='active' and l.listing_type='buy_now'
     and l.model_name not like 'Sandbox QA %' and l.model_name not like 'Sandbox Grouped QA %'
     and l.moderated_at is null and l.live_moderated_at is null
     and (l.storefront_starts_at is null or l.storefront_starts_at<=statement_timestamp())
     and (l.ends_at is null or l.ends_at>statement_timestamp())
     and not coalesce(public.marketplace_account_is_banned(l.seller_id),false)
     and not coalesce(public.marketplace_user_trade_restricted(l.seller_id),false)
     and ((l.is_official and exists (
       select from public.official_inventory i where i.listing_id=l.id and i.enabled and i.available_units>0
     )) or (not l.is_official and (l.listing_group_id is null or l.variant_quantity>0)))
 ),'{}'::uuid[]) end
$$;
revoke execute on function public.community_available_listing_ids(uuid[]) from public,anon;
grant execute on function public.community_available_listing_ids(uuid[]) to authenticated;

create function public.community_moderation_recent()
returns table(id bigint, author_id uuid, username text, body text, created_at timestamptz, listing_id uuid)
language sql stable security definer set search_path='' as $$
 select m.id,m.author_id,
   case when p.username ~ '^[A-Za-z0-9_]{3,32}$' then p.username
        else 'kicks_'||left(replace(p.id::text,'-',''),8) end,
   m.body,m.created_at,m.listing_id
 from soldkicks_community_private.messages m
 join public.marketplace_profiles p on p.id=m.author_id
 where m.removed_at is null and m.created_at>statement_timestamp()-interval '30 days'
 order by m.id desc limit 50
$$;
revoke execute on function public.community_moderation_recent() from public,anon,authenticated;
grant execute on function public.community_moderation_recent() to service_role;
commit;
