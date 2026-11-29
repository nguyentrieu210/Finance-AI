-- Revocation is an append-only receipt. Never rewrite the approval or finding.
CREATE TABLE finance.waiver_revocation (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,waiver_id uuid NOT NULL,
 id uuid NOT NULL,actor_id uuid NOT NULL,dossier_id uuid NOT NULL,
 expected_version bigint NOT NULL CHECK(expected_version BETWEEN 0 AND 9007199254740991),
 idem text NOT NULL CHECK(idem ~ '^[A-Za-z0-9._~-]{1,128}$'),
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 4096 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 evidence_ids uuid[] NOT NULL CHECK(cardinality(evidence_ids)<=64),
 revoked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,waiver_id),
 UNIQUE(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,actor_id,idem),
 FOREIGN KEY(tenant_id,company_id,waiver_id) REFERENCES finance.waiver(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,dossier_id) REFERENCES finance.dossier(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
ALTER TABLE finance.waiver_revocation ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.waiver_revocation FORCE ROW LEVEL SECURITY;
CREATE TRIGGER waiver_revocation_immutable BEFORE UPDATE OR DELETE ON finance.waiver_revocation
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.waiver_revocation TO finance_workflow_writer;
CREATE POLICY workflow_revocation_scope ON finance.waiver_revocation TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor());
GRANT SELECT ON finance.waiver_revocation TO finance_runtime;
CREATE POLICY waiver_revocation_visible ON finance.waiver_revocation FOR SELECT TO finance_runtime
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company()
 AND EXISTS(SELECT 1 FROM finance.waiver w WHERE (w.tenant_id,w.company_id,w.id,w.dossier_id)=(waiver_revocation.tenant_id,waiver_revocation.company_id,waiver_revocation.waiver_id,waiver_revocation.dossier_id)));
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'WAIVER_REVOKED');
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.outbox'::regclass AND conname='outbox_event_type_check';
 EXECUTE 'ALTER TABLE finance.outbox DROP CONSTRAINT outbox_event_type_check';
 EXECUTE format('ALTER TABLE finance.outbox ADD CONSTRAINT outbox_event_type_check CHECK ((%s) OR event_type=%L)',expr,'WAIVER_REVOKED');
END $$;

CREATE FUNCTION finance.runtime_revoke_waiver(t uuid,c uuid,a uuid,d uuid,wid uuid,v bigint,idem_key text,why text,ev uuid[],cmd uuid,corr uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior finance.waiver_revocation%ROWTYPE; w finance.waiver%ROWTYPE; ds finance.dossier%ROWTYPE; canonical uuid[];
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL OR wid IS NULL OR cmd IS NULL OR corr IS NULL
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR v IS NULL OR v NOT BETWEEN 0 AND 9007199254740991
 OR idem_key IS NULL OR idem_key !~ '^[A-Za-z0-9._~-]{1,128}$'
 OR why IS NULL OR octet_length(why) NOT BETWEEN 1 AND 4096 OR btrim(why)='' OR why ~ '[[:cntrl:]]'
 OR ev IS NULL OR cardinality(ev)>64 OR array_position(ev,NULL::uuid) IS NOT NULL
 THEN RAISE EXCEPTION 'invalid revocation command' USING ERRCODE='22023'; END IF;
 SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),ARRAY[]::uuid[]) INTO canonical FROM unnest(ev) x;
 IF cardinality(canonical)<>cardinality(ev) THEN RAISE EXCEPTION 'duplicate evidence' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
 THEN RAISE EXCEPTION 'finance approver required' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.waiver.revoke/v1/'||t||'/'||c||'/'||a||'/'||idem_key,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.dossier/v1/'||t||'/'||c||'/'||d,0));
 SELECT x.* INTO ds FROM finance.dossier x WHERE (x.tenant_id,x.company_id,x.id)=(t,c,d) FOR UPDATE;
 IF NOT FOUND OR ds.owner_id=a THEN RAISE EXCEPTION 'independent approver required' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO prior FROM finance.waiver_revocation x WHERE (x.tenant_id,x.company_id,x.actor_id,x.idem)=(t,c,a,idem_key);
 IF FOUND THEN
  IF (prior.dossier_id,prior.waiver_id,prior.expected_version,prior.reason,prior.evidence_ids) IS DISTINCT FROM (d,wid,v,why,canonical)
  THEN RAISE EXCEPTION 'revocation replay conflict' USING ERRCODE='23514'; END IF;
  RETURN prior.id;
 END IF;
 SELECT x.* INTO w FROM finance.waiver x WHERE (x.tenant_id,x.company_id,x.id,x.dossier_id)=(t,c,wid,d);
 IF NOT FOUND OR w.state<>'APPROVED' OR w.requester_id=a OR ds.version<>v
 OR EXISTS(SELECT 1 FROM finance.waiver_revocation z WHERE (z.tenant_id,z.company_id,z.waiver_id)=(t,c,wid))
 THEN RAISE EXCEPTION 'stale or invalid waiver revocation' USING ERRCODE='23514'; END IF;
 IF cardinality(canonical)<>(SELECT count(DISTINCT e.id) FROM finance.evidence e
 JOIN finance.ocr_run o ON (o.tenant_id,o.company_id,o.id)=(e.tenant_id,e.company_id,e.ocr_run_id)
 JOIN finance.document_ref r ON (r.tenant_id,r.company_id,r.id)=(o.tenant_id,o.company_id,o.document_id)
 WHERE (e.tenant_id,e.company_id,r.dossier_id,r.revision_id)=(t,c,d,w.revision_id) AND e.id=ANY(canonical))
 THEN RAISE EXCEPTION 'revocation evidence scope' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.waiver_revocation(tenant_id,company_id,waiver_id,id,actor_id,dossier_id,expected_version,idem,reason,evidence_ids)
 VALUES(t,c,wid,cmd,a,d,v,idem_key,why,canonical);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,wid,'WAIVER_REVOKED');
 INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
 VALUES(t,c,cmd,cmd,wid,'WAIVER_REVOKED');
 -- No reservation release, payment state change or rewriting historical ACCEPTED.
 RETURN cmd;
