-- A deterministic evaluator failure is a historical error, not a passing
-- result. Persist it to prevent one malformed dossier starving the queue.
ALTER TABLE finance.policy_rule_preview DROP CONSTRAINT policy_rule_preview_status_check,
 ADD CONSTRAINT policy_rule_preview_status_check CHECK(status IN
 ('EVALUATED','STALE','RECONCILE_REQUIRED','NO_POLICY','NO_REQUESTER','MATERIAL_LIMIT','ENGINE_ERROR'));
CREATE FUNCTION finance.fail_policy_rule_preview(t uuid,c uuid,e uuid,d uuid,preview jsonb)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE live jsonb;
BEGIN
 IF t IS NULL OR c IS NULL OR e IS NULL OR d IS NULL OR NOT COALESCE(finance.worker_scope_allowed(t,c),false)
 THEN RAISE EXCEPTION 'worker authority' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.policy.preview/v1/'||t::text||'/'||c::text,0));
 live:=finance.policy_rule_preview_material(t,c,e,d);
 IF live IS DISTINCT FROM preview OR live->>'status' IS DISTINCT FROM 'EVALUATED'
 THEN RAISE EXCEPTION 'stale evaluator failure' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.policy_rule_preview(tenant_id,company_id,event_id,dossier_id,status,material_digest,results)
 VALUES(t,c,e,d,'ENGINE_ERROR',sha256(convert_to(live::text,'UTF8')),'[]'::jsonb);
END $$;
ALTER FUNCTION finance.fail_policy_rule_preview(uuid,uuid,uuid,uuid,jsonb) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.fail_policy_rule_preview(uuid,uuid,uuid,uuid,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.fail_policy_rule_preview(uuid,uuid,uuid,uuid,jsonb) TO finance_job_worker;
