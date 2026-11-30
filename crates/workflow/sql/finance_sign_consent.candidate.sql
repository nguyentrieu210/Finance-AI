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