END $$;
ALTER FUNCTION finance.runtime_revoke_waiver(uuid,uuid,uuid,uuid,uuid,bigint,text,text,uuid[],uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_revoke_waiver(uuid,uuid,uuid,uuid,uuid,bigint,text,text,uuid[],uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_revoke_waiver(uuid,uuid,uuid,uuid,uuid,bigint,text,text,uuid[],uuid,uuid) TO finance_runtime;

CREATE OR REPLACE FUNCTION finance.valid_waiver_approval(t uuid,c uuid,wid uuid,d uuid,rev uuid,p uuid,h bytea,k text,rv bigint)
RETURNS bytea LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $$
 SELECT sha256(convert_to(jsonb_build_array(w.id,w.result_id,w.run_id,w.rule_key,w.dossier_id,w.revision_id,
  encode(w.input_hash,'hex'),w.requester_id,w.approver_id,w.reason,w.decision_reason,to_char(w.expires_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
  w.evidence_ids,w.decision_evidence_ids)::text,'UTF8'))
 FROM finance.waiver w
 JOIN finance.check_run cr ON (cr.tenant_id,cr.company_id,cr.id)=(w.tenant_id,w.company_id,w.run_id)
 JOIN finance.check_result x ON (x.tenant_id,x.company_id,x.run_id,x.rule_key,x.id)=(w.tenant_id,w.company_id,w.run_id,w.rule_key,w.result_id)
 JOIN finance.rule_version rule ON (rule.tenant_id,rule.company_id,rule.policy_id,rule.version)=(cr.tenant_id,cr.company_id,cr.policy_id,x.rule_version)
 AND 'dsl.'||rule.rule_key=x.rule_key
 JOIN finance.dossier ds ON (ds.tenant_id,ds.company_id,ds.id,ds.owner_id)=(w.tenant_id,w.company_id,w.dossier_id,w.requester_id)
 WHERE (w.tenant_id,w.company_id,w.id,w.dossier_id,w.revision_id,w.input_hash,w.rule_key)=(t,c,wid,d,rev,h,k)
 AND (t,c)=(finance.scope_tenant(),finance.scope_company())
 AND (cr.dossier_id,cr.revision_id,cr.policy_id,cr.input_hash,cr.actor_id)=(d,rev,p,h,w.requester_id)
 AND x.outcome='FAIL' AND x.severity='BLOCK' AND x.rule_version=rv AND rule.state='PUBLISHED' AND rule.waivable AND rule.severity='BLOCK'
 AND EXISTS(SELECT 1 FROM finance.policy_version pv WHERE (pv.tenant_id,pv.company_id,pv.id)=(t,c,p) AND pv.state='PUBLISHED' AND pv.effective_from<=(clock_timestamp() AT TIME ZONE 'UTC')::date AND pv.effective_until>(clock_timestamp() AT TIME ZONE 'UTC')::date)
 AND NOT EXISTS(SELECT 1 FROM finance.waiver_revocation z WHERE (z.tenant_id,z.company_id,z.waiver_id)=(w.tenant_id,w.company_id,w.id))
 AND w.state='APPROVED' AND w.expires_at>clock_timestamp() AND w.approver_id<>w.requester_id
 AND w.decision_reason IS NOT NULL
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,w.approver_id)
  AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
$$;
