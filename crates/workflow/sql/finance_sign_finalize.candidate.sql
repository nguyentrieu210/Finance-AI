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
