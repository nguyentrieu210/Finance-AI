-- E21 escalated case follow-up: append an independent finance review
-- receipt, without overriding original decision or releasing a control.
CREATE TABLE finance.risk_escalation_review (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,signal_id uuid NOT NULL,id uuid NOT NULL,
 actor_id uuid NOT NULL,idem_key text NOT NULL CHECK(octet_length(idem_key) BETWEEN 1 AND 128),
 reason text NOT NULL CHECK(octet_length(reason) BETWEEN 1 AND 4096 AND btrim(reason)<>'' AND reason !~ '[[:cntrl:]]'),
 evidence_ids uuid[] NOT NULL CHECK(cardinality(evidence_ids) BETWEEN 1 AND 64),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(tenant_id,company_id,signal_id),UNIQUE(tenant_id,company_id,id),
 UNIQUE(tenant_id,company_id,actor_id,idem_key),
 FOREIGN KEY(tenant_id,company_id,signal_id) REFERENCES finance.risk_signal(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,actor_id) REFERENCES finance.identity_subject(tenant_id,id)
);
ALTER TABLE finance.risk_escalation_review ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.risk_escalation_review FORCE ROW LEVEL SECURITY;
CREATE TRIGGER risk_escalation_review_immutable BEFORE UPDATE OR DELETE ON finance.risk_escalation_review
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.risk_escalation_review TO finance_risk_writer;
CREATE POLICY risk_escalation_writer ON finance.risk_escalation_review TO finance_risk_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor());
DO $$ DECLARE expr text; BEGIN
 SELECT pg_get_expr(conbin,conrelid) INTO STRICT expr FROM pg_constraint WHERE conrelid='finance.audit_event'::regclass AND conname='audit_event_action_check';
 EXECUTE 'ALTER TABLE finance.audit_event DROP CONSTRAINT audit_event_action_check';
 EXECUTE format('ALTER TABLE finance.audit_event ADD CONSTRAINT audit_event_action_check CHECK ((%s) OR action=%L)',expr,'RISK_ESCALATION_REVIEWED');
END $$;
CREATE POLICY risk_escalation_audit_insert ON finance.audit_event FOR INSERT TO finance_risk_writer
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND actor_id=finance.scope_actor()
 AND action='RISK_ESCALATION_REVIEWED');
CREATE FUNCTION finance.runtime_review_escalation(t uuid,c uuid,a uuid,risk uuid,idem text,why text,ev uuid[],cmd uuid,corr uuid)
RETURNS uuid LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE prior finance.risk_escalation_review%ROWTYPE; target record; canonical uuid[];
BEGIN
 IF (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR t IS NULL OR c IS NULL OR a IS NULL OR risk IS NULL OR cmd IS NULL OR corr IS NULL
 OR idem IS NULL OR octet_length(idem) NOT BETWEEN 1 AND 128
 OR why IS NULL OR octet_length(why) NOT BETWEEN 1 AND 4096 OR btrim(why)='' OR why ~ '[[:cntrl:]]'
 OR ev IS NULL OR cardinality(ev) NOT BETWEEN 1 AND 64
 THEN RAISE EXCEPTION 'invalid escalation review' USING ERRCODE='22023'; END IF;
 IF NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'independent finance approver required' USING ERRCODE='42501'; END IF;
 SELECT s.snapshot_id,ds.dossier_id,ds.revision_id,d.owner_id,rd.actor_id AS accountant INTO target
 FROM finance.risk_signal s JOIN finance.risk_decision rd
 ON (rd.tenant_id,rd.company_id,rd.signal_id)=(s.tenant_id,s.company_id,s.id)
 JOIN finance.dossier_snapshot ds ON (ds.tenant_id,ds.company_id,ds.id)=(s.tenant_id,s.company_id,s.snapshot_id)
 JOIN finance.dossier d ON (d.tenant_id,d.company_id,d.id)=(ds.tenant_id,ds.company_id,ds.dossier_id)
 WHERE (s.tenant_id,s.company_id,s.id)=(t,c,risk) AND rd.resolution='ESCALATED';
 IF NOT FOUND OR a IN (target.owner_id,target.accountant) THEN RAISE EXCEPTION 'independent escalation review required' USING ERRCODE='42501'; END IF;
 SELECT COALESCE(array_agg(DISTINCT x ORDER BY x),ARRAY[]::uuid[]) INTO canonical FROM unnest(ev) x WHERE x IS NOT NULL;
 IF cardinality(canonical)<>cardinality(ev) THEN RAISE EXCEPTION 'invalid evidence' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.risk.escalation/v1/'||t||'/'||c||'/'||risk,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('finance.risk.escalation.idem/v1/'||t||'/'||c||'/'||a||'/'||idem,0));
 SELECT x.* INTO prior FROM finance.risk_escalation_review x
 WHERE (x.tenant_id,x.company_id,x.actor_id,x.idem_key)=(t,c,a,idem);
 IF FOUND THEN
  IF (prior.signal_id,prior.reason,prior.evidence_ids) IS DISTINCT FROM (risk,why,canonical)
  THEN RAISE EXCEPTION 'escalation replay conflict' USING ERRCODE='23514'; END IF;
  RETURN prior.id;
 END IF;
 IF EXISTS(SELECT 1 FROM finance.risk_escalation_review x WHERE (x.tenant_id,x.company_id,x.signal_id)=(t,c,risk))
 THEN RAISE EXCEPTION 'already reviewed' USING ERRCODE='23514'; END IF;
 IF cardinality(canonical)<>(SELECT count(DISTINCT e.id) FROM finance.evidence e
 JOIN finance.ocr_run o ON (o.tenant_id,o.company_id,o.id)=(e.tenant_id,e.company_id,e.ocr_run_id)
 JOIN finance.document_ref dr ON (dr.tenant_id,dr.company_id,dr.id)=(o.tenant_id,o.company_id,o.document_id)
 WHERE (e.tenant_id,e.company_id,dr.dossier_id,dr.revision_id)=(t,c,target.dossier_id,target.revision_id)
 AND e.id=ANY(canonical))
 THEN RAISE EXCEPTION 'escalation evidence mismatch' USING ERRCODE='23514'; END IF;
 INSERT INTO finance.risk_escalation_review(tenant_id,company_id,signal_id,id,actor_id,idem_key,reason,evidence_ids)
 VALUES(t,c,risk,cmd,a,idem,why,canonical);
 INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
 VALUES(t,c,cmd,a,cmd,corr,risk,'RISK_ESCALATION_REVIEWED');
 RETURN cmd;
END $$;
ALTER FUNCTION finance.runtime_review_escalation(uuid,uuid,uuid,uuid,text,text,uuid[],uuid,uuid) OWNER TO finance_risk_writer;
REVOKE ALL ON FUNCTION finance.runtime_review_escalation(uuid,uuid,uuid,uuid,text,text,uuid[],uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_review_escalation(uuid,uuid,uuid,uuid,text,text,uuid[],uuid,uuid) TO finance_runtime;
