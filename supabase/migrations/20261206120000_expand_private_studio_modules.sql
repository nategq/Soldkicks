-- Expand private workspace shortcuts while retaining per-account RLS, themes and prior preferences.
alter table public.dashboard_studio_preferences
  add constraint dashboard_studio_allowed_modules_v2 check (
    cardinality(module_order)<=20 and cardinality(pinned)<=20 and cardinality(hidden)<=20
    and case kind when 'buyer' then
      (module_order || pinned || hidden) <@ array['scan','purchases','saved','live','alerts','library','messages','chat','marketplace']::text[]
    else
      (module_order || pinned || hidden) <@ array['scan','purchases','saved','live','alerts','library','messages','chat','marketplace',
        'quick-list','storefront','listings','ship','earnings','shipping-presets','host','seller-tools']::text[]
    end
  );
alter table public.dashboard_studio_preferences drop constraint dashboard_studio_allowed_modules;
