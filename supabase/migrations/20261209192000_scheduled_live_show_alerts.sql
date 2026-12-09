begin;
set local lock_timeout='3s';

create schema if not exists soldkicks_shows_private;
revoke all on schema soldkicks_shows_private from public,anon,authenticated,service_role;

create table soldkicks_shows_private.shows (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.marketplace_profiles(id) on delete cascade,
  title text not null check(length(btrim(title)) between 1 and 80 and title !~ '[[:cntrl:]]'),
  scheduled_at timestamptz not null,
  armed boolean not null default false,
  room_id uuid unique references public.live_streams(id) on delete set null,
  started_at timestamptz,
  canceled_at timestamptz
);
create index soldkicks_shows_upcoming on soldkicks_shows_private.shows(scheduled_at) where started_at is null and canceled_at is null;
create unique index soldkicks_shows_one_armed on soldkicks_shows_private.shows(seller_id) where armed and started_at is null and canceled_at is null;
create table soldkicks_shows_private.bookmarks(
  show_id uuid not null references soldkicks_shows_private.shows(id) on delete cascade,
  buyer_id uuid not null references auth.users(id) on delete cascade,
  email boolean not null default false,
  primary key(show_id,buyer_id)
);
create index soldkicks_shows_my_bookmarks on soldkicks_shows_private.bookmarks(buyer_id,show_id);
create table soldkicks_shows_private.alerts(
  show_id uuid not null references soldkicks_shows_private.shows(id) on delete cascade,
  buyer_id uuid not null references auth.users(id) on delete cascade,
  email_due boolean not null,
  available_at timestamptz not null,
  expires_at timestamptz not null,
  email_finished_at timestamptz,
  primary key(show_id,buyer_id)
);
create index soldkicks_show_email_queue on soldkicks_shows_private.alerts(available_at,expires_at)
  where email_due and email_finished_at is null;
create index soldkicks_show_alert_inbox on soldkicks_shows_private.alerts(buyer_id,show_id);
alter table soldkicks_shows_private.shows enable row level security;
alter table soldkicks_shows_private.bookmarks enable row level security;
alter table soldkicks_shows_private.alerts enable row level security;
revoke all on all tables in schema soldkicks_shows_private from public,anon,authenticated,service_role;

create function public.soldkicks_upcoming_shows(p_actor uuid default null)
returns table(id uuid,title text,scheduled_at timestamptz,seller_name text,bookmarked boolean,email boolean)
language sql stable security definer set search_path='' as $$
  select s.id,s.title,s.scheduled_at,p.username,b.buyer_id is not null,coalesce(b.email,false)
  from soldkicks_shows_private.shows s join public.marketplace_profiles p on p.id=s.seller_id
  left join soldkicks_shows_private.bookmarks b on b.show_id=s.id and b.buyer_id=p_actor
  where s.started_at is null and s.canceled_at is null and s.scheduled_at>statement_timestamp()
    and not public.marketplace_account_is_banned(s.seller_id)
  order by s.scheduled_at,s.id limit 12
$$;

create function public.soldkicks_my_show_notices(p_actor uuid)
returns table(id uuid,title text,scheduled_at timestamptz,started_at timestamptz,room_id uuid,bookmarked boolean,email boolean)
language sql stable security definer set search_path='' as $$
  select s.id,s.title,s.scheduled_at,s.started_at,
    case when r.status='live' and r.moderation_ended_at is null and not public.marketplace_account_is_banned(s.seller_id) then r.id end,
    b.buyer_id is not null,coalesce(b.email,false)
  from soldkicks_shows_private.shows s
  left join soldkicks_shows_private.bookmarks b on b.show_id=s.id and b.buyer_id=p_actor
  left join soldkicks_shows_private.alerts a on a.show_id=s.id and a.buyer_id=p_actor
  left join public.live_streams r on r.id=s.room_id
  where s.canceled_at is null and ((s.started_at is null and s.scheduled_at>statement_timestamp() and b.buyer_id is not null)
   or (s.started_at>statement_timestamp()-interval '14 days' and a.buyer_id is not null))
  order by (s.started_at is null) desc, case when s.started_at is null then s.scheduled_at end asc,s.started_at desc,s.id limit 80
$$;

create function public.soldkicks_host_scheduled_shows(p_actor uuid)
returns table(id uuid,title text,scheduled_at timestamptz,armed boolean)
language sql stable security definer set search_path='' as $$
  select s.id,s.title,s.scheduled_at,s.armed from soldkicks_shows_private.shows s
  where s.seller_id=p_actor and s.canceled_at is null and s.started_at is null
    and s.scheduled_at>statement_timestamp()-interval '2 hours'
  order by s.scheduled_at,s.id limit 8
