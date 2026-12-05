-- Sandbox alignment with the existing production grants. Both functions remain installed as triggers.
revoke execute on function public.create_profile(), public.limit_chat_rate() from public, anon, authenticated;
