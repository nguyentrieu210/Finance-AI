-- E24: report completed, explicitly declared work intervals and
-- observed preflight outcomes. Missing/unknown evidence is not compliance.
CREATE FUNCTION finance.runtime_control_period(t uuid,c uuid,a uuid,lo timestamptz,hi timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE result jsonb;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'auditor required' USING ERRCODE='42501'; END IF;
 IF lo IS NULL OR hi IS NULL OR NOT isfinite(lo) OR NOT isfinite(hi) OR lo>=hi OR hi-lo>interval '366 days' OR hi>statement_timestamp()
 THEN RAISE EXCEPTION 'invalid control period' USING ERRCODE='22023'; END IF;
 WITH latest AS (
 SELECT DISTINCT ON (r.dossier_id) r.id,r.dossier_id
 FROM finance.check_run r WHERE (r.tenant_id,r.company_id)=(t,c) AND r.created_at>=lo AND r.created_at<hi
 ORDER BY r.dossier_id,r.created_at DESC,r.id DESC
 ), outcomes AS (
 SELECT l.dossier_id,x.outcome,x.severity,cardinality(x.evidence_ids)>0 AS evidenced
 FROM latest l JOIN finance.check_result x ON (x.tenant_id,x.company_id,x.run_id)=(t,c,l.id)
 WHERE x.rule_key LIKE 'dsl.%'
 ), work AS (
 SELECT w.id,z.seconds,z.interval_id,w.expires_at FROM finance.review_work_interval w
 LEFT JOIN finance.review_work_stop z ON (z.tenant_id,z.company_id,z.interval_id)=(w.tenant_id,w.company_id,w.id)
 WHERE (w.tenant_id,w.company_id)=(t,c) AND w.started_at>=lo AND w.started_at<hi
 )
 SELECT jsonb_build_object('definition','observed_control_period_v1',
 'start',to_char(lo AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'end_exclusive',to_char(hi AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'rule_cases',(SELECT jsonb_build_object(
  'checked_cases',(SELECT count(*) FROM latest),
  'cases_with_dsl',count(DISTINCT dossier_id),
  'cases_with_evidenced_fail',count(DISTINCT dossier_id) FILTER(WHERE outcome='FAIL' AND evidenced),
  'applicable_rules',count(*) FILTER(WHERE outcome<>'NOT_APPLICABLE'),
  'evidenced_pass',count(*) FILTER(WHERE outcome='PASS' AND evidenced),
  'evidenced_fail',count(*) FILTER(WHERE outcome='FAIL' AND evidenced),
  'excluded_unknown',count(*) FILTER(WHERE outcome IN ('UNKNOWN','ERROR') OR (outcome IN ('PASS','FAIL') AND NOT evidenced)),
  'not_applicable',count(*) FILTER(WHERE outcome='NOT_APPLICABLE')) FROM outcomes),
 'work',(SELECT jsonb_build_object('started',count(*),
  'measured',count(*) FILTER(WHERE seconds IS NOT NULL),
  'unmeasured',count(*) FILTER(WHERE seconds IS NULL),
  'declared_seconds',sum(seconds)::bigint) FROM work),
 'cost_status','UNKNOWN_NO_APPROVED_COST_LEDGER') INTO result;
 RETURN result;
END $$;
ALTER FUNCTION finance.runtime_control_period(uuid,uuid,uuid,timestamptz,timestamptz) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_control_period(uuid,uuid,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_control_period(uuid,uuid,uuid,timestamptz,timestamptz) TO finance_runtime;
