-- Dormant: Sandbox only. Never writes sneaker_listings, marketplace_profiles, auctions, orders or payments.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('soldkicks.ordinary_sandbox_install_scope',true) IS DISTINCT FROM 'uorfkmptxsgwdkezacyc:ordinary_sandbox_v1'
 THEN RAISE EXCEPTION 'explicit exact Sandbox install scope required'; END IF;
END
$guard$;
CREATE TABLE IF NOT EXISTS soldkicks_private.ordinary_marketplace_sandbox_publication (
 actor_id uuid PRIMARY KEY REFERENCES soldkicks_private.ordinary_marketplace_sandbox_enrollment(actor_id),
 id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 item jsonb NOT NULL,
 published_at timestamptz NOT NULL DEFAULT statement_timestamp()
);
ALTER TABLE soldkicks_private.ordinary_marketplace_sandbox_publication ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON soldkicks_private.ordinary_marketplace_sandbox_publication
 FROM PUBLIC,anon,authenticated,service_role,soldkicks_ordinary_sandbox_runtime;

CREATE OR REPLACE FUNCTION public.ordinary_marketplace_sandbox_publish_v1(
 p_operation text,p_actor uuid,p_item jsonb DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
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
 observed := public.ordinary_marketplace_sandbox_v1('status',p_actor,p_now=>now_ms);
 IF observed IS DISTINCT FROM '"sandbox_verified"'::jsonb THEN
   RETURN pg_catalog.jsonb_build_object('state','verification_required'); END IF;
 IF p_operation NOT IN ('list','publish') OR p_operation IS NULL THEN
   RETURN pg_catalog.jsonb_build_object('state','invalid_listing'); END IF;
 IF p_operation='list' THEN
   SELECT * INTO record FROM soldkicks_private.ordinary_marketplace_sandbox_publication WHERE actor_id=p_actor;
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
   VALUES(p_actor,candidate) ON CONFLICT(actor_id) DO NOTHING;
   SELECT * INTO record FROM soldkicks_private.ordinary_marketplace_sandbox_publication WHERE actor_id=p_actor;
   IF record.item IS DISTINCT FROM candidate THEN RETURN pg_catalog.jsonb_build_object('state','fixture_already_published'); END IF;
 END IF;
 RETURN pg_catalog.jsonb_build_object('state','sandbox_published','listing',
   pg_catalog.jsonb_build_object('id',record.id,'brand',candidate->'brand','model_name',candidate->'model_name',
     'price_cents',candidate->'price_cents','us_size',candidate->'us_size','size_system',candidate->'size_system',
     'photo_count',total,'listing_type','buy_now','checkout_available',false));
END
$function$;
REVOKE ALL ON FUNCTION public.ordinary_marketplace_sandbox_publish_v1(text,uuid,jsonb)
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ordinary_marketplace_sandbox_publish_v1(text,uuid,jsonb)
 TO soldkicks_ordinary_sandbox_runtime;
COMMIT;
