set lock_timeout='5s';

alter table public.ordinary_buy_now_orders
  add column beta_ship_to jsonb,
  add constraint ordinary_beta_ship_to_check check (
    beta_ship_to is null or coalesce((
      jsonb_typeof(beta_ship_to)='object' and octet_length(beta_ship_to::text)<=4096
      and btrim(beta_ship_to->>'name')<>''
      and btrim(beta_ship_to#>>'{address,line1}')<>''
      and btrim(beta_ship_to#>>'{address,city}')<>''
      and beta_ship_to#>>'{address,country}'='US'
      and beta_ship_to#>>'{address,state}' in (
        'AL','AK','AZ','AR','CA','CO','CT','DE','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
        'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NC','ND','OH','OK','OR','PA','RI','SC','SD',
        'TN','TX','UT','VT','VA','WA','WV','WI','WY')
      and beta_ship_to#>>'{address,postal_code}' ~ '^[0-9]{5}(-[0-9]{4})?$'
      and beta_ship_to#>>'{address,postal_code}' !~ '^(005[0-9]{2}|1[0-4][0-9]{3}|06390)(-[0-9]{4})?$'
    ),false)
  );

create function public.guard_ordinary_beta_ship_to() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if (old.beta_ship_to is not null or old.session_started_at is not null)
       and new.beta_ship_to is distinct from old.beta_ship_to then
      raise exception 'Ordinary checkout destination cannot be changed';
    end if;
    -- Preserve reconciliation of preexisting signed orders. Only a new
    -- live provider session (or newly set address) must use the beta pin.
    if new.livemode and new.session_started_at is not null
       and old.session_started_at is null and new.beta_ship_to is null then
      raise exception 'Ordinary live checkout requires a beta shipping address';
    end if;
  elsif new.livemode and new.session_started_at is not null and new.beta_ship_to is null then
    raise exception 'Ordinary live checkout requires a beta shipping address';
  end if;
  if new.beta_ship_to is not null and new.paid_at is not null and new.shipping is distinct from new.beta_ship_to then
    raise exception 'Ordinary fulfillment address must match the pinned destination';
  end if;
  return new;
end $$;
revoke all on function public.guard_ordinary_beta_ship_to() from public,anon,authenticated;
create trigger guard_ordinary_beta_ship_to
  before insert or update on public.ordinary_buy_now_orders
  for each row execute function public.guard_ordinary_beta_ship_to();

notify pgrst, 'reload schema';
