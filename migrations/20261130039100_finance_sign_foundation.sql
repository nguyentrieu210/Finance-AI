-- Finance Sign foundation. Owner implementation approval 2026-11-30; independent review pending.
-- Additive; no write command granted to runtime. No CA activation.
-- Finance Sign V2 private schema candidate, SIGN-035/048/064/069/083/090/092/094.
-- NOT a registered SQLx migration. No application grants, production execution,
-- payment/lifecycle transitions or new approval runtime. The integration lead
-- must allocate migration IDs, review ownership, command functions and RLS.
-- Initial slice: sealed financial dossiers. Generic DMS source identity follows
-- the documents engine extension; do not create synthetic financial dossiers.

CREATE TABLE finance.signing_envelope (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, id uuid NOT NULL,
 owner_id uuid NOT NULL, title text NOT NULL CHECK(octet_length(title) BETWEEN 1 AND 512),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id) REFERENCES finance.company(tenant_id,id),
 FOREIGN KEY(tenant_id,owner_id) REFERENCES finance.identity_subject(tenant_id,id)
);

CREATE TABLE finance.signing_envelope_revision (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, id uuid NOT NULL,
 revision bigint NOT NULL CHECK(revision>0), dossier_snapshot_id uuid NOT NULL,
 workflow_version_id uuid NOT NULL, policy_id uuid NOT NULL,
 business_hash bytea NOT NULL CHECK(octet_length(business_hash)=32),
 manifest_hash bytea NOT NULL CHECK(octet_length(manifest_hash)=32),
 sealed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,envelope_id,id),
 UNIQUE(tenant_id,company_id,envelope_id,revision),
 FOREIGN KEY(tenant_id,company_id,envelope_id) REFERENCES finance.signing_envelope(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,dossier_snapshot_id) REFERENCES finance.dossier_snapshot(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,workflow_version_id) REFERENCES finance.workflow_version(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,policy_id) REFERENCES finance.policy_version(tenant_id,company_id,id)
);

-- A single instance of the expanded workflow runtime for this pinned revision.
-- Does not replace the finance dossier's independently guarded lifecycle.
CREATE TABLE finance.signing_workflow_instance (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 id uuid NOT NULL, version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 state text NOT NULL CHECK(state IN ('READY','IN_PROGRESS','BLOCKED','COMPLETED','REJECTED','RETURNED','CANCELLED','EXPIRED','SUPERSEDED')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id) REFERENCES finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id)
);
CREATE UNIQUE INDEX signing_one_live_instance ON finance.signing_workflow_instance(tenant_id,company_id,envelope_id)
 WHERE state IN ('READY','IN_PROGRESS','BLOCKED');

CREATE TABLE finance.signing_activation (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 instance_id uuid NOT NULL, id uuid NOT NULL,
 node_id text NOT NULL CHECK(octet_length(node_id) BETWEEN 1 AND 128),
 branch_id uuid NOT NULL, parent_activation_id uuid,
 event_sequence bigint NOT NULL CHECK(event_sequence>0),
 state text NOT NULL CHECK(state IN ('OPEN','CLAIMED','COMPLETED','RETURNED','REJECTED','CANCELLED','EXPIRED','BLOCKED')),
 version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 due_at timestamptz, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,instance_id,id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,instance_id,event_sequence),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,instance_id)
  REFERENCES finance.signing_workflow_instance(tenant_id,company_id,envelope_id,revision_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,instance_id,parent_activation_id)
  REFERENCES finance.signing_activation(tenant_id,company_id,envelope_id,revision_id,instance_id,id),
 CHECK(parent_activation_id IS NULL OR parent_activation_id<>id)
);

-- One obligation per assignee and action within an activation. An approval
-- receipt is never a digital-signature receipt, even for the same assignee.
CREATE TABLE finance.signing_obligation (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 instance_id uuid NOT NULL, activation_id uuid NOT NULL, id uuid NOT NULL,
 assignee_id uuid NOT NULL, kind text NOT NULL CHECK(kind IN ('APPROVAL','ELECTRONIC_SIGNATURE','DIGITAL_SIGNATURE')),
 gate text CHECK(gate IN ('HANDOFF','ACCEPT')), mandatory boolean NOT NULL,
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,instance_id,activation_id,assignee_id,kind),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,id,kind,assignee_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,instance_id,activation_id)
  REFERENCES finance.signing_activation(tenant_id,company_id,envelope_id,revision_id,instance_id,id),
 FOREIGN KEY(tenant_id,assignee_id) REFERENCES finance.identity_subject(tenant_id,id)
);
CREATE INDEX signing_obligation_inbox ON finance.signing_obligation(tenant_id,company_id,assignee_id,envelope_id,revision_id);

-- Immutable bytes live in versioned object storage, never in this table.
-- The worker must verify the exact object version and manifest before commit.
CREATE TABLE finance.signing_document (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 id uuid NOT NULL, document_ref_id uuid NOT NULL, ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 200),
 purpose text NOT NULL CHECK(purpose IN ('SIGN','ATTACHMENT','READ_ONLY')),
 base_digest bytea NOT NULL CHECK(octet_length(base_digest)=32),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,ordinal),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id) REFERENCES finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id),
 FOREIGN KEY(tenant_id,company_id,document_ref_id) REFERENCES finance.document_ref(tenant_id,company_id,id)
);

CREATE TABLE finance.signing_artifact (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 document_id uuid NOT NULL, version bigint NOT NULL CHECK(version>0),
 sha256_digest bytea NOT NULL CHECK(octet_length(sha256_digest)=32),
 previous_version bigint, previous_digest bytea,
 byte_count bigint NOT NULL CHECK(byte_count BETWEEN 1 AND 104857600),
 object_key text NOT NULL CHECK(octet_length(object_key) BETWEEN 1 AND 1024),
 object_version text NOT NULL CHECK(octet_length(object_version) BETWEEN 1 AND 1024),
 manifest_digest bytea NOT NULL CHECK(octet_length(manifest_digest)=32),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,document_id,version),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id)
  REFERENCES finance.signing_document(tenant_id,company_id,envelope_id,revision_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,previous_version,previous_digest)
  REFERENCES finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest),
 CHECK((version=1 AND previous_version IS NULL AND previous_digest IS NULL)
 OR (version>1 AND previous_version IS NOT NULL AND previous_version=version-1 AND previous_digest IS NOT NULL
 AND octet_length(previous_digest)=32 AND previous_digest<>sha256_digest))
);

CREATE TABLE finance.signing_artifact_head (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 document_id uuid NOT NULL, artifact_version bigint NOT NULL, artifact_digest bytea NOT NULL,
 fence bigint NOT NULL DEFAULT 0 CHECK(fence>=0),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,document_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,artifact_version,artifact_digest)
  REFERENCES finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest)
);

CREATE TABLE finance.signing_transaction (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 document_id uuid NOT NULL, id uuid NOT NULL, obligation_id uuid NOT NULL,
 obligation_kind text NOT NULL DEFAULT 'DIGITAL_SIGNATURE' CHECK(obligation_kind='DIGITAL_SIGNATURE'),
 assignee_id uuid NOT NULL, actor_id uuid NOT NULL,
 input_version bigint NOT NULL, input_digest bytea NOT NULL,
 signing_digest bytea NOT NULL CHECK(octet_length(signing_digest)=32),
 certificate_fingerprint bytea NOT NULL CHECK(octet_length(certificate_fingerprint)=32),
 provider_key text NOT NULL CHECK(provider_key~'^[A-Za-z0-9._-]{1,128}$'),
 provider_request_id text CHECK(octet_length(provider_request_id) BETWEEN 1 AND 256),
 command_id uuid NOT NULL, correlation_id uuid NOT NULL,
 request_hash bytea NOT NULL CHECK(octet_length(request_hash)=32),
 fence bigint NOT NULL CHECK(fence>0), version bigint NOT NULL DEFAULT 1 CHECK(version>0),
 state text NOT NULL CHECK(state IN ('PREPARED','AUTHORIZATION_REQUIRED','SUBMITTED','PENDING','UNKNOWN','SIGNATURE_RECEIVED','VALIDATING','SUCCEEDED','FAILED','CANCELLED','EXPIRED')),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,document_id,id),
 UNIQUE(tenant_id,company_id,command_id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,document_id,fence),
 UNIQUE(tenant_id,company_id,provider_key,provider_request_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,obligation_id,obligation_kind,assignee_id)
  REFERENCES finance.signing_obligation(tenant_id,company_id,envelope_id,revision_id,id,kind,assignee_id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,input_version,input_digest)
  REFERENCES finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest),
 CHECK(expires_at>created_at)
);
-- Durable exclusivity survives local timeout, crash or lease expiry.
CREATE UNIQUE INDEX signing_one_unresolved_attempt ON finance.signing_transaction
 (tenant_id,company_id,envelope_id,revision_id,document_id)
 WHERE state IN ('PREPARED','AUTHORIZATION_REQUIRED','SUBMITTED','PENDING','UNKNOWN','SIGNATURE_RECEIVED','VALIDATING');

