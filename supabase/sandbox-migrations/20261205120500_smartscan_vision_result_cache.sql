-- Additive exact-retry cache, using the previously capped permit ledger. No
-- customer frames, arbitrary model prose, or cross-requester results are stored.
begin;
create table public.smartscan_vision_result_cache(
  session_id uuid primary key references public.public_smartscan_vision_permits(session_id),
  catalog_id uuid references public.sneaker_catalog(id),
  saved_at timestamptz not null default now()
);
alter table public.smartscan_vision_result_cache enable row level security;
revoke all on public.smartscan_vision_result_cache from public,anon,authenticated,service_role;
create function public.smartscan_vision_cached_result(p_session uuid,p_client text,p_frame text)
returns table(catalog_id uuid)
language sql stable security definer set search_path='' as $$
  select r.catalog_id
  from public.smartscan_vision_result_cache r
  join public.public_smartscan_vision_permits p on p.session_id=r.session_id
  where p.session_id=p_session and p.client_key=p_client and p.frame_key=p_frame
    and r.saved_at>statement_timestamp()-interval '24 hours';
$$;
create function public.smartscan_vision_save_result(p_session uuid,p_client text,p_frame text,p_catalog uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if p_catalog is not null and not exists(
    select 1 from public.sneaker_catalog c where c.id=p_catalog and c.review_status='approved'
  ) then return false; end if;
  insert into public.smartscan_vision_result_cache(session_id,catalog_id)
    select p.session_id,p_catalog from public.public_smartscan_vision_permits p
    where p.session_id=p_session and p.client_key=p_client and p.frame_key=p_frame
    on conflict(session_id) do nothing;
  return found;
end $$;
revoke all on function public.smartscan_vision_cached_result(uuid,text,text),
  public.smartscan_vision_save_result(uuid,text,text,uuid) from public,anon,authenticated;
grant execute on function public.smartscan_vision_cached_result(uuid,text,text),
  public.smartscan_vision_save_result(uuid,text,text,uuid) to service_role;
commit;
