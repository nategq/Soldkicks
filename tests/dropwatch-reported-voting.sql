-- Disposable database only. All test writes roll back.
begin;
insert into auth.users(id,email,email_confirmed_at) values
 ('ea000000-0000-4000-8000-000000000001','radar-one@example.invalid',now()),
 ('ea000000-0000-4000-8000-000000000002','radar-two@example.invalid',now()),
 ('ea000000-0000-4000-8000-000000000003','radar-unconfirmed@example.invalid',null);
insert into soldkicks_footwear_community_private.reported_subjects(id,brand,sku,expires_on) values
 ('eb000000-0000-4000-8000-000000000001','Nike',null,'2099-01-01'),
 ('eb000000-0000-4000-8000-000000000002','Jordan','TEST-001','2099-01-01'),
 ('eb000000-0000-4000-8000-000000000003','Nike',null,'2000-01-01');
update soldkicks_footwear_community_private.activation set enabled=true where single_row;
do $$begin
  if has_function_privilege('anon','public.footwear_community_write(text,uuid,text,text,text)','execute')
  or has_function_privilege('authenticated','public.footwear_community_sync_reported(jsonb)','execute')
  or has_schema_privilege('authenticated','soldkicks_footwear_community_private','usage') then raise exception 'Unexpected access'; end if;
end$$;
set local role authenticated;
select set_config('request.jwt.claim.sub','ea000000-0000-4000-8000-000000000003',true);
do $$begin
  begin perform public.footwear_community_write('reported','eb000000-0000-4000-8000-000000000001','vote','cop');raise exception 'Unconfirmed wrote';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claim.sub','ea000000-0000-4000-8000-000000000001',true);
do $$begin
  if not public.footwear_community_write('reported','eb000000-0000-4000-8000-000000000001','vote','cop') then raise exception 'Vote failed';end if;
  perform public.footwear_community_write('reported','eb000000-0000-4000-8000-000000000001','vote','cop');
  perform public.footwear_community_write('reported','eb000000-0000-4000-8000-000000000001','vote','drop');
  begin perform public.footwear_community_write('reported','eb000000-0000-4000-8000-000000000001','fit','true');raise exception 'Reported fit accepted';exception when invalid_parameter_value then null;end;
  begin perform public.footwear_community_write('reported','eb000000-0000-4000-8000-000000000003','vote','cop');raise exception 'Expired vote accepted';exception when insufficient_privilege then null;end;
end$$;
select set_config('request.jwt.claim.sub','ea000000-0000-4000-8000-000000000002',true);
select public.footwear_community_write('reported','eb000000-0000-4000-8000-000000000001','vote','cop');
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$declare r jsonb;begin
  r:=public.footwear_community_read('reported','eb000000-0000-4000-8000-000000000001',true);
  if r->'vote'<>'{"cop":1,"drop":1,"mine":null}'::jsonb or r->>'mayPost'<>'false' or r::text like '%ea000000-%' then raise exception 'Bad aggregate %',r;end if;
  if public.footwear_community_read('reported','eb000000-0000-4000-8000-000000000003',true) is not null then raise exception 'Expired reported subject leaked';end if;
  if not exists(select 1 from public.footwear_community_revisions where topic='reported:eb000000-0000-4000-8000-000000000001') then raise exception 'Missing revision';end if;
end$$;
reset role;
insert into public.releases(brand,model_name,style_code_sku,release_date,published) values('Jordan','Fixture','TEST-001','2099-01-01',true);
do $$begin
 if public.footwear_community_read('reported','eb000000-0000-4000-8000-000000000002',true) is not null then raise exception 'Duplicate subject publicly visible';end if;
end$$;
rollback;