CREATE TABLE finance.signing_obligation_receipt (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 obligation_id uuid NOT NULL, id uuid NOT NULL, kind text NOT NULL, assignee_id uuid NOT NULL, actor_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('APPROVED','SIGNED','RETURNED','REJECTED')),
 evidence_digest bytea NOT NULL CHECK(octet_length(evidence_digest)=32),
 authority_digest bytea NOT NULL CHECK(octet_length(authority_digest)=32),
 command_id uuid NOT NULL, correlation_id uuid NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,obligation_id),
 UNIQUE(tenant_id,company_id,command_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,obligation_id,kind,assignee_id)
  REFERENCES finance.signing_obligation(tenant_id,company_id,envelope_id,revision_id,id,kind,assignee_id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 CHECK(decision IN ('RETURNED','REJECTED') OR (kind='APPROVAL' AND decision='APPROVED')
 OR (kind IN ('ELECTRONIC_SIGNATURE','DIGITAL_SIGNATURE') AND decision='SIGNED'))
);

-- Callback is evidence only; never an automatic workflow or financial decision.
CREATE TABLE finance.signing_provider_observation (
 tenant_id uuid NOT NULL, company_id uuid NOT NULL, envelope_id uuid NOT NULL, revision_id uuid NOT NULL,
 document_id uuid NOT NULL, transaction_id uuid NOT NULL, id uuid NOT NULL,
 external_event_key text NOT NULL CHECK(octet_length(external_event_key) BETWEEN 1 AND 256),
 payload_digest bytea NOT NULL CHECK(octet_length(payload_digest)=32),
 authentication_digest bytea NOT NULL CHECK(octet_length(authentication_digest)=32),
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id,id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id,external_event_key),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id)
  REFERENCES finance.signing_transaction(tenant_id,company_id,envelope_id,revision_id,document_id,id)
);

-- No grants or RLS policies until the reviewed scoped command boundary exists.
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY[
  'signing_envelope','signing_envelope_revision','signing_workflow_instance','signing_activation',
  'signing_obligation','signing_document','signing_artifact','signing_artifact_head',
  'signing_transaction','signing_obligation_receipt','signing_provider_observation'
 ] LOOP
  EXECUTE format('ALTER TABLE finance.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE finance.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON TABLE finance.%I FROM PUBLIC, finance_runtime',tbl);
 END LOOP;
 FOREACH tbl IN ARRAY ARRAY[
  'signing_envelope_revision','signing_obligation','signing_document','signing_artifact',
  'signing_obligation_receipt','signing_provider_observation'
 ] LOOP
  EXECUTE format('CREATE TRIGGER signing_immutable BEFORE UPDATE OR DELETE ON finance.%I FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation()',tbl);
 END LOOP;
END $$;

-- Internal storage primitive, not a public command or security-definer API.
-- A reviewed command must lock live identity/grants, verify PDF/field/consent
-- context and atomically append existing audit/outbox records before exposing it.
-- Direct-assignee initial slice; delegation and external signers not enabled.
CREATE FUNCTION finance.signing_prepare_attempt_candidate(
 p_t uuid,p_c uuid,p_e uuid,p_r uuid,p_d uuid,p_o uuid,p_actor uuid,
 p_id uuid,p_command uuid,p_correlation uuid,p_request_hash bytea,
 p_input_version bigint,p_input_digest bytea,p_digest bytea,p_cert bytea,
 p_provider text,p_expires timestamptz
) RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE
 old finance.signing_transaction%ROWTYPE;
 head finance.signing_artifact_head%ROWTYPE;
 stamp timestamptz:=clock_timestamp();
 next_fence bigint;
BEGIN
 IF p_t IS DISTINCT FROM finance.scope_tenant() OR p_c IS DISTINCT FROM finance.scope_company()
 OR p_actor IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'scope mismatch' USING ERRCODE='42501'; END IF;
 IF p_t IS NULL OR p_c IS NULL OR p_actor IS NULL OR p_e IS NULL OR p_r IS NULL
 OR p_d IS NULL OR p_o IS NULL OR p_id IS NULL OR p_command IS NULL OR p_correlation IS NULL
 OR p_request_hash IS NULL OR octet_length(p_request_hash)<>32
 OR p_input_version IS NULL OR p_input_digest IS NULL OR octet_length(p_input_digest)<>32
 OR p_digest IS NULL OR octet_length(p_digest)<>32
 OR p_cert IS NULL OR octet_length(p_cert)<>32 OR p_provider IS NULL
 THEN RAISE EXCEPTION 'missing attempt binding' USING ERRCODE='23514'; END IF;

 -- Serialize logical command replay even when a competing request names
 -- another envelope. No external network call occurs while locks are held.
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.sign.prepare/'||p_t::text||'/'||p_c::text||'/'||p_command::text,0));
 SELECT * INTO old FROM finance.signing_transaction z WHERE
 (z.tenant_id,z.company_id,z.command_id)=(p_t,p_c,p_command);
 IF FOUND THEN
  IF (old.envelope_id,old.revision_id,old.document_id,old.obligation_id,old.actor_id,
      old.id,old.correlation_id,old.request_hash,old.input_version,old.input_digest,
      old.signing_digest,old.certificate_fingerprint,old.provider_key,old.expires_at)
   IS DISTINCT FROM
     (p_e,p_r,p_d,p_o,p_actor,p_id,p_correlation,p_request_hash,p_input_version,p_input_digest,
      p_digest,p_cert,p_provider,p_expires)
  THEN RAISE EXCEPTION 'command replay conflict' USING ERRCODE='23514'; END IF;
  RETURN old.id;
 END IF;
 IF p_expires IS NULL OR p_expires<=stamp OR p_expires>stamp+interval '30 minutes' THEN
  RAISE EXCEPTION 'invalid attempt expiry' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM finance.signing_envelope e
 WHERE (e.tenant_id,e.company_id,e.id)=(p_t,p_c,p_e) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown envelope' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(
  SELECT 1 FROM finance.signing_obligation o
  JOIN finance.signing_activation a ON
  (a.tenant_id,a.company_id,a.envelope_id,a.revision_id,a.instance_id,a.id)=
  (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id,o.activation_id)
  JOIN finance.signing_workflow_instance i ON
  (i.tenant_id,i.company_id,i.envelope_id,i.revision_id,i.id)=
  (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id)
  WHERE (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.id)=(p_t,p_c,p_e,p_r,p_o)
  AND o.assignee_id=p_actor AND o.kind='DIGITAL_SIGNATURE'
  AND a.state IN ('OPEN','CLAIMED') AND (a.due_at IS NULL OR a.due_at>stamp)
  AND i.state='IN_PROGRESS'
  AND NOT EXISTS(SELECT 1 FROM finance.signing_obligation_receipt b WHERE
  (b.tenant_id,b.company_id,b.envelope_id,b.revision_id,b.obligation_id)=(p_t,p_c,p_e,p_r,p_o))
 ) THEN RAISE EXCEPTION 'inactive obligation' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.signing_document d WHERE
  (d.tenant_id,d.company_id,d.envelope_id,d.revision_id,d.id)=(p_t,p_c,p_e,p_r,p_d)
  AND d.purpose='SIGN') THEN
  RAISE EXCEPTION 'document not signable' USING ERRCODE='23514';
 END IF;
 -- An unresolved attempt on an older business revision must reconcile
 -- before a replacement revision can initiate any signature.
 IF EXISTS(SELECT 1 FROM finance.signing_transaction x WHERE
  (x.tenant_id,x.company_id,x.envelope_id)=(p_t,p_c,p_e)
  AND x.revision_id<>p_r AND x.state IN ('PREPARED','AUTHORIZATION_REQUIRED','SUBMITTED','PENDING','UNKNOWN','SIGNATURE_RECEIVED','VALIDATING'))
 THEN RAISE EXCEPTION 'previous revision unresolved' USING ERRCODE='23514'; END IF;
 SELECT * INTO head FROM finance.signing_artifact_head h WHERE
 (h.tenant_id,h.company_id,h.envelope_id,h.revision_id,h.document_id)=(p_t,p_c,p_e,p_r,p_d) FOR UPDATE;
 IF NOT FOUND OR (head.artifact_version,head.artifact_digest) IS DISTINCT FROM (p_input_version,p_input_digest) THEN
  RAISE EXCEPTION 'artifact head changed' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM finance.signing_transaction x WHERE
  (x.tenant_id,x.company_id,x.envelope_id,x.revision_id,x.document_id)=(p_t,p_c,p_e,p_r,p_d)
  AND x.state IN ('PREPARED','AUTHORIZATION_REQUIRED','SUBMITTED','PENDING','UNKNOWN','SIGNATURE_RECEIVED','VALIDATING'))
 THEN RAISE EXCEPTION 'signature already unresolved' USING ERRCODE='23514'; END IF;
 UPDATE finance.signing_artifact_head h SET fence=h.fence+1 WHERE
 (h.tenant_id,h.company_id,h.envelope_id,h.revision_id,h.document_id)=(p_t,p_c,p_e,p_r,p_d)
 RETURNING h.fence INTO next_fence;
 INSERT INTO finance.signing_transaction(
 tenant_id,company_id,envelope_id,revision_id,document_id,id,obligation_id,assignee_id,actor_id,
 input_version,input_digest,signing_digest,certificate_fingerprint,provider_key,command_id,
 correlation_id,request_hash,fence,state,expires_at,created_at)
 VALUES(p_t,p_c,p_e,p_r,p_d,p_id,p_o,p_actor,p_actor,p_input_version,p_input_digest,
 p_digest,p_cert,p_provider,p_command,p_correlation,p_request_hash,next_fence,'PREPARED',p_expires,stamp);
 RETURN p_id;
