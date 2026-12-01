-- Private extension to document_registry.candidate.sql. Not a registered
-- migration. No runtime grants, delivery or purge operations.
ALTER TABLE finance.signing_registry_binding ADD UNIQUE(tenant_id,company_id,envelope_id,revision_id,number_id,number_manifest_hash);
CREATE TABLE finance.signing_publication (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 envelope_id uuid NOT NULL,revision_id uuid NOT NULL,document_id uuid NOT NULL,
 artifact_version bigint NOT NULL,artifact_digest bytea NOT NULL,
 number_id uuid NOT NULL,number_manifest_hash bytea NOT NULL,
 recipients_manifest_hash bytea NOT NULL CHECK(octet_length(recipients_manifest_hash)=32),
 authority_digest bytea NOT NULL CHECK(octet_length(authority_digest)=32),
 validation_digest bytea NOT NULL CHECK(octet_length(validation_digest)=32),
 actor_id uuid NOT NULL,command_id uuid NOT NULL,
 published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 effective_at timestamptz NOT NULL,expires_at timestamptz,
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,number_id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id),
 UNIQUE(tenant_id,company_id,command_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,number_id,number_manifest_hash)
 REFERENCES finance.signing_registry_binding(tenant_id,company_id,envelope_id,revision_id,number_id,number_manifest_hash),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,artifact_version,artifact_digest)
 REFERENCES finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(expires_at IS NULL OR expires_at>effective_at)
);
CREATE TABLE finance.signing_legal_hold (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 envelope_id uuid NOT NULL,revision_id uuid NOT NULL,
 requested_by uuid NOT NULL,approved_by uuid NOT NULL,
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048 AND btrim(reason)<>''),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id) REFERENCES finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id),
 FOREIGN KEY(tenant_id,requested_by) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,approved_by) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(requested_by<>approved_by)
);
CREATE TABLE finance.signing_hold_release (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,hold_id uuid NOT NULL,
 requested_by uuid NOT NULL,approved_by uuid NOT NULL,
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048 AND btrim(reason)<>''),
 released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,hold_id),
 FOREIGN KEY(tenant_id,company_id,hold_id) REFERENCES finance.signing_legal_hold(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,requested_by) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,approved_by) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(requested_by<>approved_by)
);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['signing_publication','signing_legal_hold','signing_hold_release'] LOOP
  EXECUTE format('ALTER TABLE finance.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE finance.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON TABLE finance.%I FROM PUBLIC,finance_runtime',tbl);
  EXECUTE format('CREATE TRIGGER signing_immutable BEFORE UPDATE OR DELETE ON finance.%I FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation()',tbl);
 END LOOP;
END $$;
-- Exact FK binding does not itself certify signing. The future authorized
-- publish command must recheck obligations, trust, head, manifest and audit.
