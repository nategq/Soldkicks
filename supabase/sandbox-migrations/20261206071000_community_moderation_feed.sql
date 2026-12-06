-- SoldKicks Community Sandbox only. Bounded, backend-only moderation queue.
begin;
create function public.community_moderation_recent()
returns table(id bigint, author_id uuid, username text, body text, created_at timestamptz, listing_id uuid)
language sql stable security definer set search_path='' as $$
 select m.id,m.author_id,
   case when p.username ~ '^[A-Za-z0-9_]{3,32}$' then p.username
        else 'kicks_'||left(replace(p.id::text,'-',''),8) end,
   m.body,m.created_at,m.listing_id
 from soldkicks_community_private.messages m
 join public.marketplace_profiles p on p.id=m.author_id
 where m.removed_at is null and m.created_at>statement_timestamp()-interval '30 days'
 order by m.id desc limit 50
$$;
revoke execute on function public.community_moderation_recent() from public,anon,authenticated;
grant execute on function public.community_moderation_recent() to service_role;
commit;