END $$;
REVOKE ALL ON FUNCTION finance.signing_prepare_attempt_candidate(
 uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bytea,bigint,bytea,bytea,bytea,text,timestamptz
) FROM PUBLIC,finance_runtime;
-- Private extension to finance_sign_storage.candidate.sql; NOT a migration.
-- A trusted command must create the challenge from the authenticated session
-- and current policy, and calculate the Rust evidence digest. No public grants.
CREATE TABLE finance.signing_consent_challenge (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,envelope_id uuid NOT NULL,revision_id uuid NOT NULL,
 id uuid NOT NULL,obligation_id uuid NOT NULL,kind text NOT NULL,assignee_id uuid NOT NULL,
 actor_id uuid NOT NULL,command_id uuid NOT NULL,correlation_id uuid NOT NULL,
 binding_hash bytea NOT NULL CHECK(octet_length(binding_hash)=32),
 transaction_document_id uuid,transaction_id uuid,
 minimum_assurance text NOT NULL CHECK(minimum_assurance IN ('AUTHENTICATED','STEP_UP')),
 issued_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,command_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,obligation_id,kind,assignee_id)
 REFERENCES finance.signing_obligation(tenant_id,company_id,envelope_id,revision_id,id,kind,assignee_id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,transaction_document_id,transaction_id)
 REFERENCES finance.signing_transaction(tenant_id,company_id,envelope_id,revision_id,document_id,id),
 CHECK(expires_at>issued_at AND expires_at<=issued_at+interval '10 minutes'),
 CHECK((kind='DIGITAL_SIGNATURE' AND transaction_document_id IS NOT NULL AND transaction_id IS NOT NULL)
 OR (kind<>'DIGITAL_SIGNATURE' AND transaction_document_id IS NULL AND transaction_id IS NULL))
);

-- A consent record is not an obligation receipt: DIGITAL_SIGNATURE consent
-- never creates a SIGNED decision without validated provider output.
CREATE TABLE finance.signing_consent_evidence (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,challenge_id uuid NOT NULL,
 evidence_hash bytea NOT NULL CHECK(octet_length(evidence_hash)=32),
 authentication_evidence_hash bytea NOT NULL CHECK(octet_length(authentication_evidence_hash)=32),
 assurance text NOT NULL CHECK(assurance IN ('AUTHENTICATED','STEP_UP')),
 authenticated_at timestamptz NOT NULL,recorded_at timestamptz NOT NULL,
 PRIMARY KEY(tenant_id,company_id,challenge_id),
 FOREIGN KEY(tenant_id,company_id,challenge_id) REFERENCES finance.signing_consent_challenge(tenant_id,company_id,id),
 CHECK(authenticated_at<=recorded_at)
);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['signing_consent_challenge','signing_consent_evidence'] LOOP
  EXECUTE format('ALTER TABLE finance.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE finance.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON TABLE finance.%I FROM PUBLIC, finance_runtime',tbl);
  EXECUTE format('CREATE TRIGGER signing_immutable BEFORE UPDATE OR DELETE ON finance.%I FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation()',tbl);
 END LOOP;
END $$;

-- Private single-use persistence primitive. The reviewed command must supply
-- verified authentication/authority, derive current binding under locks, and
-- commit audit/outbox atomically. The candidate grants no runtime execution.
-- Initial slice: direct assignee only, not delegation or external signers.
CREATE FUNCTION finance.signing_consume_consent_candidate(
 p_t uuid,p_c uuid,p_a uuid,p_id uuid,p_command uuid,p_binding bytea,
 p_evidence bytea,p_auth_evidence bytea,p_assurance text,
 p_authenticated_at timestamptz,p_recorded_at timestamptz,p_explicit boolean
) RETURNS bytea LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE ch finance.signing_consent_challenge%ROWTYPE;
 prior finance.signing_consent_evidence%ROWTYPE;
 stamp timestamptz:=clock_timestamp();
BEGIN
 IF p_t IS NULL OR p_c IS NULL OR p_a IS NULL
 OR p_t IS DISTINCT FROM finance.scope_tenant() OR p_c IS DISTINCT FROM finance.scope_company()
 OR p_a IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'scope mismatch' USING ERRCODE='42501'; END IF;
 IF p_explicit IS DISTINCT FROM true OR p_evidence IS NULL OR octet_length(p_evidence)<>32
 OR p_auth_evidence IS NULL OR octet_length(p_auth_evidence)<>32 OR p_assurance IS NULL
 OR p_assurance NOT IN ('AUTHENTICATED','STEP_UP')
 OR p_authenticated_at IS NULL OR p_recorded_at IS NULL
 THEN RAISE EXCEPTION 'missing verified confirmation' USING ERRCODE='23514'; END IF;
 SELECT * INTO ch FROM finance.signing_consent_challenge z WHERE
 (z.tenant_id,z.company_id,z.id)=(p_t,p_c,p_id);
 IF NOT FOUND OR ch.actor_id IS DISTINCT FROM p_a OR ch.assignee_id IS DISTINCT FROM p_a
 OR ch.command_id IS DISTINCT FROM p_command OR ch.binding_hash IS DISTINCT FROM p_binding
 THEN RAISE EXCEPTION 'challenge binding mismatch' USING ERRCODE='23514'; END IF;
 -- Match the lock order of signing_prepare_attempt_candidate (envelope first).
 PERFORM 1 FROM finance.signing_envelope e WHERE
 (e.tenant_id,e.company_id,e.id)=(p_t,p_c,ch.envelope_id) FOR UPDATE;
 SELECT * INTO prior FROM finance.signing_consent_evidence z WHERE
 (z.tenant_id,z.company_id,z.challenge_id)=(p_t,p_c,p_id);
 IF FOUND THEN
  IF (prior.evidence_hash,prior.authentication_evidence_hash,prior.assurance,prior.authenticated_at,prior.recorded_at)
   IS DISTINCT FROM (p_evidence,p_auth_evidence,p_assurance,p_authenticated_at,p_recorded_at)
  THEN RAISE EXCEPTION 'consent replay conflict' USING ERRCODE='23514'; END IF;
  RETURN prior.evidence_hash;
 END IF;
 -- Refresh time after waiting for the serialization lock.
 stamp:=clock_timestamp();
 IF stamp<ch.issued_at OR stamp>=ch.expires_at
 OR p_recorded_at<ch.issued_at OR p_recorded_at>=ch.expires_at
 OR p_recorded_at>stamp OR p_recorded_at<stamp-interval '30 seconds'
 OR p_authenticated_at>p_recorded_at
 OR (ch.minimum_assurance='STEP_UP' AND (p_assurance<>'STEP_UP' OR p_authenticated_at<ch.issued_at))
 THEN RAISE EXCEPTION 'expired or insufficient assurance' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(
  SELECT 1 FROM finance.signing_obligation o
  JOIN finance.signing_activation a ON
   (a.tenant_id,a.company_id,a.envelope_id,a.revision_id,a.instance_id,a.id)=
   (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id,o.activation_id)
  JOIN finance.signing_workflow_instance i ON
   (i.tenant_id,i.company_id,i.envelope_id,i.revision_id,i.id)=
   (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id)
  WHERE (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.id)=
   (p_t,p_c,ch.envelope_id,ch.revision_id,ch.obligation_id)
  AND a.state IN ('OPEN','CLAIMED') AND (a.due_at IS NULL OR a.due_at>stamp)
  AND i.state='IN_PROGRESS'
  AND NOT EXISTS(SELECT 1 FROM finance.signing_obligation_receipt b WHERE
   (b.tenant_id,b.company_id,b.envelope_id,b.revision_id,b.obligation_id)=
   (p_t,p_c,ch.envelope_id,ch.revision_id,ch.obligation_id))
 ) THEN RAISE EXCEPTION 'inactive obligation' USING ERRCODE='23514'; END IF;
 IF ch.kind='DIGITAL_SIGNATURE' AND NOT EXISTS(
  SELECT 1 FROM finance.signing_transaction x
  JOIN finance.signing_artifact_head h ON
   (h.tenant_id,h.company_id,h.envelope_id,h.revision_id,h.document_id)=
   (x.tenant_id,x.company_id,x.envelope_id,x.revision_id,x.document_id)
  WHERE (x.tenant_id,x.company_id,x.envelope_id,x.revision_id,x.document_id,x.id)=
   (p_t,p_c,ch.envelope_id,ch.revision_id,ch.transaction_document_id,ch.transaction_id)
  AND x.obligation_id=ch.obligation_id AND x.actor_id=p_a
  AND x.state IN ('PREPARED','AUTHORIZATION_REQUIRED') AND x.expires_at>stamp
  AND (h.artifact_version,h.artifact_digest,h.fence)=(x.input_version,x.input_digest,x.fence)
 ) THEN RAISE EXCEPTION 'inactive signature intent' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.signing_consent_evidence
 VALUES(p_t,p_c,p_id,p_evidence,p_auth_evidence,p_assurance,p_authenticated_at,p_recorded_at);
 RETURN p_evidence;