$$;

create function public.soldkicks_manage_scheduled_show(p_actor uuid,p_action text,p_show uuid,p_title text,p_at timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
declare instant timestamptz:=statement_timestamp();
begin
  if p_actor is null or not exists(select 1 from public.marketplace_profiles p where p.id=p_actor)
    or (p_action<>'cancel' and public.marketplace_account_is_banned(p_actor)) then return false; end if;
  -- Same lock used by the committed live transition to serialize arming/canceling.
  perform pg_advisory_xact_lock(88133,hashtext(p_actor::text));
  if p_action='create' then
    if p_at is null or p_at<instant+interval '5 minutes' or p_at>instant+interval '90 days'
      or p_title is null or length(btrim(p_title)) not between 1 and 80 or p_title~'[[:cntrl:]]'
      or (select count(*) from soldkicks_shows_private.shows s where s.seller_id=p_actor and s.started_at is null and s.canceled_at is null and s.scheduled_at>instant-interval '2 hours')>=8
    then return false; end if;
    insert into soldkicks_shows_private.shows(seller_id,title,scheduled_at) values(p_actor,btrim(p_title),p_at);
    return true;
  elsif p_action='arm' then
    if exists(select 1 from public.live_streams r where r.seller_id=p_actor and r.status='live')
      or not exists(select 1 from soldkicks_shows_private.shows s where s.id=p_show and s.seller_id=p_actor
        and s.canceled_at is null and s.started_at is null and s.scheduled_at between instant-interval '2 hours' and instant+interval '2 hours')
    then return false; end if;
    update soldkicks_shows_private.shows set armed=(id=p_show)
      where seller_id=p_actor and started_at is null and canceled_at is null and armed and id<>p_show;
    update soldkicks_shows_private.shows set armed=true where id=p_show and seller_id=p_actor;
    return found;
  elsif p_action in ('cancel','disarm') then
    update soldkicks_shows_private.shows set armed=false,canceled_at=case when p_action='cancel' then instant else canceled_at end
      where id=p_show and seller_id=p_actor and canceled_at is null and started_at is null;
    return found;
  end if;
  return false;
end $$;

create function public.soldkicks_set_show_bookmark(p_actor uuid,p_show uuid,p_intent text)
returns boolean language plpgsql security definer set search_path='' as $$
declare s soldkicks_shows_private.shows;
begin
  if p_actor is null or p_intent not in ('follow','email','app','remove') then return false; end if;
  if p_intent='remove' then
    delete from soldkicks_shows_private.bookmarks where show_id=p_show and buyer_id=p_actor;
    return true;
  end if;
  if p_intent='app' then
    update soldkicks_shows_private.bookmarks set email=false where show_id=p_show and buyer_id=p_actor;
    return true;
  end if;
  if public.marketplace_account_is_banned(p_actor) then return false; end if;
  select * into s from soldkicks_shows_private.shows where id=p_show for update;
  if not found or s.canceled_at is not null or s.started_at is not null or s.scheduled_at<=statement_timestamp()
    or s.seller_id=p_actor or public.marketplace_account_is_banned(s.seller_id) then return false; end if;
  perform pg_advisory_xact_lock(88134,hashtext(p_actor::text));
  if not exists(select 1 from soldkicks_shows_private.bookmarks b where b.buyer_id=p_actor and b.show_id=p_show)
    and (select count(*) from soldkicks_shows_private.bookmarks b join soldkicks_shows_private.shows q on q.id=b.show_id
      where b.buyer_id=p_actor and q.started_at is null and q.canceled_at is null and q.scheduled_at>statement_timestamp())>=50
    then return false; end if;
  insert into soldkicks_shows_private.bookmarks(show_id,buyer_id,email) values(p_show,p_actor,p_intent='email')
    on conflict(show_id,buyer_id) do update set email=excluded.email;
  return true;
end $$;

create function soldkicks_shows_private.live_started() returns trigger
language plpgsql security definer set search_path='' as $$
declare chosen uuid; instant timestamptz:=statement_timestamp();
begin
  if new.status<>'live' or old.status='live' or new.moderation_ended_at is not null then return new; end if;
  perform pg_advisory_xact_lock(88133,hashtext(new.seller_id::text));
  select s.id into chosen from soldkicks_shows_private.shows s
    where s.seller_id=new.seller_id and s.armed and s.started_at is null and s.canceled_at is null
      and s.scheduled_at between instant-interval '2 hours' and instant+interval '2 hours'
    for update;
  if chosen is null then return new; end if;
  update soldkicks_shows_private.shows set armed=false,started_at=instant,room_id=new.id where id=chosen;
  insert into soldkicks_shows_private.alerts(show_id,buyer_id,email_due,available_at,expires_at)
    select chosen,b.buyer_id,b.email,instant,instant+interval '30 minutes' from soldkicks_shows_private.bookmarks b
    where b.show_id=chosen and not public.marketplace_account_is_banned(b.buyer_id)
    on conflict(show_id,buyer_id) do nothing;
  return new;
end $$;
revoke all on function soldkicks_shows_private.live_started() from public,anon,authenticated,service_role;
create trigger soldkicks_scheduled_show_live
  after update of status on public.live_streams for each row
  when (new.status='live' and old.status is distinct from new.status)
  execute function soldkicks_shows_private.live_started();

create function public.soldkicks_claim_show_emails(p_room uuid default null)
returns table(show_id uuid,buyer_id uuid,room_id uuid,title text)
language sql security definer set search_path='' as $$
  with locked as (
    select a.show_id,a.buyer_id,s.room_id,s.title from soldkicks_shows_private.alerts a
    join soldkicks_shows_private.shows s on s.id=a.show_id
    join soldkicks_shows_private.bookmarks b on b.show_id=a.show_id and b.buyer_id=a.buyer_id and b.email
    join public.live_streams r on r.id=s.room_id and r.status='live' and r.moderation_ended_at is null
    where a.email_due and a.email_finished_at is null and a.available_at<=statement_timestamp()
      and a.expires_at>statement_timestamp() and (p_room is null or r.id=p_room)
      and not public.marketplace_account_is_banned(a.buyer_id) and not public.marketplace_account_is_banned(s.seller_id)
    order by a.available_at,a.show_id,a.buyer_id limit 8 for update of a skip locked
  )
  update soldkicks_shows_private.alerts a set available_at=statement_timestamp()+interval '2 minutes'
    from locked l where a.show_id=l.show_id and a.buyer_id=l.buyer_id
    returning a.show_id,a.buyer_id,l.room_id,l.title
$$;

-- A leased row is not consent. The worker rechecks opt-in immediately before
-- handing the message to the transactional provider. Nothing already accepted
-- by the external provider can be recalled.
create function public.soldkicks_should_send_show_email(p_show uuid,p_buyer uuid,p_room uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select exists(
    select 1 from soldkicks_shows_private.alerts a
    join soldkicks_shows_private.shows s on s.id=a.show_id
    join soldkicks_shows_private.bookmarks b on b.show_id=a.show_id and b.buyer_id=a.buyer_id and b.email
    join public.live_streams r on r.id=s.room_id and r.status='live' and r.moderation_ended_at is null
    where a.show_id=p_show and a.buyer_id=p_buyer and r.id=p_room and a.email_due and a.email_finished_at is null
      and a.available_at>statement_timestamp() and a.expires_at>statement_timestamp()
      and not public.marketplace_account_is_banned(a.buyer_id) and not public.marketplace_account_is_banned(s.seller_id)
  )
$$;

create function public.soldkicks_finish_show_email(p_show uuid,p_buyer uuid)
returns void language sql security definer set search_path='' as $$
  update soldkicks_shows_private.alerts set email_finished_at=statement_timestamp()
    where show_id=p_show and buyer_id=p_buyer and email_due and email_finished_at is null
$$;

revoke all on function public.soldkicks_upcoming_shows(uuid), public.soldkicks_my_show_notices(uuid),
  public.soldkicks_host_scheduled_shows(uuid), public.soldkicks_manage_scheduled_show(uuid,text,uuid,text,timestamptz),
  public.soldkicks_set_show_bookmark(uuid,uuid,text), public.soldkicks_claim_show_emails(uuid),
  public.soldkicks_should_send_show_email(uuid,uuid,uuid), public.soldkicks_finish_show_email(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_upcoming_shows(uuid), public.soldkicks_my_show_notices(uuid),
  public.soldkicks_host_scheduled_shows(uuid), public.soldkicks_manage_scheduled_show(uuid,text,uuid,text,timestamptz),
  public.soldkicks_set_show_bookmark(uuid,uuid,text), public.soldkicks_claim_show_emails(uuid),
  public.soldkicks_should_send_show_email(uuid,uuid,uuid), public.soldkicks_finish_show_email(uuid,uuid) to service_role;

notify pgrst,'reload schema';
commit;
