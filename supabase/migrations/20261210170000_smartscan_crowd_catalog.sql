begin;

alter table public.sneaker_catalog
 add column verified_by_admin boolean not null default false,
 add column crowd_identity_key text;

create schema soldkicks_smartscan_crowd;
revoke all on schema soldkicks_smartscan_crowd from public,anon,authenticated;

create function soldkicks_smartscan_crowd.fold(p text)
returns text language sql immutable strict set search_path='' as $f$
 select regexp_replace(lower(normalize(p,NFKC)),'[^[:alnum:]]+','','g')
$f$;

create function soldkicks_smartscan_crowd.sku(p text)
returns text language sql immutable set search_path='' as $f$
 select case when upper(btrim(coalesce(p,'')))~'^[0-9]{6}[_-][0-9]{2}$'
  then replace(upper(btrim(p)),'_','-') else nullif(upper(btrim(p)),'') end
$f$;

create function soldkicks_smartscan_crowd.variant(p_brand text,p_model text,p_colorway text)
returns text language sql immutable strict set search_path='' as $f$
 select soldkicks_smartscan_crowd.fold(p_brand)||'|'||
        soldkicks_smartscan_crowd.fold(p_model)||'|'||soldkicks_smartscan_crowd.fold(p_colorway)
$f$;

create function soldkicks_smartscan_crowd.valid_fields(p_brand text,p_model text,p_colorway text,p_sku text,p_embedding extensions.vector)
returns boolean language sql immutable set search_path='' as $f$
 select coalesce(char_length(btrim(p_brand)) between 1 and 64
   and char_length(btrim(p_model)) between 1 and 100
   and char_length(btrim(p_colorway)) between 1 and 150
   and char_length(soldkicks_smartscan_crowd.fold(p_brand))>=2
   and char_length(soldkicks_smartscan_crowd.fold(p_model))>=2
   and char_length(soldkicks_smartscan_crowd.fold(p_colorway))>=2
   and (p_sku is null or (
       p_sku~'^(?=[A-Z0-9_-]*[0-9])[A-Z0-9]{2,24}([-_][A-Z0-9]{1,16}){0,2}$'
       and char_length(p_sku)<=64 and p_sku not like 'SKG-%'))
   and extensions.vector_dims(p_embedding)=512
   and extensions.vector_norm(p_embedding) between .99 and 1.01,false)
$f$;

create table public.sneaker_catalog_submissions (
 id uuid primary key default gen_random_uuid(),
 identity_key text not null check(char_length(identity_key) between 4 and 350),
 variant_key text not null check(char_length(variant_key) between 4 and 350),
 brand text not null,
 model text not null,
 colorway text not null,
 sku text,
 image_embedding extensions.vector(512) not null,
 voter_id uuid references auth.users(id) on delete cascade,
 session_hash text check(session_hash~'^[0-9a-f]{64}$'),
 state text not null default 'pending' check(state in ('pending','verified','superseded')),
 catalog_id uuid references public.sneaker_catalog(id) on delete set null,
 reviewed_by uuid references auth.users(id) on delete set null,
 reviewed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check((voter_id is null)<>(session_hash is null)),
 check(soldkicks_smartscan_crowd.valid_fields(brand,model,colorway,sku,image_embedding))
);
alter table public.sneaker_catalog_submissions enable row level security;
revoke all on table public.sneaker_catalog_submissions from public,anon,authenticated,service_role;
-- Mutation only through the checked service RPCs. Public responses never expose actor IDs.
create unique index smartscan_crowd_actor_once on public.sneaker_catalog_submissions(identity_key,voter_id) where voter_id is not null;
create unique index smartscan_crowd_session_once on public.sneaker_catalog_submissions(identity_key,session_hash) where session_hash is not null;
create index smartscan_crowd_pending_votes on public.sneaker_catalog_submissions(identity_key,variant_key,created_at,id)
 where state='pending';
create index smartscan_crowd_pending_recent on public.sneaker_catalog_submissions(updated_at desc,id) where state='pending';
create index smartscan_crowd_voter_budget on public.sneaker_catalog_submissions(voter_id,created_at desc) where voter_id is not null;
create index smartscan_crowd_guest_budget on public.sneaker_catalog_submissions(session_hash,created_at desc) where session_hash is not null;
create unique index smartscan_catalog_crowd_identity_once on public.sneaker_catalog(crowd_identity_key) where crowd_identity_key is not null;

