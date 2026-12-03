-- Global SoldKicks DropWatch follows share the existing private follow table.
begin;
set local lock_timeout='5s';

alter table public.dropwatch_follows
  drop constraint dropwatch_follows_kind_check,
  add constraint dropwatch_follows_kind_check check (kind in ('release','brand','site')),
  add constraint dropwatch_follows_site_target_check check (kind<>'site' or target='soldkicks');

drop policy dropwatch_follows_add on public.dropwatch_follows;
create policy dropwatch_follows_add on public.dropwatch_follows for insert to authenticated
  with check ((select auth.uid())=user_id
    and not coalesce((select (auth.jwt()->>'is_anonymous')::boolean),false)
    and case kind
      when 'site' then target='soldkicks'
      when 'release' then exists (select 1 from public.releases r where r.published and r.id=dropwatch_follows.target::uuid)
      when 'brand' then exists (select 1 from public.releases r where r.published and lower(btrim(r.brand))=dropwatch_follows.target)
      else false end);

-- One alert per release even when the buyer follows the site, brand and sneaker.
create or replace function public.my_dropwatch_alerts()
returns table(id uuid,brand text,model_name text,release_at timestamptz,release_date date,status text,changed boolean,due boolean)
language sql stable security invoker set search_path='' as $$
  with candidates as (
    select r.id,r.brand,r.model_name,r.release_at,r.release_date,r.status::text,
      exists(select 1 from public.dropwatch_follows f
        where f.user_id=(select auth.uid()) and
          ((f.kind='release' and f.target=r.id::text) or (f.kind='brand' and f.target=lower(btrim(r.brand))) or (f.kind='site' and f.target='soldkicks')) and
          f.followed_at < r.release_changed_at) and
        coalesce(r.release_changed_at between now()-interval '48 hours' and now(),false) as changed,
      coalesce(r.status='confirmed' and r.release_at > now() and r.release_at <= now()+interval '24 hours',false) as due
    from public.releases r
    where r.published and
      ((r.status='confirmed' and r.release_at > now() and r.release_at <= now()+interval '24 hours')
        or r.release_changed_at between now()-interval '48 hours' and now()) and
      exists(select 1 from public.dropwatch_follows f
        where f.user_id=(select auth.uid()) and
          ((f.kind='release' and f.target=r.id::text) or (f.kind='brand' and f.target=lower(btrim(r.brand))) or (f.kind='site' and f.target='soldkicks')))
  )
  select * from candidates c where c.changed or c.due
  order by c.release_at nulls last,c.release_date,c.id limit 100
$$;
revoke execute on function public.my_dropwatch_alerts() from public,anon,authenticated;
grant execute on function public.my_dropwatch_alerts() to authenticated;
commit;
