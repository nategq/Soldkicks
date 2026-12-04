begin;

do $$
declare table_name text;
begin
  foreach table_name in array array['marketplace_preview_allocations','marketplace_preview_transfer_attempts','marketplace_preview_transfer_receipts'] loop
    if has_table_privilege('anon','public.'||table_name,'SELECT')
        or has_table_privilege('authenticated','public.'||table_name,'INSERT')
        or has_table_privilege('authenticated','public.'||table_name,'SELECT')
        or has_table_privilege('service_role','public.'||table_name,'UPDATE')
        or has_table_privilege('service_role','public.'||table_name,'DELETE') then
      raise exception 'Unexpected access to sandbox table %', table_name;
    end if;
  end loop;
end $$;

set local role service_role;
insert into public.marketplace_preview_allocations (order_id, charge_id, platform_account, snapshot)
values ('ab1028aa-1234-4321-abcd-0123456789ab', 'ch_fixtureCharge', 'acct_fixturePlatform',
  '{"kind":"regular","grossCents":1000,"feeCents":70,"transfers":[{"role":"seller","destination":"acct_fixtureMerchant","amountCents":930}]}');
insert into public.marketplace_preview_transfer_attempts (order_id, role)
values ('ab1028aa-1234-4321-abcd-0123456789ab', 'seller');
insert into public.marketplace_preview_transfer_receipts (order_id, role, stripe_transfer_id)
values ('ab1028aa-1234-4321-abcd-0123456789ab', 'seller', 'tr_fixtureTransfer');

do $$ begin
  begin
    insert into public.marketplace_preview_allocations (order_id, charge_id, platform_account, snapshot)
    values ('ab1028aa-1234-4321-abcd-0123456789ac','ch_fixtureCharge','acct_fixturePlatform','{}');
    raise exception 'Charge was allocated twice';
  exception when unique_violation then null;
  end;
  begin
    insert into public.marketplace_preview_transfer_attempts (order_id, role)
    values ('ab1028aa-1234-4321-abcd-0123456789ab','seller');
    raise exception 'Seller leg was claimed twice';
  exception when unique_violation then null;
  end;
  begin
    insert into public.marketplace_preview_transfer_receipts (order_id, role, stripe_transfer_id)
    values ('ab1028aa-1234-4321-abcd-0123456789ab','seller','tr_fixtureOther');
    raise exception 'Seller leg was posted twice';
  exception when unique_violation then null;
  end;
  begin
    insert into public.marketplace_preview_transfer_receipts (order_id, role, stripe_transfer_id)
    values ('ab1028aa-1234-4321-abcd-0123456789ab','supplier','tr_fixtureOther');
    raise exception 'Untracked attempt could be posted';
  exception when foreign_key_violation then null;
  end;
end $$;

rollback;
