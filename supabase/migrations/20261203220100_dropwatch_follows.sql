begin;
set local lock_timeout='5s';

create table public.dropwatch_follows (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('release','brand')),
  target text not null check (
    char_length(target) between 1 and 100 and target=lower(btrim(target)) and
    (kind<>'release' or target ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
  ),
  release_id uuid generated always as (case when kind='release' then target::uuid end) stored
    references public.releases(id) on delete cascade,
  followed_at timestamptz not null default now(),
  primary key (user_id,kind,target)
);
create index dropwatch_follows_release_fk on public.dropwatch_follows(release_id) where release_id is not null;
create index dropwatch_published_brand on public.releases(lower(btrim(brand))) where published;
create index dropwatch_imminent_time on public.releases(release_at) where published and status='confirmed';
create index dropwatch_release_changes on public.releases(release_changed_at) where published;
alter table public.dropwatch_follows enable row level security;
revoke all on public.dropwatch_follows from public,anon,authenticated;
grant select,delete on public.dropwatch_follows to authenticated;
grant insert(user_id,kind,target) on public.dropwatch_follows to authenticated;

create policy dropwatch_follows_read on public.dropwatch_follows for select to authenticated
  using ((select auth.uid())=user_id and not coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false));
create policy dropwatch_follows_remove on public.dropwatch_follows for delete to authenticated
  using ((select auth.uid())=user_id and not coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false));
create policy dropwatch_follows_add on public.dropwatch_follows for insert to authenticated
  with check ((select auth.uid())=user_id and not coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false) and
    exists (select 1 from public.releases r where r.published and
      case when dropwatch_follows.kind='release' then r.id=dropwatch_follows.target::uuid
        else lower(btrim(r.brand))=dropwatch_follows.target end));

-- No worker or mail service is needed. The current launch time determines the reminder on each visit.
-- A release followed individually and by brand appears only once; date changes are visible for 48 hours.
create function public.my_dropwatch_alerts()
returns table(id uuid,brand text,model_name text,release_at timestamptz,release_date date,status text,changed boolean,due boolean)
language sql stable security invoker set search_path='' as $$
  with candidates as (
    select r.id,r.brand,r.model_name,r.release_at,r.release_date,r.status::text,
      exists(select 1 from public.dropwatch_follows f
        where f.user_id=(select auth.uid()) and
          ((f.kind='release' and f.target=r.id::text) or (f.kind='brand' and f.target=lower(btrim(r.brand)))) and
          f.followed_at < r.release_changed_at) and
        coalesce(r.release_changed_at between now()-interval '48 hours' and now(),false) as changed,
      coalesce(r.status='confirmed' and r.release_at > now() and r.release_at <= now()+interval '24 hours',false) as due
    from public.releases r
    where r.published and
      ((r.status='confirmed' and r.release_at > now() and r.release_at <= now()+interval '24 hours')
        or r.release_changed_at between now()-interval '48 hours' and now()) and
      exists(select 1 from public.dropwatch_follows f
        where f.user_id=(select auth.uid()) and
          ((f.kind='release' and f.target=r.id::text) or (f.kind='brand' and f.target=lower(btrim(r.brand)))))
  )
  select * from candidates c where c.changed or c.due
  order by c.release_at nulls last,c.release_date,c.id limit 100
$$;
revoke execute on function public.my_dropwatch_alerts() from public,anon,authenticated;
grant execute on function public.my_dropwatch_alerts() to authenticated;
commit;
