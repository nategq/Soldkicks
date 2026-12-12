-- DORMANT: manually review/apply only after the private Sandbox ledger on project uorfkmptxsgwdkezacyc.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('soldkicks.ordinary_sandbox_install_scope',true) IS DISTINCT FROM 'uorfkmptxsgwdkezacyc:ordinary_sandbox_v1'
 THEN RAISE EXCEPTION 'explicit exact Sandbox install scope required'; END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='soldkicks_ordinary_sandbox_runtime') THEN
   CREATE ROLE soldkicks_ordinary_sandbox_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
 END IF;
 IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='soldkicks_ordinary_sandbox_runtime'
            AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolreplication OR rolbypassrls))
 THEN RAISE EXCEPTION 'runtime role is not least privilege'; END IF;
END
$guard$;
GRANT soldkicks_ordinary_sandbox_runtime TO authenticator;
GRANT USAGE ON SCHEMA public TO soldkicks_ordinary_sandbox_runtime;

CREATE TABLE IF NOT EXISTS soldkicks_private.ordinary_marketplace_sandbox_allowed (
 actor_id uuid PRIMARY KEY,
 expires_at timestamptz NOT NULL
);
ALTER TABLE soldkicks_private.ordinary_marketplace_sandbox_allowed ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON soldkicks_private.ordinary_marketplace_sandbox_allowed
 FROM PUBLIC,anon,authenticated,service_role,soldkicks_ordinary_sandbox_runtime;

CREATE OR REPLACE FUNCTION public.ordinary_marketplace_sandbox_v1(
 p_operation text,p_actor uuid,p_account text DEFAULT NULL,p_request uuid DEFAULT NULL,
 p_nonce uuid DEFAULT NULL,p_expires bigint DEFAULT NULL,p_now bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path TO ''
AS $function$
DECLARE
 claims jsonb;
 now_ms bigint := pg_catalog.floor(extract(epoch from statement_timestamp())*1000)::bigint;
 current soldkicks_private.ordinary_marketplace_sandbox_enrollment%rowtype;
 touched uuid;
BEGIN
 -- PostgREST authenticates the token; its role, subject, audience and expiry are all bound to this purpose.
 claims := auth.jwt();
 IF claims->>'role' IS DISTINCT FROM 'soldkicks_ordinary_sandbox_runtime'
    OR claims->>'aud' IS DISTINCT FROM 'authenticated' OR claims->>'scope' IS DISTINCT FROM 'soldkicks_ordinary_sandbox'
    OR claims->>'sub' IS DISTINCT FROM p_actor::text OR p_actor IS NULL
    OR NOT EXISTS (SELECT 1 FROM soldkicks_private.ordinary_marketplace_sandbox_allowed a
                   WHERE a.actor_id=p_actor AND a.expires_at>statement_timestamp())
    OR NOT EXISTS (SELECT 1 FROM public.marketplace_profiles p WHERE p.id=p_actor
                   AND p.seller_verified IS NOT TRUE AND p.stripe_account_id IS NULL AND p.stripe_preview_account_id IS NULL)
    OR EXISTS (SELECT 1 FROM public.sneaker_listings l WHERE l.seller_id=p_actor AND l.is_official IS TRUE)
    OR public.marketplace_account_is_banned(p_actor) IS DISTINCT FROM false
    OR public.marketplace_user_trade_restricted(p_actor) IS DISTINCT FROM false
 THEN RETURN 'false'::jsonb; END IF;

 IF p_operation='eligible' THEN RETURN 'true'::jsonb; END IF;
 IF p_operation IN ('reserve','issue','consume','complete','status')
   AND (p_now IS NULL OR p_now<now_ms-60000 OR p_now>now_ms+60000)
 THEN RETURN 'false'::jsonb; END IF;
 IF p_operation='reserve' THEN
   INSERT INTO soldkicks_private.ordinary_marketplace_sandbox_enrollment(actor_id,created_at)
     VALUES (p_actor,p_now) ON CONFLICT(actor_id) DO UPDATE SET actor_id=excluded.actor_id
   RETURNING * INTO current;
   RETURN pg_catalog.jsonb_build_object('actor',current.actor_id,'requestId',current.request_id,
      'createdAt',current.created_at,'accountId',current.account_id);
 END IF;
 IF p_operation='status' THEN
   SELECT * INTO current FROM soldkicks_private.ordinary_marketplace_sandbox_enrollment r WHERE r.actor_id=p_actor;
   RETURN CASE WHEN NOT FOUND THEN '"not_started"'::jsonb
               WHEN current.readiness_checked_at>=now_ms-900000 THEN '"sandbox_verified"'::jsonb
               ELSE '"requirements_pending"'::jsonb END;
 END IF;
 IF p_account IS NULL OR p_account !~ '^acct_[A-Za-z0-9]{4,120}$' THEN RETURN 'false'::jsonb; END IF;
 CASE p_operation
 WHEN 'bind' THEN
   UPDATE soldkicks_private.ordinary_marketplace_sandbox_enrollment r SET account_id=p_account
   WHERE r.actor_id=p_actor AND r.request_id=p_request AND (r.account_id IS NULL OR r.account_id=p_account)
   RETURNING r.actor_id INTO touched;
 WHEN 'issue' THEN
   UPDATE soldkicks_private.ordinary_marketplace_sandbox_enrollment r
   SET state_nonce=p_nonce,state_expires_at=p_expires,state_consumed_at=NULL,readiness_checked_at=NULL
   WHERE r.actor_id=p_actor AND r.account_id=p_account AND p_nonce IS NOT NULL
     AND p_expires>now_ms AND p_expires<=now_ms+660000
   RETURNING r.actor_id INTO touched;
 WHEN 'consume' THEN
   UPDATE soldkicks_private.ordinary_marketplace_sandbox_enrollment r SET state_consumed_at=now_ms
   WHERE r.actor_id=p_actor AND r.account_id=p_account AND r.state_nonce=p_nonce AND r.state_expires_at=p_expires
     AND r.state_expires_at>now_ms AND r.state_consumed_at IS NULL
   RETURNING r.actor_id INTO touched;
 WHEN 'complete' THEN
   UPDATE soldkicks_private.ordinary_marketplace_sandbox_enrollment r SET readiness_checked_at=now_ms
   WHERE r.actor_id=p_actor AND r.account_id=p_account AND r.state_nonce=p_nonce
     AND r.state_consumed_at IS NOT NULL AND r.state_consumed_at<=now_ms
     AND r.state_expires_at>now_ms AND r.readiness_checked_at IS NULL
   RETURNING r.actor_id INTO touched;
 ELSE RETURN 'false'::jsonb;
 END CASE;
 RETURN pg_catalog.to_jsonb(touched IS NOT NULL);
END
$function$;

REVOKE ALL ON FUNCTION public.ordinary_marketplace_sandbox_v1(text,uuid,text,uuid,uuid,bigint,bigint)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ordinary_marketplace_sandbox_v1(text,uuid,text,uuid,uuid,bigint,bigint)
 TO soldkicks_ordinary_sandbox_runtime;
COMMIT;
