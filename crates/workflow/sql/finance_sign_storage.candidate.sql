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