END $$;
REVOKE ALL ON FUNCTION finance.signing_consume_consent_candidate(
 uuid,uuid,uuid,uuid,uuid,bytea,bytea,bytea,text,timestamptz,timestamptz,boolean
) FROM PUBLIC,finance_runtime;
-- Private command composition, not a migration or HTTP handler.
-- Requires reviewed runtime authorization and shared event registry changes.
-- All hashes, session assurance and current binding must be server derived
-- after rechecking current identity, membership, policy and assignment.
-- Digital consent records intent ONLY. No CA call or signed receipt.
CREATE FUNCTION finance.signing_confirm_command_candidate(
 p_t uuid,p_c uuid,p_actor uuid,p_challenge uuid,p_command uuid,
 p_binding bytea,p_evidence bytea,p_auth_evidence bytea,p_authority bytea,
 p_assurance text,p_authenticated_at timestamptz,p_recorded_at timestamptz,
 p_explicit boolean
) RETURNS uuid LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE
 ch finance.signing_consent_challenge%ROWTYPE;
 receipt finance.signing_obligation_receipt%ROWTYPE;
 ev text; decision text; evidence bytea; already_consumed boolean;
BEGIN
 IF p_t IS NULL OR p_c IS NULL OR p_actor IS NULL
 OR p_t IS DISTINCT FROM finance.scope_tenant()
 OR p_c IS DISTINCT FROM finance.scope_company()
 OR p_actor IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'scope mismatch' USING ERRCODE='42501'; END IF;
 IF p_authority IS NULL OR octet_length(p_authority)<>32 THEN
  RAISE EXCEPTION 'missing authority evidence' USING ERRCODE='23514';
 END IF;
 SELECT * INTO ch FROM finance.signing_consent_challenge z
 WHERE (z.tenant_id,z.company_id,z.id)=(p_t,p_c,p_challenge);
 IF NOT FOUND OR ch.actor_id IS DISTINCT FROM p_actor
 OR ch.assignee_id IS DISTINCT FROM p_actor OR ch.command_id IS DISTINCT FROM p_command
 THEN RAISE EXCEPTION 'challenge mismatch' USING ERRCODE='23514'; END IF;
 -- Reuse the same envelope serialization lock as the consent/CA commands.
 PERFORM 1 FROM finance.signing_envelope e
 WHERE (e.tenant_id,e.company_id,e.id)=(p_t,p_c,ch.envelope_id) FOR UPDATE;
 SELECT EXISTS(SELECT 1 FROM finance.signing_consent_evidence z WHERE (z.tenant_id,z.company_id,z.challenge_id)=(p_t,p_c,p_challenge)) INTO already_consumed;
 IF ch.kind='APPROVAL' AND EXISTS(SELECT 1 FROM finance.signing_envelope e WHERE (e.tenant_id,e.company_id,e.id,e.owner_id)=(p_t,p_c,ch.envelope_id,p_actor)) THEN
  RAISE EXCEPTION 'self approval' USING ERRCODE='23514'; END IF;
 evidence:=finance.signing_consume_consent_candidate(p_t,p_c,p_actor,p_challenge,p_command,
   p_binding,p_evidence,p_auth_evidence,p_assurance,p_authenticated_at,p_recorded_at,p_explicit);
 CASE ch.kind
  WHEN 'APPROVAL' THEN ev:='SIGNING_APPROVAL_RECORDED'; decision:='APPROVED';
  WHEN 'ELECTRONIC_SIGNATURE' THEN
   -- An electronic signing receipt requires a verified final artifact/evidence
   -- bundle; this initial slice records explicit intent only.
   ev:='SIGNING_ELECTRONIC_INTENT_RECORDED'; decision:=NULL;
  WHEN 'DIGITAL_SIGNATURE' THEN ev:='SIGNING_DIGITAL_INTENT_RECORDED'; decision:=NULL;
  ELSE RAISE EXCEPTION 'unsupported obligation' USING ERRCODE='23514';
 END CASE;
 -- All effects share the existing audit/outbox, no second event store.
 -- On conflict, compare exact receipt data, not merely the command ID.
 IF EXISTS(SELECT 1 FROM finance.audit_event a WHERE
  (a.tenant_id,a.company_id,a.command_id,a.action)=(p_t,p_c,p_command,ev))
 THEN
  IF NOT EXISTS(SELECT 1 FROM finance.outbox b WHERE
   (b.tenant_id,b.company_id,b.command_id,b.event_type,b.resource_id)=(p_t,p_c,p_command,ev,ch.obligation_id))
  OR NOT EXISTS(SELECT 1 FROM finance.audit_event a WHERE
   (a.tenant_id,a.company_id,a.command_id,a.action,a.actor_id,a.resource_id,a.correlation_id)=
    (p_t,p_c,p_command,ev,p_actor,ch.obligation_id,ch.correlation_id))
  THEN RAISE EXCEPTION 'inconsistent event replay' USING ERRCODE='23514'; END IF;
  IF decision IS NOT NULL THEN
   SELECT * INTO receipt FROM finance.signing_obligation_receipt r WHERE
    (r.tenant_id,r.company_id,r.command_id)=(p_t,p_c,p_command);
   IF NOT FOUND OR (receipt.obligation_id,receipt.actor_id,receipt.evidence_digest,receipt.authority_digest,receipt.decision)
    IS DISTINCT FROM (ch.obligation_id,p_actor,evidence,p_authority,decision)
   THEN RAISE EXCEPTION 'receipt replay conflict' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN p_command;
 END IF;
 IF already_consumed THEN RAISE EXCEPTION 'consent consumed outside command' USING ERRCODE='23514'; END IF;
 -- Authority hash is separately tied to the immutable confirmation receipt.
 -- For intent-only actions it must be incorporated in the server-derived
 -- binding hash; the command does not accept a caller-provided grant.
 IF decision IS NOT NULL THEN
  INSERT INTO finance.signing_obligation_receipt(
   tenant_id,company_id,envelope_id,revision_id,obligation_id,id,kind,assignee_id,actor_id,
   decision,evidence_digest,authority_digest,command_id,correlation_id)
  VALUES(p_t,p_c,ch.envelope_id,ch.revision_id,ch.obligation_id,p_command,ch.kind,ch.assignee_id,p_actor,
   decision,evidence,p_authority,p_command,ch.correlation_id);
 END IF;
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(p_t,p_c,p_command,p_actor,p_command,ch.correlation_id,ch.obligation_id,ev);
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(p_t,p_c,p_command,p_command,ch.obligation_id,ev);
 RETURN p_command;
END $$;
REVOKE ALL ON FUNCTION finance.signing_confirm_command_candidate(
 uuid,uuid,uuid,uuid,uuid,bytea,bytea,bytea,bytea,text,timestamptz,timestamptz,boolean
) FROM PUBLIC,finance_runtime;
-- Private, unregistered finalization candidate (SIGN-069/092/094).
-- Only a trusted worker may derive the verified result, after checking the
-- provider signature, certificate, consent, field inventory, complete PDF
-- lineage, policy and object readback. Hashes here are references, NOT proof.
-- Initial slice: one signable document, one complete digital obligation.
-- No runtime grants, no automatic workflow advance or payment transition.
CREATE TABLE finance.signing_finalization (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,envelope_id uuid NOT NULL,revision_id uuid NOT NULL,
 document_id uuid NOT NULL,transaction_id uuid NOT NULL,command_id uuid NOT NULL,
 observation_id uuid NOT NULL,challenge_id uuid NOT NULL,worker_id uuid NOT NULL,
 input_version bigint NOT NULL,input_digest bytea NOT NULL,
 fence bigint NOT NULL CHECK(fence>0),attempt_version bigint NOT NULL CHECK(attempt_version>0),
 request_digest bytea NOT NULL CHECK(octet_length(request_digest)=32),
 output_digest bytea NOT NULL CHECK(octet_length(output_digest)=32),
 output_bytes bigint NOT NULL CHECK(output_bytes BETWEEN 1 AND 104857600),
 object_key text NOT NULL CHECK(octet_length(object_key) BETWEEN 1 AND 1024),
 object_version text NOT NULL CHECK(octet_length(object_version) BETWEEN 1 AND 1024),
 manifest_digest bytea NOT NULL CHECK(octet_length(manifest_digest)=32),
 validation_digest bytea NOT NULL CHECK(octet_length(validation_digest)=32),
 authority_digest bytea NOT NULL CHECK(octet_length(authority_digest)=32),
 disposition text NOT NULL CHECK(disposition IN ('COMMITTED','RECONCILIATION_REQUIRED')),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,command_id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id)
 REFERENCES finance.signing_transaction(tenant_id,company_id,envelope_id,revision_id,document_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id,observation_id)
 REFERENCES finance.signing_provider_observation(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id,id),
 FOREIGN KEY(tenant_id,company_id,challenge_id) REFERENCES finance.signing_consent_evidence(tenant_id,company_id,challenge_id),
 FOREIGN KEY(tenant_id,worker_id) REFERENCES finance.identity_subject(tenant_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id,document_id,input_version,input_digest)
 REFERENCES finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest)
);
ALTER TABLE finance.signing_finalization ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.signing_finalization FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE finance.signing_finalization FROM PUBLIC,finance_runtime;
CREATE TRIGGER signing_immutable BEFORE UPDATE OR DELETE ON finance.signing_finalization
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();

