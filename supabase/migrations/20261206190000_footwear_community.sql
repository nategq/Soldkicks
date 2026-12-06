-- Additive. This feature is off until separately enabled on the intended database.
begin;
create schema soldkicks_footwear_community_private;
revoke all on schema soldkicks_footwear_community_private from public,anon,authenticated;
create table soldkicks_footwear_community_private.activation (single_row boolean primary key default true check(single_row), enabled boolean not null default false);
insert into soldkicks_footwear_community_private.activation default values;

create table soldkicks_footwear_community_private.votes (
  release_id uuid not null references public.releases(id) on delete cascade,
  member_id uuid not null references auth.users(id) on delete cascade,
  choice text not null check(choice in ('cop','drop')),
  primary key(release_id,member_id)
);
create table soldkicks_footwear_community_private.fit (
  id uuid primary key default gen_random_uuid(),
  subject_kind text not null check(subject_kind in ('release','catalog')),
  subject_id uuid not null,
  member_id uuid not null references auth.users(id) on delete cascade,
  fit text not null check(fit in ('small','true','large')),
  note text check(note is null or char_length(note) between 3 and 160),
  note_status text not null default 'none' check(note_status in ('none','pending','approved','rejected')),
  updated_at timestamptz not null default statement_timestamp(),
  note_revision integer not null default 0 check(note_revision>=0),
  unique(subject_kind,subject_id,member_id),
  check((note is null)=(note_status='none'))
);
create index footwear_community_notes on soldkicks_footwear_community_private.fit(note_status,updated_at) where note_status in ('pending','approved');
create table soldkicks_footwear_community_private.rate (
  member_id uuid not null references auth.users(id) on delete cascade,
  family text not null check(family in ('vote','fit')),
  window_start timestamptz not null, attempts integer not null,
  primary key(member_id,family)
);
alter table soldkicks_footwear_community_private.activation enable row level security;
alter table soldkicks_footwear_community_private.votes enable row level security;
alter table soldkicks_footwear_community_private.fit enable row level security;
alter table soldkicks_footwear_community_private.rate enable row level security;
revoke all on all tables in schema soldkicks_footwear_community_private from public,anon,authenticated;

-- The only public realtime payload contains a product topic and revision, never
-- an identity, vote, note, timestamp or moderation decision.
create table public.footwear_community_revisions (
  subject_kind text not null check(subject_kind in ('release','catalog')),
  subject_id uuid not null, topic text generated always as (subject_kind || ':' || subject_id::text) stored,
  revision bigint not null default 1, primary key(subject_kind,subject_id)
);
alter table public.footwear_community_revisions enable row level security;
revoke all on public.footwear_community_revisions from public,anon,authenticated;
grant select on public.footwear_community_revisions to anon,authenticated;
create function public.footwear_community_subject_public(p_kind text,p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select enabled from soldkicks_footwear_community_private.activation where single_row),false)
    and case p_kind
      when 'release' then exists(select 1 from public.releases r where r.id=p_id and r.published)
      when 'catalog' then exists(select 1 from public.sneaker_catalog c where c.id=p_id and c.review_status='approved')
      else false end
$$;
revoke all on function public.footwear_community_subject_public(text,uuid) from public;
grant execute on function public.footwear_community_subject_public(text,uuid) to anon,authenticated;
create policy footwear_community_public_revisions on public.footwear_community_revisions for select to anon,authenticated
  using (public.footwear_community_subject_public(subject_kind,subject_id));
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
    then alter publication supabase_realtime add table public.footwear_community_revisions; end if;
end $$;

create function soldkicks_footwear_community_private.fit_subject(p_kind text,p_id uuid)
returns table(subject_kind text,subject_id uuid) language sql stable set search_path='' as $$
  with known as (
    select c.id from public.sneaker_catalog c join public.releases r on p_kind='release' and r.id=p_id
      and r.published and lower(btrim(c.brand))=lower(btrim(r.brand))
      and upper(btrim(c.style_code))=upper(btrim(r.style_code_sku))
    where c.review_status='approved'
  ), exact as (select (array_agg(id))[1] id from known having count(*)=1)
  select case when exact.id is not null then 'catalog' else p_kind end,coalesce(exact.id,p_id)
  from (select true) as seed left join exact on true
$$;

