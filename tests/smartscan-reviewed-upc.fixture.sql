-- Disposable local database only. Apply supabase/smartscan-catalog.sql and
-- 20261210004200_smartscan_reviewed_upc.sql first; the fixture rolls back.
begin;
insert into public.sneaker_catalog(id,brand,model,style_code,review_status) values
 ('86000000-0000-4000-8000-000000000001','QA','Synthetic A','QA001','approved'),
 ('86000000-0000-4000-8000-000000000002','QA','Synthetic B','QA002','approved'),
 ('86000000-0000-4000-8000-000000000003','QA','Synthetic C','QA003','pending');
do $$
declare
  a uuid := '86000000-0000-4000-8000-000000000001';
  b uuid := '86000000-0000-4000-8000-000000000002';
  c uuid := '86000000-0000-4000-8000-000000000003';
  reviewer uuid := '86000000-0000-4000-8000-000000000010';
  f text := 'public.smartscan_map_reviewed_upc(uuid,text,text,text,uuid)';
begin
  if has_function_privilege('anon',f,'execute') or has_function_privilege('authenticated',f,'execute')
     or not has_function_privilege('service_role',f,'execute') then raise exception 'incorrect permissions'; end if;
  if public.smartscan_map_reviewed_upc(a,'QA001','000000000000','US Men 10.5',reviewer)<>'invalid' then raise exception 'bad UPC accepted'; end if;
  if public.smartscan_map_reviewed_upc(a,'QA001','200000000001','US Men 10.5',reviewer)<>'invalid' then raise exception 'bad check digit accepted'; end if;
  if public.smartscan_map_reviewed_upc(a,'QA001','200000000004','10.5',reviewer)<>'invalid' then raise exception 'missing size system accepted'; end if;
  if public.smartscan_map_reviewed_upc(a,'STALE','200000000004','US Men 10.5',reviewer)<>'stale' then raise exception 'stale identity accepted'; end if;
  if public.smartscan_map_reviewed_upc(c,'QA003','200000000004','US Men 10.5',reviewer)<>'stale' then raise exception 'pending identity accepted'; end if;
  if public.smartscan_map_reviewed_upc(a,'QA001','200000000004','US Men 10.5',reviewer)<>'mapped' then raise exception 'valid mapping failed'; end if;
  if public.smartscan_map_reviewed_upc(a,'QA001','200000000004','US Men 10.5',reviewer)<>'already_mapped' then raise exception 'replay failed'; end if;
  if public.smartscan_map_reviewed_upc(b,'QA002','200000000004','US Men 10.5',reviewer)<>'conflict' then raise exception 'conflict overwrote'; end if;
  if public.smartscan_map_reviewed_upc(b,'QA002','0200000000004','US Men 10.5',reviewer)<>'conflict' then raise exception 'alias conflict overwrote'; end if;
  if public.smartscan_map_reviewed_upc(a,'QA001','0200000000004','US Men 11',reviewer)<>'conflict' then raise exception 'size conflict accepted'; end if;
  if (select count(*) from public.sneaker_catalog_barcode where catalog_id in (a,b,c))<>1
     or (select count(*) from soldkicks_smartscan_upc.reviews where reviews.reviewer='86000000-0000-4000-8000-000000000010')<>1 then
    raise exception 'unexpected row count';
  end if;
end
$$;
rollback;
