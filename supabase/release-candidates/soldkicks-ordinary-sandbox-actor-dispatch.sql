-- Dormant alternative. Uses native verified user sessions; keeps legacy behavior for standalone #175.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('soldkicks.ordinary_sandbox_install_scope',true) IS DISTINCT FROM 'uorfkmptxsgwdkezacyc:ordinary_sandbox_v1'
 THEN RAISE EXCEPTION 'explicit exact Sandbox install scope required'; END IF;
END
$guard$;
CREATE OR REPLACE FUNCTION soldkicks_private.ordinary_marketplace_sandbox_apply_v1(
 p_operation text,p_actor uuid,p_account text DEFAULT NULL,p_request uuid DEFAULT NULL,
 p_nonce uuid DEFAULT NULL,p_expires bigint DEFAULT NULL,p_now bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
 now_ms bigint := pg_catalog.floor(extract(epoch from statement_timestamp())*1000)::bigint;
 current soldkicks_private.ordinary_marketplace_sandbox_enrollment%rowtype;
 touched uuid;
BEGIN
 IF p_actor IS NULL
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

ALTER TABLE soldkicks_private.ordinary_marketplace_sandbox_publication
 ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK (revision>=1),
 ADD COLUMN IF NOT EXISTS removed_at timestamptz;
CREATE OR REPLACE FUNCTION soldkicks_private.ordinary_marketplace_sandbox_publish_apply_v1(
 p_operation text,p_actor uuid,p_item jsonb DEFAULT NULL,p_id uuid DEFAULT NULL,p_revision integer DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path TO ''
AS $function$
DECLARE
 record soldkicks_private.ordinary_marketplace_sandbox_publication%rowtype;
 observed jsonb;
 candidate jsonb;
 total int;
 now_ms bigint := pg_catalog.floor(extract(epoch from statement_timestamp())*1000)::bigint;
BEGIN
 -- Reuse the existing actor/role/approval/bans/canonical-profile checks and fresh provider readiness.
 observed := soldkicks_private.ordinary_marketplace_sandbox_apply_v1('status',p_actor,p_now=>now_ms);
 IF observed IS DISTINCT FROM '"sandbox_verified"'::jsonb THEN
   RETURN pg_catalog.jsonb_build_object('state','verification_required'); END IF;
 IF p_operation NOT IN ('list','publish','edit','remove') OR p_operation IS NULL THEN
   RETURN pg_catalog.jsonb_build_object('state','invalid_listing'); END IF;
 IF p_operation<>'list' THEN
   PERFORM 1 FROM soldkicks_private.ordinary_marketplace_sandbox_enrollment WHERE actor_id=p_actor FOR UPDATE;
   SELECT * INTO record FROM soldkicks_private.ordinary_marketplace_sandbox_publication WHERE actor_id=p_actor;
 END IF;
 IF p_operation IN ('edit','remove') AND (record.id IS DISTINCT FROM p_id OR
    record.revision IS DISTINCT FROM p_revision OR record.id IS NULL OR record.removed_at IS NOT NULL) THEN
   RETURN pg_catalog.jsonb_build_object('state','fixture_conflict'); END IF;
 IF p_operation='remove' THEN
   UPDATE soldkicks_private.ordinary_marketplace_sandbox_publication SET removed_at=statement_timestamp(),revision=revision+1
    WHERE actor_id=p_actor;
   RETURN pg_catalog.jsonb_build_object('state','sandbox_removed'); END IF;
 IF p_operation='list' THEN
   SELECT * INTO record FROM soldkicks_private.ordinary_marketplace_sandbox_publication WHERE actor_id=p_actor AND removed_at IS NULL;
   IF NOT FOUND THEN RETURN pg_catalog.jsonb_build_object('state','not_started'); END IF;
   candidate := record.item;
 ELSE
   candidate := p_item;
   IF candidate IS NULL OR pg_catalog.jsonb_typeof(candidate) IS DISTINCT FROM 'object'
      OR pg_catalog.octet_length(candidate::text)>3400
   THEN RETURN pg_catalog.jsonb_build_object('state','invalid_listing'); END IF;
   IF (SELECT pg_catalog.array_agg(k ORDER BY k) FROM pg_catalog.jsonb_object_keys(candidate) AS k)
      IS DISTINCT FROM ARRAY['authenticity_attested','box_status','brand','condition','footwear_sizing','main_color',
      'model_name','photos','price_cents','size_system','us_size']::text[]
   THEN RETURN pg_catalog.jsonb_build_object('state','invalid_listing'); END IF;
   IF candidate->'authenticity_attested' IS DISTINCT FROM 'true'::jsonb
      OR pg_catalog.jsonb_typeof(candidate->'photos') IS DISTINCT FROM 'array'
      OR pg_catalog.jsonb_typeof(candidate->'price_cents') IS DISTINCT FROM 'number'
      OR pg_catalog.jsonb_typeof(candidate->'us_size') IS DISTINCT FROM 'number'
      OR pg_catalog.jsonb_typeof(candidate->'brand') IS DISTINCT FROM 'string'
      OR pg_catalog.jsonb_typeof(candidate->'model_name') IS DISTINCT FROM 'string'
   THEN RETURN pg_catalog.jsonb_build_object('state','invalid_listing'); END IF;
   IF pg_catalog.length(pg_catalog.btrim(candidate->>'brand')) NOT BETWEEN 1 AND 64
      OR pg_catalog.length(pg_catalog.btrim(candidate->>'model_name')) NOT BETWEEN 1 AND 100
      OR candidate->>'brand' ~ '[[:cntrl:]]' OR candidate->>'model_name' ~ '[[:cntrl:]]'
      OR candidate->>'price_cents' !~ '^[0-9]{3,7}$'
      OR (candidate->>'price_cents')::numeric NOT BETWEEN 500 AND 1000000
      OR (candidate->>'us_size')::numeric NOT BETWEEN 4 AND 51
      OR pg_catalog.mod((candidate->>'us_size')::numeric*2,1)<>0
      OR COALESCE(candidate->>'main_color','') NOT IN ('Black','White','Gray','Brown','Beige','Red','Orange','Yellow','Green','Blue','Purple','Pink','Metallic','Multicolor','Other')
      OR COALESCE(candidate->>'condition','') NOT IN ('Deadstock','VNDS','Pre-Owned')
      OR COALESCE(candidate->>'box_status','') NOT IN ('Not specified','OG All','Replacement Box','No Box')
      OR COALESCE(candidate->>'footwear_sizing','') NOT IN ('mens','womens')
      OR COALESCE(candidate->>'size_system','') NOT IN ('US','EU')
      OR (candidate->>'size_system'='US' AND (candidate->>'us_size')::numeric NOT BETWEEN 4 AND 16)
      OR (candidate->>'size_system'='EU' AND (candidate->>'us_size')::numeric NOT BETWEEN 36 AND 51)
      OR pg_catalog.jsonb_array_length(candidate->'photos') NOT BETWEEN 1 AND 8
   THEN RETURN pg_catalog.jsonb_build_object('state','invalid_listing'); END IF;
 END IF;

 -- No public bucket/URL and no temporary, mismatched or cross-owner storage keys.
 SELECT pg_catalog.count(DISTINCT p.name) INTO total FROM pg_catalog.jsonb_array_elements_text(candidate->'photos') AS p(name)
 JOIN storage.objects o ON o.name=p.name AND o.bucket_id='ordinary-seller-fixtures' AND o.owner_id=p_actor::text
 JOIN storage.buckets b ON b.id=o.bucket_id AND b.public IS FALSE
 WHERE p.name ~ ('^'||p_actor::text||'/[A-Za-z0-9_-]{1,118}\.(jpg|png|webp)$')
   AND o.archived_at IS NULL AND o.is_delete_marker IS NOT TRUE
   AND ((p.name LIKE '%.jpg' AND o.metadata->>'mimetype'='image/jpeg')
     OR (p.name LIKE '%.png' AND o.metadata->>'mimetype'='image/png')
     OR (p.name LIKE '%.webp' AND o.metadata->>'mimetype'='image/webp'));
 IF total<>pg_catalog.jsonb_array_length(candidate->'photos') THEN
   RETURN pg_catalog.jsonb_build_object('state','photo_unverified'); END IF;
 IF p_operation='publish' THEN
   INSERT INTO soldkicks_private.ordinary_marketplace_sandbox_publication(actor_id,item)
   VALUES(p_actor,candidate) ON CONFLICT(actor_id) DO UPDATE SET item=excluded.item,removed_at=NULL,
     revision=ordinary_marketplace_sandbox_publication.revision+1,published_at=statement_timestamp()
     WHERE ordinary_marketplace_sandbox_publication.removed_at IS NOT NULL;
   SELECT * INTO record FROM soldkicks_private.ordinary_marketplace_sandbox_publication WHERE actor_id=p_actor;
   IF record.item IS DISTINCT FROM candidate THEN RETURN pg_catalog.jsonb_build_object('state','fixture_already_published'); END IF;
 ELSIF p_operation='edit' THEN
   UPDATE soldkicks_private.ordinary_marketplace_sandbox_publication SET item=candidate,revision=revision+1
    WHERE actor_id=p_actor RETURNING * INTO record;
 END IF;
 RETURN pg_catalog.jsonb_build_object('state','sandbox_published','listing',
   pg_catalog.jsonb_build_object('id',record.id,'brand',candidate->'brand','model_name',candidate->'model_name',
     'price_cents',candidate->'price_cents','us_size',candidate->'us_size','size_system',candidate->'size_system',
     'photo_count',total,'fixture',candidate,'revision',record.revision,'listing_type','buy_now','checkout_available',false));
END
$function$;
REVOKE ALL ON FUNCTION soldkicks_private.ordinary_marketplace_sandbox_apply_v1(text,uuid,text,uuid,uuid,bigint,bigint),
 soldkicks_private.ordinary_marketplace_sandbox_publish_apply_v1(text,uuid,jsonb,uuid,integer) FROM PUBLIC,anon,authenticated,service_role,soldkicks_ordinary_sandbox_runtime;

-- Retain the pre-existing, separately credentialed Sandbox transport's checks without impersonating it.
CREATE OR REPLACE FUNCTION public.ordinary_marketplace_sandbox_v1(
 p_operation text,p_actor uuid,p_account text DEFAULT NULL,p_request uuid DEFAULT NULL,
 p_nonce uuid DEFAULT NULL,p_expires bigint DEFAULT NULL,p_now bigint DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE claims jsonb := auth.jwt();
BEGIN
 IF claims->>'role' IS DISTINCT FROM 'soldkicks_ordinary_sandbox_runtime' OR claims->>'aud' IS DISTINCT FROM 'authenticated'
    OR claims->>'scope' IS DISTINCT FROM 'soldkicks_ordinary_sandbox' OR claims->>'sub' IS DISTINCT FROM p_actor::text
    OR p_actor IS NULL THEN RETURN 'false'::jsonb; END IF;
 IF EXISTS (SELECT 1 FROM soldkicks_private.ordinary_sandbox_actor_proof_release
            WHERE actor_id=p_actor) THEN RETURN 'false'::jsonb; END IF;
 RETURN soldkicks_private.ordinary_marketplace_sandbox_apply_v1(p_operation,p_actor,p_account,p_request,p_nonce,p_expires,p_now);
END
$function$;
CREATE OR REPLACE FUNCTION public.ordinary_marketplace_sandbox_publish_v1(
 p_operation text,p_actor uuid,p_item jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE claims jsonb := auth.jwt();
BEGIN
 IF claims->>'role' IS DISTINCT FROM 'soldkicks_ordinary_sandbox_runtime' OR claims->>'aud' IS DISTINCT FROM 'authenticated'
    OR claims->>'scope' IS DISTINCT FROM 'soldkicks_ordinary_sandbox' OR claims->>'sub' IS DISTINCT FROM p_actor::text
    OR p_actor IS NULL OR EXISTS (SELECT 1 FROM soldkicks_private.ordinary_sandbox_actor_proof_release
        WHERE actor_id=p_actor)
 THEN RETURN pg_catalog.jsonb_build_object('state','verification_required'); END IF;
 RETURN soldkicks_private.ordinary_marketplace_sandbox_publish_apply_v1(p_operation,p_actor,p_item)
    #- ARRAY['listing','fixture'] #- ARRAY['listing','revision'];
END
$function$;
REVOKE ALL ON FUNCTION public.ordinary_marketplace_sandbox_v1(text,uuid,text,uuid,uuid,bigint,bigint),
 public.ordinary_marketplace_sandbox_publish_v1(text,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ordinary_marketplace_sandbox_v1(text,uuid,text,uuid,uuid,bigint,bigint),
 public.ordinary_marketplace_sandbox_publish_v1(text,uuid,jsonb) TO soldkicks_ordinary_sandbox_runtime;

CREATE INDEX IF NOT EXISTS ordinary_sandbox_actor_proof_expiry
 ON soldkicks_private.ordinary_sandbox_actor_proof_nonce(expires_at);
CREATE OR REPLACE FUNCTION public.ordinary_sandbox_actor_dispatch_v1(
 p_actor uuid,p_origin text,p_attestation text,p_method text,p_operation text,p_expires bigint,p_nonce uuid,p_body text,p_signature text
) RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE
 args jsonb;
 keys text[];
 expected text[];
BEGIN
 IF NOT soldkicks_private.consume_ordinary_sandbox_actor_proof(
   p_actor,p_origin,p_attestation,p_method,p_operation,p_expires,p_nonce,p_body,p_signature
 ) THEN RETURN 'false'::jsonb; END IF;
 args := p_body::jsonb;
 SELECT coalesce(array_agg(k ORDER BY k),ARRAY[]::text[]) INTO keys FROM jsonb_object_keys(args) AS k;
 expected := CASE p_operation
   WHEN 'eligible' THEN ARRAY[]::text[] WHEN 'list' THEN ARRAY[]::text[]
   WHEN 'status' THEN ARRAY['p_now'] WHEN 'reserve' THEN ARRAY['p_now']
   WHEN 'bind' THEN ARRAY['p_account','p_request'] WHEN 'publish' THEN ARRAY['p_item']
   WHEN 'edit' THEN ARRAY['p_id','p_item','p_revision'] WHEN 'remove' THEN ARRAY['p_id','p_revision']
   WHEN 'issue' THEN ARRAY['p_account','p_expires','p_nonce','p_now'] WHEN 'consume' THEN ARRAY['p_account','p_expires','p_nonce','p_now']
   WHEN 'complete' THEN ARRAY['p_account','p_nonce','p_now'] ELSE NULL END;
 IF expected IS NULL OR keys IS DISTINCT FROM expected THEN RETURN 'false'::jsonb; END IF;
 -- Cleanup is limited and only possible after authenticating a fresh proof.
 DELETE FROM soldkicks_private.ordinary_sandbox_actor_proof_nonce n
 WHERE (n.actor_id,n.nonce) IN (
   SELECT a.actor_id,a.nonce FROM soldkicks_private.ordinary_sandbox_actor_proof_nonce a
    WHERE a.expires_at<statement_timestamp()-interval '2 minutes' ORDER BY a.expires_at LIMIT 30
 );
 IF p_operation IN ('list','publish','edit','remove') THEN
   RETURN soldkicks_private.ordinary_marketplace_sandbox_publish_apply_v1(p_operation,p_actor,args->'p_item',(args->>'p_id')::uuid,(args->>'p_revision')::integer);
 END IF;
 RETURN soldkicks_private.ordinary_marketplace_sandbox_apply_v1(
   p_operation,p_actor,args->>'p_account',(args->>'p_request')::uuid,(args->>'p_nonce')::uuid,
   (args->>'p_expires')::bigint,(args->>'p_now')::bigint
 );
END
$function$;
REVOKE ALL ON FUNCTION public.ordinary_sandbox_actor_dispatch_v1(uuid,text,text,text,text,bigint,uuid,text,text)
 FROM PUBLIC,anon,authenticated,service_role,soldkicks_ordinary_sandbox_runtime;
GRANT EXECUTE ON FUNCTION public.ordinary_sandbox_actor_dispatch_v1(uuid,text,text,text,text,bigint,uuid,text,text)
 TO authenticated;
COMMIT;
