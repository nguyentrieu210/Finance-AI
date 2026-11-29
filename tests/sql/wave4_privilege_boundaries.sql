-- Run on disposable migrated DB as migrator, before fixture data.
-- Verify privilege boundaries for all recent sensitive entrypoints.
DO $$
DECLARE sig text; fn oid; role_name text; table_name text; rel oid;
BEGIN
 FOREACH sig IN ARRAY ARRAY[
 'finance.runtime_record_bridge_observation(uuid,uuid,uuid,uuid,uuid,uuid,bigint,text,bytea)',
 'finance.runtime_triage_bridge_observations(uuid,uuid,integer)',
 'finance.runtime_stage_erp_snapshot(uuid,uuid,uuid,bigint,bigint,bytea,jsonb)'
 ] LOOP
  fn:=to_regprocedure(sig);
  IF fn IS NULL THEN RAISE EXCEPTION 'missing worker entrypoint %',sig; END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=fn)
   OR NOT has_function_privilege('finance_job_worker',fn,'EXECUTE')
   OR has_function_privilege('finance_runtime',fn,'EXECUTE')
   OR has_function_privilege('finance_probe',fn,'EXECUTE')
  THEN RAISE EXCEPTION 'unsafe worker entrypoint %',sig; END IF;
 END LOOP;
 FOREACH sig IN ARRAY ARRAY[
 'finance.runtime_revoke_waiver(uuid,uuid,uuid,uuid,uuid,bigint,text,text,uuid[],uuid,uuid)',
 'finance.runtime_review_escalation(uuid,uuid,uuid,uuid,text,text,uuid[],uuid,uuid)',
 'finance.runtime_escalation_queue(uuid,uuid,uuid,uuid,integer)',
 'finance.runtime_erp_stage_receipts(uuid,uuid,uuid,bigint,integer)',
 'finance.runtime_company_operations(uuid,uuid,uuid)',
 'finance.runtime_company_review_period(uuid,uuid,uuid,timestamptz,timestamptz)',
 'finance.runtime_review_attribution_period(uuid,uuid,uuid,timestamptz,timestamptz,text,text,integer)',
 'finance.runtime_processing_period(uuid,uuid,uuid,timestamptz,timestamptz)',
 'finance.runtime_control_period(uuid,uuid,uuid,timestamptz,timestamptz)',
 'finance.runtime_review_work(uuid,uuid,uuid,uuid,uuid,text,uuid,uuid)',
 'finance.runtime_classify_review_return(uuid,uuid,uuid,uuid,text,uuid,uuid)'
 ] LOOP
  fn:=to_regprocedure(sig);
  IF fn IS NULL THEN RAISE EXCEPTION 'missing runtime entrypoint %',sig; END IF;
  IF NOT (SELECT prosecdef FROM pg_proc WHERE oid=fn)
   OR NOT has_function_privilege('finance_runtime',fn,'EXECUTE')
   OR has_function_privilege('finance_probe',fn,'EXECUTE')
   OR EXISTS(SELECT 1 FROM pg_proc p JOIN pg_roles u ON u.oid=p.proowner WHERE p.oid=fn AND (u.rolcanlogin OR u.rolsuper OR u.rolbypassrls))
  THEN RAISE EXCEPTION 'unsafe runtime entrypoint %',sig; END IF;
 END LOOP;
 FOREACH table_name IN ARRAY ARRAY['waiver_revocation','risk_escalation_review','risk_signal_finding',
 'bridge_observation_triage','erp_stage_snapshot','audit_export_receipt','audit_preservation_request',
 'kpi_export_receipt','review_kpi_attribution','review_return_category','review_work_interval','review_work_stop'] LOOP
  rel:=to_regclass('finance.'||table_name);
  IF rel IS NULL THEN RAISE EXCEPTION 'missing receipt table %',table_name; END IF;
  IF NOT (SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid=rel)
   OR has_table_privilege('finance_runtime',rel,'UPDATE')
   OR has_table_privilege('finance_runtime',rel,'DELETE')
   OR has_table_privilege('finance_job_worker',rel,'UPDATE')
   OR has_table_privilege('finance_job_worker',rel,'DELETE')
  THEN RAISE EXCEPTION 'mutable or unscoped receipt %',table_name; END IF;
 END LOOP;
 FOREACH table_name IN ARRAY ARRAY['erp_stage_snapshot','bridge_observation_triage','risk_signal_finding','review_work_interval','review_work_stop'] LOOP
  IF has_table_privilege('finance_runtime','finance.'||table_name,'INSERT')
   OR has_table_privilege('finance_job_worker','finance.'||table_name,'INSERT')
  THEN RAISE EXCEPTION 'direct protected receipt insert %',table_name; END IF;
 END LOOP;
END $$;
SELECT 'PASS: Wave 4 privilege boundaries and immutable receipt tables';
