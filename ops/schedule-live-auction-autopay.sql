-- Opt-in follow-up AFTER applying the live winner migration and testing the
-- private scheduler endpoint. Before running, provision the target's
-- CRON_SECRET in Supabase Vault as soldkicks_live_auction_cron_secret.
-- Never paste a production secret into source, logs, or chat.
-- This endpoint is only requested when a winner settlement or legacy hold
-- release is due. Settlement/release drain even when new bidding is gated
-- off (env flag and/or live_auction_controls); the probe itself is unchanged
-- by the Phase 11 setup-only conversion. Webhook subscriptions must also
-- include payment_intent.canceled.
do $$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='soldkicks_live_auction_cron_secret') then
    raise exception 'Provision the SoldKicks worker secret in Vault first';
  end if;
end $$;
select cron.schedule('soldkicks-live-auction-autopay','15 seconds',$job$
  select net.http_get(
    url := 'https://soldkicks.com/api/cron/live-auction-auto',
    headers := jsonb_build_object('Authorization','Bearer '||v.decrypted_secret),
    timeout_milliseconds := 12000
  )
  from vault.decrypted_secrets v
  where v.name='soldkicks_live_auction_cron_secret'
    and (exists(select 1 from public.list_due_automatic_live_winners(true))
      or exists(select 1 from public.list_due_automatic_live_winners(false))
      or exists(select 1 from public.list_releasable_live_bid_holds(true))
      or exists(select 1 from public.list_releasable_live_bid_holds(false)));
$job$);
