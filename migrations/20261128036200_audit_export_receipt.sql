-- E22 bounded audit export. Store the exact filter, redacted content digest
-- and access actor; no raw document data or credentials in the receipt.
CREATE TABLE finance.audit_export_receipt (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,actor_id uuid NOT NULL,
 after_sequence bigint NOT NULL CHECK(after_sequence>=0),
 through_sequence bigint NOT NULL CHECK(through_sequence>after_sequence),
 row_count integer NOT NULL CHECK(row_count BETWEEN 0 AND 1000),
 content_digest bytea NOT NULL CHECK(octet_length(content_digest)=32),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id) REFERENCES finance.company(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id,id) REFERENCES finance.audit_event(tenant_id,company_id,id)
);
ALTER TABLE finance.audit_export_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.audit_export_receipt FORCE ROW LEVEL SECURITY;
CREATE TRIGGER audit_export_receipt_immutable BEFORE UPDATE OR DELETE ON finance.audit_export_receipt
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT INSERT,SELECT ON finance.audit_export_receipt TO finance_runtime;
CREATE POLICY audit_export_receipt_read ON finance.audit_export_receipt FOR SELECT TO finance_runtime
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(audit_export_receipt.tenant_id,audit_export_receipt.company_id,finance.scope_actor())
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE POLICY audit_export_receipt_insert ON finance.audit_export_receipt FOR INSERT TO finance_runtime
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(audit_export_receipt.tenant_id,audit_export_receipt.company_id,finance.scope_actor())
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 AND EXISTS(SELECT 1 FROM finance.audit_event e WHERE (e.tenant_id,e.company_id,e.id,e.actor_id,e.action)=(audit_export_receipt.tenant_id,audit_export_receipt.company_id,audit_export_receipt.id,audit_export_receipt.actor_id,'AUDIT_EXPORTED')));
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'AUDIT_EXPORTED');
END $$;
