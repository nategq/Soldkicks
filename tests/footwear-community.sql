-- Disposable local database only. All test changes roll back.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('f0000000-0000-4000-8000-000000000001','fit-one@example.invalid',now()),
 ('f0000000-0000-4000-8000-000000000002','fit-two@example.invalid',now()),
 ('f0000000-0000-4000-8000-000000000003','fit-unconfirmed@example.invalid',null);
insert into public.releases(id,brand,model_name,style_code_sku,release_date,published) values
 ('f1000000-0000-4000-8000-000000000001','Nike','Fixture runner','TEST-FIT-1','2099-01-01',true),
 ('f1000000-0000-4000-8000-000000000002','Nike','Fixture pending','TEST-FIT-2','2099-01-01',false);
insert into public.sneaker_catalog(id,brand,model,style_code,review_status) values
 ('f2000000-0000-4000-8000-000000000001','NIKE','Fixture runner','test-fit-1','approved'),
 ('f2000000-0000-4000-8000-000000000002','Nike','Fixture pending','TEST-FIT-2','pending');
do $test$ begin
 if public.footwear_community_read('release','f1000000-0000-4000-8000-000000000001') is not null
 then raise exception 'Feature became available before activation'; end if;
 if has_function_privilege('anon','public.footwear_community_write(text,uuid,text,text,text)','execute')
  or has_function_privilege('authenticated','public.footwear_community_review_queue()','execute')
  or has_function_privilege('authenticated','public.footwear_community_moderate(uuid,integer,text)','execute')
  or has_schema_privilege('authenticated','soldkicks_footwear_community_private','usage')
 then raise exception 'Unexpected member moderation or ledger access'; end if;
end $test$;
update soldkicks_footwear_community_private.activation set enabled=true where single_row;

set local role authenticated;
select set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000003',true);
do $test$ begin
 begin
  perform public.footwear_community_write('release','f1000000-0000-4000-8000-000000000001','vote','cop');
  raise exception 'Unconfirmed member accepted';
 exception when insufficient_privilege then null; end;
end $test$;

select set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000001',true);
do $test$ begin
 begin
  perform public.footwear_community_write('release','f1000000-0000-4000-8000-000000000002','vote','cop');
  raise exception 'Unpublished release accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform public.footwear_community_write('release','f1000000-0000-4000-8000-000000000001','fit','true','Send to contact@example.invalid');
  raise exception 'Contact information accepted';
 exception when invalid_parameter_value then null; end;
end $test$;
select public.footwear_community_write('release','f1000000-0000-4000-8000-000000000001','vote','cop');
select public.footwear_community_write('release','f1000000-0000-4000-8000-000000000001','vote','cop');
select public.footwear_community_write('release','f1000000-0000-4000-8000-000000000001','vote','drop');
select public.footwear_community_write('release','f1000000-0000-4000-8000-000000000001','fit','small','Snug around the toe box.');
select public.footwear_community_write('catalog','f2000000-0000-4000-8000-000000000001','fit','small','A snug fit around the toes.');
select set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000002',true);
select public.footwear_community_write('release','f1000000-0000-4000-8000-000000000001','vote','cop');
select public.footwear_community_write('catalog','f2000000-0000-4000-8000-000000000001','fit','true');
reset role;

set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $test$
declare release jsonb; catalog jsonb;
begin
 release:=public.footwear_community_read('release','f1000000-0000-4000-8000-000000000001');
 catalog:=public.footwear_community_read('catalog','f2000000-0000-4000-8000-000000000001');
 if release->'vote' <> '{"cop":1,"drop":1,"mine":null}'::jsonb
  or release->'fit' <> catalog->'fit' or (catalog->'fit'->>'small')::int<>1 or (catalog->'fit'->>'true')::int<>1
  or catalog->'notes' <> '[]'::jsonb or release->>'signedIn'<>'false'
  or release::text like '%f0000000-%'
 then raise exception 'Vote dedupe, cross-program fit, or guest privacy failed: %',release; end if;
 if public.footwear_community_read('catalog','f2000000-0000-4000-8000-000000000002') is not null
 then raise exception 'Unapproved subject leaked'; end if;
 if (select count(*) from public.footwear_community_revisions)<>2
 then raise exception 'Realtime topics were not scoped to public products'; end if;
end $test$;
reset role;

set local role service_role;
do $test$
declare entry record;
begin
 select * into entry from public.footwear_community_review_queue();
 if entry.note_revision<>2 or entry.note_status<>'pending' then raise exception 'Missing bounded review row'; end if;
 if public.footwear_community_moderate(entry.id,1,'approved') then raise exception 'Stale revision approved'; end if;
 if not public.footwear_community_moderate(entry.id,2,'approved') then raise exception 'Current note approval failed'; end if;
end $test$;
reset role;

set local role anon;
do $test$ begin
 if public.footwear_community_read('release','f1000000-0000-4000-8000-000000000001')->'notes'<>'["A snug fit around the toes."]'::jsonb
 then raise exception 'Approved note did not appear'; end if;
end $test$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','f0000000-0000-4000-8000-000000000001',true);
select public.footwear_community_write('catalog','f2000000-0000-4000-8000-000000000001','remove-note',null);
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $test$ begin
 if public.footwear_community_read('release','f1000000-0000-4000-8000-000000000001')->'notes'<>'[]'::jsonb
 then raise exception 'Removed note stayed public'; end if;
end $test$;
rollback;
