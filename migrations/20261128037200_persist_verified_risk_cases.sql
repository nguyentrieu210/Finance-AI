-- E21 link persisted risk cases to their exact immutable check result.
-- One case per finding and snapshot; never promote a warning into a BLOCK.
CREATE TABLE finance.risk_signal_finding (
 tenant_id uuid NOT NULL,company_id uuid NOT NULL,signal_id uuid NOT NULL,
 snapshot_id uuid NOT NULL,run_id uuid NOT NULL,rule_key text NOT NULL,
 PRIMARY KEY(tenant_id,company_id,signal_id),
 UNIQUE(tenant_id,company_id,snapshot_id,run_id,rule_key),
 FOREIGN KEY(tenant_id,company_id,signal_id) REFERENCES finance.risk_signal(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,snapshot_id) REFERENCES finance.dossier_snapshot(tenant_id,company_id,id),
 FOREIGN KEY(tenant_id,company_id,run_id,rule_key) REFERENCES finance.check_result(tenant_id,company_id,run_id,rule_key)
);
ALTER TABLE finance.risk_signal_finding ENABLE ROW LEVEL SECURITY;
ALTER TABLE finance.risk_signal_finding FORCE ROW LEVEL SECURITY;
CREATE TRIGGER risk_signal_finding_immutable BEFORE UPDATE OR DELETE ON finance.risk_signal_finding
 FOR EACH ROW EXECUTE FUNCTION finance.reject_synthetic_document_mutation();
GRANT SELECT,INSERT ON finance.risk_signal_finding TO finance_risk_writer;
CREATE POLICY risk_finding_writer ON finance.risk_signal_finding TO finance_risk_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company())
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
GRANT SELECT ON finance.check_result TO finance_risk_writer;
CREATE POLICY risk_writer_check_results ON finance.check_result FOR SELECT TO finance_risk_writer
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE POLICY risk_writer_verified_signal_insert ON finance.risk_signal FOR INSERT TO finance_risk_writer
 WITH CHECK(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company() AND severity='WARNING'
 AND code IN ('DUPLICATE_INVOICE_IDENTITY','NEAR_INVOICE_MATCH','OVERDUE_ADVANCE','POLICY_RULE_WARNING'));
CREATE FUNCTION finance.persist_sealed_risk_findings() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE finding record; signal uuid; actor uuid:=finance.scope_actor();
BEGIN
 IF NEW.export_material IS NULL THEN RETURN NEW; END IF;
 IF (NEW.tenant_id,NEW.company_id) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company())
 OR actor IS NULL OR NOT EXISTS(SELECT 1 FROM finance.dossier d WHERE
 (d.tenant_id,d.company_id,d.id,d.owner_id)=(NEW.tenant_id,NEW.company_id,NEW.dossier_id,actor))
 THEN RAISE EXCEPTION 'risk signal scope' USING ERRCODE='42501'; END IF;
 FOR finding IN SELECT x.rule_key,x.evidence_ids,
  CASE x.rule_key WHEN 'risk.invoice_identity' THEN 'DUPLICATE_INVOICE_IDENTITY'
  WHEN 'risk.invoice_near' THEN 'NEAR_INVOICE_MATCH' WHEN 'risk.advance_overdue' THEN 'OVERDUE_ADVANCE'
  ELSE 'POLICY_RULE_WARNING' END AS code
 FROM finance.check_result x WHERE (x.tenant_id,x.company_id,x.run_id)=(NEW.tenant_id,NEW.company_id,NEW.check_run_id)
 AND x.outcome='FAIL' AND x.severity='WARNING' AND cardinality(x.evidence_ids) BETWEEN 1 AND 64
 AND (x.rule_key IN ('risk.invoice_identity','risk.invoice_near','risk.advance_overdue')
 OR (x.rule_key LIKE 'dsl.%' AND x.rule_version IS NOT NULL))
 ORDER BY x.rule_key
 LOOP
  signal:=gen_random_uuid();
  INSERT INTO finance.risk_signal(tenant_id,company_id,id,snapshot_id,code,severity,evidence_ids)
  VALUES(NEW.tenant_id,NEW.company_id,signal,NEW.id,finding.code,'WARNING',finding.evidence_ids);
  INSERT INTO finance.risk_signal_finding(tenant_id,company_id,signal_id,snapshot_id,run_id,rule_key)
  VALUES(NEW.tenant_id,NEW.company_id,signal,NEW.id,NEW.check_run_id,finding.rule_key);
  INSERT INTO finance.audit_event(tenant_id,company_id,id,actor_id,command_id,correlation_id,resource_id,action)
  VALUES(NEW.tenant_id,NEW.company_id,signal,actor,signal,signal,signal,'RISK_SIGNAL_CREATED');
  INSERT INTO finance.outbox(tenant_id,company_id,id,command_id,resource_id,event_type)
  VALUES(NEW.tenant_id,NEW.company_id,signal,signal,signal,'RISK_SIGNAL_CREATED');
 END LOOP;
 RETURN NEW;
END $$;
ALTER FUNCTION finance.persist_sealed_risk_findings() OWNER TO finance_risk_writer;
REVOKE ALL ON FUNCTION finance.persist_sealed_risk_findings() FROM PUBLIC;
CREATE TRIGGER persist_sealed_risk_findings AFTER INSERT ON finance.dossier_snapshot
 FOR EACH ROW EXECUTE FUNCTION finance.persist_sealed_risk_findings();
