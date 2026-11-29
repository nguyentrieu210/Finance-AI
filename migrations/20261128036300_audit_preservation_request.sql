-- E22: conservative company-level preservation request. D08 remains open.
-- No release/delete grant or destructive retention job is introduced.
CREATE TABLE finance.audit_preservation_request (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,actor_id uuid NOT NULL,
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 4096 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 idem_key text NOT NULL CHECK(idem_key ~ '^[A-Za-z0-9._~-]{1,128}$'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),UNIQUE(tenant_id,company_id,actor_id,idem_key),
 FOREIGN KEY(tenant_id,company_id) REFERENCES finance.company(tenant_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id,id) REFERENCES finance.audit_event(tenant_id,company_id,id)
);
ALTER TABLE finance.audit_preservation_request ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.audit_preservation_request FORCE ROW LEVEL SECURITY;
CREATE TRIGGER audit_preservation_immutable BEFORE UPDATE OR DELETE ON finance.audit_preservation_request
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.audit_preservation_request TO finance_runtime;
CREATE POLICY audit_preservation_read ON finance.audit_preservation_request FOR SELECT TO finance_runtime
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(audit_preservation_request.tenant_id,audit_preservation_request.company_id,finance.scope_actor())
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE POLICY audit_preservation_insert ON finance.audit_preservation_request FOR INSERT TO finance_runtime
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(audit_preservation_request.tenant_id,audit_preservation_request.company_id,finance.scope_actor())
 AND m.role='AUDITOR' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 AND EXISTS(SELECT 1 FROM finance.audit_event e WHERE (e.tenant_id,e.company_id,e.id,e.actor_id,e.action)=(audit_preservation_request.tenant_id,audit_preservation_request.company_id,audit_preservation_request.id,audit_preservation_request.actor_id,'AUDIT_PRESERVATION_REQUESTED')));
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'AUDIT_PRESERVATION_REQUESTED');
END $$;
