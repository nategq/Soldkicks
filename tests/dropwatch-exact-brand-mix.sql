-- Run after the mix migration in isolated Sandbox only. No provider jobs or requests.
begin;
do $verify$
declare
  b text;
  j bigint:=0;
  n bigint:=0;
  o bigint:=0;
  i integer;
begin
  for i in 0..29 loop
    select brand into b from unnest(array['jordan','nike','adidas']) as candidates(brand)
      order by public.dropwatch_brand_mix_score(brand,j+n+o,j,n,o) desc,brand limit 1;
    if b='jordan' then j:=j+1;
    elsif b='nike' then n:=n+1;
    else o:=o+1;
    end if;
  end loop;
  if j not between 11 and 12 or n not between 8 and 9 or o<>10 then
    raise exception 'Unexpected 30-slot mix: Jordan %, Nike %, others %',j,n,o;
  end if;
  if has_function_privilege('anon','public.dropwatch_brand_mix_score(text,bigint,bigint,bigint,bigint)','EXECUTE')
    or has_function_privilege('authenticated','public.dropwatch_claim_stockx_exact(boolean,integer)','EXECUTE')
    or not has_function_privilege('service_role','public.dropwatch_claim_stockx_exact(boolean,integer)','EXECUTE') then
    raise exception 'DropWatch RPC grants changed';
  end if;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,31))
    or exists(select 1 from public.dropwatch_claim_stockx_exact(true,0)) then
    raise exception 'Out-of-range quota unexpectedly claimed a slot';
  end if;
end
$verify$;
-- Constrain the Sandbox claim input to synthetic rows for this transaction.
insert into public.releases(brand,model_name,style_code_sku,release_date,status,published,featured,calendar_archive,source_url)
select brand,model,sku,(now() at time zone 'America/New_York')::date,state,true,true,true,source
from (values ('Jordan','Mix fixture Retro','MIX001','confirmed','https://www.nike.com/launch'),
             ('Nike','Mix fixture 2','MIX002','confirmed','https://www.nike.com/launch'),
             ('adidas','Mix fixture 3','MIX003','confirmed','https://www.adidas.com/us/release-dates'),
             ('New Balance','Mix fixture 4','MIX004','confirmed','https://www.newbalance.com/nb-launches/'),
             ('Jordan','Mix fixture OG','MIX005','confirmed','https://www.nike.com/launch'),
             ('Jordan','Mix fixture rumor','MIX006','rumored','https://www.nike.com/launch')) x(brand,model,sku,state,source);

create or replace function public.dropwatch_current_month_slots()
returns table(target_id uuid, slot_number integer)
language sql stable set search_path=''
as $fixture$
  select id,row_number() over(order by style_code_sku)::integer
  from public.releases where style_code_sku ~ '^MIX00[1-6]$'
$fixture$;

do $claim$
declare
  expected text[]:=array['MIX001','MIX003','MIX002','MIX005','MIX004'];
  sku text;
  i integer;
begin
  for i in 1..cardinality(expected) loop
    select target_sku into sku from public.dropwatch_claim_stockx_exact(true,30);
    if sku is distinct from expected[i] then
      raise exception 'Expected fixture % for claim %, got %',expected[i],i,sku;
    end if;
  end loop;
  if exists(select 1 from public.dropwatch_claim_stockx_exact(true,30)) then
    raise exception 'Rumor or duplicated retry was incorrectly selected';
  end if;
end
$claim$;
rollback;
