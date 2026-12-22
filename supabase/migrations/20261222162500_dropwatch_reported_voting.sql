-- Add separate vote-only subjects for reviewed roadmap entries (no synthetic release dates or style codes).
begin;
-- Refuse to replace a function that was independently changed in production.
do $$begin
  if (select md5(prosrc) from pg_proc where oid='public.footwear_community_subject_public(text,uuid)'::regprocedure) is distinct from '0c930333bf203d4f69d5b082845df547'
    or (select md5(prosrc) from pg_proc where oid='public.footwear_community_read(text,uuid,boolean)'::regprocedure) is distinct from '64c2089d22f1f1be84716ba5cd900d8d'
    or (select md5(prosrc) from pg_proc where oid='public.footwear_community_write(text,uuid,text,text,text)'::regprocedure) is distinct from '81d44d62b90800418144bcfd8882e7c3'
    then raise exception 'Unexpected footwear community function revision; migration refused'; end if;
end$$;
create table soldkicks_footwear_community_private.reported_subjects (
  id uuid primary key, brand text not null, sku text, expires_on date not null, active boolean not null default true
);
create table soldkicks_footwear_community_private.reported_votes (
  reported_id uuid not null references soldkicks_footwear_community_private.reported_subjects(id) on delete cascade,
  member_id uuid not null references auth.users(id) on delete cascade,
  choice text not null check(choice in ('cop','drop')), primary key(reported_id,member_id)
);
alter table soldkicks_footwear_community_private.reported_subjects enable row level security;
alter table soldkicks_footwear_community_private.reported_votes enable row level security;
revoke all on soldkicks_footwear_community_private.reported_subjects,soldkicks_footwear_community_private.reported_votes from public,anon,authenticated;
insert into soldkicks_footwear_community_private.reported_subjects(id,brand,sku,expires_on) values
('0ad2de64-45dd-4378-95ae-1c4cf125f599','Jordan','JF9225-001','2027-01-02'),
('562225a1-28d9-4eb2-89c3-5724b0d16f64','Jordan','IX0206-001','2027-01-31'),
('7aaa3cb2-82d3-4b5b-bffe-ee3bd50f6023','Nike','JF4634-100','2027-01-17'),
('876b565e-3e05-4a32-80a8-37205f70689a','Jordan','JK1415-100','2027-02-13'),
('5623bc0d-edae-491e-ad48-a50cd74a46d1','Jordan','CT8529-109','2027-03-13'),
('5d7281f7-e94a-445b-8f1d-20ca3d4be0d8','Reebok',null,'2026-12-24'),
('e2256916-01e6-4907-b48e-9de3d3941977','ASICS',null,'2027-01-01'),
('ae3432a2-fa68-4dcf-a6c4-2338edf1bb01','Nike',null,'2027-01-31'),
('5b3ac53e-99ef-46ed-ae95-c04629fc8e10','Nike',null,'2027-12-31');
alter table public.footwear_community_revisions drop constraint footwear_community_revisions_subject_kind_check;
alter table public.footwear_community_revisions add constraint footwear_community_revisions_subject_kind_check check(subject_kind in ('release','catalog','reported'));
-- Service-only registry; retain old subject identities and votes when a report leaves the radar.
create function public.footwear_community_sync_reported(p_payload jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if p_payload is null or jsonb_typeof(p_payload)<>'array' then raise invalid_parameter_value; end if;
  if exists(select 1 from jsonb_to_recordset(p_payload) as x(id uuid,brand text,sku text,expires_on date) where x.id is null or nullif(btrim(x.brand),'') is null or x.expires_on is null) then raise invalid_parameter_value; end if;
  insert into soldkicks_footwear_community_private.reported_subjects as s(id,brand,sku,expires_on,active)
    select x.id,x.brand,x.sku,x.expires_on,true from jsonb_to_recordset(p_payload) as x(id uuid,brand text,sku text,expires_on date)
  on conflict(id) do update set brand=excluded.brand,sku=excluded.sku,expires_on=excluded.expires_on,active=true
    where (s.brand,s.sku,s.expires_on,s.active) is distinct from (excluded.brand,excluded.sku,excluded.expires_on,true);
  get diagnostics n=row_count;
  update soldkicks_footwear_community_private.reported_subjects s set active=false where s.active and not exists(select 1 from jsonb_to_recordset(p_payload) as x(id uuid) where x.id=s.id);
  return n;
end $$;
revoke all on function public.footwear_community_sync_reported(jsonb) from public,anon,authenticated;
grant execute on function public.footwear_community_sync_reported(jsonb) to service_role;

create or replace function public.footwear_community_subject_public(p_kind text,p_id uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select enabled from soldkicks_footwear_community_private.activation where single_row),false)
    and case p_kind
      when 'release' then exists(select 1 from public.releases r where r.id=p_id and r.published)
      when 'catalog' then exists(select 1 from public.sneaker_catalog c where c.id=p_id and c.review_status='approved')
      when 'reported' then exists(select 1 from soldkicks_footwear_community_private.reported_subjects s where s.id=p_id and s.active
        and s.expires_on>=(statement_timestamp() at time zone 'America/New_York')::date
        and not exists(select 1 from public.releases r where s.sku is not null and r.published and lower(btrim(r.brand))=lower(btrim(s.brand)) and upper(btrim(r.style_code_sku))=upper(btrim(s.sku))))
      else false end
