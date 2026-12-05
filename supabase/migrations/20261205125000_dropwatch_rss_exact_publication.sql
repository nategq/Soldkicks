-- Add an evidence-bound auto-publication entry point. No existing release,
-- image or discovery row is updated by the migration itself.
begin;

create function public.dropwatch_auto_rss_exact_photos(selected jsonb, permitted text[]) returns integer
language sql security invoker set search_path = '' as $$
  with claimed as (
    select release_id,image_url,article_url,publisher
    from jsonb_to_recordset(case when jsonb_typeof(selected) = 'array' then selected else '[]'::jsonb end)
      as selected_row(release_id uuid,image_url text,article_url text,publisher text)
  ), changed as (
    update public.releases as r
    set rss_auto_image_url=c.image_url, rss_auto_publisher=c.publisher
    from public.dropwatch_rss_photo_candidates c, claimed q, public.dropwatch_current_month_slots() slot
    where r.id=c.release_id and c.release_id=q.release_id and r.id=slot.target_id and slot.slot_number between 1 and 25
      and (c.image_url,c.article_url,c.publisher)=(q.image_url,q.article_url,q.publisher)
      and c.publisher=any(permitted) and c.style_key=r.style_key and c.brand_key=r.brand_key and r.published
      and r.image_path is null and r.image_url is null
      and (r.rss_auto_image_url,r.rss_auto_publisher) is distinct from (c.image_url,c.publisher)
    returning 1
  ) select count(*)::integer from changed;
$$;
revoke all on function public.dropwatch_auto_rss_exact_photos(jsonb,text[]) from public,anon,authenticated;
grant execute on function public.dropwatch_auto_rss_exact_photos(jsonb,text[]) to service_role;
notify pgrst, 'reload schema';
commit;
