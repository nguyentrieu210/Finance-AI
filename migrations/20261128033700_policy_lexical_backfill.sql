-- Repair/backfill lexical chunks for approved policies that predate event dispatch.
-- Only immutable source substrings; no external model, no policy mutation.
CREATE FUNCTION finance.backfill_policy_lexical_chunks(t uuid,c uuid,n integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE written integer;
BEGIN
 IF t IS NULL OR c IS NULL OR n IS NULL OR n NOT BETWEEN 1 AND 100
 OR NOT COALESCE(finance.worker_scope_allowed(t,c),false)
 THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtextextended('finance.policy.index/v1/'||t::text||'/'||c::text,0))
 THEN RETURN 0; END IF;
 WITH pending AS MATERIALIZED (
  SELECT p.id AS policy_id,cl.id AS clause_id,g.start_char AS source_start,
   least(g.start_char+1024,char_length(cl.excerpt)) AS source_end,
   substring(cl.excerpt FROM g.start_char+1 FOR 1024) AS excerpt
  FROM finance.policy_version p JOIN finance.policy_clause cl
   ON (cl.tenant_id,cl.company_id,cl.policy_id)=(p.tenant_id,p.company_id,p.id)
  CROSS JOIN LATERAL generate_series(0,char_length(cl.excerpt)-1,1024) AS g(start_char)
  WHERE (p.tenant_id,p.company_id)=(t,c) AND p.state='PUBLISHED'
  AND btrim(substring(cl.excerpt FROM g.start_char+1 FOR 1024))<>''
  AND NOT EXISTS(SELECT 1 FROM finance.policy_lexical_chunk x
   WHERE (x.tenant_id,x.company_id,x.policy_id,x.clause_id,x.ordinal)=(t,c,p.id,cl.id,g.start_char/1024))
  ORDER BY p.id,cl.id,g.start_char LIMIT n
 )
 INSERT INTO finance.policy_lexical_chunk(tenant_id,company_id,policy_id,clause_id,ordinal,source_start,source_end,excerpt)
 SELECT t,c,x.policy_id,x.clause_id,x.source_start/1024,x.source_start,x.source_end,x.excerpt
 FROM pending x ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS written=ROW_COUNT;
 RETURN written;
END $$;
REVOKE ALL ON FUNCTION finance.backfill_policy_lexical_chunks(uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.backfill_policy_lexical_chunks(uuid,uuid,integer) TO finance_job_worker;
