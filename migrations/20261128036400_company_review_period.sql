-- E24 bounded company review-decision cohort (auditor-only technical draft).
-- Count a dossier once; first-pass requires no preceding recorded return.
-- This reports recorded review decisions, not a claim of complete legacy history.
CREATE INDEX review_period_lookup ON finance.accounting_review(tenant_id,company_id,decided_at,dossier_id)
 WHERE state IN ('ACCEPTED','RETURNED');
CREATE FUNCTION finance.runtime_company_review_period(t uuid,c uuid,a uuid,lo timestamptz,hi timestamptz)
RETURNS TABLE(accepted_cases bigint,returned_cases bigint,accepted_without_recorded_return bigint,accepted_after_recorded_return bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'auditor required' USING ERRCODE='42501'; END IF;
 IF lo IS NULL OR hi IS NULL OR NOT isfinite(lo) OR NOT isfinite(hi) OR lo>=hi OR hi-lo>interval '366 days'
 OR hi>statement_timestamp()
 THEN RAISE EXCEPTION 'invalid report period' USING ERRCODE='22023'; END IF;
 RETURN QUERY WITH period AS (
  SELECT r.dossier_id,min(r.decided_at) FILTER(WHERE r.state='ACCEPTED') AS accepted_at,
   bool_or(r.state='RETURNED') AS returned
  FROM finance.accounting_review r
  WHERE (r.tenant_id,r.company_id)=(t,c) AND r.state IN ('ACCEPTED','RETURNED')
  AND r.decided_at>=lo AND r.decided_at<hi GROUP BY r.dossier_id
 ), classified AS (
  SELECT p.*,EXISTS(SELECT 1 FROM finance.accounting_review h
   WHERE (h.tenant_id,h.company_id,h.dossier_id)=(t,c,p.dossier_id)
   AND h.state='RETURNED' AND h.decided_at<=p.accepted_at) AS prior_return
  FROM period p
 )
 SELECT count(*) FILTER(WHERE accepted_at IS NOT NULL),count(*) FILTER(WHERE returned),
 count(*) FILTER(WHERE accepted_at IS NOT NULL AND NOT prior_return),
 count(*) FILTER(WHERE accepted_at IS NOT NULL AND prior_return) FROM classified;
END $$;
ALTER FUNCTION finance.runtime_company_review_period(uuid,uuid,uuid,timestamptz,timestamptz) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_company_review_period(uuid,uuid,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_company_review_period(uuid,uuid,uuid,timestamptz,timestamptz) TO finance_runtime;
