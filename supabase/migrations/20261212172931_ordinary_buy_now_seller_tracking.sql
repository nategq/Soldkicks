set lock_timeout = '5s';

-- A seller submission is not a verified label binding or a pickup event.
alter table public.ordinary_buy_now_orders
  add column seller_tracking_number text,
  add column seller_tracking_carrier text,
  add column seller_tracking_submitted_at timestamptz,
  add constraint ordinary_seller_tracking_shape check (
    (seller_tracking_number is null and seller_tracking_carrier is null and seller_tracking_submitted_at is null)
    or
    (seller_tracking_number is not null and seller_tracking_number ~ '^[A-Z0-9]{4,80}$'
      and seller_tracking_carrier is not null and seller_tracking_carrier in ('USPS','UPS','FedEx','DHL')
      and seller_tracking_submitted_at is not null and paid_at is not null and seller_tracking_submitted_at >= paid_at)
  );

notify pgrst, 'reload schema';
