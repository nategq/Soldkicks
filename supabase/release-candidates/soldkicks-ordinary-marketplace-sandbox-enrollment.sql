-- Dormant Sandbox release candidate. Private ledger only; apply manually to the exact Sandbox after review.
-- Intentionally no PostgREST grants, profiles writes, payment tables, or auction-ledger access.
CREATE TABLE IF NOT EXISTS soldkicks_private.ordinary_marketplace_sandbox_enrollment (
 actor_id uuid PRIMARY KEY,
 request_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 created_at bigint NOT NULL,
 account_id text UNIQUE CHECK (account_id IS NULL OR account_id ~ '^acct_[A-Za-z0-9]{4,120}$'),
 state_nonce uuid UNIQUE,
 state_expires_at bigint,
 state_consumed_at bigint,
 readiness_checked_at bigint,
 CHECK ((state_nonce IS NULL)=(state_expires_at IS NULL)),
 CHECK (state_consumed_at IS NULL OR state_nonce IS NOT NULL)
);
ALTER TABLE soldkicks_private.ordinary_marketplace_sandbox_enrollment ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON soldkicks_private.ordinary_marketplace_sandbox_enrollment FROM PUBLIC,anon,authenticated,service_role;
