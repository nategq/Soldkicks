-- Real isolated Sandbox Postgres, synthetic product; rollback leaves no history.
begin;
do $$
declare
 q_model text:='QA Unpublished Library Candidate';
 q_brand text:='QA Footwear Library';
 k text:=rpad('LIBRARY_QA_ONLY',43,'_');
 h text:=rpad('LIBRARY_IDENTITY_QA',43,'_');
 catalog_before bigint;
 listings_before bigint;
 signals_before bigint;
begin
 select count(*) into catalog_before from public.sneaker_catalog;
 select count(*) into listings_before from public.sneaker_listings;
 select count(*) into signals_before from public.smartscan_learning_votes;
 if exists(select 1 from public.footwear_library_suggestions where requester_key=k) then raise exception 'Sandbox test key collision'; end if;
 if public.footwear_library_suggest(k,h,q_brand,q_model,'LIBRARY-QA') is distinct from 'queued'
   or public.footwear_library_suggest(k,h,q_brand,q_model,'LIBRARY-QA') is distinct from 'queued'
 then raise exception 'Moderated queue did not accept/reuse the candidate'; end if;
 if (select count(*) from public.footwear_library_suggestions where requester_key=k and identity_key=h and reviewed_at is null)<>1 then
    raise exception 'Submission was not deduplicated'; end if;
 if (select count(*) from public.sneaker_catalog)<>catalog_before
   or (select count(*) from public.sneaker_listings)<>listings_before
   or (select count(*) from public.smartscan_learning_votes)<>signals_before then
    raise exception 'Suggestion changed approved knowledge, inventory, or scanner votes'; end if;
end;
$$;
rollback;