CREATE FUNCTION finance.signing_finalize_candidate(
 p_t uuid,p_c uuid,p_worker uuid,p_e uuid,p_r uuid,p_d uuid,p_tx uuid,p_cmd uuid,
 p_observation uuid,p_challenge uuid,p_attempt_version bigint,p_fence bigint,
 p_request bytea,p_output bytea,p_bytes bigint,p_key text,p_object_version text,
 p_manifest bytea,p_validation bytea,p_authority bytea
) RETURNS text LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE x finance.signing_transaction%ROWTYPE; h finance.signing_artifact_head%ROWTYPE;
 prior finance.signing_finalization%ROWTYPE; result text; ev text; input_bytes bigint;
BEGIN
 IF p_t IS NULL OR p_c IS NULL OR p_worker IS NULL
 OR p_t IS DISTINCT FROM finance.scope_tenant() OR p_c IS DISTINCT FROM finance.scope_company()
 OR p_worker IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'worker scope mismatch' USING ERRCODE='42501'; END IF;
 -- Worker grant and validated PDF are mandatory in the future command layer;
 -- this storage primitive cannot establish either from these inputs.
 IF p_cmd IS NULL OR p_request IS NULL OR p_output IS NULL OR p_manifest IS NULL
 OR p_validation IS NULL OR p_authority IS NULL
 OR octet_length(p_request)<>32 OR octet_length(p_output)<>32 OR octet_length(p_manifest)<>32
 OR octet_length(p_validation)<>32 OR octet_length(p_authority)<>32
 OR p_attempt_version IS NULL OR p_fence IS NULL OR p_bytes IS NULL
 OR p_key IS NULL OR p_object_version IS NULL
 THEN RAISE EXCEPTION 'missing result evidence' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM finance.signing_envelope e WHERE (e.tenant_id,e.company_id,e.id)=(p_t,p_c,p_e) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown envelope' USING ERRCODE='23514'; END IF;
 SELECT * INTO x FROM finance.signing_transaction z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.document_id,z.id)=(p_t,p_c,p_e,p_r,p_d,p_tx) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown transaction' USING ERRCODE='23514'; END IF;
 SELECT * INTO prior FROM finance.signing_finalization z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.document_id,z.transaction_id)=(p_t,p_c,p_e,p_r,p_d,p_tx);
 IF FOUND THEN
  IF (prior.command_id,prior.observation_id,prior.challenge_id,prior.worker_id,prior.attempt_version,prior.fence,
   prior.request_digest,prior.output_digest,prior.output_bytes,prior.object_key,prior.object_version,prior.manifest_digest,prior.validation_digest,prior.authority_digest)
  IS DISTINCT FROM (p_cmd,p_observation,p_challenge,p_worker,p_attempt_version,p_fence,p_request,p_output,p_bytes,p_key,p_object_version,p_manifest,p_validation,p_authority)
  THEN RAISE EXCEPTION 'finalization replay conflict' USING ERRCODE='23514'; END IF;
  RETURN prior.disposition;
 END IF;
 IF x.request_hash IS DISTINCT FROM p_request OR x.fence IS DISTINCT FROM p_fence
 OR x.provider_request_id IS NULL OR x.input_digest=p_output
 THEN RAISE EXCEPTION 'result binding mismatch' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.signing_provider_observation z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.document_id,z.transaction_id,z.id)=(p_t,p_c,p_e,p_r,p_d,p_tx,p_observation))
 THEN RAISE EXCEPTION 'provider evidence missing' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.signing_consent_challenge ch
 JOIN finance.signing_consent_evidence ce ON (ce.tenant_id,ce.company_id,ce.challenge_id)=(ch.tenant_id,ch.company_id,ch.id)
 JOIN finance.audit_event a ON (a.tenant_id,a.company_id,a.command_id,a.actor_id,a.resource_id,a.action)=
 (ch.tenant_id,ch.company_id,ch.command_id,ch.actor_id,ch.obligation_id,'SIGNING_DIGITAL_INTENT_RECORDED')
 WHERE (ch.tenant_id,ch.company_id,ch.envelope_id,ch.revision_id,ch.transaction_document_id,ch.transaction_id,ch.id,ch.obligation_id,ch.actor_id)=
 (p_t,p_c,p_e,p_r,p_d,p_tx,p_challenge,x.obligation_id,x.actor_id) AND ch.kind='DIGITAL_SIGNATURE')
 THEN RAISE EXCEPTION 'bound consent missing' USING ERRCODE='23514'; END IF;
 SELECT byte_count INTO STRICT input_bytes FROM finance.signing_artifact z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.document_id,z.version,z.sha256_digest)=
 (p_t,p_c,p_e,p_r,p_d,x.input_version,x.input_digest);
 IF p_bytes<=input_bytes THEN RAISE EXCEPTION 'not incremental' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT h FROM finance.signing_artifact_head z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.document_id)=(p_t,p_c,p_e,p_r,p_d) FOR UPDATE;
 result:='RECONCILIATION_REQUIRED'; ev:='SIGNING_RESULT_RECONCILIATION_REQUIRED';
 IF x.state='VALIDATING' AND x.version=p_attempt_version
 AND (h.artifact_version,h.artifact_digest,h.fence)=(x.input_version,x.input_digest,x.fence)
 AND (SELECT count(*) FROM finance.signing_document z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.purpose)=(p_t,p_c,p_e,p_r,'SIGN'))=1
 AND EXISTS(SELECT 1 FROM finance.signing_obligation o
 JOIN finance.signing_activation a ON (a.tenant_id,a.company_id,a.envelope_id,a.revision_id,a.instance_id,a.id)=
 (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id,o.activation_id)
 JOIN finance.signing_workflow_instance i ON (i.tenant_id,i.company_id,i.envelope_id,i.revision_id,i.id)=
 (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id)
 WHERE (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.id)=(p_t,p_c,p_e,p_r,x.obligation_id)
 AND a.state IN ('OPEN','CLAIMED') AND (a.due_at IS NULL OR a.due_at>clock_timestamp()) AND i.state='IN_PROGRESS')
 AND NOT EXISTS(SELECT 1 FROM finance.signing_obligation_receipt z WHERE
 (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.obligation_id)=(p_t,p_c,p_e,p_r,x.obligation_id))
 THEN
  INSERT INTO finance.signing_artifact(tenant_id,company_id,envelope_id,revision_id,document_id,version,sha256_digest,previous_version,previous_digest,byte_count,object_key,object_version,manifest_digest)
  VALUES(p_t,p_c,p_e,p_r,p_d,x.input_version+1,p_output,x.input_version,x.input_digest,p_bytes,p_key,p_object_version,p_manifest);
  UPDATE finance.signing_artifact_head z SET artifact_version=x.input_version+1,artifact_digest=p_output
  WHERE (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.document_id,z.artifact_version,z.artifact_digest,z.fence)=
  (p_t,p_c,p_e,p_r,p_d,x.input_version,x.input_digest,x.fence);
  IF NOT FOUND THEN RAISE EXCEPTION 'head compare-and-swap failed' USING ERRCODE='23514'; END IF;
  INSERT INTO finance.signing_obligation_receipt(tenant_id,company_id,envelope_id,revision_id,obligation_id,id,kind,assignee_id,actor_id,decision,evidence_digest,authority_digest,command_id,correlation_id)
  VALUES(p_t,p_c,p_e,p_r,x.obligation_id,p_cmd,'DIGITAL_SIGNATURE',x.assignee_id,x.actor_id,'SIGNED',p_validation,p_authority,p_cmd,x.correlation_id);
  UPDATE finance.signing_transaction z SET state='SUCCEEDED',version=z.version+1 WHERE
  (z.tenant_id,z.company_id,z.envelope_id,z.revision_id,z.document_id,z.id,z.version,z.state)=
  (p_t,p_c,p_e,p_r,p_d,p_tx,p_attempt_version,'VALIDATING');
  IF NOT FOUND THEN RAISE EXCEPTION 'attempt compare-and-swap failed' USING ERRCODE='23514'; END IF;
  result:='COMMITTED'; ev:='SIGNING_ARTIFACT_VERIFIED';
 END IF;
 -- A stale result is retained outside the head, with its object reference.
 -- No task completion or competing attempt is granted by this disposition.
 INSERT INTO finance.signing_finalization(tenant_id,company_id,envelope_id,revision_id,document_id,transaction_id,command_id,observation_id,challenge_id,worker_id,input_version,input_digest,fence,attempt_version,request_digest,output_digest,output_bytes,object_key,object_version,manifest_digest,validation_digest,authority_digest,disposition)
 VALUES(p_t,p_c,p_e,p_r,p_d,p_tx,p_cmd,p_observation,p_challenge,p_worker,x.input_version,x.input_digest,p_fence,p_attempt_version,p_request,p_output,p_bytes,p_key,p_object_version,p_manifest,p_validation,p_authority,result);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(p_t,p_c,p_cmd,p_worker,p_cmd,x.correlation_id,x.obligation_id,ev);
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(p_t,p_c,p_cmd,p_cmd,x.obligation_id,ev);
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION finance.signing_finalize_candidate(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,bigint,bigint,bytea,bytea,bigint,text,text,bytea,bytea,bytea) FROM PUBLIC,finance_runtime;
-- SIGN-074/075: private pre-seal number allocation candidate, not a migration.
-- The existing authority/command/audit boundary must be wired before use.
CREATE TABLE finance.signing_registry_book (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,
 book_code text NOT NULL CHECK(book_code~'^[A-Z0-9_-]{1,32}$'),
 calendar_year integer NOT NULL CHECK(calendar_year BETWEEN 2000 AND 9999),
 next_number bigint NOT NULL DEFAULT 1 CHECK(next_number BETWEEN 1 AND 9007199254740991),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,book_code,calendar_year),
 FOREIGN KEY(tenant_id,company_id) REFERENCES finance.company(tenant_id,id)
);
-- Reservation precedes sealing. It pins the prospective revision ordinal,
-- rather than creating a fake sealed revision or changing an existing PDF.
CREATE TABLE finance.signing_registry_number (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,book_id uuid NOT NULL,
 id uuid NOT NULL,envelope_id uuid NOT NULL,revision_number bigint NOT NULL CHECK(revision_number>0),
 serial bigint NOT NULL CHECK(serial>0),command_id uuid NOT NULL,actor_id uuid NOT NULL,
 allocated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,book_id,serial),
 UNIQUE(tenant_id,company_id,command_id),
 UNIQUE(tenant_id,company_id,envelope_id,revision_number),
 UNIQUE(tenant_id,company_id,envelope_id,id),
 FOREIGN KEY(tenant_id,company_id,book_id) REFERENCES finance.signing_registry_book(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id) REFERENCES finance.signing_envelope(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
CREATE TABLE finance.signing_registry_void (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,number_id uuid NOT NULL,
 actor_id uuid NOT NULL,reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048 AND btrim(reason)<>''),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,number_id),
 FOREIGN KEY(tenant_id,company_id,number_id) REFERENCES finance.signing_registry_number(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
-- Explicit binding to a sealed revision: trusted seal command verifies
-- rendered numbering and exact manifest, never modifies a sealed PDF.
CREATE TABLE finance.signing_registry_binding (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,envelope_id uuid NOT NULL,revision_id uuid NOT NULL,
 number_id uuid NOT NULL,number_manifest_hash bytea NOT NULL CHECK(octet_length(number_manifest_hash)=32),
 PRIMARY KEY(tenant_id,company_id,envelope_id,revision_id),
 UNIQUE(tenant_id,company_id,number_id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,number_id) REFERENCES finance.signing_registry_number(tenant_id,company_id,envelope_id,id),
 FOREIGN KEY(tenant_id,company_id,envelope_id,revision_id) REFERENCES finance.signing_envelope_revision(tenant_id,company_id,envelope_id,id)
);
CREATE FUNCTION finance.signing_reserve_number_candidate(
 p_t uuid,p_c uuid,p_actor uuid,p_book uuid,p_envelope uuid,p_revision bigint,p_id uuid,p_command uuid
) RETURNS bigint LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE old finance.signing_registry_number%ROWTYPE; seq bigint;
BEGIN
 IF p_t IS NULL OR p_c IS NULL OR p_actor IS NULL
 OR p_t IS DISTINCT FROM finance.scope_tenant() OR p_c IS DISTINCT FROM finance.scope_company()
 OR p_actor IS DISTINCT FROM finance.scope_actor()
 THEN RAISE EXCEPTION 'scope mismatch' USING ERRCODE='42501'; END IF;
 IF p_book IS NULL OR p_envelope IS NULL OR p_revision IS NULL OR p_revision<=0 OR p_id IS NULL OR p_command IS NULL
 THEN RAISE EXCEPTION 'missing number binding' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.signing.registry/'||p_t::text||'/'||p_c::text||'/'||p_command::text,0));
 SELECT * INTO old FROM finance.signing_registry_number n WHERE (n.tenant_id,n.company_id,n.command_id)=(p_t,p_c,p_command);
 IF FOUND THEN
  IF (old.book_id,old.envelope_id,old.revision_number,old.id,old.actor_id)
    IS DISTINCT FROM (p_book,p_envelope,p_revision,p_id,p_actor)
  THEN RAISE EXCEPTION 'number replay conflict' USING ERRCODE='23514'; END IF;
  RETURN old.serial;
 END IF;
 PERFORM 1 FROM finance.signing_envelope e WHERE (e.tenant_id,e.company_id,e.id)=(p_t,p_c,p_envelope) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'envelope unavailable' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.signing_envelope_revision r
  WHERE (r.tenant_id,r.company_id,r.envelope_id,r.revision)=(p_t,p_c,p_envelope,p_revision))
 THEN RAISE EXCEPTION 'revision already sealed' USING ERRCODE='23514'; END IF;
 IF p_revision IS DISTINCT FROM (SELECT coalesce(max(r.revision),0)+1 FROM finance.signing_envelope_revision r
  WHERE (r.tenant_id,r.company_id,r.envelope_id)=(p_t,p_c,p_envelope))
 THEN RAISE EXCEPTION 'not next revision' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.signing_registry_number n
  WHERE (n.tenant_id,n.company_id,n.envelope_id,n.revision_number)=(p_t,p_c,p_envelope,p_revision))
 THEN RAISE EXCEPTION 'revision number already allocated' USING ERRCODE='23514'; END IF;
 UPDATE finance.signing_registry_book b SET next_number=b.next_number+1
  WHERE (b.tenant_id,b.company_id,b.id)=(p_t,p_c,p_book) RETURNING b.next_number-1 INTO seq;
 IF NOT FOUND THEN RAISE EXCEPTION 'book unavailable' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.signing_registry_number(tenant_id,company_id,book_id,id,envelope_id,revision_number,serial,command_id,actor_id)
 VALUES(p_t,p_c,p_book,p_id,p_envelope,p_revision,seq,p_command,p_actor);
 RETURN seq;
