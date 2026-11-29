-- Human submission of an advisory RAG draft. Every citation is rechecked
-- under policy/model scope; no external generation or policy mutation.
GRANT SELECT ON finance.knowledge_model_approval,finance.policy_semantic_chunk,finance.policy_lexical_chunk TO finance_policy_governance;
CREATE POLICY rag_governance_model_read ON finance.knowledge_model_approval FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND enabled AND approved_at<=statement_timestamp() AND expires_at>statement_timestamp());
CREATE POLICY rag_governance_lexical_read ON finance.policy_lexical_chunk FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND EXISTS(SELECT 1 FROM finance.policy_version p WHERE
 (p.tenant_id,p.company_id,p.id)=(policy_lexical_chunk.tenant_id,policy_lexical_chunk.company_id,policy_lexical_chunk.policy_id) AND p.state='PUBLISHED'));
CREATE POLICY rag_governance_semantic_read ON finance.policy_semantic_chunk FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.knowledge_model_approval m WHERE
 (m.tenant_id,m.company_id,m.model_digest)=(policy_semantic_chunk.tenant_id,policy_semantic_chunk.company_id,policy_semantic_chunk.model_digest))
 AND EXISTS(SELECT 1 FROM finance.policy_lexical_chunk x WHERE
 (x.tenant_id,x.company_id,x.policy_id,x.clause_id,x.ordinal)=(policy_semantic_chunk.tenant_id,policy_semantic_chunk.company_id,policy_semantic_chunk.policy_id,policy_semantic_chunk.clause_id,policy_semantic_chunk.ordinal)));

CREATE TABLE finance.policy_proposal_provenance (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,proposal_id uuid NOT NULL,
 model_digest bytea NOT NULL CHECK(octet_length(model_digest)=32),
 citations jsonb NOT NULL CHECK(jsonb_typeof(citations)='array' AND jsonb_array_length(citations) BETWEEN 1 AND 20 AND octet_length(citations::text)<=262144),
 input_digest bytea NOT NULL CHECK(octet_length(input_digest)=32),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,proposal_id),
 FOREIGN KEY(tenant_id,company_id,proposal_id) REFERENCES finance.policy_change_proposal(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,model_digest) REFERENCES finance.knowledge_model_approval(tenant_id,company_id,model_digest)
);
ALTER TABLE finance.policy_proposal_provenance ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_proposal_provenance FORCE ROW LEVEL SECURITY;
CREATE TRIGGER policy_proposal_provenance_immutable BEFORE UPDATE OR DELETE ON finance.policy_proposal_provenance
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.policy_proposal_provenance TO finance_policy_governance;
CREATE POLICY rag_provenance_governance ON finance.policy_proposal_provenance TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.policy_change_proposal p WHERE
 (p.tenant_id,p.company_id,p.id,p.maker_id)=(policy_proposal_provenance.tenant_id,policy_proposal_provenance.company_id,policy_proposal_provenance.proposal_id,finance.scope_actor())));

