begin;
set local role service_role;
do $$
declare s text;
begin
  insert into public.releases(brand,model_name,style_code_sku,release_date,published)
  values('New Balance','Letter style','UADWHTW',current_date+2,true);
  select target_sku into s from public.dropwatch_claim_stockx_exact(true,30);
  if s is distinct from 'UADWHTW' then raise exception 'Letter-only New Balance style skipped'; end if;
end;
$$;
rollback;
