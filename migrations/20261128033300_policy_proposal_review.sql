-- Advisory policy proposal workflow: no publication, rule compilation, or financial mutation.
CREATE TABLE finance.policy_change_proposal (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,id uuid NOT NULL,policy_id uuid NOT NULL,
 base_version bigint NOT NULL CHECK(base_version>=1),target_clause uuid NOT NULL,
 maker_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('CLAUSE_REVISION','RULE_DRAFT')),
 proposed_text text NOT NULL CHECK(octet_length(proposed_text) BETWEEN 1 AND 8192),
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048),
 source_quote text NOT NULL CHECK(octet_length(source_quote) BETWEEN 1 AND 8192),
 source_digest bytea NOT NULL CHECK(octet_length(source_digest)=32),source_page integer NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,policy_id,target_clause) REFERENCES finance.policy_clause(tenant_id,company_id,policy_id,id),
 FOREIGN KEY(tenant_id,maker_id) REFERENCES finance.identity_subject(tenant_id,id)
);
CREATE TABLE finance.policy_change_review (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,proposal_id uuid NOT NULL,reviewer_id uuid NOT NULL,
 decision text NOT NULL CHECK(decision IN ('ACCEPT_FOR_DRAFT','REJECT')),
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 2048),reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,proposal_id),
 FOREIGN KEY(tenant_id,company_id,proposal_id) REFERENCES finance.policy_change_proposal(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,reviewer_id) REFERENCES finance.identity_subject(tenant_id,id)
);
ALTER TABLE finance.policy_change_proposal ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_change_proposal FORCE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_change_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.policy_change_review FORCE ROW LEVEL SECURITY;
CREATE TRIGGER policy_change_proposal_immutable BEFORE UPDATE OR DELETE ON finance.policy_change_proposal FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
CREATE TRIGGER policy_change_review_immutable BEFORE UPDATE OR DELETE ON finance.policy_change_review FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.policy_change_proposal,finance.policy_change_review TO finance_policy_governance;
CREATE POLICY proposal_governance_scope ON finance.policy_change_proposal TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND maker_id=finance.scope_actor());
CREATE POLICY proposal_review_governance_scope ON finance.policy_change_review TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND reviewer_id=finance.scope_actor());
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action IN (%L,%L))',expr,'POLICY_PROPOSAL_SUBMITTED','POLICY_PROPOSAL_REVIEWED');
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.outbox'::regclass AND conname='outbox_event_type_check';
 EXECUTE 'ALTER TABLE finance.outbox DROP CONSTRAINT outbox_event_type_check';
 EXECUTE format('ALTER TABLE finance.outbox ADD CONSTRAINT outbox_event_type_check CHECK ((%s) OR event_type IN (%L,%L))',expr,'POLICY_PROPOSAL_SUBMITTED','POLICY_PROPOSAL_REVIEWED');
END $$;

CREATE FUNCTION finance.runtime_policy_proposal_submit(t uuid,c uuid,a uuid,i uuid,pid uuid,v bigint,cl uuid,k text,body text,why text,quote text,cmd uuid,corr uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE existing finance.policy_change_proposal%ROWTYPE; p finance.policy_version%ROWTYPE; src finance.policy_clause%ROWTYPE;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR i IS NULL OR i='00000000-0000-0000-0000-000000000000'::uuid OR pid IS NULL OR cl IS NULL OR v IS NULL OR v<1 OR cmd IS NULL OR corr IS NULL
 OR k IS NULL OR k NOT IN ('CLAUSE_REVISION','RULE_DRAFT') OR body IS NULL OR btrim(body)='' OR octet_length(body)>8192
 OR why IS NULL OR btrim(why)='' OR octet_length(why)>2048 OR quote IS NULL OR btrim(quote)='' OR octet_length(quote)>8192
 THEN RAISE EXCEPTION 'invalid proposal' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='POLICY_ADMIN' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'proposal maker required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.proposal/v1/'||t::text||'/'||c::text||'/'||i::text,0));
 SELECT * INTO existing FROM finance.policy_change_proposal x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,i);
 IF FOUND THEN
  IF (existing.maker_id,existing.policy_id,existing.base_version,existing.target_clause,existing.kind,existing.proposed_text,existing.reason,existing.source_quote)
    IS DISTINCT FROM (a,pid,v,cl,k,body,why,quote) THEN RAISE EXCEPTION 'proposal replay conflict' USING ERRCODE='23514'; END IF;
  RETURN i;
 END IF;
 SELECT * INTO p FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,pid);
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown policy' USING ERRCODE='23514'; END IF;
 PERFORM finance.prototype_policy_lock(t,c,p.dossier_kind);
 SELECT * INTO p FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,pid);
 IF p.state<>'PUBLISHED' OR p.aggregate_version<>v OR p.effective_from>(statement_timestamp() AT TIME ZONE 'UTC')::date
 OR p.effective_until<=(statement_timestamp() AT TIME ZONE 'UTC')::date
 THEN RAISE EXCEPTION 'stale proposal policy' USING ERRCODE='23514'; END IF;
 SELECT * INTO src FROM finance.policy_clause pc WHERE (pc.tenant_id,pc.company_id,pc.policy_id,pc.id)=(t,c,pid,cl);
 IF NOT FOUND OR position(quote in src.excerpt)=0 THEN RAISE EXCEPTION 'unverified source quotation' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.policy_change_proposal(tenant_id,company_id,id,policy_id,base_version,target_clause,maker_id,kind,proposed_text,reason,source_quote,source_digest,source_page)
 VALUES(t,c,i,pid,v,cl,a,k,body,why,quote,src.source_digest,src.source_page);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,i,'POLICY_PROPOSAL_SUBMITTED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(t,c,cmd,cmd,i,'POLICY_PROPOSAL_SUBMITTED');
 RETURN i;
