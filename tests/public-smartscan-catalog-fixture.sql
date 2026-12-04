-- Disposable regression DB only. Production already has the review-status column.
alter table public.sneaker_catalog add column review_status text not null default 'pending';
