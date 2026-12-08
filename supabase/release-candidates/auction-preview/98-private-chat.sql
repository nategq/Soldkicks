-- Additive only for isolated SoldKicks Preview. No shared/public chat tables.
-- Install in the same reviewed compose transaction, before readiness RPCs.
-- For an existing hosted rehearsal, install this file alone in one
-- transaction after independently verifying the dedicated Sandbox connection.
do $chat_install$
begin
 if current_setting('soldkicks.preview_install_scope',true)
      is distinct from 'uorfkmptxsgwdkezacyc:stripe-test:auction-preview-v1'
   or to_regnamespace('soldkicks_auction_direct') is not null
   or not exists(select 1 from soldkicks_auction_preview.scope s where s.singleton and s.database_ref='uorfkmptxsgwdkezacyc'
     and s.platform='acct_1UhOA1LgC2aFSiLC' and s.seller_account='acct_1Ujk8ALgC2nAxcaz' and not s.livemode)
 then raise exception 'Not an approved SoldKicks chat Sandbox install'; end if;
end;
$chat_install$;
create table soldkicks_auction_preview.fixture_chat (
 id bigint generated always as identity primary key,
 room_id uuid not null references soldkicks_auction_preview.live_streams(id),
 actor_id uuid not null references soldkicks_auction_preview.marketplace_profiles(id),
 speaker text not null check(speaker in ('host','buyer-1','buyer-2')),
 message text not null check(char_length(btrim(message)) between 1 and 300 and message !~ '[[:cntrl:]]'),
 created_at timestamptz not null default clock_timestamp()
);
create index fixture_chat_room_sequence on soldkicks_auction_preview.fixture_chat(room_id,id desc);
create index fixture_chat_actor_rate on soldkicks_auction_preview.fixture_chat(room_id,actor_id,created_at desc);
alter table soldkicks_auction_preview.fixture_chat enable row level security;
revoke all on soldkicks_auction_preview.fixture_chat from public,anon,authenticated,service_role;
revoke all on sequence soldkicks_auction_preview.fixture_chat_id_seq from public,anon,authenticated,service_role;

create function soldkicks_auction_preview.fixture_chat_speaker(
 p_room uuid,p_actor uuid,p_host uuid,p_account text
) returns text language sql stable security definer set search_path='' as $role$
 select case when s.host=p_actor then 'host' when s.buyers[1]=p_actor then 'buyer-1'
    when s.buyers[2]=p_actor then 'buyer-2' end
 from soldkicks_auction_preview.scope s where s.singleton and not s.livemode
   and s.host=p_host and s.seller_account=p_account
   and soldkicks_auction_preview.actor_room_matches(p_room,p_actor,p_host,p_account)
$role$;
revoke all on function soldkicks_auction_preview.fixture_chat_speaker(uuid,uuid,uuid,text)
 from public,anon,authenticated,service_role;

create function public.soldkicks_auction_preview_chat_list(
 p_room uuid,p_actor uuid,p_host uuid,p_account text,p_after bigint default null
) returns jsonb language plpgsql stable security definer set search_path='' as $list$
begin
 if p_after<0 or soldkicks_auction_preview.fixture_chat_speaker(p_room,p_actor,p_host,p_account) is null
  then return null; end if;
 return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',m.id::text,'role',m.speaker,'text',m.message,'createdAt',m.created_at) order by m.id),'[]'::jsonb)
   from (select id,speaker,message,created_at from soldkicks_auction_preview.fixture_chat
      where room_id=p_room and (p_after is null or id>p_after)
      order by (case when p_after is not null then id end) asc,id desc limit 50) m);
end;
$list$;

create function public.soldkicks_auction_preview_chat_post(
 p_room uuid,p_actor uuid,p_host uuid,p_account text,p_text text
) returns jsonb language plpgsql security definer set search_path='' as $post$
declare speaker_ text; cleaned text; moment timestamptz;
  row_ soldkicks_auction_preview.fixture_chat;
begin
 cleaned:=btrim(p_text);
 if cleaned is null or char_length(cleaned) not between 1 and 300 or octet_length(cleaned)>1200
   or cleaned~'[[:cntrl:]]'
   or cleaned~U&'[\00AD\061C\200B-\200F\202A-\202E\2060-\206F\FEFF]'
  then return null; end if;
 perform 1 from soldkicks_auction_preview.live_streams where id=p_room and seller_id=p_host
   and status='live' and moderation_ended_at is null for share;
 if not found then return null; end if;
 speaker_:=soldkicks_auction_preview.fixture_chat_speaker(p_room,p_actor,p_host,p_account);
 if speaker_ is null then return null; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_room::text||':'||p_actor::text,0));
 moment:=clock_timestamp();
 if (select count(*) from (select 1 from soldkicks_auction_preview.fixture_chat
   where room_id=p_room and actor_id=p_actor and created_at>moment-interval '30 seconds' limit 5) x)>=5
   then return jsonb_build_object('state','rate_limited'); end if;
 insert into soldkicks_auction_preview.fixture_chat(room_id,actor_id,speaker,message,created_at)
  values(p_room,p_actor,speaker_,cleaned,moment) returning * into row_;
 return jsonb_build_object('state','sent','message',jsonb_build_object(
   'id',row_.id::text,'role',row_.speaker,'text',row_.message,'createdAt',row_.created_at));
end;
$post$;
revoke all on function public.soldkicks_auction_preview_chat_list(uuid,uuid,uuid,text,bigint),
 public.soldkicks_auction_preview_chat_post(uuid,uuid,uuid,text,text) from public,anon,authenticated,service_role;
grant execute on function public.soldkicks_auction_preview_chat_list(uuid,uuid,uuid,text,bigint),
 public.soldkicks_auction_preview_chat_post(uuid,uuid,uuid,text,text) to service_role;
