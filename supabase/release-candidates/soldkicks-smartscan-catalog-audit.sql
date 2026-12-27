-- Phase 11 G3 release candidate. NOT APPLIED by this change.
-- Apply manually to the explicitly selected project, then verify grants with
-- scripts/smartscan-production-readonly-audit.sql before relying on it.
-- Until this exists, admin actions log audit failures and locked-entry
-- mutations fail closed (see writeCatalogAudit in src/app/admin/catalog/page.tsx).
begin;
set local lock_timeout='5s';

create table if not exists public.smartscan_catalog_audit (
  id uuid primary key default gen_random_uuid(),
  catalog_id uuid,
  actor_id uuid not null,
  action text not null check (char_length(btrim(action)) between 1 and 64),
  before jsonb,
  after jsonb,
  reason text check (char_length(reason) <= 400),
  created_at timestamptz not null default now()
);
create index if not exists smartscan_catalog_audit_catalog_idx
  on public.smartscan_catalog_audit (catalog_id, created_at desc);
alter table public.smartscan_catalog_audit enable row level security;
revoke all on public.smartscan_catalog_audit from public, anon, authenticated;
grant select, insert on public.smartscan_catalog_audit to service_role;
-- Append-only for the service role as well: no update/delete grant above.

-- Private admin registry for future RPC-internal checks (crowd admin-lock,
-- reviewed-UPC). Deliberately NOT wired into those RPCs yet: seed this table
-- with the pinned production admin UUID first and verify, otherwise wiring it
-- would lock the real admin out. App-layer pinned-admin checks remain the
-- enforcement point until then.
create schema if not exists soldkicks_private;
revoke all on schema soldkicks_private from public, anon, authenticated;
create table if not exists soldkicks_private.soldkicks_admins (
  user_id uuid primary key,
  note text check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);
alter table soldkicks_private.soldkicks_admins enable row level security;
revoke all on soldkicks_private.soldkicks_admins from public, anon, authenticated;
grant select on soldkicks_private.soldkicks_admins to service_role;

create or replace function soldkicks_private.is_soldkicks_admin(p_user uuid)
returns boolean language sql stable security definer set search_path='' as $f$
  select p_user is not null and exists(
    select 1 from soldkicks_private.soldkicks_admins a where a.user_id=p_user)
$f$;
revoke all on function soldkicks_private.is_soldkicks_admin(uuid) from public, anon, authenticated;
grant execute on function soldkicks_private.is_soldkicks_admin(uuid) to service_role;

commit;
