-- Direct Checkout never authorizes a platform-to-seller transfer.
-- Keep historical columns readable; withdraw the old worker's privilege.
revoke execute on function public.claim_ordinary_buy_now_transfer(uuid)
  from public, anon, authenticated, service_role;
