-- Recheck approved model at human acceptance and expose historical citations
-- only to the proposal maker or current independent finance approver.
CREATE OR REPLACE FUNCTION finance.runtime_policy_proposal_review(t uuid,c uuid,a uuid,i uuid,verdict text,why text,cmd uuid,corr uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE draft finance.policy_change_proposal%ROWTYPE; existing finance.policy_change_review%ROWTYPE; p finance.policy_version%ROWTYPE;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR i IS NULL OR verdict IS NULL OR verdict NOT IN ('ACCEPT_FOR_DRAFT','REJECT') OR why IS NULL OR btrim(why)='' OR octet_length(why)>2048 OR cmd IS NULL OR corr IS NULL
 THEN RAISE EXCEPTION 'invalid review' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'independent reviewer required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.proposal/v1/'||t::text||'/'||c::text||'/'||i::text,0));
 SELECT * INTO draft FROM finance.policy_change_proposal x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,i);
 IF NOT FOUND OR draft.maker_id=a THEN RAISE EXCEPTION 'independent reviewer required' USING ERRCODE='42501'; END IF;
 SELECT * INTO existing FROM finance.policy_change_review x WHERE (x.tenant_id,x.company_id,x.proposal_id)=(t,c,i);
 IF FOUND THEN
  IF (existing.reviewer_id,existing.decision,existing.reason) IS DISTINCT FROM (a,verdict,why)
  THEN RAISE EXCEPTION 'review already decided' USING ERRCODE='23514'; END IF;
  RETURN i;
 END IF;
 IF verdict='ACCEPT_FOR_DRAFT' THEN
  SELECT * INTO p FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,draft.policy_id);
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown policy' USING ERRCODE='23514'; END IF;
  PERFORM finance.prototype_policy_lock(t,c,p.dossier_kind);
  SELECT * INTO p FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,draft.policy_id);
  IF EXISTS(SELECT 1 FROM finance.policy_proposal_provenance x WHERE (x.tenant_id,x.company_id,x.proposal_id)=(t,c,i)
  AND NOT EXISTS(SELECT 1 FROM finance.knowledge_model_approval m WHERE (m.tenant_id,m.company_id,m.model_digest)=(x.tenant_id,x.company_id,x.model_digest)))
  OR (SELECT count(*) FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.dossier_kind)=(t,c,p.dossier_kind)
  AND pv.state='PUBLISHED' AND pv.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date
  AND pv.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date)<>1
  THEN RAISE EXCEPTION 'stale proposal model or ambiguous policy' USING ERRCODE='23514'; END IF;
  IF p.state<>'PUBLISHED' OR p.aggregate_version<>draft.base_version OR p.effective_from>(statement_timestamp() AT TIME ZONE 'UTC')::date
  OR p.effective_until<=(statement_timestamp() AT TIME ZONE 'UTC')::date THEN RAISE EXCEPTION 'stale proposal' USING ERRCODE='23514'; END IF;
 END IF;
 INSERT INTO finance.policy_change_review(tenant_id,company_id,proposal_id,reviewer_id,decision,reason) VALUES(t,c,i,a,verdict,why);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES(t,c,cmd,a,cmd,corr,i,'POLICY_PROPOSAL_REVIEWED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES(t,c,cmd,cmd,i,'POLICY_PROPOSAL_REVIEWED');
 RETURN i;
END $$;

CREATE FUNCTION finance.runtime_rag_provenance(t uuid,c uuid,a uuid,i uuid)
RETURNS TABLE(model_sha256 text,citations jsonb,created_at text,model_current boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR i IS NULL
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 THEN RAISE EXCEPTION 'invalid scope' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT encode(x.model_digest,'hex'),x.citations,x.created_at::text,
 EXISTS(SELECT 1 FROM finance.knowledge_model_approval m WHERE (m.tenant_id,m.company_id,m.model_digest)=(t,c,x.model_digest))
 FROM finance.policy_proposal_provenance x JOIN finance.policy_change_proposal p ON (p.tenant_id,p.company_id,p.id)=(x.tenant_id,x.company_id,x.proposal_id)
 WHERE (x.tenant_id,x.company_id,x.proposal_id)=(t,c,i)
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp())
 AND (m.role='FINANCE_APPROVER' OR (m.role='POLICY_ADMIN' AND p.maker_id=a)));
END $$;
ALTER FUNCTION finance.runtime_rag_provenance(uuid,uuid,uuid,uuid) OWNER TO finance_policy_governance;
REVOKE ALL ON FUNCTION finance.runtime_rag_provenance(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_rag_provenance(uuid,uuid,uuid,uuid) TO finance_runtime;
