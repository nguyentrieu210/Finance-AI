-- E18/E21: approved exceptions are immutable findings, not changed outcomes.
GRANT SELECT ON finance.waiver TO finance_workflow_writer;
CREATE POLICY workflow_waiver_read ON finance.waiver FOR SELECT TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE TABLE finance.check_waiver_binding (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,run_id uuid NOT NULL,rule_key text NOT NULL,
 waiver_id uuid NOT NULL,source_run_id uuid NOT NULL,approval_hash bytea NOT NULL CHECK(octet_length(approval_hash)=32),
 PRIMARY KEY(tenant_id,company_id,run_id,rule_key),
 FOREIGN KEY(tenant_id,company_id,run_id,rule_key) REFERENCES finance.check_result(tenant_id,company_id,run_id,rule_key),
 FOREIGN KEY(tenant_id,company_id,waiver_id) REFERENCES finance.waiver(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,source_run_id,rule_key) REFERENCES finance.check_result(tenant_id,company_id,run_id,rule_key)
);
ALTER TABLE finance.check_waiver_binding ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.check_waiver_binding FORCE ROW LEVEL SECURITY;
GRANT SELECT,INSERT ON finance.check_waiver_binding TO finance_workflow_writer;
CREATE POLICY workflow_waiver_binding ON finance.check_waiver_binding TO finance_workflow_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE TRIGGER check_waiver_binding_immutable BEFORE UPDATE OR DELETE ON finance.check_waiver_binding
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();

-- Only exact, failed, published, explicitly waivable DSL results qualify.
-- No UNKNOWN/ERROR, structural checks, or independent financial gate bypass.
CREATE FUNCTION finance.valid_waiver_approval(t uuid,c uuid,wid uuid,d uuid,rev uuid,p uuid,h bytea,k text,rv bigint)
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
 AND w.state='APPROVED' AND w.expires_at>clock_timestamp() AND w.approver_id<>w.requester_id
 AND w.decision_reason IS NOT NULL
 AND EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,w.approver_id)
  AND m.role='FINANCE_APPROVER' AND m.active AND m.valid_from<=clock_timestamp() AND (m.valid_until IS NULL OR m.valid_until>clock_timestamp()))
$$;
ALTER FUNCTION finance.valid_waiver_approval(uuid,uuid,uuid,uuid,uuid,uuid,bytea,text,bigint) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.valid_waiver_approval(uuid,uuid,uuid,uuid,uuid,uuid,bytea,text,bigint) FROM PUBLIC;

CREATE FUNCTION finance.check_waiver_effective(t uuid,c uuid,run uuid,k text)
RETURNS boolean LANGUAGE sql VOLATILE SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM finance.check_waiver_binding b
 JOIN finance.check_run cr ON (cr.tenant_id,cr.company_id,cr.id)=(b.tenant_id,b.company_id,b.run_id)
 JOIN finance.check_result x ON (x.tenant_id,x.company_id,x.run_id,x.rule_key)=(b.tenant_id,b.company_id,b.run_id,b.rule_key)
 JOIN finance.waiver w ON (w.tenant_id,w.company_id,w.id,w.run_id)=(b.tenant_id,b.company_id,b.waiver_id,b.source_run_id)
 WHERE (b.tenant_id,b.company_id,b.run_id,b.rule_key)=(t,c,run,k)
 AND x.outcome='FAIL' AND x.severity='BLOCK'
 AND b.approval_hash=finance.valid_waiver_approval(t,c,b.waiver_id,cr.dossier_id,cr.revision_id,cr.policy_id,cr.input_hash,k,x.rule_version))
$$;
ALTER FUNCTION finance.check_waiver_effective(uuid,uuid,uuid,text) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.check_waiver_effective(uuid,uuid,uuid,text) FROM PUBLIC;
