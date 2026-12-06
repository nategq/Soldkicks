-- Sandbox only. Attachments are kept in private, size-limited storage, never a public bucket.
begin;
create table soldkicks_community_private.photos(
 message_id bigint primary key references soldkicks_community_private.messages(id) on delete cascade,
 image_webp bytea not null check(octet_length(image_webp) between 16 and 196608),
 expires_at timestamptz not null default (clock_timestamp()+interval '7 days')
);
alter table soldkicks_community_private.photos enable row level security;
revoke all on soldkicks_community_private.photos from public,anon,authenticated;
create index community_photos_expiry on soldkicks_community_private.photos(expires_at);

create function public.community_photo_attempt() returns boolean
language plpgsql security definer set search_path='' as $$
declare member_id uuid:=auth.uid(); stamp timestamptz:=clock_timestamp(); used int;
begin
 if not soldkicks_community_private.allowed(member_id,true) then
  raise exception using errcode='42501',message='Community action unavailable';
 end if;
 insert into soldkicks_community_private.rate as r(actor,action_group,window_start,attempts)
 values(member_id,'photo-attempt',stamp,1) on conflict(actor,action_group)
 do update set window_start=case when r.window_start+interval '10 minutes'<=stamp then stamp else r.window_start end,
 attempts=case when r.window_start+interval '10 minutes'<=stamp then 1 else r.attempts+1 end
 returning attempts into used;
 if used>4 then raise exception using errcode='P0001',message='Slow down before trying again'; end if;
 return true;
end $$;
revoke execute on function public.community_photo_attempt() from public,anon;
grant execute on function public.community_photo_attempt() to authenticated;

create function public.community_send_photo(p_actor uuid,p_body text,p_reply bigint,p_photo text)
returns bigint language plpgsql security definer set search_path='' as $$
declare prior_sub text:=current_setting('request.jwt.claim.sub',true); created bigint; bytes bytea;
begin
 -- This function is granted to the isolated server credential only. The service
 -- invokes it after cookie authentication and exclusive server-side re-encoding.
 if p_actor is null or p_photo is null or length(p_photo)>262144 then
  raise exception using errcode='22023',message='Invalid photo';
 end if;
 bytes:=decode(p_photo,'base64');
 if octet_length(bytes) not between 16 and 196608
  or substring(bytes from 1 for 4)<>decode('52494646','hex')
  or substring(bytes from 9 for 4)<>decode('57454250','hex') then
  raise exception using errcode='22023',message='Invalid photo';
 end if;
 perform pg_advisory_xact_lock(718346291920);
 delete from soldkicks_community_private.photos where expires_at<=statement_timestamp();
 if (select count(*) from soldkicks_community_private.photos)>=200 then
  raise exception using errcode='P0001',message='Community photo limit reached; wait and try again';
 end if;
 -- Reuse existing message, moderation, reply, spam and realtime boundaries.
 perform set_config('request.jwt.claim.sub',p_actor::text,true);
 created:=public.community_act(p_action=>'send',p_message=>p_reply,p_body=>coalesce(nullif(btrim(p_body),''),'Shared a photo'));
 perform set_config('request.jwt.claim.sub',coalesce(prior_sub,''),true);
 insert into soldkicks_community_private.photos(message_id,image_webp) values(created,bytes);
 return created;
end $$;
revoke execute on function public.community_send_photo(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.community_send_photo(uuid,text,bigint,text) to service_role;

create function public.community_visible_photo_ids(p_ids bigint[]) returns setof bigint
language sql stable security definer set search_path='' as $$
 select a.message_id from soldkicks_community_private.photos a
 join soldkicks_community_private.messages m on m.id=a.message_id
 cross join (select auth.uid() uid) viewer
 where cardinality(p_ids)<=100 and m.id=any(p_ids) and a.expires_at>statement_timestamp()
  and m.removed_at is null and soldkicks_community_private.allowed(viewer.uid,false)
  and not exists(select from soldkicks_community_private.blocks b
   where (b.actor,b.target) in ((viewer.uid,m.author_id),(m.author_id,viewer.uid)))
$$;
revoke execute on function public.community_visible_photo_ids(bigint[]) from public,anon;
grant execute on function public.community_visible_photo_ids(bigint[]) to authenticated;

create function public.community_get_photo(p_message bigint) returns text
language sql stable security definer set search_path='' as $$
 select encode(a.image_webp,'base64') from soldkicks_community_private.photos a
 where a.message_id in (select public.community_visible_photo_ids(array[p_message]))
$$;
revoke execute on function public.community_get_photo(bigint) from public,anon;
grant execute on function public.community_get_photo(bigint) to authenticated;

create function soldkicks_community_private.purge_removed_photo() returns trigger
language plpgsql set search_path='' as $$
begin
 delete from soldkicks_community_private.photos where message_id=new.id;
 return new;
end $$;
revoke execute on function soldkicks_community_private.purge_removed_photo() from public,anon,authenticated;
create trigger community_purge_removed_photo after update of removed_at on soldkicks_community_private.messages
for each row when (old.removed_at is null and new.removed_at is not null)
execute function soldkicks_community_private.purge_removed_photo();
commit;
