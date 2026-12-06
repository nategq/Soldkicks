begin;
insert into auth.users(id,email,email_confirmed_at) values
('9a100000-0000-4000-8000-000000000001','buyer-community@example.invalid',now()),
('9a100000-0000-4000-8000-000000000002','seller-community@example.invalid',now()),
('9a100000-0000-4000-8000-000000000003','admin-community@example.invalid',now()),
('9a100000-0000-4000-8000-000000000004','unconfirmed-community@example.invalid',null);
update public.marketplace_profiles set username='community_buyer' where id='9a100000-0000-4000-8000-000000000001';
update public.marketplace_profiles set username='community_seller',seller_verified=true where id='9a100000-0000-4000-8000-000000000002';
insert into public.sneaker_listings(id,seller_id,brand,model_name,us_size,photo_urls,listing_type,price_cents,status)
values ('9b100000-0000-4000-8000-000000000001','9a100000-0000-4000-8000-000000000002','Test','Community regression',10,array['https://example.invalid/shoe.webp'],'buy_now',9900,'active');
do $$ begin
 if has_function_privilege('anon','public.community_messages(bigint,integer)','execute')
 or has_function_privilege('anon','public.community_act(text,bigint,uuid,text,uuid,text,integer,boolean)','execute')
 or has_table_privilege('anon','public.community_events','select')
 or has_table_privilege('authenticated','soldkicks_community_private.messages','select')
 or has_function_privilege('authenticated','public.community_moderate(uuid,text,bigint,uuid,integer,text)','execute')
 then raise exception 'Access grants are too broad'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','9a100000-0000-4000-8000-000000000004',true);
do $$ begin
 if public.community_can_receive() then raise exception 'Unconfirmed member may not subscribe'; end if;
end $$;
select set_config('request.jwt.claim.sub','9a100000-0000-4000-8000-000000000001',true);
do $$ declare sent bigint; begin
 if not public.community_can_receive() then raise exception 'Buyer must not need a payment card'; end if;
 begin perform public.community_act('send',p_body=>'https://example.invalid');
 raise exception 'Malicious link was accepted'; exception when invalid_parameter_value then null; end;
 sent:=public.community_act('send',p_body=>'Can anyone ID these boots?',p_listing=>'9b100000-0000-4000-8000-000000000001');
 if not exists(select from public.community_messages() where id=sent and username='community_buyer' and role='buyer') then
 raise exception 'Author projection failed'; end if;
 if not exists(select from public.community_events) then raise exception 'No invalidation event'; end if;
end $$;
select set_config('request.jwt.claim.sub','9a100000-0000-4000-8000-000000000002',true);
do $$ declare mid bigint; answer bigint; begin
 select id into mid from public.community_messages() where username='community_buyer';
 perform public.community_act('react',p_message=>mid,p_emoji=>'👍');
 perform public.community_act('report',p_message=>mid,p_body=>'Test report');
 answer:=public.community_act('send',p_message=>mid,p_body=>'Try a box label.');
 if not exists(select from public.community_messages() where id=answer and reply_to=mid and role='seller') then raise exception 'Reply/role failed'; end if;
 if not exists(select from public.community_messages() where id=mid and reactions->'👍'->>'active'='true') then raise exception 'Reaction not visible'; end if;
 perform public.community_act('block',p_target=>'9a100000-0000-4000-8000-000000000001');
 if exists(select from public.community_messages() where id=mid or reply_to=mid) then raise exception 'Blocking failed'; end if;
end $$;
reset role;
do $$ declare mid bigint; begin
 if not exists(select from public.community_reports() where body='Test report') then raise exception 'Report missing'; end if;
 select id into mid from soldkicks_community_private.messages where body='Can anyone ID these boots?';
 if not public.community_moderate('9a100000-0000-4000-8000-000000000003','remove',p_message=>mid) then raise exception 'Removal failed'; end if;
 if not public.community_moderate('9a100000-0000-4000-8000-000000000003','mute',p_target=>'9a100000-0000-4000-8000-000000000002',p_minutes=>5) then raise exception 'Mute failed'; end if;
end $$;
set local role authenticated;
do $$ begin
 if not public.community_can_receive() then raise exception 'Mute should permit reading'; end if;
 begin perform public.community_act('send',p_body=>'This must not post');
 raise exception 'Mute did not prevent sending'; exception when insufficient_privilege then null; end;
end $$;
reset role;
rollback;
