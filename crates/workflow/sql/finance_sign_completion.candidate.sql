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
