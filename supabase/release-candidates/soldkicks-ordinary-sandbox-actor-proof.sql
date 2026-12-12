-- Unwired deliberately: future operation dispatcher must consume proof and mutate only its dedicated Sandbox ledger in one transaction.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('soldkicks.ordinary_sandbox_install_scope',true) IS DISTINCT FROM 'uorfkmptxsgwdkezacyc:ordinary_sandbox_v1'
 THEN RAISE EXCEPTION 'explicit exact Sandbox install scope required'; END IF;
END
$guard$;
CREATE TABLE IF NOT EXISTS soldkicks_private.ordinary_sandbox_actor_proof_release (
 actor_id uuid PRIMARY KEY REFERENCES soldkicks_private.ordinary_marketplace_sandbox_allowed(actor_id),
 origin text NOT NULL CHECK(origin ~ '^https://soldkicks-[a-z0-9]{8,12}-extra-a4a9\.vercel\.app$'),
 attestation text NOT NULL CHECK(attestation ~ '^[a-f0-9]{40}$'),
 expires_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS soldkicks_private.ordinary_sandbox_actor_proof_nonce (
 actor_id uuid NOT NULL,
 nonce uuid NOT NULL,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY (actor_id,nonce)
);
ALTER TABLE soldkicks_private.ordinary_sandbox_actor_proof_release ENABLE ROW LEVEL SECURITY;
ALTER TABLE soldkicks_private.ordinary_sandbox_actor_proof_nonce ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON soldkicks_private.ordinary_sandbox_actor_proof_release,
 soldkicks_private.ordinary_sandbox_actor_proof_nonce FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION soldkicks_private.consume_ordinary_sandbox_actor_proof(
 p_actor uuid,p_origin text,p_attestation text,p_method text,p_operation text,p_expires bigint,p_nonce uuid,p_body text,p_signature text
) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
 claims jsonb := auth.jwt();
 session_id text := claims->>'session_id';
 at_sec bigint := floor(extract(epoch from statement_timestamp()))::bigint;
 expected bytea;
 signature bytea;
 secret text;
 mismatch int := 0;
BEGIN
 IF p_actor IS NULL OR p_nonce IS NULL OR p_expires IS NULL OR p_body IS NULL OR
    p_signature IS NULL OR p_signature !~ '^[a-f0-9]{64}$' OR octet_length(p_body)>3600 OR
    p_expires<=at_sec OR p_expires>at_sec+30 OR
    claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->>'aud' IS DISTINCT FROM 'authenticated' OR
    claims->>'iss' IS DISTINCT FROM 'https://uorfkmptxsgwdkezacyc.supabase.co/auth/v1' OR
    claims->>'is_anonymous' IS DISTINCT FROM 'false' OR claims->>'sub' IS DISTINCT FROM p_actor::text OR
    session_id IS NULL OR session_id !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$' OR
    NOT EXISTS (SELECT 1 FROM soldkicks_private.ordinary_sandbox_actor_proof_release a
      JOIN soldkicks_private.ordinary_marketplace_sandbox_allowed b ON b.actor_id=a.actor_id
      WHERE a.actor_id=p_actor AND a.origin=p_origin AND a.attestation=p_attestation
        AND a.expires_at>statement_timestamp() AND b.expires_at>statement_timestamp()) OR
    (CASE p_operation WHEN 'eligible' THEN CASE WHEN p_method IN ('GET','POST') THEN p_method END WHEN 'status' THEN 'GET' WHEN 'list' THEN 'GET'
      WHEN 'consume' THEN 'GET' WHEN 'complete' THEN 'GET' WHEN 'reserve' THEN 'POST'
      WHEN 'bind' THEN 'POST' WHEN 'issue' THEN 'POST' WHEN 'publish' THEN 'POST' WHEN 'edit' THEN 'POST' WHEN 'remove' THEN 'POST'
      ELSE NULL END) IS DISTINCT FROM p_method OR p_method IS NULL
 THEN RETURN false; END IF;
 SELECT decrypted_secret INTO STRICT secret FROM vault.decrypted_secrets WHERE name='soldkicks_ordinary_actor_hmac_v1';
 IF secret IS NULL OR secret !~ '^[-_a-zA-Z0-9]{43,128}$' THEN RETURN false; END IF;
 expected := extensions.hmac(convert_to(concat_ws(E'\n','soldkicks.ordinary-sandbox.actor-proof.v1',
   p_origin,p_attestation,p_actor::text,session_id,p_method,p_operation,p_expires::text,p_nonce::text,p_body),'UTF8'),
   convert_to(secret,'UTF8'),'sha256');
 signature := decode(p_signature,'hex');
 FOR i IN 0..31 LOOP mismatch := mismatch | (get_byte(expected,i) # get_byte(signature,i)); END LOOP;
 IF mismatch<>0 OR pg_catalog.jsonb_typeof(p_body::jsonb) IS DISTINCT FROM 'object' THEN RETURN false; END IF;
 INSERT INTO soldkicks_private.ordinary_sandbox_actor_proof_nonce(actor_id,nonce,expires_at)
 VALUES(p_actor,p_nonce,to_timestamp(p_expires)) ON CONFLICT DO NOTHING;
 RETURN FOUND;
EXCEPTION WHEN no_data_found OR too_many_rows OR invalid_text_representation THEN RETURN false;
END
$function$;
REVOKE ALL ON FUNCTION soldkicks_private.consume_ordinary_sandbox_actor_proof(uuid,text,text,text,text,bigint,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
