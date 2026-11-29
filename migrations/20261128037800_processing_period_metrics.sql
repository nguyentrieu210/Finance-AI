-- E24 actual recorded worker-attempt elapsed time and OCR pages.
-- No rates, CPU usage, model tokens or cost inferred from lease time.
CREATE POLICY analytics_auditor_attempt_read ON finance.job_attempt FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(job_attempt.tenant_id,job_attempt.company_id,finance.scope_actor())
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE POLICY analytics_auditor_outbox_read ON finance.outbox FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(outbox.tenant_id,outbox.company_id,finance.scope_actor())
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE INDEX analytics_finished_attempt ON finance.job_attempt(tenant_id,company_id,finished_at) WHERE finished_at IS NOT NULL;
CREATE INDEX analytics_ocr_created ON finance.ocr_run(tenant_id,company_id,created_at);
CREATE FUNCTION finance.runtime_processing_period(t uuid,c uuid,a uuid,lo timestamptz,hi timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE report jsonb;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'auditor required' USING ERRCODE='42501'; END IF;
 IF lo IS NULL OR hi IS NULL OR NOT isfinite(lo) OR NOT isfinite(hi) OR lo>=hi OR hi-lo>interval '366 days' OR hi>statement_timestamp()
 THEN RAISE EXCEPTION 'invalid processing period' USING ERRCODE='22023'; END IF;
 SELECT jsonb_build_object('definition','processing_observed_v1',
 'start',to_char(lo AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'end_exclusive',to_char(hi AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
 'attempts',(SELECT COALESCE(jsonb_agg(to_jsonb(q) ORDER BY q.event_type),'[]'::jsonb) FROM (
  SELECT o.event_type,count(*) AS finished_attempts,count(*) FILTER(WHERE j.state='SUCCEEDED') AS succeeded,
  count(*) FILTER(WHERE j.state IN ('RETRY','DEAD','EXPIRED')) AS unsuccessful,
  count(*) FILTER(WHERE j.finished_at>=j.started_at) AS measured_attempts,
  COALESCE(sum(floor(extract(epoch FROM j.finished_at-j.started_at))) FILTER(WHERE j.finished_at>=j.started_at),0)::bigint AS elapsed_seconds
  FROM finance.job_attempt j JOIN finance.outbox o ON (o.tenant_id,o.company_id,o.id)=(j.tenant_id,j.company_id,j.job_id)
  WHERE (j.tenant_id,j.company_id)=(t,c) AND j.finished_at>=lo AND j.finished_at<hi GROUP BY o.event_type
 ) q),
 'ocr',(SELECT jsonb_build_object('runs',count(*),'pages',COALESCE(sum(page_count),0)::bigint)
 FROM finance.ocr_run WHERE (tenant_id,company_id)=(t,c) AND created_at>=lo AND created_at<hi),
 'cost_status','UNKNOWN_NO_APPROVED_COST_LEDGER') INTO report;
 RETURN report;
END $$;
ALTER FUNCTION finance.runtime_processing_period(uuid,uuid,uuid,timestamptz,timestamptz) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_processing_period(uuid,uuid,uuid,timestamptz,timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_processing_period(uuid,uuid,uuid,timestamptz,timestamptz) TO finance_runtime;
