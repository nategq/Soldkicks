-- Sandbox ONLY. This deliberately COMMITs namespaced, synthetic evidence
-- against existing approved rows. It does not write catalog rows or embeddings.
-- Fixture pattern keys are not real camera HMACs; no real scans will match it.
-- Run after 20261205101500_smartscan_community_learning.sql, then run the separate
-- read-only smartscan-learning-check-sandbox.sql in a NEW request/connection.
begin;
do $$
declare
  v_wrong uuid;
  v_correct uuid;
  v_bands text[]:=array(select 'QATESTBAND'||lpad(i::text,4,'0') from generate_series(1,8)i);
  v_id uuid;
  v_client text;
  v_result text;
  v_already integer;
begin
  select id into strict v_wrong from public.sneaker_catalog where style_code='KI6822' and review_status='approved';
  select id into strict v_correct from public.sneaker_catalog where style_code='KJ3051' and review_status='approved';
  select count(*) into v_already from public.smartscan_learning_votes where client_key like 'QA-SMARTSCAN2-%';
  if v_already=51 then return; end if;
  if v_already<>0 then raise exception 'Unexpected existing QA evidence; stopped without changes'; end if;
  if exists(select 1 from public.smartscan_learning_rank(array[v_wrong,v_correct],v_bands)) then
    raise exception 'Initial isolated ranking should not have evidence';
  end if;
  -- 50 synthetic, distinct IP-key stand-ins; real human independence is not claimed.
  for i in 1..50 loop
    v_id:=gen_random_uuid();
    v_client:=rpad('QA-SMARTSCAN2-'||i::text,43,'_');
    v_result:=public.smartscan_record_learning_feedback(
      v_id,v_client,'edit',v_wrong,false,v_correct,null,null,null,v_bands);
    if v_result is distinct from 'queued' then raise exception 'Expected moderation queue: %',v_result; end if;
    if not public.smartscan_admin_review_feedback(v_id,'approve') then raise exception 'Expected admin review approval'; end if;
  end loop;
  v_client:=rpad('QA-SMARTSCAN2-explicit-reject',43,'_');
  v_id:=gen_random_uuid();
  v_result:=public.smartscan_record_learning_feedback(
    v_id,v_client,'reject',v_wrong,false,v_wrong,null,null,null,v_bands);
  if v_result is distinct from 'rejected' then raise exception 'Expected recorded rejection: %',v_result; end if;
  -- Both an identical retry and a fresh proof by the same requester must not double count.
  perform public.smartscan_record_learning_feedback(v_id,v_client,'reject',v_wrong,false,v_wrong,null,null,null,v_bands);
  perform public.smartscan_record_learning_feedback(gen_random_uuid(),v_client,'reject',v_wrong,false,v_wrong,null,null,null,v_bands);
  if (select count(*) from public.smartscan_learning_votes where client_key like 'QA-SMARTSCAN2-%')<>51
    then raise exception 'Repeated requests added votes'; end if;
end
$$;
commit;