create function soldkicks_footwear_community_private.allowed(p_user uuid)
returns boolean language sql stable set search_path='' as $$
  select p_user is not null and exists(
    select 1 from public.marketplace_profiles p join auth.users u on u.id=p.id
      where p.id=p_user and u.email_confirmed_at is not null and not coalesce(public.marketplace_account_is_banned(p.id),false)
  ) and not exists(select 1 from soldkicks_community_private.restrictions r
    where r.user_id=p_user and (r.ends_at is null or r.ends_at>statement_timestamp()))
$$;

create function soldkicks_footwear_community_private.bump(p_kind text,p_id uuid)
returns void language sql set search_path='' as $$
  insert into public.footwear_community_revisions as current(subject_kind,subject_id) values(p_kind,p_id)
  on conflict(subject_kind,subject_id) do update set revision=current.revision+1
$$;
revoke all on all functions in schema soldkicks_footwear_community_private from public,anon,authenticated;

create function public.footwear_community_read(p_kind text,p_id uuid,p_compact boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid:=auth.uid(); subject record; vote_info jsonb; fit_info jsonb; notes jsonb; may_post boolean;
begin
  if not public.footwear_community_subject_public(p_kind,p_id) then return null; end if;
  may_post:=soldkicks_footwear_community_private.allowed(me);
  if p_kind='release' then
    select jsonb_build_object('cop',count(*) filter(where choice='cop'),'drop',count(*) filter(where choice='drop'),
      'mine',max(choice) filter(where member_id=me)) into vote_info
      from soldkicks_footwear_community_private.votes where release_id=p_id;
  end if;
  if p_compact then return jsonb_build_object('vote',vote_info,'signedIn',me is not null,'mayPost',may_post,'fitTopic',null); end if;
  select * into subject from soldkicks_footwear_community_private.fit_subject(p_kind,p_id);
  select jsonb_build_object('small',count(*) filter(where f.fit='small'),'true',count(*) filter(where f.fit='true'),
    'large',count(*) filter(where f.fit='large'),'mine',max(f.fit) filter(where f.member_id=me),
    'myNoteStatus',max(f.note_status) filter(where f.member_id=me))
  into fit_info from soldkicks_footwear_community_private.fit f
    where f.subject_kind=subject.subject_kind and f.subject_id=subject.subject_id;
  select coalesce(jsonb_agg(q.note order by q.updated_at desc,q.id),'[]'::jsonb) into notes
  from (select f.note,f.updated_at,f.id from soldkicks_footwear_community_private.fit f
    where f.subject_kind=subject.subject_kind and f.subject_id=subject.subject_id and f.note_status='approved'
    order by f.updated_at desc,f.id limit 6) q;
  return jsonb_build_object('vote',vote_info,'signedIn',me is not null,'mayPost',may_post,'fit',fit_info,'notes',notes,
    'fitTopic',subject.subject_kind || ':' || subject.subject_id::text);
end $$;
revoke all on function public.footwear_community_read(text,uuid,boolean) from public;
grant execute on function public.footwear_community_read(text,uuid,boolean) to anon,authenticated;

create function public.footwear_community_write(p_kind text,p_id uuid,p_action text,p_choice text,p_note text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); subject record; old_fit soldkicks_footwear_community_private.fit;
  v_note text; stamp timestamptz:=statement_timestamp(); used integer; bucket text; period interval;
begin
  if not public.footwear_community_subject_public(p_kind,p_id)
     or not soldkicks_footwear_community_private.allowed(me) then
    raise exception using errcode='42501',message='Footwear community action unavailable';
  end if;
  if p_action is null or p_action not in ('vote','fit','remove-note') then raise invalid_parameter_value; end if;
  bucket:=case when p_action='vote' then 'vote' else 'fit' end;
  period:=case when bucket='vote' then interval '1 minute' else interval '10 minutes' end;
  insert into soldkicks_footwear_community_private.rate as r(member_id,family,window_start,attempts)
  values(me,bucket,stamp,1)
  on conflict(member_id,family) do update set window_start=case when r.window_start+period<=stamp then stamp else r.window_start end,
    attempts=case when r.window_start+period<=stamp then 1 else r.attempts+1 end returning attempts into used;
  if used>(case when bucket='vote' then 35 else 6 end) then
    raise exception using errcode='P0001',message='Please wait before trying again';
  end if;

  if p_action='vote' then
    if p_kind<>'release' or p_choice is null or p_choice not in ('cop','drop') or p_note is not null then raise invalid_parameter_value; end if;
    insert into soldkicks_footwear_community_private.votes as v values(p_id,me,p_choice)
      on conflict(release_id,member_id) do update set choice=excluded.choice where v.choice<>excluded.choice;
    if found then perform soldkicks_footwear_community_private.bump('release',p_id); end if;
    return true;
  end if;

  select * into subject from soldkicks_footwear_community_private.fit_subject(p_kind,p_id);
  select * into old_fit from soldkicks_footwear_community_private.fit f where f.subject_kind=subject.subject_kind
    and f.subject_id=subject.subject_id and f.member_id=me for update;
  if p_action='remove-note' then
    if p_choice is not null or p_note is not null then raise invalid_parameter_value; end if;
    update soldkicks_footwear_community_private.fit set note=null,note_status='none',updated_at=stamp,note_revision=note_revision+1
      where id=old_fit.id and note is not null;
    if found and old_fit.note_status='approved' then
      perform soldkicks_footwear_community_private.bump(subject.subject_kind,subject.subject_id);
    end if;
    return true;
  end if;

  if p_choice is null or p_choice not in ('small','true','large') or octet_length(p_note)>640 then raise invalid_parameter_value; end if;
  v_note:=nullif(btrim(normalize(p_note,NFKC)),'');
  if v_note is not null and (char_length(v_note) not between 3 and 160 or not soldkicks_community_private.safe_text(v_note)
    or v_note ~ '[<>]' or v_note ~* '([+]?[0-9][[:space:]().-]*){7,}') then raise invalid_parameter_value; end if;
  insert into soldkicks_footwear_community_private.fit as f(subject_kind,subject_id,member_id,fit,note,note_status,updated_at,note_revision)
  values(subject.subject_kind,subject.subject_id,me,p_choice,v_note,case when v_note is not null then 'pending' else 'none' end,stamp,
    case when v_note is not null then 1 else 0 end)
  on conflict(subject_kind,subject_id,member_id) do update
    set fit=excluded.fit,note=coalesce(excluded.note,f.note),
      note_status=case when excluded.note is not null and excluded.note is distinct from f.note then 'pending' else f.note_status end,
      note_revision=f.note_revision+case when excluded.note is not null and excluded.note is distinct from f.note then 1 else 0 end,
      updated_at=case when excluded.note is not null and excluded.note is distinct from f.note then stamp else f.updated_at end
  where f.fit<>excluded.fit or (excluded.note is not null and excluded.note is distinct from f.note);
  if found and (old_fit.fit is distinct from p_choice or (old_fit.note_status='approved' and v_note is not null and v_note is distinct from old_fit.note)) then
    perform soldkicks_footwear_community_private.bump(subject.subject_kind,subject.subject_id);
  end if;
  return true;
end $$;
revoke all on function public.footwear_community_write(text,uuid,text,text,text) from public,anon;
grant execute on function public.footwear_community_write(text,uuid,text,text,text) to authenticated;

create function public.footwear_community_review_queue()
returns table(id uuid,subject_kind text,subject_id uuid,note text,note_status text,note_revision integer)
language sql stable security definer set search_path='' as $$
  select f.id,f.subject_kind,f.subject_id,f.note,f.note_status,f.note_revision
  from soldkicks_footwear_community_private.fit f
  where f.note_status in ('pending','approved') and public.footwear_community_subject_public(f.subject_kind,f.subject_id)
  order by (f.note_status='pending') desc,f.updated_at desc,f.id limit 60
$$;
create function public.footwear_community_moderate(p_id uuid,p_revision integer,p_decision text)
returns boolean language plpgsql security definer set search_path='' as $$
declare subject record; published_note boolean;
begin
  if p_decision is null or p_decision not in ('approved','rejected') then raise invalid_parameter_value; end if;
  select f.subject_kind,f.subject_id,f.note_status into subject from soldkicks_footwear_community_private.fit f
  where f.id=p_id and f.note_revision=p_revision and f.note_status in ('pending','approved') for update;
  if not found or not public.footwear_community_subject_public(subject.subject_kind,subject.subject_id) then return false; end if;
  published_note:=subject.note_status='approved';
  update soldkicks_footwear_community_private.fit set note_status=p_decision where id=p_id;
  if published_note<>(p_decision='approved') then
    perform soldkicks_footwear_community_private.bump(subject.subject_kind,subject.subject_id);
  end if;
  return true;
end $$;
revoke all on function public.footwear_community_review_queue(),public.footwear_community_moderate(uuid,integer,text)
  from public,anon,authenticated;
grant execute on function public.footwear_community_review_queue(),public.footwear_community_moderate(uuid,integer,text) to service_role;
commit;
