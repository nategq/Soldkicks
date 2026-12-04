begin;

create or replace function public.dropwatch_autopublish_month_stockx_photos() returns integer
language sql security invoker set search_path='' as $$
  with changed as (
    update public.releases r set stockx_image_url=c.product->>'stockx_photo_candidate_url'
    from public.dropwatch_current_month_slots() s,public.dropwatch_stockx_catalog c
    where s.slot_number<=25 and r.id=s.target_id and r.published
      and r.image_path is null and r.stockx_image_url is null and r.image_url is null
      and c.brand_key=r.brand_key and c.style_key=regexp_replace(r.style_key,'[^A-Z0-9]','','g')
      and length(c.product->>'stockx_photo_candidate_url')<=2048
      and c.product->>'stockx_photo_candidate_url' ~* '^https://images[.]stockx[.]com/images/[^/%?#]+[.](jpe?g|png|webp)([?][^#]*)?$'
    returning 1
  ) select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_autopublish_month_stockx_photos() from public,anon,authenticated;
grant execute on function public.dropwatch_autopublish_month_stockx_photos() to service_role;

create function public.dropwatch_publish_review_tier_photos(selection jsonb) returns integer
language sql security invoker set search_path='' as $$
  select public.dropwatch_publish_dashboard_photos(coalesce((
    select jsonb_agg(item.value)
    from jsonb_array_elements(selection) item(value)
    join public.dropwatch_current_month_slots() s on s.target_id=(item.value->>'target_id')::uuid
    where s.slot_number between 26 and 30
  ),'[]'::jsonb));
$$;
revoke all on function public.dropwatch_publish_review_tier_photos(jsonb) from public,anon,authenticated;
grant execute on function public.dropwatch_publish_review_tier_photos(jsonb) to service_role;
notify pgrst,'reload schema';
commit;
