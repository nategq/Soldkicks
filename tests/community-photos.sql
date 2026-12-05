begin;
insert into auth.users(id,email,email_confirmed_at) values
('9a100000-0000-4000-8000-000000000001','buyer-community@example.invalid',now()),
('9a100000-0000-4000-8000-000000000002','seller-community@example.invalid',now());
update marketplace_profiles set username='community_buyer' where id='9a100000-0000-4000-8000-000000000001';
update marketplace_profiles set username='community_seller',seller_verified=true where id='9a100000-0000-4000-8000-000000000002';
do $$ begin
 if has_table_privilege('authenticated','soldkicks_community_private.photos','SELECT')
 or has_function_privilege('anon','public.community_get_photo(bigint)','EXECUTE')
 or has_function_privilege('authenticated','public.community_send_photo(uuid,text,bigint,text)','EXECUTE')
 then raise exception 'Community attachment permissions are too broad'; end if;
end $$;
set local role service_role;
-- Fixture is a valid WebP header, not a photograph. This test covers SQL visibility, not the decoder.
select set_config('test.photo_message',public.community_send_photo('9a100000-0000-4000-8000-000000000001',
 'A photo of my new sneakers!',null,encode(decode('52494646100000005745425056503820','hex'),'base64'))::text,true);
set local role authenticated;
select set_config('request.jwt.claim.sub','9a100000-0000-4000-8000-000000000002',true);
do $$ declare m bigint:=current_setting('test.photo_message')::bigint;
begin
 if not exists(select from public.community_messages() where id=m and body='A photo of my new sneakers!')
 or public.community_get_photo(m) is null then raise exception 'Other signed-in member cannot see the photo'; end if;
 if not public.community_photo_attempt() then raise exception 'Photo attempt failed'; end if;
 perform public.community_act('block',p_target=>'9a100000-0000-4000-8000-000000000001');
 if public.community_get_photo(m) is not null then raise exception 'Blocked photo is visible'; end if;
 perform public.community_act('unblock',p_target=>'9a100000-0000-4000-8000-000000000001');
end $$;
set local role service_role;
select public.community_moderate('9a100000-0000-4000-8000-000000000002','remove',current_setting('test.photo_message')::bigint);
reset role;
do $$ begin
 if exists(select from soldkicks_community_private.photos) then raise exception 'Moderation did not purge the attachment'; end if;
end $$;
rollback;