END $$;
CREATE FUNCTION finance.runtime_policy_proposal_review(t uuid,c uuid,a uuid,i uuid,verdict text,why text,cmd uuid,corr uuid)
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
  IF p.state<>'PUBLISHED' OR p.aggregate_version<>draft.base_version OR p.effective_from>(statement_timestamp() AT TIME ZONE 'UTC')::date
  OR p.effective_until<=(statement_timestamp() AT TIME ZONE 'UTC')::date THEN RAISE EXCEPTION 'stale proposal' USING ERRCODE='23514'; END IF;
 END IF;
 INSERT INTO finance.policy_change_review(tenant_id,company_id,proposal_id,reviewer_id,decision,reason) VALUES(t,c,i,a,verdict,why);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action) VALUES(t,c,cmd,a,cmd,corr,i,'POLICY_PROPOSAL_REVIEWED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type) VALUES(t,c,cmd,cmd,i,'POLICY_PROPOSAL_REVIEWED');
 RETURN i;
END $$;
CREATE FUNCTION finance.runtime_policy_proposal_list(t uuid,c uuid,a uuid,after_id uuid,n integer)
RETURNS TABLE(id uuid,policy_id uuid,base_version bigint,target_clause uuid,maker_id uuid,kind text,proposed_text text,reason text,source_quote text,source_digest text,source_page integer,decision text,reviewer_id uuid,review_reason text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE checker boolean; maker boolean;
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor()) OR after_id IS NULL OR n IS NULL OR n NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 SELECT coalesce(bool_or(m.role='FINANCE_APPROVER'),false),coalesce(bool_or(m.role='POLICY_ADMIN'),false) INTO checker,maker
 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a) AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp());
 IF NOT (checker OR maker) THEN RAISE EXCEPTION 'proposal list forbidden' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT x.id,x.policy_id,x.base_version,x.target_clause,x.maker_id,x.kind,x.proposed_text,x.reason,x.source_quote,encode(x.source_digest,'hex'),x.source_page,
 coalesce(y.decision,'PENDING'),y.reviewer_id,y.reason FROM finance.policy_change_proposal x LEFT JOIN finance.policy_change_review y
 ON (y.tenant_id,y.company_id,y.proposal_id)=(x.tenant_id,x.company_id,x.id)
 WHERE (x.tenant_id,x.company_id)=(t,c) AND x.id>after_id AND (checker OR x.maker_id=a) ORDER BY x.id LIMIT n;
END $$;
ALTER FUNCTION finance.runtime_policy_proposal_submit(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text,text,text,uuid,uuid) OWNER TO finance_policy_governance;
ALTER FUNCTION finance.runtime_policy_proposal_review(uuid,uuid,uuid,uuid,text,text,uuid,uuid) OWNER TO finance_policy_governance;
ALTER FUNCTION finance.runtime_policy_proposal_list(uuid,uuid,uuid,uuid,integer) OWNER TO finance_policy_governance;
REVOKE ALL ON FUNCTION finance.runtime_policy_proposal_submit(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text,text,text,uuid,uuid),
 finance.runtime_policy_proposal_review(uuid,uuid,uuid,uuid,text,text,uuid,uuid),finance.runtime_policy_proposal_list(uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_policy_proposal_submit(uuid,uuid,uuid,uuid,uuid,bigint,uuid,text,text,text,text,uuid,uuid),
 finance.runtime_policy_proposal_review(uuid,uuid,uuid,uuid,text,text,uuid,uuid),finance.runtime_policy_proposal_list(uuid,uuid,uuid,uuid,integer) TO finance_runtime;
