-- Private DropWatch delivery settings and a durable, service-only delivery queue.
create table public.dropwatch_social_settings (
  id boolean primary key default true check (id),
  webhook_url text check (length(webhook_url) between 1 and 2000),
  webhook_host text,
  enabled boolean not null default false,
  destination_version uuid not null default gen_random_uuid(),
  updated_at timestamptz not null default now(),
  check (not enabled or (webhook_url is not null and webhook_host is not null))
);
create table public.dropwatch_social_outbox (
  id uuid primary key default gen_random_uuid(),
  release_id uuid not null references public.releases(id) on delete cascade,
  destination_version uuid not null,
  kind text not null check(kind in ('published','featured','manual')),
  dedupe_key text not null,
  state text not null default 'pending' check(state in ('pending','processing','sent','failed','skipped')),
  attempts int not null default 0 check(attempts between 0 and 5),
  created_at timestamptz not null default now(),
  next_at timestamptz not null default now(),
  unique (release_id,destination_version,dedupe_key)
);
create index dropwatch_social_work on public.dropwatch_social_outbox(next_at)
  where state in ('pending','processing');
alter table public.dropwatch_social_settings enable row level security;
alter table public.dropwatch_social_outbox enable row level security;
revoke all on public.dropwatch_social_settings,public.dropwatch_social_outbox from public,anon,authenticated;
grant select,insert,update on public.dropwatch_social_settings,public.dropwatch_social_outbox to service_role;

create function public.dropwatch_social_on_release() returns trigger
language plpgsql security invoker set search_path='' as $$
declare event_kind text;
begin
  if not new.published then return new; end if;
  if tg_op='INSERT' then event_kind:='published';
  elsif not old.published then event_kind:='published';
  elsif new.featured and not old.featured then event_kind:='featured';
  else return new;
  end if;
  insert into public.dropwatch_social_outbox(release_id,destination_version,kind,dedupe_key)
  select new.id,s.destination_version,event_kind,event_kind
    from public.dropwatch_social_settings s where s.id and s.enabled
  on conflict (release_id,destination_version,dedupe_key) do nothing;
  return new;
end;
$$;
revoke execute on function public.dropwatch_social_on_release() from public,anon,authenticated;
create trigger dropwatch_social_on_release after insert or update of published,featured on public.releases
for each row execute function public.dropwatch_social_on_release();

create function public.dropwatch_social_manual(p_release uuid) returns text
language plpgsql security invoker set search_path='' as $$
declare version uuid;
begin
  select s.destination_version into version from public.dropwatch_social_settings s where s.id and s.enabled;
  if version is null then return 'unconfigured'; end if;
  if not exists(select 1 from public.releases where id=p_release and published) then return 'invalid_release'; end if;
  insert into public.dropwatch_social_outbox(release_id,destination_version,kind,dedupe_key)
  values(p_release,version,'manual','manual-' || floor(extract(epoch from now())/300)::text)
  on conflict (release_id,destination_version,dedupe_key) do nothing;
  return 'queued';
end;
$$;

create function public.dropwatch_social_claim() returns table(id uuid,release_id uuid,destination_version uuid,kind text,attempts int)
language sql security invoker set search_path='' as $$
  with ready as (
    select q.id from public.dropwatch_social_outbox q
    join public.dropwatch_social_settings s on s.id and s.enabled and s.destination_version=q.destination_version
    where q.attempts<5 and q.state in ('pending','processing') and q.next_at<=now()
    order by q.next_at,q.id limit 5 for update of q skip locked
  )
  update public.dropwatch_social_outbox q
  set state='processing',attempts=q.attempts+1,next_at=now()+interval '5 minutes'
  from ready where q.id=ready.id
  returning q.id,q.release_id,q.destination_version,q.kind,q.attempts;
$$;
revoke execute on function public.dropwatch_social_manual(uuid),public.dropwatch_social_claim() from public,anon,authenticated;
grant execute on function public.dropwatch_social_manual(uuid),public.dropwatch_social_claim() to service_role;