END $$;
REVOKE ALL ON FUNCTION finance.signing_reserve_number_candidate(uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid) FROM PUBLIC,finance_runtime;
CREATE FUNCTION finance.signing_guard_number_binding_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM finance.signing_registry_number n
 WHERE (n.tenant_id,n.company_id,n.envelope_id,n.id)=(NEW.tenant_id,NEW.company_id,NEW.envelope_id,NEW.number_id)
 FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(
 SELECT 1 FROM finance.signing_registry_number n JOIN finance.signing_envelope_revision r
 ON (r.tenant_id,r.company_id,r.envelope_id,r.revision)=(n.tenant_id,n.company_id,n.envelope_id,n.revision_number)
 WHERE (n.tenant_id,n.company_id,n.envelope_id,n.id,r.id)=(NEW.tenant_id,NEW.company_id,NEW.envelope_id,NEW.number_id,NEW.revision_id)
 ) OR EXISTS(SELECT 1 FROM finance.signing_registry_void v WHERE (v.tenant_id,v.company_id,v.number_id)=(NEW.tenant_id,NEW.company_id,NEW.number_id))
 THEN RAISE EXCEPTION 'invalid number binding' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION finance.signing_guard_number_void_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 PERFORM 1 FROM finance.signing_registry_number n WHERE (n.tenant_id,n.company_id,n.id)=(NEW.tenant_id,NEW.company_id,NEW.number_id) FOR UPDATE;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM finance.signing_registry_binding b WHERE (b.tenant_id,b.company_id,b.number_id)=(NEW.tenant_id,NEW.company_id,NEW.number_id))
 THEN RAISE EXCEPTION 'bound numbers cannot be voided by this command' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER registry_binding_guard BEFORE INSERT ON finance.signing_registry_binding FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_number_binding_candidate();
