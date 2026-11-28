-- Read-only policy impact inventory. No dossier mutation or financial release.
-- The existing policy-governance role receives narrowly projected scoped reads.
GRANT SELECT ON finance.dossier,finance.dossier_revision,finance.check_run,finance.dossier_snapshot TO finance_policy_governance;
CREATE POLICY governance_impact_dossier_read ON finance.dossier FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE POLICY governance_impact_revision_read ON finance.dossier_revision FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE POLICY governance_impact_check_read ON finance.check_run FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());
CREATE POLICY governance_impact_snapshot_read ON finance.dossier_snapshot FOR SELECT TO finance_policy_governance
 USING(tenant_id=finance.scope_tenant() AND company_id=finance.scope_company());

CREATE FUNCTION finance.runtime_policy_impact(t uuid,c uuid,a uuid,pid uuid,after_id uuid,n integer)
RETURNS TABLE(dossier_id uuid,revision_id uuid,dossier_version bigint,dossier_state text,binding text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE policy_kind text;
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR pid IS NULL OR after_id IS NULL OR n IS NULL
 OR n NOT BETWEEN 1 AND 101
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m
   WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a) AND m.role='FINANCE_APPROVER'
   AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'policy impact forbidden' USING ERRCODE='42501'; END IF;
 SELECT p.dossier_kind INTO policy_kind FROM finance.policy_version p
 WHERE (p.tenant_id,p.company_id,p.id)=(t,c,pid);
 IF NOT FOUND THEN RETURN; END IF;
 RETURN QUERY
 SELECT d.id,dr.id,d.version,d.status,
   CASE WHEN s.id IS NOT NULL THEN 'SEALED'
        WHEN cr.policy_id IS NOT NULL THEN 'CHECKED'
        ELSE 'UNBOUND_KIND' END
 FROM finance.dossier d
 JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(d.tenant_id,d.company_id,d.id,d.revision)
 LEFT JOIN LATERAL (
  SELECT x.id,x.policy_id FROM finance.dossier_snapshot x
  WHERE (x.tenant_id,x.company_id,x.dossier_id,x.revision_id)=(t,c,d.id,dr.id)
  ORDER BY x.sealed_at DESC,x.id DESC LIMIT 1
 ) s ON true
 LEFT JOIN LATERAL (
  SELECT x.policy_id FROM finance.check_run x
  WHERE (x.tenant_id,x.company_id,x.dossier_id,x.revision_id)=(t,c,d.id,dr.id)
  AND x.dossier_version<=d.version
  ORDER BY x.dossier_version DESC,x.created_at DESC,x.id DESC LIMIT 1
 ) cr ON true
 WHERE (d.tenant_id,d.company_id)=(t,c) AND d.id>after_id AND d.kind=policy_kind
 AND ((s.id IS NOT NULL AND s.policy_id=pid)
 OR (s.id IS NULL AND cr.policy_id=pid)
 OR (s.id IS NULL AND cr.policy_id IS NULL AND d.status IN ('DRAFT','PROCESSING','NEEDS_INPUT','REVIEWABLE')))
 ORDER BY d.id LIMIT n;
END $$;
ALTER FUNCTION finance.runtime_policy_impact(uuid,uuid,uuid,uuid,uuid,integer) OWNER TO finance_policy_governance;
REVOKE ALL ON FUNCTION finance.runtime_policy_impact(uuid,uuid,uuid,uuid,uuid,integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_policy_impact(uuid,uuid,uuid,uuid,uuid,integer) TO finance_runtime;
