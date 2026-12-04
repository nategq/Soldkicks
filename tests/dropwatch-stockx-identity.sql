begin;
set local role service_role;
do $$
declare today date := (now() at time zone 'America/New_York')::date;
begin
  if exists(select 1 from public.dropwatch_claim_stockx_calls(today,31)) then raise exception 'Cap can exceed 30'; end if;
  if not exists(select 1 from public.dropwatch_claim_stockx_manual()) then raise exception 'Manual first slot failed'; end if;
  if not exists(select 1 from public.dropwatch_claim_stockx_manual()) then raise exception 'Manual second slot failed'; end if;
  if exists(select 1 from public.dropwatch_claim_stockx_manual()) then raise exception 'More than two requests in one day'; end if;
  insert into public.releases(brand,model_name,colorway,style_code_sku,release_date,published)
    values('Jordan','Fallback Fixture','Royal Blue','SX-111',current_date,true),
          ('Jordan','Fallback Fixture','Red','SX-222',current_date,true);
  insert into public.dropwatch_stockx_catalog(brand_key,style_key,model_key,product)
    values('jordan','STOCKX:id:1234abcd','fallback fixture','{"colorway":"Royal Blue","retail_price_cents":18000}');
  if public.dropwatch_enrich_stockx()<>1 then raise exception 'Expected unique fallback by colorway'; end if;
  if not exists(select 1 from public.releases where style_key='SX-111' and retail_price_cents=18000)
    or exists(select 1 from public.releases where style_key='SX-222' and retail_price_cents is not null) then
    raise exception 'Fallback incorrectly linked a different colorway';
  end if;
end;
$$;
rollback;
