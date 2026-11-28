-- Owner-only read projection. Preview freshness is deliberately historical:
-- financial inputs can change independently of dossier version.
CREATE FUNCTION finance.runtime_policy_rule_preview(t uuid,c uuid,a uuid,d uuid)
RETURNS TABLE(event_id uuid,revision_id uuid,dossier_version bigint,policy_id uuid,policy_version bigint,status text,results jsonb,evaluated_at text,revision_matches boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF t IS NULL OR c IS NULL OR a IS NULL OR d IS NULL
 OR (t,c,a) IS DISTINCT FROM (finance.scope_tenant(),finance.scope_company(),finance.scope_actor())
 OR NOT EXISTS(SELECT 1 FROM finance.membership m WHERE (m.tenant_id,m.company_id,m.actor_id)=(t,c,a)
 AND m.role='REQUESTER' AND m.active AND m.valid_from<=statement_timestamp() AND (m.valid_until IS NULL OR m.valid_until>statement_timestamp()))
 THEN RAISE EXCEPTION 'requester required' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT x.event_id,n.revision_id,n.dossier_version,n.effective_policy,n.policy_version,x.status,x.results,x.evaluated_at::text,
 (ds.version=n.dossier_version AND dr.id=n.revision_id AND n.business_day=(statement_timestamp() AT TIME ZONE 'UTC')::date
 AND EXISTS(SELECT 1 FROM finance.policy_version p WHERE (p.tenant_id,p.company_id,p.id,p.aggregate_version,p.state)=(t,c,n.effective_policy,n.policy_version,'PUBLISHED')
 AND p.effective_from<=n.business_day AND n.business_day<p.effective_until))
 FROM finance.policy_rule_preview x JOIN finance.policy_recheck_assessment n ON (n.tenant_id,n.company_id,n.event_id,n.dossier_id)=(x.tenant_id,x.company_id,x.event_id,x.dossier_id)
 JOIN finance.dossier ds ON (ds.tenant_id,ds.company_id,ds.id)=(x.tenant_id,x.company_id,x.dossier_id)
 JOIN finance.dossier_revision dr ON (dr.tenant_id,dr.company_id,dr.dossier_id,dr.number)=(ds.tenant_id,ds.company_id,ds.id,ds.revision)
 WHERE (x.tenant_id,x.company_id,x.dossier_id,ds.owner_id)=(t,c,d,a)
 ORDER BY n.assessed_at DESC,x.event_id DESC LIMIT 1;
END $$;
ALTER FUNCTION finance.runtime_policy_rule_preview(uuid,uuid,uuid,uuid) OWNER TO finance_policy_governance;
REVOKE ALL ON FUNCTION finance.runtime_policy_rule_preview(uuid,uuid,uuid,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION finance.runtime_policy_rule_preview(uuid,uuid,uuid,uuid) TO finance_runtime;
