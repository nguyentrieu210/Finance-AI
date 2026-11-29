-- E24 exact reproducible filter and exported byte digest, no personal identifiers in CSV.
CREATE TABLE finance.kpi_export_receipt(
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,actor_id uuid NOT NULL,
 start_at timestamptz NOT NULL,end_exclusive timestamptz NOT NULL,
 definition text NOT NULL CHECK(definition='recorded_review_decisions_v1'),
 counts jsonb NOT NULL CHECK(jsonb_typeof(counts)='object' AND octet_length(counts::text)<=2048),
 content_digest bytea NOT NULL CHECK(octet_length(content_digest)=32),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,id) REFERENCES finance.audit_event(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(isfinite(start_at) AND isfinite(end_exclusive) AND end_exclusive>start_at AND end_exclusive-start_at<=interval '366 days')
);
ALTER TABLE finance.kpi_export_receipt ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.kpi_export_receipt FORCE ROW LEVEL SECURITY;
CREATE TRIGGER kpi_export_immutable BEFORE UPDATE OR DELETE ON finance.kpi_export_receipt
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT INSERT,SELECT ON finance.kpi_export_receipt TO finance_runtime;
CREATE POLICY kpi_export_actor_read ON finance.kpi_export_receipt FOR SELECT TO finance_runtime
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(kpi_export_receipt.tenant_id,kpi_export_receipt.company_id,kpi_export_receipt.actor_id)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE POLICY kpi_export_actor_insert ON finance.kpi_export_receipt FOR INSERT TO finance_runtime
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(kpi_export_receipt.tenant_id,kpi_export_receipt.company_id,kpi_export_receipt.actor_id)
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 AND EXISTS(SELECT 1 FROM finance.audit_event e WHERE (e.tenant_id,e.company_id,e.id,e.actor_id,e.action)=(kpi_export_receipt.tenant_id,kpi_export_receipt.company_id,kpi_export_receipt.id,kpi_export_receipt.actor_id,'KPI_EXPORTED')));
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'KPI_EXPORTED');
END $$;