CREATE TRIGGER registry_void_guard BEFORE INSERT ON finance.signing_registry_void FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_number_void_candidate();
REVOKE ALL ON FUNCTION finance.signing_guard_number_binding_candidate(),finance.signing_guard_number_void_candidate() FROM PUBLIC,finance_runtime;
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['signing_registry_book','signing_registry_number','signing_registry_void','signing_registry_binding'] LOOP
  EXECUTE format('ALTER TABLE finance.%I ENABLE ROW LEVEL SECURITY',tbl);
  EXECUTE format('ALTER TABLE finance.%I FORCE ROW LEVEL SECURITY',tbl);
  EXECUTE format('REVOKE ALL ON TABLE finance.%I FROM PUBLIC,finance_runtime',tbl);
 END LOOP;
 FOREACH tbl IN ARRAY ARRAY['signing_registry_number','signing_registry_void','signing_registry_binding'] LOOP
  EXECUTE format('CREATE TRIGGER signing_immutable BEFORE UPDATE OR DELETE ON finance.%I FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation()',tbl);
 END LOOP;
END $$;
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
-- Finance-only initial slice. This file targets the actual Finance baseline
-- (not the minimal mock schema). Do not register without integration approval.
-- Tenant/company FKs alone do not prevent mixing two dossiers in one company.
-- The authorized command must lock/recheck current facts and permission too.
CREATE FUNCTION finance.signing_guard_financial_revision_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM finance.dossier_snapshot s
  JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id)=(s.tenant_id,s.company_id,s.dossier_id)
  JOIN finance.dossier_revision r ON (r.tenant_id,r.company_id,r.dossier_id,r.id)=(s.tenant_id,s.company_id,s.dossier_id,s.revision_id)
  JOIN finance.policy_version p ON (p.tenant_id,p.company_id,p.id)=(s.tenant_id,s.company_id,s.policy_id)
  JOIN finance.workflow_version w ON (w.tenant_id,w.company_id,w.policy_id)=(s.tenant_id,s.company_id,s.policy_id)
  WHERE (s.tenant_id,s.company_id,s.id,s.policy_id)=(NEW.tenant_id,NEW.company_id,NEW.dossier_snapshot_id,NEW.policy_id)
  AND w.id=NEW.workflow_version_id AND w.state='PUBLISHED' AND p.state='PUBLISHED'
  AND d.revision=r.number AND s.canonical_manifest_hash=NEW.business_hash
 ) THEN RAISE EXCEPTION 'invalid financial snapshot or workflow binding' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER signing_financial_revision_guard BEFORE INSERT ON finance.signing_envelope_revision
 FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_financial_revision_candidate();

CREATE FUNCTION finance.signing_guard_financial_document_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(
  SELECT 1 FROM finance.signing_envelope_revision er
  JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.id)=(er.tenant_id,er.company_id,er.dossier_snapshot_id)
  JOIN finance.document_ref d ON (d.tenant_id,d.company_id,d.dossier_id,d.revision_id)=(s.tenant_id,s.company_id,s.dossier_id,s.revision_id)
  JOIN finance.document_blob b ON (b.tenant_id,b.company_id,b.id)=(d.tenant_id,d.company_id,d.id)
  WHERE (er.tenant_id,er.company_id,er.envelope_id,er.id)=(NEW.tenant_id,NEW.company_id,NEW.envelope_id,NEW.revision_id)
  AND d.id=NEW.document_ref_id AND b.scan_state='CLEAN'
  -- Original-only slice: a derived PDF needs its own verified lineage.
  AND NEW.base_digest=b.sha256_digest
  AND (NEW.purpose<>'SIGN' OR b.mime='application/pdf')
  AND EXISTS(SELECT 1 FROM jsonb_array_elements(
   CASE WHEN jsonb_typeof(s.export_material->'documents')='array'
   THEN s.export_material->'documents' ELSE '[]'::jsonb END
  ) m WHERE m->>'id'=b.id::text
  AND m->>'sha256'=encode(b.sha256_digest,'hex')
  AND m->>'mime'=b.mime AND m->>'bytes'=b.byte_count::text)
 ) THEN RAISE EXCEPTION 'document outside sealed manifest, changed, not clean or not an original PDF' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER signing_financial_document_guard BEFORE INSERT ON finance.signing_document
 FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_financial_document_candidate();
REVOKE ALL ON FUNCTION finance.signing_guard_financial_revision_candidate(),finance.signing_guard_financial_document_candidate() FROM PUBLIC,finance_runtime;

-- A first artifact must be the pinned original. Derived Office/edited
-- artifacts require a reviewed manifest and conversion validation contract.
CREATE FUNCTION finance.signing_guard_first_artifact_candidate() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.version=1 AND NOT EXISTS(
 SELECT 1 FROM finance.signing_document d JOIN finance.document_blob b
 ON (b.tenant_id,b.company_id,b.id)=(d.tenant_id,d.company_id,d.document_ref_id)
 WHERE (d.tenant_id,d.company_id,d.envelope_id,d.revision_id,d.id)=
 (NEW.tenant_id,NEW.company_id,NEW.envelope_id,NEW.revision_id,NEW.document_id)
 AND d.purpose='SIGN' AND d.base_digest=NEW.sha256_digest
 AND b.sha256_digest=NEW.sha256_digest AND b.byte_count=NEW.byte_count
 AND b.mime='application/pdf' AND b.scan_state='CLEAN')
 THEN RAISE EXCEPTION 'first artifact differs from pinned original' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER signing_first_artifact_guard BEFORE INSERT ON finance.signing_artifact
 FOR EACH ROW EXECUTE FUNCTION finance.signing_guard_first_artifact_candidate();
REVOKE ALL ON FUNCTION finance.signing_guard_first_artifact_candidate() FROM PUBLIC,finance_runtime;
-- Proposed scoped read boundary; not registered, no execute grant to runtime.
-- A non-login reader owns only this projection. The API must authenticate
-- and lock current roles before calling it; GUCs alone are not authentication.
CREATE ROLE finance_signing_reader_candidate NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA finance TO finance_signing_reader_candidate;
GRANT SELECT ON finance.tenant,finance.company,finance.identity_subject,finance.membership TO finance_signing_reader_candidate;
CREATE POLICY signing_reader_tenant ON finance.tenant FOR SELECT TO finance_signing_reader_candidate USING(id=finance.scope_tenant());
CREATE POLICY signing_reader_company ON finance.company FOR SELECT TO finance_signing_reader_candidate USING(tenant_id=finance.scope_tenant() AND id=finance.scope_company());
CREATE POLICY signing_reader_identity ON finance.identity_subject FOR SELECT TO finance_signing_reader_candidate USING(tenant_id=finance.scope_tenant() AND id=finance.scope_actor());
CREATE POLICY signing_reader_membership ON finance.membership FOR SELECT TO finance_signing_reader_candidate USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor());
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['signing_envelope','signing_envelope_revision','signing_workflow_instance','signing_activation','signing_obligation','signing_obligation_receipt','signing_transaction'] LOOP
  EXECUTE format('GRANT SELECT ON finance.%I TO finance_signing_reader_candidate',tbl);
  EXECUTE format('CREATE POLICY signing_reader_scope ON finance.%I FOR SELECT TO finance_signing_reader_candidate USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())',tbl);
 END LOOP;
END $$;
-- Direct assignee only; no delegation, external signer, or permission
-- escalation. Return minimal task metadata, not document bytes or storage keys.
CREATE FUNCTION finance.signing_inbox_candidate(t uuid,c uuid,a uuid,after_e uuid,after_r uuid,after_o uuid,n integer)
RETURNS TABLE(envelope_id uuid,revision_id uuid,obligation_id uuid,title text,kind text,task_state text,due_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT e.id,r.id,o.id,e.title,o.kind,
 CASE WHEN EXISTS(SELECT 1 FROM finance.signing_transaction x WHERE
 (x.tenant_id,x.company_id,x.envelope_id,x.revision_id,x.obligation_id)=(t,c,e.id,r.id,o.id)
 AND x.state IN ('UNKNOWN','SIGNATURE_RECEIVED','VALIDATING')) THEN 'RECONCILIATION_REQUIRED'
 WHEN EXISTS(SELECT 1 FROM finance.signing_transaction x WHERE
 (x.tenant_id,x.company_id,x.envelope_id,x.revision_id,x.obligation_id)=(t,c,e.id,r.id,o.id)
 AND x.state IN ('PREPARED','AUTHORIZATION_REQUIRED','SUBMITTED','PENDING')) THEN 'SIGNING_PENDING'
 WHEN ac.due_at<=statement_timestamp() THEN 'OVERDUE'
 WHEN i.state='BLOCKED' OR ac.state='BLOCKED' THEN 'BLOCKED'
 ELSE 'AWAITING_ACTION' END,
 ac.due_at
 FROM finance.signing_obligation o
 JOIN finance.signing_activation ac ON (ac.tenant_id,ac.company_id,ac.envelope_id,ac.revision_id,ac.instance_id,ac.id)=
 (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id,o.activation_id)
 JOIN finance.signing_workflow_instance i ON (i.tenant_id,i.company_id,i.envelope_id,i.revision_id,i.id)=
 (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id)
 JOIN finance.signing_envelope_revision r ON (r.tenant_id,r.company_id,r.envelope_id,r.id)=(o.tenant_id,o.company_id,o.envelope_id,o.revision_id)
 JOIN finance.signing_envelope e ON (e.tenant_id,e.company_id,e.id)=(r.tenant_id,r.company_id,r.envelope_id)
 WHERE (t,c,a)=(finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 AND (o.tenant_id,o.company_id,o.assignee_id)=(t,c,a)
 AND i.state IN ('IN_PROGRESS','BLOCKED') AND ac.state IN ('OPEN','CLAIMED','BLOCKED')
 AND (e.id,r.id,o.id)>(after_e,after_r,after_o)
 AND n BETWEEN 1 AND 100
 AND EXISTS(SELECT 1 FROM finance.tenant z WHERE z.id=t AND z.active)
 AND EXISTS(SELECT 1 FROM finance.company z WHERE (z.tenant_id,z.id)=(t,c) AND z.active)
 AND EXISTS(SELECT 1 FROM finance.identity_subject z WHERE (z.tenant_id,z.id)=(t,a) AND z.active)
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())
 AND (o.kind<>'APPROVAL' OR (m.role='FINANCE_APPROVER' AND e.owner_id<>a)))
 AND NOT EXISTS(SELECT 1 FROM finance.signing_obligation_receipt b WHERE
 (b.tenant_id,b.company_id,b.envelope_id,b.revision_id,b.obligation_id)=(t,c,e.id,r.id,o.id))
 ORDER BY e.id,r.id,o.id LIMIT CASE WHEN n BETWEEN 1 AND 100 THEN n ELSE 0 END