create function soldkicks_smartscan_crowd.verified_actor(p_actor uuid)
returns boolean language sql stable set search_path='' as $f$
 select exists(select 1 from auth.users u where u.id=p_actor and u.email_confirmed_at is not null
    and not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until<=now()))
$f$;

-- The application has already validated actual shoe presence and basic photo
-- quality. This separate geometry check is only about agreement across 50
-- verified contributors; it is not an image classifier/authenticator.
create function soldkicks_smartscan_crowd.consensus(p_key text,p_variant text)
returns extensions.vector language sql stable set search_path='' as $f$
 with samples as materialized (
   select s.id,s.image_embedding,s.created_at from public.sneaker_catalog_submissions s
   where s.identity_key=p_key and s.variant_key=p_variant and s.state in ('pending','verified')
     and s.voter_id is not null and soldkicks_smartscan_crowd.verified_actor(s.voter_id)
   order by s.updated_at desc,s.id limit 64
 ), anchor as (
   select a.id from samples a cross join samples b
   where a.image_embedding operator(extensions.<=>) b.image_embedding <= .20
   group by a.id,a.created_at having count(*)>=50
   order by count(*) desc,a.created_at,a.id limit 1
 )
 select extensions.l2_normalize(extensions.avg(b.image_embedding)) from anchor
 join samples a using(id) join samples b on (a.image_embedding operator(extensions.<=>) b.image_embedding)<=.20
$f$;

create function public.smartscan_crowd_vote(p_brand text,p_model text,p_colorway text,p_sku text,
 p_embedding extensions.vector,p_voter uuid,p_session text)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare
 sku_value text:=soldkicks_smartscan_crowd.sku(p_sku);
 variant_value text:=soldkicks_smartscan_crowd.variant(p_brand,p_model,p_colorway);
 key_value text:=case when sku_value is null then 'name:'||variant_value else 'sku:'||sku_value end;
 code_value text:=coalesce(sku_value,'SKG-'||md5(variant_value));
 catalog_row public.sneaker_catalog%rowtype;
 old_vote public.sneaker_catalog_submissions%rowtype;
 representative public.sneaker_catalog_submissions%rowtype;
 listening extensions.vector;
 submission uuid;
 published uuid;
 approvals integer:=0;
 vote_state text:='pending';
 result text:='pending';
