create table if not exists public.page_views (
 id uuid primary key default gen_random_uuid(),
 session_id uuid not null,
 path text not null check (char_length(path)<=200),
 source text not null check (source in ('Direct','TikTok','Instagram','Google Search','X/Twitter','Other')),
 viewed_at timestamptz not null default now(),
 duration_seconds integer not null default 0 check (duration_seconds between 0 and 1800)
);
create index if not exists page_views_viewed_at_idx on public.page_views(viewed_at);
create index if not exists page_views_session_idx on public.page_views(session_id,viewed_at);
alter table public.page_views enable row level security;
revoke all on public.page_views from public,anon,authenticated;
grant select,insert,update on public.page_views to service_role;
create or replace function public.admin_metrics() returns jsonb language sql stable security invoker set search_path='' as $$
select jsonb_build_object(
 'users',(select count(*) from auth.users),
 'sellers',(select count(*) from public.marketplace_profiles where seller_verified),
 'today',(select count(*) from auth.users where created_at>=date_trunc('day',now())),
 'week',(select count(*) from auth.users where created_at>=now()-interval '7 days'),
 'month',(select count(*) from auth.users where created_at>=now()-interval '30 days'),
 'paid',(select count(*) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered')),
 'gross',(select coalesce(sum(amount_cents),0) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered')),
 'fees',(select coalesce(sum(fee_cents),0) from public.orders where status in ('paid','awaiting_shipment','shipped','delivered')),
 'pending',(select count(*) from public.orders where status='pending'),
 'failed',(select count(*) from public.orders where status in ('failed','expired','cancelled')),
 'views',(select count(*) from public.page_views),
 'sessions',(select count(distinct session_id) from public.page_views),
 'duration',(select coalesce(avg(seconds),0) from (select sum(duration_seconds) seconds from public.page_views group by session_id) s),
 'sources',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select source as label,count(*) as value from public.page_views group by source) s),
 'pages',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select path as label,count(*) as value from public.page_views group by path order by count(*) desc limit 10) s),
 'trend',(select coalesce(jsonb_agg(to_jsonb(s)),'[]') from (select viewed_at::date::text as label,count(*) as value,count(distinct session_id) as visitors from public.page_views where viewed_at>=now()-interval '30 days' group by viewed_at::date order by viewed_at::date) s)
) $$;
revoke all on function public.admin_metrics() from public,anon,authenticated;
grant execute on function public.admin_metrics() to service_role;
grant usage on schema auth to service_role;
grant select (created_at) on auth.users to service_role;