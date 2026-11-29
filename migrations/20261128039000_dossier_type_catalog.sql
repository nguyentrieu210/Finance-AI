-- Versioned administrative catalog. No dossier creation or policy activation is authorized by a catalog row.
CREATE TABLE finance.dossier_type_version (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, id uuid NOT NULL,
 code text NOT NULL CHECK(code ~ '^[A-Z][A-Z0-9._-]{0,63}$'),
 version bigint NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
 name text NOT NULL CHECK(octet_length(name) BETWEEN 1 AND 200),
 description text NOT NULL CHECK(octet_length(description)<=2048),
 kind text NOT NULL CHECK(kind IN ('PAYMENT','ADVANCE','SETTLEMENT')),
 policy_id uuid NOT NULL, author_id uuid NOT NULL,
 archived boolean NOT NULL DEFAULT false,
 request_key text NOT NULL CHECK(octet_length(request_key) BETWEEN 1 AND 128),
 request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,code,version),
 UNIQUE(tenant_id,company_id,author_id,request_key),
 FOREIGN KEY(tenant_id,company_id,policy_id) REFERENCES finance.policy_version(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,author_id) REFERENCES finance.identity_subject(tenant_id,id)
);
ALTER TABLE finance.dossier_type_version ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.dossier_type_version FORCE ROW LEVEL SECURITY;
CREATE POLICY dossier_type_admin_read ON finance.dossier_type_version FOR SELECT TO finance_runtime
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(dossier_type_version.tenant_id,dossier_type_version.company_id,finance.scope_actor())
 AND m.role='POLICY_ADMIN' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())));
CREATE POLICY dossier_type_admin_insert ON finance.dossier_type_version FOR INSERT TO finance_runtime
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND author_id=finance.scope_actor()
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(dossier_type_version.tenant_id,dossier_type_version.company_id,finance.scope_actor())
 AND m.role='POLICY_ADMIN' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 AND EXISTS(SELECT 1 FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.id,p.dossier_kind)=(dossier_type_version.tenant_id,dossier_type_version.company_id,dossier_type_version.policy_id,dossier_type_version.kind)
 AND p.state='DRAFT' AND p.author_id=finance.scope_actor()));
CREATE TRIGGER dossier_type_immutable BEFORE UPDATE OR DELETE ON finance.dossier_type_version
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.dossier_type_version TO finance_runtime;
DO $$
DECLARE expr text;
BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'DOSSIER_TYPE_VERSION_CREATED');
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.outbox'::regclass AND conname='outbox_event_type_check';
 EXECUTE 'ALTER TABLE finance.outbox DROP CONSTRAINT outbox_event_type_check';
 EXECUTE format('ALTER TABLE finance.outbox ADD CONSTRAINT outbox_event_type_check CHECK ((%s) OR event_type=%L)',expr,'DOSSIER_TYPE_VERSION_CREATED');
END $$;