begin
 if not soldkicks_smartscan_crowd.valid_fields(p_brand,p_model,p_colorway,sku_value,p_embedding)
   or ((p_voter is null)=(p_session is null))
   or (p_voter is null and p_session!~'^[0-9a-f]{64}$')
   or (p_voter is not null and not soldkicks_smartscan_crowd.verified_actor(p_voter)) then
   return jsonb_build_object('state','invalid','approvals',0);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smartscan-crowd-actor:'||coalesce(p_voter::text,p_session),0));
 perform pg_advisory_xact_lock(hashtextextended('smartscan-crowd-family:'||variant_value,0));
 perform pg_advisory_xact_lock(hashtextextended('smartscan-crowd-identity:'||key_value,0));
 select * into old_vote from public.sneaker_catalog_submissions s where s.identity_key=key_value and
   (s.voter_id=p_voter or s.session_hash=p_session) for update;
 select c.* into catalog_row from public.sneaker_catalog c
   where c.crowd_identity_key=key_value or lower(c.style_code)=lower(code_value)
      or (sku_value~'^[0-9]{6}-[0-9]{2}$' and lower(c.style_code)=lower(replace(sku_value,'-','_')))
      or (sku_value is null and soldkicks_smartscan_crowd.variant(c.brand,c.model,coalesce(c.colorway,''))=variant_value)
      or (sku_value is not null and c.crowd_identity_key='name:'||variant_value)
   order by (lower(c.style_code)=lower(code_value)) desc,c.verified_by_admin desc,(c.review_status='approved') desc,c.id limit 1 for update;
 if catalog_row.id is not null and catalog_row.review_status='approved'
    and soldkicks_smartscan_crowd.variant(catalog_row.brand,catalog_row.model,coalesce(catalog_row.colorway,''))=variant_value then
   vote_state:='verified';
   result:=case when catalog_row.verified_by_admin then 'locked' else 'verified' end;
 elsif catalog_row.id is not null and catalog_row.verified_by_admin then
   return jsonb_build_object('state','locked','catalogId',catalog_row.id,'approvals',0);
 end if;
 if old_vote.id is not null and (old_vote.variant_key=variant_value or old_vote.state<>'pending') then
   submission:=old_vote.id;
   if result='pending' then result:='already_voted'; end if;
 else
   if old_vote.id is null then
     perform pg_advisory_xact_lock(hashtextextended('smartscan-crowd-global-budget',0));
     if (select count(*) from (select 1 from public.sneaker_catalog_submissions s
       where (s.voter_id=p_voter or s.session_hash=p_session) and s.created_at>now()-interval '1 day' limit 18) tally)>=18
       or (select count(*) from (select 1 from public.sneaker_catalog_submissions s limit 12000) tally)>=12000 then
       return jsonb_build_object('state','full','approvals',0);
     end if;
     insert into public.sneaker_catalog_submissions(identity_key,variant_key,brand,model,colorway,sku,image_embedding,voter_id,session_hash,state,catalog_id)
     values(key_value,variant_value,btrim(p_brand),btrim(p_model),btrim(p_colorway),sku_value,p_embedding,p_voter,p_session,vote_state,catalog_row.id)
     returning id into submission;
   else
     update public.sneaker_catalog_submissions set variant_key=variant_value,brand=btrim(p_brand),model=btrim(p_model),
       colorway=btrim(p_colorway),image_embedding=p_embedding,state=vote_state,catalog_id=catalog_row.id,updated_at=now()
     where id=old_vote.id returning id into submission;
   end if;
 end if;
 select count(*)::integer into approvals from public.sneaker_catalog_submissions s
  where s.identity_key=key_value and s.variant_key=variant_value and s.state=vote_state
    and s.voter_id is not null and soldkicks_smartscan_crowd.verified_actor(s.voter_id);
 if catalog_row.id is not null and catalog_row.review_status='approved' then
   if result='pending' then result:='conflict'; end if;
   return jsonb_build_object('state',result,'approvals',approvals,'submissionId',submission,'catalogId',catalog_row.id);
 elsif catalog_row.id is not null then
   -- Existing curated (pending or rejected) rows require explicit owner review.
   return jsonb_build_object('state',result,'approvals',approvals,'submissionId',submission);
 end if;
 if approvals>=50 then
   select * into representative from public.sneaker_catalog_submissions s where s.identity_key=key_value
     and s.variant_key=variant_value and s.state='pending' and s.voter_id is not null
     and soldkicks_smartscan_crowd.verified_actor(s.voter_id) order by s.created_at,s.id limit 1;
   listening:=soldkicks_smartscan_crowd.consensus(key_value,variant_value);
   insert into public.sneaker_catalog(brand,model,colorway,style_code,review_status,image_embedding,embedding_model,crowd_identity_key)
   values(representative.brand,representative.model,representative.colorway,code_value,'approved',
     listening,case when listening is not null then 'openai/clip-vit-base-patch32' end,key_value)
   on conflict do nothing returning id into published;
   if published is null then result:='conflict';
   else
     update public.sneaker_catalog_submissions set state=case when variant_key=variant_value then 'verified' else 'superseded' end,
       catalog_id=published,reviewed_at=now(),updated_at=now() where identity_key=key_value and state='pending';
     result:='promoted';
   end if;
 end if;
 return jsonb_build_object('state',result,'approvals',approvals,'submissionId',submission,'catalogId',published);
end
$f$;

create function public.smartscan_crowd_admin_lock(p_admin uuid,p_submission uuid,p_brand text,p_model text,
 p_colorway text,p_sku text,p_embedding extensions.vector)
returns jsonb language plpgsql security definer set search_path='' as $f$
declare
 chosen public.sneaker_catalog_submissions%rowtype;
 prior public.sneaker_catalog%rowtype;
 sku_value text;
 variant_value text;
 key_value text;
 code_value text;
 published uuid;
 same_identity boolean;
 publish_vector extensions.vector;
