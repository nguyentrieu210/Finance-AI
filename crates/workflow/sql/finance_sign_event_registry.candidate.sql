-- PROPOSED shared event registry extension. Requires A00/integration lead
-- approval and allocated migration ID. Preserve every existing event kind.
-- Never execute on a shared database from this private candidate.
DO $$
DECLARE table_name text; column_name text; constraint_name text; old_expr text;
BEGIN
 FOR table_name,column_name,constraint_name IN VALUES
  ('audit_event','action','audit_event_action_check'),
  ('outbox','event_type','outbox_event_type_check')
 LOOP
  SELECT pg_get_expr(conbin,conrelid) INTO STRICT old_expr FROM pg_constraint
  WHERE conrelid=to_regclass('finance.'||table_name) AND conname=constraint_name AND contype='c';
  EXECUTE format('ALTER TABLE finance.%I DROP CONSTRAINT %I',table_name,constraint_name);
  EXECUTE format('ALTER TABLE finance.%I ADD CONSTRAINT %I CHECK ((%s) OR %I IN (%L,%L,%L,%L,%L,%L))',
   table_name,constraint_name,old_expr,column_name,
   'SIGNING_APPROVAL_RECORDED','SIGNING_ELECTRONIC_INTENT_RECORDED','SIGNING_DIGITAL_INTENT_RECORDED',
   'SIGNING_ARTIFACT_VERIFIED','SIGNING_RESULT_RECONCILIATION_REQUIRED','SIGNING_WORKFLOW_COMPLETED');
 END LOOP;
END $$;
