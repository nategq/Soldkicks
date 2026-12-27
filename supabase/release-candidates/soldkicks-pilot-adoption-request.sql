-- REVIEW CANDIDATE ONLY. Request intake, not approval, eligibility, or cutover.
-- Server caller must get the authenticated actor and actual accepted consent
-- from the verified application session; do not pass in user-entered account IDs.
BEGIN;
CREATE TABLE soldkicks_auction_direct.pilot_adoption_requests (
    seller_id uuid PRIMARY KEY REFERENCES public.soldkicks_live_direct_seller_pilot(profile_id),
    connected_account_id text NOT NULL UNIQUE
        CHECK (connected_account_id ~ '^acct_[A-Za-z0-9]{4,100}$'
           AND connected_account_id <> 'acct_1UhWcfL3kS8Xmdg8'),
    consent_version text NOT NULL CHECK (consent_version = 'soldkicks_live_direct_marketplace_v1'),
    requested_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE soldkicks_auction_direct.pilot_adoption_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON soldkicks_auction_direct.pilot_adoption_requests FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON soldkicks_auction_direct.pilot_adoption_requests TO service_role;

CREATE FUNCTION public.soldkicks_request_pilot_seller_adoption(p_actor uuid,p_consent text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp
AS $$
DECLARE v_account text;
BEGIN
    IF p_actor IS NULL OR p_consent IS DISTINCT FROM 'soldkicks_live_direct_marketplace_v1' THEN RETURN false; END IF;
    SELECT stripe_account_id INTO v_account FROM public.soldkicks_live_direct_seller_pilot
    WHERE profile_id=p_actor FOR SHARE;
    IF v_account IS NULL OR v_account !~ '^acct_[A-Za-z0-9]{4,100}$'
       OR v_account='acct_1UhWcfL3kS8Xmdg8' THEN RETURN false; END IF;
    INSERT INTO soldkicks_auction_direct.pilot_adoption_requests(seller_id,connected_account_id,consent_version)
        VALUES(p_actor,v_account,p_consent) ON CONFLICT DO NOTHING;
    RETURN EXISTS (SELECT 1 FROM soldkicks_auction_direct.pilot_adoption_requests
        WHERE seller_id=p_actor AND connected_account_id=v_account AND consent_version=p_consent);
END;
$$;
REVOKE ALL ON FUNCTION public.soldkicks_request_pilot_seller_adoption(uuid,text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.soldkicks_request_pilot_seller_adoption(uuid,text) TO service_role;
COMMIT;
