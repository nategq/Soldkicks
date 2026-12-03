-- Canonical brand + SKU supersedes the legacy global, case-sensitive SKU constraint.
alter table public.releases drop constraint if exists releases_style_code_sku_key;
