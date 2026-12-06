-- Run only on the disposable PostgreSQL fixture with the candidate installed.
-- All fixture mutations roll back. This is not production maintenance SQL.
begin;
set local role service_role;

insert into public.releases(brand,model_name,colorway,style_code_sku,release_date,published)
values ('Nike','Test runner','Warm White','QA1000-001','2027-01-10',true);
insert into public.sneaker_catalog(brand,model,colorway,style_code,review_status)
values ('Nike','Test runner','Warm White','QA1000-001','approved');

do $check$
declare expected bigint; native_conflict text;
begin
  -- Repeated trusted exact-SKU upsert passes through the BEFORE INSERT guard.
  select public.dropwatch_import_approved('[{"brand":"Nike","model_name":"Test runner","colorway":"Warm White","style_code_sku":"QA1000-001","release_date":"2027-01-10","source_url":"https://www.nike.com/product/QA1000-001","revision":1}]')
    into expected;
  if expected<>1 then raise exception 'Exact trusted update did not change its existing row'; end if;
  select public.dropwatch_import_approved('[{"brand":"Nike","model_name":"Test runner","colorway":"Warm White","style_code_sku":"QA1000-001","release_date":"2027-01-10","source_url":"https://www.nike.com/product/QA1000-001","revision":1}]')
    into expected;
  if expected<>0 then raise exception 'Trusted repeat did not stay idempotent'; end if;

  begin
    insert into public.releases(brand,model_name,colorway,style_code_sku,release_date,published)
    values ('NIKE','Test Runner','Warm White','QA1000001','2027-01-10',false);
    raise exception 'Normalized release alias accepted';
  exception when unique_violation then
    get stacked diagnostics native_conflict = constraint_name;
    if native_conflict<>'dropwatch_normalized_brand_style_unique' then raise; end if;
  end;

  begin
    insert into public.sneaker_catalog(brand,model,colorway,style_code,review_status)
    values ('Nike','Test runner','Warm White','qa1000.001','pending');
    raise exception 'Normalized catalog alias accepted';
  exception when unique_violation then
    get stacked diagnostics native_conflict = constraint_name;
    if native_conflict<>'sneaker_catalog_normalized_brand_style_unique' then raise; end if;
  end;

  begin
    insert into public.releases(brand,model_name,colorway,style_code_sku,release_date,published)
    values ('Nike','Test Runner','warm-white','QA1000-002','2027-01-11',true);
    raise exception 'Ambiguous release public without verified variant';
  exception when check_violation then null; end;

  begin
    insert into public.sneaker_catalog(brand,model,colorway,style_code,review_status,distinct_identity_verified_url)
    values ('Nike','TEST RUNNER','Warm/White','QA1000-002','approved','https://www.nike.com/product/QA1000-001');
    raise exception 'Stale reference URL incorrectly authenticates another style';
  exception when check_violation then null; end;

  insert into public.releases(brand,model_name,colorway,style_code_sku,release_date,published,distinct_identity_verified_url)
  values ('Nike','Test Runner','warm-white','QA1000-002','2027-01-11',true,'https://www.nike.com/product/QA1000-002');
  insert into public.sneaker_catalog(brand,model,colorway,style_code,review_status)
  values ('Nike','Test Runner','warm-white','QA1000-002','pending');

  begin
    update public.sneaker_catalog set review_status='approved' where style_code='QA1000-002';
    raise exception 'Ambiguous pending catalog entry admitted without review';
  exception when check_violation then null; end;

  update public.sneaker_catalog set review_status='approved',distinct_identity_verified_url='https://www.nike.com/product/QA1000-002'
  where style_code='QA1000-002';
  if (select count(*) from public.sneaker_catalog where style_code in ('QA1000-001','QA1000-002') and review_status='approved')<>2 then
    raise exception 'Distinct verified variants were not both preserved';
  end if;

  begin
    update public.sneaker_catalog set style_code='QA1000001',distinct_identity_verified_url=null where style_code='QA1000-002';
    raise exception 'Identity update merged into normalized existing SKU';
  exception when unique_violation then null; end;

  begin
    insert into public.sneaker_catalog(brand,model,colorway,style_code,review_status)
    values ('Nike','Unknown model',null,'TBD','approved');
    raise exception 'Placeholder identity became approved';
  exception when check_violation then null; end;

  begin
    update public.releases set distinct_identity_verified_url='https://nike.com.example/product/QA1000-002'
     where style_code_sku='QA1000-002';
    raise exception 'Lookalike brand evidence accepted';
  exception when check_violation then null; end;

  -- Deliberately document the blocker before enabling the candidate against a
  -- batch importer: a normalized alias must be isolated, not roll back clean items.
  begin
    perform public.dropwatch_import_approved('[
      {"brand":"Nike","model_name":"Canary","colorway":"Blue","style_code_sku":"QA2000-009","release_date":"2027-01-15","source_url":"https://www.nike.com/product/QA2000-009","revision":1},
      {"brand":"Nike","model_name":"Test runner","colorway":"Warm White","style_code_sku":"QA1000001","release_date":"2027-01-10","source_url":"https://www.nike.com/product/QA1000-001","revision":2}
    ]');
    raise exception 'Mixed native batch did not quarantine the normalized alias as expected';
  exception when unique_violation then null; end;
  if exists(select 1 from public.releases where style_code_sku='QA2000-009') then
    raise exception 'Failed native import was only partially applied';
  end if;

  -- Editing non-identity fields and repeating trusted upserts are still safe.
  update public.releases set featured=true where style_code_sku='QA1000-002';
  select public.dropwatch_import_approved('[{"brand":"Nike","model_name":"Test Runner","colorway":"warm-white","style_code_sku":"QA1000-002","release_date":"2027-01-11","source_url":"https://www.nike.com/product/QA1000-002","revision":1}]')
    into expected;
  if expected<>1 or (select count(*) from public.releases where style_code_sku in ('QA1000-001','QA1000-002'))<>2 then
    raise exception 'Trusted exact upsert affected variant integrity';
  end if;
end;
$check$;

reset role;

do $check$
begin
  if has_function_privilege('anon','public.soldkicks_guard_public_footwear_identity()','execute')
    or has_function_privilege('authenticated','public.soldkicks_guard_public_footwear_identity()','execute')
    or has_table_privilege('anon','public.releases','insert')
    or has_table_privilege('authenticated','public.sneaker_catalog','update') then
    raise exception 'Identity migration expanded untrusted privileges';
  end if;
end;
$check$;
rollback;
