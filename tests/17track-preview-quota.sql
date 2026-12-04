begin;
do $$
declare
  k text := repeat('a',64);
begin
  if public.track17_preview_claim_free_permit(k, repeat('b',64)) then
    raise exception 'unverified quota must fail closed';
  end if;
  insert into public.track17_preview_free_verification values (true,k,200,now() + interval '1 hour');
  if public.track17_preview_claim_free_permit(repeat('c',64), repeat('b',64)) then
    raise exception 'unexpected credential permitted';
  end if;
  for i in 1..200 loop
    if not public.track17_preview_claim_free_permit(k, lpad(to_hex(i),64,'0')) then
      raise exception 'verified free permit % unexpectedly denied', i;
    end if;
    if public.track17_preview_claim_free_permit(k, lpad(to_hex(i),64,'0')) then
      raise exception 'duplicate tracking permit granted';
    end if;
  end loop;
  if public.track17_preview_claim_free_permit(k, repeat('d',64)) then
    raise exception '201st track permitted';
  end if;
  if has_function_privilege('anon','public.track17_preview_claim_free_permit(text,text)','execute') or
     has_function_privilege('authenticated','public.track17_preview_claim_free_permit(text,text)','execute') then
    raise exception 'function exposed';
  end if;
end;
$$;
rollback;
