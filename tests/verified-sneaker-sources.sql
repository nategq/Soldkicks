-- Disposable or explicitly isolated Sandbox only; no suppliers are enrolled.
begin;
do $$
declare source uuid;
begin
  source:=public.set_official_supplier(null,'Synthetic source','',false,true);
  assert not soldkicks_fulfillment_private.source_is_verified(source);
  assert not has_table_privilege('authenticated','soldkicks_fulfillment_private.source_verifications','select');
  assert not has_table_privilege('service_role','soldkicks_fulfillment_private.source_verifications','insert');
  begin
    perform public.set_official_supplier(source,'Synthetic source','',true,true);
    raise check_violation using message='Supplier could be approved without evidence';
  exception when raise_exception then null;
  end;
  insert into soldkicks_fulfillment_private.source_verifications
  values(source,'Synthetic authentication record','Synthetic domestic U.S. fulfillment record',
    'Synthetic no-LLC/resale certificate requirement record','Synthetic licensed catalog rights',
    statement_timestamp(),statement_timestamp()+interval '30 days');
  assert soldkicks_fulfillment_private.source_is_verified(source);
  perform public.set_official_supplier(source,'Synthetic source','',true,true);
  assert (select approved from public.official_suppliers where id=source);
end $$;
rollback;