begin
 -- The app verifies its pinned owner ID. Only its trusted service role can invoke this RPC.
 if not soldkicks_smartscan_crowd.verified_actor(p_admin) then return jsonb_build_object('state','invalid','approvals',0); end if;
 if p_submission is not null then
   if p_brand is not null or p_model is not null or p_colorway is not null or p_sku is not null or p_embedding is not null then
     return jsonb_build_object('state','invalid','approvals',0);
   end if;
   select * into chosen from public.sneaker_catalog_submissions where id=p_submission;
   if not found or chosen.state<>'pending' then return jsonb_build_object('state','invalid','approvals',0); end if;
   p_brand:=chosen.brand; p_model:=chosen.model; p_colorway:=chosen.colorway; p_sku:=chosen.sku; p_embedding:=chosen.image_embedding;
 end if;
 sku_value:=soldkicks_smartscan_crowd.sku(p_sku);
 variant_value:=soldkicks_smartscan_crowd.variant(p_brand,p_model,p_colorway);
 key_value:=case when sku_value is null then 'name:'||variant_value else 'sku:'||sku_value end;
 code_value:=coalesce(sku_value,'SKG-'||md5(variant_value));
 if not soldkicks_smartscan_crowd.valid_fields(p_brand,p_model,p_colorway,sku_value,p_embedding) then
   return jsonb_build_object('state','invalid','approvals',0);
 end if;
 perform pg_advisory_xact_lock(hashtextextended('smartscan-crowd-family:'||variant_value,0));
 perform pg_advisory_xact_lock(hashtextextended('smartscan-crowd-identity:'||key_value,0));
 if p_submission is not null and not exists(select 1 from public.sneaker_catalog_submissions where id=p_submission
   and state='pending' and variant_key=variant_value and updated_at=chosen.updated_at) then
   return jsonb_build_object('state','invalid','approvals',0);
 end if;
 publish_vector:=case when p_submission is null then p_embedding else soldkicks_smartscan_crowd.consensus(key_value,variant_value) end;
 select c.* into prior from public.sneaker_catalog c
   where c.crowd_identity_key=key_value or lower(c.style_code)=lower(code_value)
      or (sku_value~'^[0-9]{6}-[0-9]{2}$' and lower(c.style_code)=lower(replace(sku_value,'-','_')))
      or (sku_value is null and soldkicks_smartscan_crowd.variant(c.brand,c.model,coalesce(c.colorway,''))=variant_value)
      or (sku_value is not null and c.crowd_identity_key='name:'||variant_value)
   order by (lower(c.style_code)=lower(code_value)) desc,c.verified_by_admin desc,(c.review_status='approved') desc,c.id limit 1 for update;
 if prior.id is not null then
   same_identity:=soldkicks_smartscan_crowd.variant(prior.brand,prior.model,coalesce(prior.colorway,''))=variant_value;
   if not same_identity and (prior.verified_by_admin or prior.reference_photo_path is not null
      or (prior.review_status='approved' and prior.crowd_identity_key is null)) then
     return jsonb_build_object('state','conflict','catalogId',prior.id,'approvals',0);
   end if;
   update public.sneaker_catalog set
     brand=case when same_identity then prior.brand else btrim(p_brand) end,
     model=case when same_identity then prior.model else btrim(p_model) end,
     colorway=case when same_identity then prior.colorway else btrim(p_colorway) end,
     review_status='approved',verified_by_admin=true,
     style_code=case when sku_value is not null and prior.style_code~'^SKG-[0-9a-f]{32}$' then code_value else prior.style_code end,
     image_embedding=case when same_identity and prior.image_embedding is not null then prior.image_embedding else publish_vector end,
     embedding_model=case when same_identity and prior.image_embedding is not null then prior.embedding_model when publish_vector is not null then 'openai/clip-vit-base-patch32' end,
     crowd_identity_key=case when sku_value is not null and prior.style_code~'^SKG-[0-9a-f]{32}$' then key_value else coalesce(prior.crowd_identity_key,key_value) end
   where id=prior.id returning id into published;
 else
   insert into public.sneaker_catalog(brand,model,colorway,style_code,review_status,image_embedding,embedding_model,crowd_identity_key,verified_by_admin)
   values(btrim(p_brand),btrim(p_model),btrim(p_colorway),code_value,'approved',publish_vector,
     case when publish_vector is not null then 'openai/clip-vit-base-patch32' end,key_value,true)
   on conflict do nothing returning id into published;
   if published is null then return jsonb_build_object('state','conflict','approvals',0); end if;
 end if;
 update public.sneaker_catalog_submissions set state=case when variant_key=variant_value then 'verified' else 'superseded' end,
   catalog_id=published,reviewed_at=now(),reviewed_by=p_admin,updated_at=now() where identity_key=key_value and state<>'superseded';
 return jsonb_build_object('state','locked','approvals',0,'catalogId',published);
