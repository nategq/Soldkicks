-- Contact is separate from marketplace_profiles and never in its public projection.
begin;
create table public.soldkicks_storefront_contacts (
  seller_id uuid primary key references auth.users(id) on delete cascade,
  source text not null check (source in ('registered','business','soldkicks')),
  address text not null check (
    length(address) between 5 and 254 and
    address ~ '^[A-Za-z0-9!#$%&''*+_=^{}`|~-]+(\.[A-Za-z0-9!#$%&''*+_=^{}`|~-]+)*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,63}$'
  ),
  visible boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table public.soldkicks_storefront_contacts enable row level security;
revoke all on public.soldkicks_storefront_contacts from public, anon, authenticated, service_role;
grant select on public.soldkicks_storefront_contacts to service_role;

-- Return a usable alias only for its existing, unsuspended mailbox with evidence of
-- real inbound delivery to exactly that address. No sending or new claims.
create function public.soldkicks_eligible_storefront_mail(p_owner uuid)
returns text language sql stable security definer set search_path='' as $$
  select b.handle||'@soldkicks.com'
  from public.soldkicks_mailboxes b
  where b.user_id=p_owner and b.suspended_at is null
    and exists(select 1 from public.soldkicks_mail_messages m
      where m.user_id=p_owner and m.direction='inbound' and m.status='received'
        and m.recipient=b.handle||'@soldkicks.com' and m.provider_id is not null)
$$;
revoke all on function public.soldkicks_eligible_storefront_mail(uuid) from public, anon, authenticated;
grant execute on function public.soldkicks_eligible_storefront_mail(uuid) to service_role;

-- No public grants. Server derives p_owner from authenticated getUser(), not form data.
create function public.soldkicks_set_storefront_contact(
  p_owner uuid, p_action text, p_source text, p_address text, p_public_consent boolean
) returns boolean language plpgsql security definer set search_path='' as $$
declare
  v_email text;
  v_verified boolean;
  v_allowed_mail text;
begin
  if p_action='remove' then
    delete from public.soldkicks_storefront_contacts where seller_id=p_owner;
    return true;
  end if;
  if p_action='hide' then
    update public.soldkicks_storefront_contacts
      set visible=false, updated_at=now() where seller_id=p_owner;
    return true;
  end if;
  if p_action is distinct from 'publish' or p_public_consent is not true or
    p_source is null or p_source not in ('registered','business','soldkicks') then return false; end if;
  if not exists (select 1 from public.marketplace_profiles where id=p_owner and seller_verified is true) or
    public.marketplace_account_is_banned(p_owner) is distinct from false then return false; end if;

  -- Serialize registered-email publication against changes of the Auth row.
  select email, email_confirmed_at is not null into v_email,v_verified from auth.users where id=p_owner for share;
  if v_verified is distinct from true then return false; end if;
  if p_source='registered' and (v_email is null or p_address is distinct from v_email) then return false; end if;
  if p_source='soldkicks' then
    v_allowed_mail:=public.soldkicks_eligible_storefront_mail(p_owner);
    if v_allowed_mail is null or p_address is distinct from v_allowed_mail then return false; end if;
  end if;
  if p_source='business' and (p_address is null or lower(p_address) like '%@soldkicks.com' or lower(p_address)=lower(v_email)) then
    return false;
  end if;
  insert into public.soldkicks_storefront_contacts(seller_id, source, address, visible)
    values (p_owner,p_source,p_address,true)
    on conflict (seller_id) do update set source=excluded.source,address=excluded.address,visible=true,updated_at=now();
  return true;
end
$$;
revoke all on function public.soldkicks_set_storefront_contact(uuid,text,text,text,boolean) from public, anon, authenticated;
grant execute on function public.soldkicks_set_storefront_contact(uuid,text,text,text,boolean) to service_role;

-- Snapshot only. Does not query any Auth email on the public render path.
create function public.soldkicks_public_storefront_contact(p_seller uuid, p_mail_active boolean)
returns text language sql stable security definer set search_path='' as $$
  select c.address from public.soldkicks_storefront_contacts c
  join public.marketplace_profiles p on p.id=c.seller_id
  where c.seller_id=p_seller and c.visible is true and p.seller_verified is true
    and public.marketplace_account_is_banned(c.seller_id) is false
    and (c.source <> 'soldkicks' or (
      p_mail_active is true and c.address=public.soldkicks_eligible_storefront_mail(c.seller_id)
    ))
$$;
revoke all on function public.soldkicks_public_storefront_contact(uuid,boolean) from public, anon, authenticated;
grant execute on function public.soldkicks_public_storefront_contact(uuid,boolean) to service_role;

-- Clear stale permission rather than silently publishing a changed sign-in email.
create function public.soldkicks_revoke_changed_storefront_email()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  delete from public.soldkicks_storefront_contacts where seller_id=old.id and source='registered';
  return new;
end
$$;
revoke all on function public.soldkicks_revoke_changed_storefront_email() from public, anon, authenticated, service_role;
create trigger soldkicks_revoke_changed_storefront_email
after update of email,email_confirmed_at on auth.users for each row
when (old.email is distinct from new.email or (old.email_confirmed_at is not null and new.email_confirmed_at is null))
execute function public.soldkicks_revoke_changed_storefront_email();
commit;