$$;
ALTER FUNCTION finance.signing_inbox_candidate(uuid,uuid,uuid,uuid,uuid,uuid,integer) OWNER TO finance_signing_reader_candidate;
REVOKE ALL ON FUNCTION finance.signing_inbox_candidate(uuid,uuid,uuid,uuid,uuid,uuid,integer) FROM PUBLIC,finance_runtime;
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
-- Private all-of closure primitive, not an independent workflow runtime.
-- The trusted command layer must verify graph traversal, live authorization,
-- pinned policy and complete artifact/validation manifests before invoking it.
-- No implicit node creation, quorum skipping, or financial state transition.
CREATE FUNCTION finance.signing_complete_candidate(
 p_t uuid,p_c uuid,p_actor uuid,p_e uuid,p_r uuid,p_i uuid,p_version bigint,
 p_cmd uuid,p_corr uuid
) RETURNS bigint LANGUAGE plpgsql VOLATILE SET search_path=pg_catalog AS $$
DECLARE inst finance.signing_workflow_instance%ROWTYPE; completed_version bigint;
BEGIN
 IF p_t IS NULL OR p_c IS NULL OR p_actor IS NULL
 OR (p_t,p_c,p_actor) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 THEN RAISE EXCEPTION 'scope mismatch' USING ERRCODE='42501'; END IF;
 IF p_version IS NULL OR p_version<=0 OR p_cmd IS NULL OR p_corr IS NULL
 THEN RAISE EXCEPTION 'invalid completion request' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM finance.signing_envelope e WHERE (e.tenant_id,e.company_id,e.id)=(p_t,p_c,p_e) FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown envelope' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT inst FROM finance.signing_workflow_instance i
 WHERE (i.tenant_id,i.company_id,i.envelope_id,i.revision_id,i.id)=(p_t,p_c,p_e,p_r,p_i) FOR UPDATE;
 IF EXISTS(SELECT 1 FROM finance.audit_event a WHERE (a.tenant_id,a.company_id,a.command_id,a.action)=(p_t,p_c,p_cmd,'SIGNING_WORKFLOW_COMPLETED')) THEN
  IF inst.state<>'COMPLETED' OR inst.version<>p_version+1
  OR NOT EXISTS(SELECT 1 FROM finance.audit_event a WHERE (a.tenant_id,a.company_id,a.command_id,a.action,a.actor_id,a.resource_id,a.correlation_id)=(p_t,p_c,p_cmd,'SIGNING_WORKFLOW_COMPLETED',p_actor,p_i,p_corr))
  OR NOT EXISTS(SELECT 1 FROM finance.outbox o WHERE (o.tenant_id,o.company_id,o.command_id,o.event_type,o.resource_id)=(p_t,p_c,p_cmd,'SIGNING_WORKFLOW_COMPLETED',p_i))
  THEN RAISE EXCEPTION 'completion replay conflict' USING ERRCODE='23514'; END IF;
  RETURN inst.version;
 END IF;
 IF inst.state<>'IN_PROGRESS' OR inst.version<>p_version THEN RAISE EXCEPTION 'stale workflow version' USING ERRCODE='23514'; END IF;
 -- Same dossier and revision must still be current. An old valid signature
 -- is evidence, not authorization to close the replacement dossier.
 IF NOT EXISTS(SELECT 1 FROM finance.signing_envelope_revision er
 JOIN finance.dossier_snapshot s ON (s.tenant_id,s.company_id,s.id)=(er.tenant_id,er.company_id,er.dossier_snapshot_id)
 JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id)=(s.tenant_id,s.company_id,s.dossier_id)
 JOIN finance.dossier_revision r ON (r.tenant_id,r.company_id,r.dossier_id,r.id)=(s.tenant_id,s.company_id,s.dossier_id,s.revision_id)
 WHERE (er.tenant_id,er.company_id,er.envelope_id,er.id)=(p_t,p_c,p_e,p_r)
 AND d.revision=r.number AND s.canonical_manifest_hash=er.business_hash)
 THEN RAISE EXCEPTION 'financial revision changed' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM finance.signing_transaction x WHERE
 (x.tenant_id,x.company_id,x.envelope_id)=(p_t,p_c,p_e)
 AND x.state IN ('PREPARED','AUTHORIZATION_REQUIRED','SUBMITTED','PENDING','UNKNOWN','SIGNATURE_RECEIVED','VALIDATING'))
 OR EXISTS(SELECT 1 FROM finance.signing_finalization f WHERE
 (f.tenant_id,f.company_id,f.envelope_id)=(p_t,p_c,p_e) AND f.disposition='RECONCILIATION_REQUIRED')
 THEN RAISE EXCEPTION 'unresolved signature' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.signing_activation a WHERE
 (a.tenant_id,a.company_id,a.envelope_id,a.revision_id,a.instance_id)=(p_t,p_c,p_e,p_r,p_i))
 OR EXISTS(SELECT 1 FROM finance.signing_activation a WHERE
 (a.tenant_id,a.company_id,a.envelope_id,a.revision_id,a.instance_id)=(p_t,p_c,p_e,p_r,p_i)
 AND a.state<>'COMPLETED')
 THEN RAISE EXCEPTION 'workflow has unfinished activation' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.signing_obligation o WHERE
 (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id)=(p_t,p_c,p_e,p_r,p_i) AND o.mandatory)
 OR EXISTS(SELECT 1 FROM finance.signing_obligation o WHERE
 (o.tenant_id,o.company_id,o.envelope_id,o.revision_id,o.instance_id)=(p_t,p_c,p_e,p_r,p_i)
 AND o.mandatory AND NOT EXISTS(SELECT 1 FROM finance.signing_obligation_receipt b WHERE
 (b.tenant_id,b.company_id,b.envelope_id,b.revision_id,b.obligation_id)=(p_t,p_c,p_e,p_r,o.id)
 AND ((o.kind='APPROVAL' AND b.decision='APPROVED') OR (o.kind IN ('ELECTRONIC_SIGNATURE','DIGITAL_SIGNATURE') AND b.decision='SIGNED'))))
 THEN RAISE EXCEPTION 'mandatory obligation incomplete' USING ERRCODE='23514'; END IF;
 UPDATE finance.signing_workflow_instance i SET state='COMPLETED',version=i.version+1
 WHERE (i.tenant_id,i.company_id,i.envelope_id,i.revision_id,i.id,i.version,i.state)=(p_t,p_c,p_e,p_r,p_i,p_version,'IN_PROGRESS')
 RETURNING version INTO completed_version;
 IF NOT FOUND THEN RAISE EXCEPTION 'completion CAS conflict' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(p_t,p_c,p_cmd,p_actor,p_cmd,p_corr,p_i,'SIGNING_WORKFLOW_COMPLETED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(p_t,p_c,p_cmd,p_cmd,p_i,'SIGNING_WORKFLOW_COMPLETED');
 RETURN completed_version;
END $$;
REVOKE ALL ON FUNCTION finance.signing_complete_candidate(uuid,uuid,uuid,uuid,uuid,uuid,bigint,uuid,uuid) FROM PUBLIC,finance_runtime;
GRANT EXECUTE ON FUNCTION finance.signing_inbox_candidate(uuid,uuid,uuid,uuid,uuid,uuid,integer) TO finance_runtime;
