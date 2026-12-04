-- Isolated development database only; synthetic keys; all changes roll back.
begin;
do $$
declare
  v_key text;
  i integer;
begin
  if has_function_privilege('anon','public.soldkicks_reserve_marketplace_notice(text)','execute') or
     has_function_privilege('authenticated','public.soldkicks_reserve_marketplace_notice(text)','execute') or
     has_table_privilege('authenticated','public.soldkicks_marketplace_notice_ledger','select') then
    raise exception 'notification tables or reservation publicly accessible';
  end if;
  for i in 1..20 loop
    v_key:=lpad(to_hex(i),64,'0');
    if public.soldkicks_reserve_marketplace_notice(v_key)<>'reserved' then
      raise exception 'unexpected early cap at %',i;
    end if;
  end loop;
  if public.soldkicks_reserve_marketplace_notice(lpad(to_hex(21),64,'0'))<>'limited' then
    raise exception 'daily cap exceeded';
  end if;
  v_key:=lpad(to_hex(1),64,'0');
  if public.soldkicks_reserve_marketplace_notice(v_key)<>'reserved' then
    raise exception 'existing idempotent retry lost under cap';
  end if;
  update public.soldkicks_marketplace_notice_ledger set accepted_at=clock_timestamp() where notice_key=v_key;
  if public.soldkicks_reserve_marketplace_notice(v_key)<>'sent' then
    raise exception 'already accepted notice can be resent';
  end if;
  v_key:=lpad(to_hex(2),64,'0');
  update public.soldkicks_marketplace_notice_ledger set first_reserved_at=clock_timestamp()-interval '21 hours' where notice_key=v_key;
  if public.soldkicks_reserve_marketplace_notice(v_key)<>'expired' then
    raise exception 'ambiguous expired delivery can be resent';
  end if;
end
$$;
rollback;
