-- E18: read-only review readiness. No assignment, acceptance, release,
-- payment, or external status change. Uses current revision and sealed data.
CREATE FUNCTION finance.runtime_accounting_readiness(t uuid,c uuid,a uuid,d uuid)
RETURNS TABLE(dossier_id uuid,dossier_version bigint,revision_id uuid,snapshot_id uuid,status text,review_id uuid,
 assigned boolean,independent boolean,handoff_acknowledged boolean,reconciliation_open boolean,
 policy_published boolean,blocking_checks boolean,critical_count bigint,confirmed_count bigint,form_assertions_present boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='ACCOUNTANT' AND m.active AND m.valid_from<=statement_timestamp()
 AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'accountant required' USING ERRCODE='42501'; END IF;
 RETURN QUERY
 SELECT ds.id,ds.version,dr.id,s.id,ds.status,r.id,
 true,ds.owner_id<>a,
 EXISTS(SELECT 1 FROM finance.handoff h WHERE (h.tenant_id,h.company_id,h.snapshot_id)=(t,c,s.id)
 AND h.state='ACKNOWLEDGED' AND h.external_ref IS NOT NULL),
 EXISTS(SELECT 1 FROM finance.reconciliation_case rc JOIN finance.handoff h ON (h.tenant_id,h.company_id,h.id)=(rc.tenant_id,rc.company_id,rc.handoff_id)
 WHERE (h.tenant_id,h.company_id,h.snapshot_id)=(t,c,s.id) AND rc.state<>'RESOLVED'),
 EXISTS(SELECT 1 FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.id)=(t,c,s.policy_id) AND p.state='PUBLISHED' AND p.criticality_complete),
 (s.check_run_id IS NULL OR EXISTS(SELECT 1 FROM finance.check_result x WHERE (x.tenant_id,x.company_id,x.run_id)=(t,c,s.check_run_id)
 AND x.severity='BLOCK' AND x.outcome NOT IN ('PASS','NOT_APPLICABLE'))),
 (SELECT count(*) FROM finance.policy_critical_field pc WHERE (pc.tenant_id,pc.company_id,pc.policy_id)=(t,c,s.policy_id)),
 (SELECT count(DISTINCT cc.field_path) FROM finance.critical_confirmation cc WHERE (cc.tenant_id,cc.company_id,cc.snapshot_id,cc.actor_id)=(t,c,s.id,a)),
 COALESCE(jsonb_typeof(s.export_material->'form_assertions')='object',false)
 FROM finance.dossier ds JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(ds.tenant_id,ds.company_id,ds.id,ds.revision)
 JOIN LATERAL(SELECT ss.* FROM finance.dossier_snapshot ss WHERE (ss.tenant_id,ss.company_id,ss.dossier_id,ss.revision_id)=(t,c,d,dr.id)
 ORDER BY ss.sealed_at DESC,ss.id DESC LIMIT 1) s ON true
 LEFT JOIN finance.accounting_review r ON (r.tenant_id,r.company_id,r.dossier_id,r.snapshot_id,r.reviewer_id)=(t,c,d,s.id,a)
 WHERE (ds.tenant_id,ds.company_id,ds.id)=(t,c,d) AND ds.owner_id<>a
 AND EXISTS(SELECT 1 FROM finance.review_assignment ra WHERE (ra.tenant_id,ra.company_id,ra.dossier_id,ra.revision_id,ra.accountant_id)=(t,c,d,dr.id,a));
END $$;
ALTER FUNCTION finance.runtime_accounting_readiness(uuid,uuid,uuid,uuid) OWNER TO finance_workflow_writer;
REVOKE ALL ON FUNCTION finance.runtime_accounting_readiness(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_accounting_readiness(uuid,uuid,uuid,uuid) TO finance_runtime;
