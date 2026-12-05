-- Only for the isolated SoldKicks Sandbox project uorfkmptxsgwdkezacyc.
-- Manufacturer provenance for both SKUs is pinned in src/data/dropwatch-approved.json.
-- No images, barcode, listing stock, payments, or embeddings are derived from retail metadata.
with verified(brand,model,style_code,colorway,retail,description,category,aliases) as (values
  ('PUMA','HYBRID RCN HYROX NITRO ELITE Camo (Women''s)','315572_01','PUMA Black / Blazing Yellow / PUMA White',27500,'Women''s HYROX training shoe, Camo colorway.','sneakers','HYROX NITRO ELITE Camo Women 315572-01'),
  ('Timberland','Aimé Leon Dore 6-Inch Waterproof Boot','TB0A427P09I','Black Suede Embossed',26000,'6-inch waterproof boot from the Timberland x Aimé Leon Dore collection.','boots','Aime Leon Dore ALD 6 Inch Black')
), inserted as (
  insert into public.sneaker_catalog(brand,model,style_code,colorway,retail_price_cents,description,review_status)
  select v.brand,v.model,v.style_code,v.colorway,v.retail,v.description,'approved' from verified v
  where not exists(select 1 from public.sneaker_catalog c where
    regexp_replace(upper(c.style_code),'[^A-Z0-9]','','g')=regexp_replace(upper(v.style_code),'[^A-Z0-9]','','g'))
  on conflict do nothing returning id,style_code
)
insert into public.footwear_library_metadata(catalog_id,category,aliases)
select i.id,v.category,v.aliases from inserted i join verified v using(style_code)
on conflict (catalog_id) do nothing;
