-- Candidate only: isolated ordinary Sandbox fixture images, never a public bucket.
BEGIN;
DO $guard$
BEGIN
 IF current_setting('soldkicks.ordinary_sandbox_install_scope',true) IS DISTINCT FROM 'uorfkmptxsgwdkezacyc:ordinary_sandbox_v1'
 THEN RAISE EXCEPTION 'explicit exact Sandbox install scope required'; END IF;
 IF EXISTS (SELECT 1 FROM storage.buckets WHERE id='ordinary-seller-fixtures')
 THEN RAISE EXCEPTION 'existing fixture bucket requires review'; END IF;
END
$guard$;
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
 VALUES('ordinary-seller-fixtures','ordinary-seller-fixtures',false,1048576,ARRAY['image/jpeg','image/png','image/webp']);
CREATE FUNCTION public.ordinary_sandbox_fixture_photo_allowed_v1(p_bucket text,p_key text,p_owner text)
 RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
DECLARE claims jsonb:=auth.jwt(); actor uuid;
BEGIN
 IF p_bucket IS DISTINCT FROM 'ordinary-seller-fixtures' OR p_owner IS NULL OR p_key IS NULL
  OR claims->>'iss' IS DISTINCT FROM 'https://uorfkmptxsgwdkezacyc.supabase.co/auth/v1'
  OR claims->>'role' IS DISTINCT FROM 'authenticated' OR claims->>'aud' IS DISTINCT FROM 'authenticated'
  OR claims->>'is_anonymous' IS DISTINCT FROM 'false' OR claims->>'sub' IS DISTINCT FROM p_owner
  OR p_owner !~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
  OR p_key !~ ('^'||p_owner||'/photo-[1-8][.](jpg|png|webp)$') THEN RETURN false; END IF;
 actor:=p_owner::uuid;
 RETURN EXISTS (SELECT 1 FROM auth.users u
   JOIN soldkicks_private.ordinary_sandbox_actor_proof_release r ON r.actor_id=u.id
   WHERE u.id=actor AND u.email_confirmed_at IS NOT NULL AND r.expires_at>statement_timestamp())
  AND soldkicks_private.ordinary_marketplace_sandbox_apply_v1('status',actor,p_now=>pg_catalog.floor(extract(epoch from statement_timestamp())*1000)::bigint)
    IS NOT DISTINCT FROM '"sandbox_verified"'::jsonb;
END
$function$;
REVOKE ALL ON FUNCTION public.ordinary_sandbox_fixture_photo_allowed_v1(text,text,text) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.ordinary_sandbox_fixture_photo_allowed_v1(text,text,text) TO authenticated;
-- A project's unrelated permissive policies cannot grant access to this private bucket.
CREATE POLICY ordinary_fixture_authenticated_select_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO authenticated
 USING (bucket_id<>'ordinary-seller-fixtures' OR public.ordinary_sandbox_fixture_photo_allowed_v1(bucket_id,name,owner_id));
CREATE POLICY ordinary_fixture_authenticated_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
 WITH CHECK (bucket_id<>'ordinary-seller-fixtures' OR public.ordinary_sandbox_fixture_photo_allowed_v1(bucket_id,name,owner_id));
CREATE POLICY ordinary_fixture_authenticated_select ON storage.objects FOR SELECT TO authenticated
 USING (bucket_id='ordinary-seller-fixtures' AND public.ordinary_sandbox_fixture_photo_allowed_v1(bucket_id,name,owner_id));
CREATE POLICY ordinary_fixture_authenticated_insert ON storage.objects FOR INSERT TO authenticated
 WITH CHECK (bucket_id='ordinary-seller-fixtures' AND public.ordinary_sandbox_fixture_photo_allowed_v1(bucket_id,name,owner_id));
CREATE POLICY ordinary_fixture_no_updates ON storage.objects AS RESTRICTIVE FOR UPDATE TO authenticated,anon
 USING (bucket_id<>'ordinary-seller-fixtures') WITH CHECK (bucket_id<>'ordinary-seller-fixtures');
CREATE POLICY ordinary_fixture_no_delete ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated,anon
 USING (bucket_id<>'ordinary-seller-fixtures');
CREATE POLICY ordinary_fixture_anon_select_boundary ON storage.objects AS RESTRICTIVE FOR SELECT TO anon
 USING (bucket_id<>'ordinary-seller-fixtures');
CREATE POLICY ordinary_fixture_anon_insert_boundary ON storage.objects AS RESTRICTIVE FOR INSERT TO anon
 WITH CHECK (bucket_id<>'ordinary-seller-fixtures');
COMMIT;
