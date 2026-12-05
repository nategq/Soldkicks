-- Read-only durable check. Run in a SEPARATE request after the committed fixture.
with fixture as (
  select array_agg(id) as ids from public.sneaker_catalog
  where style_code in ('KI6822','KJ3051') and review_status='approved'
), bands as (select array(select 'QATESTBAND'||lpad(i::text,4,'0') from generate_series(1,8)i) as keys)
select s.style_code, r.positives, r.negatives
from fixture f cross join bands b cross join lateral public.smartscan_learning_rank(f.ids,b.keys) r
join public.sneaker_catalog s on s.id=r.catalog_id order by s.style_code;
