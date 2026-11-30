-- Only on a disposable database with the real baseline and private candidates.
DO $$
DECLARE n integer; t record; event_name text; expr text; permitted boolean;
BEGIN
 SELECT count(*) INTO n FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace
 WHERE s.nspname='finance' AND c.relkind='r' AND c.relname LIKE 'signing_%';
 IF n<>21 THEN RAISE EXCEPTION 'expected 21 signing tables, got %',n; END IF;
 FOR t IN SELECT c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity FROM pg_class c
 JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='finance' AND c.relkind='r' AND c.relname LIKE 'signing_%'
 LOOP
  IF NOT t.relrowsecurity OR NOT t.relforcerowsecurity OR has_table_privilege('finance_runtime',t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
  THEN RAISE EXCEPTION 'unexpected signing table permissions: %',t.relname; END IF;
 END LOOP;
 FOR t IN SELECT p.oid,p.proname FROM pg_proc p JOIN pg_namespace s ON s.oid=p.pronamespace
 WHERE s.nspname='finance' AND p.proname LIKE 'signing_%_candidate'
 LOOP
  IF has_function_privilege('finance_runtime',t.oid,'EXECUTE') THEN RAISE EXCEPTION 'unexpected execute: %',t.proname; END IF;
 END LOOP;
 -- Prove the actual baseline rejects the proposed event kinds. Do not mutate
 -- shared allowlists here; a separate integration approval is required.
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint
 WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 FOREACH event_name IN ARRAY ARRAY['SIGNING_APPROVAL_RECORDED','SIGNING_ELECTRONIC_INTENT_RECORDED','SIGNING_DIGITAL_INTENT_RECORDED','SIGNING_ARTIFACT_VERIFIED','SIGNING_RESULT_RECONCILIATION_REQUIRED','SIGNING_WORKFLOW_COMPLETED'] LOOP
  EXECUTE format('SELECT (%s) FROM (SELECT $1::text AS action) q',expr) INTO permitted USING event_name;
  IF permitted IS DISTINCT FROM false THEN RAISE EXCEPTION 'audit event registry changed: %',event_name; END IF;
 END LOOP;
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint
 WHERE conrelid='finance.outbox'::regclass AND conname='outbox_event_type_check';
 FOREACH event_name IN ARRAY ARRAY['SIGNING_APPROVAL_RECORDED','SIGNING_ELECTRONIC_INTENT_RECORDED','SIGNING_DIGITAL_INTENT_RECORDED','SIGNING_ARTIFACT_VERIFIED','SIGNING_RESULT_RECONCILIATION_REQUIRED','SIGNING_WORKFLOW_COMPLETED'] LOOP
  EXECUTE format('SELECT (%s) FROM (SELECT $1::text AS event_type) q',expr) INTO permitted USING event_name;
  IF permitted IS DISTINCT FROM false THEN RAISE EXCEPTION 'outbox event registry changed: %',event_name; END IF;
 END LOOP;
 RAISE NOTICE 'PASS real baseline: 21 tables forced RLS, no runtime grants; all six proposed event types blocked by current audit/outbox registries';
END $$;