$$;
create or replace function public.footwear_community_read(p_kind text,p_id uuid,p_compact boolean default false)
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
  if p_kind='reported' then
    select jsonb_build_object('cop',count(*) filter(where choice='cop'),'drop',count(*) filter(where choice='drop'),
      'mine',max(choice) filter(where member_id=me)) into vote_info
      from soldkicks_footwear_community_private.reported_votes where reported_id=p_id;
    return jsonb_build_object('vote',vote_info,'signedIn',me is not null,'mayPost',may_post,'fitTopic',null);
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
create or replace function public.footwear_community_write(p_kind text,p_id uuid,p_action text,p_choice text,p_note text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); subject record; old_fit soldkicks_footwear_community_private.fit;
  v_note text; stamp timestamptz:=statement_timestamp(); used integer; bucket text; period interval;
begin
  if not public.footwear_community_subject_public(p_kind,p_id)
     or not soldkicks_footwear_community_private.allowed(me) then
    raise exception using errcode='42501',message='Footwear community action unavailable';
  end if;
  if p_action is null or p_action not in ('vote','fit','remove-note') then raise invalid_parameter_value; end if;
  if p_kind='reported' and p_action<>'vote' then raise invalid_parameter_value; end if;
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
    if p_kind='reported' then
      if p_choice is null or p_choice not in ('cop','drop') or p_note is not null then raise invalid_parameter_value; end if;
      insert into soldkicks_footwear_community_private.reported_votes as v values(p_id,me,p_choice)
        on conflict(reported_id,member_id) do update set choice=excluded.choice where v.choice<>excluded.choice;
      if found then perform soldkicks_footwear_community_private.bump('reported',p_id); end if;
      return true;
    end if;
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
-- A separate photo RPC retains the existing evidence and rights gates without monthly display slots.
create function public.dropwatch_auto_rss_verified_photos(selected jsonb, permitted text[]) returns integer
language sql security invoker set search_path = '' as $$
  with claimed as (
    select release_id,image_url,article_url,publisher
    from jsonb_to_recordset(case when jsonb_typeof(selected) = 'array' then selected else '[]'::jsonb end)
      as selected_row(release_id uuid,image_url text,article_url text,publisher text)
  ), changed as (
    update public.releases as r
    set rss_auto_image_url=c.image_url, rss_auto_publisher=c.publisher
    from public.dropwatch_rss_photo_candidates c, claimed q
    where r.id=c.release_id and c.release_id=q.release_id
      and (c.image_url,c.article_url,c.publisher)=(q.image_url,q.article_url,q.publisher)
      and c.publisher=any(permitted) and c.style_key=r.style_key and c.brand_key=r.brand_key and r.published
      and r.image_path is null and r.image_url is null
      and (r.release_at>statement_timestamp() or (r.release_at is null and (r.release_date is null or r.release_date>=(statement_timestamp() at time zone 'America/New_York')::date)))
      and (r.rss_auto_image_url,r.rss_auto_publisher) is distinct from (c.image_url,c.publisher)
    returning 1
  ) select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_auto_rss_verified_photos(jsonb,text[]) from public,anon,authenticated;
grant execute on function public.dropwatch_auto_rss_verified_photos(jsonb,text[]) to service_role;
notify pgrst, 'reload schema';
commit;
