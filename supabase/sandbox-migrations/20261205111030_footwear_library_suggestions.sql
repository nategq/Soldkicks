-- Additive, isolated SoldKicks Sandbox only. No catalog, media or scan history writes.
begin;
set local lock_timeout = '5s';

create table if not exists public.footwear_library_suggestions (
 id uuid primary key default gen_random_uuid(),
 requester_key text not null check (requester_key ~ '^[a-zA-Z0-9_-]{43}$'),
 identity_key text not null check (identity_key ~ '^[a-zA-Z0-9_-]{43}$'),
 brand text not null check (length(btrim(brand)) between 1 and 64),
 model text not null check (length(btrim(model)) between 1 and 100),
 style_code text check (style_code is null or style_code ~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$'),
 created_at timestamptz not null default clock_timestamp(),
 reviewed_at timestamptz,
 decision text check (decision in ('verified-elsewhere','declined')),
 unique (requester_key,identity_key)
);
alter table public.footwear_library_suggestions enable row level security;
revoke all on public.footwear_library_suggestions from public, anon, authenticated, service_role;
grant select,update(reviewed_at,decision) on public.footwear_library_suggestions to service_role;
create index if not exists footwear_suggestions_requester_time_idx on public.footwear_library_suggestions(requester_key, created_at desc);
create index if not exists footwear_suggestions_pending_idx on public.footwear_library_suggestions(created_at) where reviewed_at is null;

create function public.footwear_library_suggest(p_client text,p_identity text,p_brand text,p_model text,p_style text)
returns text language plpgsql security definer set search_path='' as $$
declare cutoff timestamptz:=date_trunc('day',now(),'UTC');
begin
 if p_client is null or p_client !~ '^[a-zA-Z0-9_-]{43}$'
   or p_identity is null or p_identity !~ '^[a-zA-Z0-9_-]{43}$'
   or p_brand is null or length(btrim(p_brand)) not between 1 and 64
   or p_model is null or length(btrim(p_model)) not between 1 and 100
   or (p_style is not null and p_style !~ '^[a-zA-Z0-9][a-zA-Z0-9_-]{2,31}$') then return null; end if;
 perform pg_advisory_xact_lock(112314117);
 if exists(select 1 from public.footwear_library_suggestions where requester_key=p_client and identity_key=p_identity) then return 'queued'; end if;
 if pg_total_relation_size('public.footwear_library_suggestions'::regclass)>=16*1024*1024
   or (select count(*) from public.footwear_library_suggestions where requester_key=p_client and created_at>=cutoff)>=3
   or (select count(*) from public.footwear_library_suggestions where created_at>=cutoff)>=50
 then return 'full'; end if;
 insert into public.footwear_library_suggestions(requester_key,identity_key,brand,model,style_code)
 values(p_client,p_identity,btrim(p_brand),btrim(p_model),p_style)
 on conflict (requester_key,identity_key) do nothing;
 return 'queued';
end;
$$;
revoke all on function public.footwear_library_suggest(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.footwear_library_suggest(text,text,text,text,text) to service_role;
commit;
