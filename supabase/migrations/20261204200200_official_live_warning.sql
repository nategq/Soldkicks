begin;
set local lock_timeout='5s';

-- Preserve the installed audit vocabulary (including earlier timed-restriction
-- additions). This changes neither old records nor append-only permissions.
do $$
declare previous text;
begin
  select pg_catalog.pg_get_expr(c.conbin,c.conrelid) into previous
    from pg_catalog.pg_constraint c
    where c.conrelid='public.marketplace_moderation_actions'::regclass
      and c.conname='marketplace_moderation_actions_action_check';
  if previous is null then raise exception 'Moderation action constraint not found'; end if;
  alter table public.marketplace_moderation_actions drop constraint marketplace_moderation_actions_action_check;
  execute format(
    'alter table public.marketplace_moderation_actions add constraint marketplace_moderation_actions_action_check check ((%s) or action = %L)',
    previous,'warn_live'
  );
end $$;

-- A separate public projection: no reason, actor, host, email, recipient or
-- audit identifier ever appears in this table or its Realtime payload.
create table public.marketplace_public_live_warnings (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.live_streams(id) on delete cascade,
  created_at timestamptz not null default clock_timestamp()
);
create index marketplace_public_live_warning_recent on public.marketplace_public_live_warnings(room_id,created_at desc);
alter table public.marketplace_public_live_warnings enable row level security;
revoke all on public.marketplace_public_live_warnings from public,anon,authenticated,service_role;
grant select on public.marketplace_public_live_warnings to anon,authenticated;
create policy marketplace_public_live_warning_read on public.marketplace_public_live_warnings
  for select to anon,authenticated using (
    created_at>=statement_timestamp()-interval '10 minutes'
    and exists(
      select 1 from public.live_streams room
      where room.id=room_id and room.status='live' and room.moderation_ended_at is null
    )
  );
alter publication supabase_realtime add table public.marketplace_public_live_warnings;

create function public.post_marketplace_live_warning(
  p_actor uuid,p_admin_email text,p_room uuid,p_warning_audience text,p_reason text
) returns uuid language plpgsql security definer set search_path='' as $$
declare
  room public.live_streams;
  audit_id uuid;
begin
  perform public.require_marketplace_moderator(p_actor,p_admin_email);
  if p_warning_audience is null or p_warning_audience not in ('host','room') then
    raise exception 'Choose the host or the room for this official warning';
  end if;
  if p_reason is null or char_length(btrim(p_reason)) not between 3 and 240 or p_reason ~ '[[:cntrl:]]' then
    raise exception 'Enter a warning reason (3 to 240 characters)';
  end if;
  -- Share-locking the room makes the active-only warning disjoint from a
  -- force-end, while preserving the authenticated host's notification target.
  select * into room from public.live_streams where id=p_room for share;
  if room.id is null or room.status<>'live' or room.moderation_ended_at is not null then
    raise exception 'This Live Room is not active';
  end if;
  insert into public.marketplace_moderation_actions(actor_id,action,room_id,target_user_id,reason,detail)
    values(p_actor,'warn_live',room.id,room.seller_id,btrim(p_reason),jsonb_build_object('warningAudience',p_warning_audience))
    returning id into audit_id;
  if p_warning_audience='room' then
    insert into public.marketplace_public_live_warnings(room_id) values(room.id);
  end if;
  return audit_id;
end $$;
revoke all on function public.post_marketplace_live_warning(uuid,text,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.post_marketplace_live_warning(uuid,text,uuid,text,text) to service_role;

commit;
