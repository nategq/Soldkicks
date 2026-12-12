-- Additive only. Existing homepage and Official Drops RPCs remain available unchanged.
CREATE OR REPLACE FUNCTION public.home_fresh_seller_leaders_v1()
RETURNS TABLE(id uuid,seller_id uuid,featured_timed boolean,first_eligible_at timestamptz)
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path TO ''
AS $function$
 WITH clock AS (SELECT statement_timestamp() AS at),
 eligible AS MATERIALIZED (
   SELECT l.id,l.seller_id,l.created_at,l.ends_at,
          l.listing_type='timed_auction' AS featured_timed,
          greatest(l.created_at,coalesce(l.storefront_starts_at,l.created_at)) AS market_start
   FROM public.sneaker_listings l
   JOIN public.marketplace_profiles p ON p.id=l.seller_id
   CROSS JOIN clock c
   WHERE l.is_official IS FALSE AND l.status='active'
     AND l.moderated_at IS NULL AND l.live_moderated_at IS NULL
     AND coalesce(l.variant_quantity,1)>0
     AND public.marketplace_listing_seller_visible(l.id)
     AND NOT public.storefront_start_is_suppressed(l.id)
     AND (l.storefront_starts_at IS NULL OR l.storefront_starts_at<=c.at)
     AND (l.ends_at IS NULL OR l.ends_at>c.at)
     AND (l.listing_type='buy_now' OR
       (p.is_top_seller AND l.listing_type='timed_auction'
        AND l.storefront_duration_seconds IS NOT NULL
        AND l.storefront_starts_at<=c.at AND l.ends_at>c.at))
 ),
 leaders AS (
   SELECT DISTINCT ON (e.seller_id) e.id,e.seller_id,e.featured_timed,
     min(e.market_start) OVER (PARTITION BY e.seller_id) AS first_current
   FROM eligible e
   ORDER BY e.seller_id,e.featured_timed DESC,
     CASE WHEN e.featured_timed THEN e.ends_at END,
     CASE WHEN e.featured_timed THEN e.id END,
     e.created_at DESC,e.id DESC
 )
 SELECT head.id,head.seller_id,head.featured_timed,least(head.first_current,prior.market_start)
 FROM leaders head
 CROSS JOIN clock c
 LEFT JOIN LATERAL (
   SELECT min(greatest(l.created_at,coalesce(l.storefront_starts_at,l.created_at))) AS market_start
   FROM public.sneaker_listings l
   WHERE l.seller_id=head.seller_id AND l.is_official IS FALSE AND l.listing_type='buy_now'
     AND l.status::text='sold' AND l.moderated_at IS NULL AND l.live_moderated_at IS NULL
     AND (l.storefront_starts_at IS NULL OR l.storefront_starts_at<=c.at)
     AND NOT public.storefront_start_is_suppressed(l.id)
 ) prior ON true
$function$;

CREATE OR REPLACE FUNCTION public.home_fresh_seller_page()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path TO ''
AS $function$
 WITH clock AS (
   SELECT statement_timestamp() AS at, floor(extract(epoch FROM statement_timestamp())/86400)::bigint AS epoch_day
 ), leaders AS MATERIALIZED (
   SELECT * FROM public.home_fresh_seller_leaders_v1()
 ), new_sellers AS MATERIALIZED (
   SELECT h.*,row_number() OVER (ORDER BY h.first_eligible_at,h.seller_id) - 1 AS turn
   FROM leaders h CROSS JOIN clock c
   WHERE h.first_eligible_at>c.at-interval '48 hours'
   ORDER BY h.first_eligible_at,h.seller_id LIMIT 10
 ), rotation AS (
   SELECT h.*,row_number() OVER (ORDER BY h.seller_id)-1 AS turn,
      count(*) OVER () AS pool_size
   FROM leaders h
   WHERE NOT EXISTS (SELECT 1 FROM new_sellers n WHERE n.seller_id=h.seller_id)
 ), ranked AS (
   SELECT n.id,n.seller_id,n.featured_timed,0 AS tier,n.turn
   FROM new_sellers n
   UNION ALL
   SELECT h.id,h.seller_id,h.featured_timed,1,
      mod(h.turn + h.pool_size - mod(c.epoch_day*40,h.pool_size),h.pool_size)
   FROM rotation h CROSS JOIN clock c
 ), page AS (
   SELECT * FROM ranked ORDER BY tier,turn LIMIT 50
 )
 SELECT coalesce(jsonb_agg(
   jsonb_build_object('id',l.id,'seller_id',l.seller_id,'brand',l.brand,'model_name',l.model_name,
      'photo_urls',l.photo_urls,'price_cents',l.price_cents,'us_size',l.us_size,'size_system',l.size_system,
      'footwear_sizing',l.footwear_sizing,'product_category',l.product_category,'apparel_size',l.apparel_size,
      'top_seller_bid',page.featured_timed,'ends_at',l.ends_at,'high_bid_cents',l.high_bid_cents,
      'seller',jsonb_build_object('username',p.username))
   ORDER BY page.tier,page.turn),'[]'::jsonb)
 FROM page
 JOIN public.sneaker_listings l ON l.id=page.id
 JOIN public.marketplace_profiles p ON p.id=page.seller_id
$function$;

CREATE OR REPLACE FUNCTION public.home_fresh_seller_eligible_count()
RETURNS bigint
LANGUAGE sql STABLE SECURITY INVOKER
SET search_path TO ''
AS $function$
 SELECT count(*) FROM public.home_fresh_seller_leaders_v1()
$function$;

REVOKE ALL ON FUNCTION public.home_fresh_seller_leaders_v1(),public.home_fresh_seller_page(),public.home_fresh_seller_eligible_count()
 FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.home_fresh_seller_leaders_v1(),public.home_fresh_seller_page()
 TO anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION public.home_fresh_seller_eligible_count() TO service_role;

