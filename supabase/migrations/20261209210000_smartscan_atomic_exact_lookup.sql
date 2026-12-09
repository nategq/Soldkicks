begin;

-- Keep the existing admission budgets; combine admission and lookup in one
-- network round trip. A denied request must never read or return catalog data.
create function public.smartscan_admitted_exact_codes(p_client text, p_barcode text, p_styles text[])
returns jsonb
language plpgsql volatile security invoker set search_path = ''
as $$
begin
  if public.public_smartscan_admit(p_client,'lookup') is not true then
    return jsonb_build_object('admitted',false);
  end if;
  return jsonb_build_object('admitted',true,'rows',
    coalesce((select jsonb_agg(to_jsonb(exact_row) order by exact_row.id)
      from public.smartscan_exact_codes(p_barcode,p_styles) exact_row),'[]'::jsonb));
end
$$;
revoke execute on function public.smartscan_admitted_exact_codes(text,text,text[]) from public,anon,authenticated;
grant execute on function public.smartscan_admitted_exact_codes(text,text,text[]) to service_role;

commit;