end
$f$;

create function public.smartscan_match_pending_crowd(p_sku text,p_embedding extensions.vector)
returns table(submission_id uuid,brand text,model text,colorway text,sku text,identity_key text,approvals integer,similarity double precision)
language sql stable security definer set search_path='' as $f$
 with code as (select soldkicks_smartscan_crowd.sku(p_sku) as value),
 recent as materialized (
   select a.* from public.sneaker_catalog_submissions a
   where a.state='pending' and (p_sku is null or a.identity_key='sku:'||(select value from code))
   order by a.updated_at desc,a.id limit 384
 ), scored as (
   select r.*,case when p_sku is not null then 1.0 when extensions.vector_dims(p_embedding)=512
      and extensions.vector_norm(p_embedding) between .99 and 1.01 then (1-(r.image_embedding operator(extensions.<=>) p_embedding))
      else null end as score
   from recent r
 ), variants as (
   select distinct on (s.identity_key,s.variant_key) s.id,s.identity_key,s.variant_key,s.brand,s.model,s.colorway,s.sku,s.score
   from scored s where s.score is not null order by s.identity_key,s.variant_key,s.score desc,s.id
 ), shortlisted as (
   select v.*,lead(v.score) over winner_order as runner,row_number() over winner_order as rank
   from variants v window winner_order as (order by v.score desc,v.id) order by v.score desc,v.id limit 2
 )
 select h.id,h.brand,h.model,h.colorway,h.sku,h.identity_key,
   (select count(*)::integer from public.sneaker_catalog_submissions n where n.state='pending'
     and n.identity_key=h.identity_key and n.variant_key=h.variant_key and n.voter_id is not null
     and soldkicks_smartscan_crowd.verified_actor(n.voter_id)),h.score
 from shortlisted h
 where h.rank=1 and ((p_sku is not null and h.runner is null and (select count(*) from shortlisted)=1
   and not exists(select 1 from public.sneaker_catalog_submissions d where d.state='pending'
     and d.identity_key=h.identity_key and d.variant_key<>h.variant_key))
    or (p_sku is null and h.score>=.90 and coalesce(h.score-h.runner,1)>=.06))
 order by h.score desc,h.id limit 1
$f$;

create function public.smartscan_pending_crowd_queue(p_limit integer)
returns table(submission_id uuid,brand text,model text,colorway text,sku text,identity_key text,approvals integer)
language sql stable security definer set search_path='' as $f$
 with recent as materialized (
   select s.id,s.brand,s.model,s.colorway,s.sku,s.identity_key,s.variant_key,s.updated_at
   from public.sneaker_catalog_submissions s where s.state='pending' order by s.updated_at desc,s.id limit 384
 ), variants as (
   select distinct on (r.identity_key,r.variant_key) r.* from recent r order by r.identity_key,r.variant_key,r.updated_at desc,r.id
 )
 select v.id,v.brand,v.model,v.colorway,v.sku,v.identity_key,
   (select count(*)::integer from public.sneaker_catalog_submissions n where n.state='pending'
     and n.identity_key=v.identity_key and n.variant_key=v.variant_key and n.voter_id is not null
     and soldkicks_smartscan_crowd.verified_actor(n.voter_id))
 from variants v order by v.updated_at desc,v.id limit least(greatest(coalesce(p_limit,20),1),50)
$f$;

revoke all on all functions in schema soldkicks_smartscan_crowd from public,anon,authenticated,service_role;
revoke all on function public.smartscan_crowd_vote(text,text,text,text,extensions.vector,uuid,text),
 public.smartscan_crowd_admin_lock(uuid,uuid,text,text,text,text,extensions.vector),
 public.smartscan_match_pending_crowd(text,extensions.vector),
 public.smartscan_pending_crowd_queue(integer) from public,anon,authenticated,service_role;
grant execute on function public.smartscan_crowd_vote(text,text,text,text,extensions.vector,uuid,text),
 public.smartscan_crowd_admin_lock(uuid,uuid,text,text,text,text,extensions.vector),
 public.smartscan_match_pending_crowd(text,extensions.vector),
 public.smartscan_pending_crowd_queue(integer) to service_role;
commit;