CREATE FUNCTION finance.runtime_rag_proposal_submit(t uuid,c uuid,a uuid,i uuid,pid uuid,v bigint,cl uuid,k text,body text,why text,m bytea,quotes jsonb,cmd uuid,corr uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE p finance.policy_version%ROWTYPE; prior finance.policy_proposal_provenance%ROWTYPE; src record;
 q jsonb; chunk uuid; quote text; target_quote text; citations jsonb:='[]'; digest bytea;
 seen uuid[]:=ARRAY[]::uuid[]; result_id uuid;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR i IS NULL OR pid IS NULL OR cl IS NULL OR v IS NULL OR v<1
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR m IS NULL OR octet_length(m)<>32 OR jsonb_typeof(quotes) IS DISTINCT FROM 'array'
 OR jsonb_array_length(quotes) NOT BETWEEN 1 AND 20 OR octet_length(quotes::text)>131072
 THEN RAISE EXCEPTION 'invalid RAG proposal' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership x WHERE (x.tenant_id,x.company_id,x.actor_id)=(t,c,a)
 AND x.role='POLICY_ADMIN' AND x.active AND x.valid_from<=statement_timestamp() AND (x.valid_until IS NULL OR x.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'policy maker required' USING ERRCODE='42501'; END IF;
 digest:=sha256(convert_to(jsonb_build_array(a,pid,v,cl,k,body,why,encode(m,'hex'),quotes)::text,'UTF8'));
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.proposal/v1/'||t::text||'/'||c::text||'/'||i::text,0));
 SELECT x.* INTO prior FROM finance.policy_proposal_provenance x WHERE (x.tenant_id,x.company_id,x.proposal_id)=(t,c,i);
 IF FOUND THEN
  IF prior.input_digest IS DISTINCT FROM digest THEN RAISE EXCEPTION 'RAG replay conflict' USING ERRCODE='23514'; END IF;
  RETURN i;
 END IF;
 IF EXISTS(SELECT 1 FROM finance.policy_change_proposal x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,i))
 THEN RAISE EXCEPTION 'proposal already exists without matching provenance' USING ERRCODE='23514'; END IF;
 SELECT pv.* INTO p FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,pid);
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown policy' USING ERRCODE='23514'; END IF;
 PERFORM finance.prototype_policy_lock(t,c,p.dossier_kind);
 IF (SELECT count(*) FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.dossier_kind)=(t,c,p.dossier_kind)
 AND pv.state='PUBLISHED' AND pv.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date
 AND pv.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date)<>1
 OR NOT EXISTS(SELECT 1 FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id,pv.aggregate_version,pv.state)=(t,c,pid,v,'PUBLISHED')
 AND pv.effective_from<=(statement_timestamp() AT TIME ZONE 'UTC')::date AND pv.effective_until>(statement_timestamp() AT TIME ZONE 'UTC')::date)
 OR NOT EXISTS(SELECT 1 FROM finance.knowledge_model_approval ma WHERE (ma.tenant_id,ma.company_id,ma.model_digest)=(t,c,m))
 THEN RAISE EXCEPTION 'stale policy or model approval' USING ERRCODE='23514'; END IF;
 FOR q IN SELECT value FROM jsonb_array_elements(quotes) LOOP
  IF jsonb_typeof(q) IS DISTINCT FROM 'object' OR NOT(q ?& ARRAY['chunk_id','quote'])
  OR EXISTS(SELECT 1 FROM jsonb_object_keys(q) keys(name) WHERE keys.name NOT IN ('chunk_id','quote'))
  THEN RAISE EXCEPTION 'invalid citation shape' USING ERRCODE='22023'; END IF;
  chunk:=(q->>'chunk_id')::uuid; quote:=q->>'quote';
  IF chunk IS NULL OR chunk=ANY(seen) OR quote IS NULL OR btrim(quote)='' OR octet_length(quote)>8192
  THEN RAISE EXCEPTION 'invalid citation' USING ERRCODE='22023'; END IF;
  seen:=array_append(seen,chunk);
  SELECT s.clause_id,x.excerpt,pc.source_digest,pc.source_page INTO src FROM finance.policy_semantic_chunk s
  JOIN finance.policy_lexical_chunk x ON (x.tenant_id,x.company_id,x.policy_id,x.clause_id,x.ordinal)=(s.tenant_id,s.company_id,s.policy_id,s.clause_id,s.ordinal)
  JOIN finance.policy_clause pc ON (pc.tenant_id,pc.company_id,pc.policy_id,pc.id)=(s.tenant_id,s.company_id,s.policy_id,s.clause_id)
  WHERE (s.tenant_id,s.company_id,s.id,s.policy_id,s.model_digest)=(t,c,chunk,pid,m)
  AND s.excerpt_digest=sha256(convert_to(x.excerpt,'UTF8'));
  IF NOT FOUND OR position(quote in src.excerpt)=0 THEN RAISE EXCEPTION 'unverified citation' USING ERRCODE='23514'; END IF;
  IF src.clause_id=cl AND target_quote IS NULL THEN target_quote:=quote; END IF;
  citations:=citations||jsonb_build_array(jsonb_build_object('chunk_id',chunk,'clause_id',src.clause_id,'quote',quote,'source_sha256',encode(src.source_digest,'hex'),'source_page',src.source_page));
 END LOOP;
 IF target_quote IS NULL THEN RAISE EXCEPTION 'target clause not cited' USING ERRCODE='23514'; END IF;
 result_id:=finance.runtime_policy_proposal_submit(t,c,a,i,pid,v,cl,k,body,why,target_quote,cmd,corr);
 INSERT INTO finance.policy_proposal_provenance(tenant_id,company_id,proposal_id,model_digest,citations,input_digest)
 VALUES(t,c,result_id,m,citations,digest);
 RETURN result_id;
END $$;
ALTER FUNCTION finance.runtime_rag_proposal_submit(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text,text,bytea,jsonb,uuid,uuid) OWNER TO finance_policy_governance;
REVOKE ALL ON FUNCTION finance.runtime_rag_proposal_submit(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text,text,bytea,jsonb,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_rag_proposal_submit(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text,text,bytea,jsonb,uuid,uuid) TO finance_runtime;
